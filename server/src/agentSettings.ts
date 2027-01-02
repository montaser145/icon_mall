import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { bind, type Tx } from './db.ts';
import { audit, once, requireAccess, type Actor } from './access.ts';
import type { Engine } from './agentProvider.ts';

const nano = z.int().min(0).max(1e15);
const text = z.string().trim().min(1).max(250);
export const hours = z
  .strictObject({
    opens: z.int().min(0).max(1439),
    closes: z.int().min(1).max(1440),
    days: z.array(z.int().min(0).max(6)).max(7),
  })
  .refine((h) => h.opens !== h.closes);
const options = z.strictObject({
  keepDays: z.int().min(0).max(90).default(0),
  hours,
  exceptions: z.array(z.strictObject({ storeId: z.uuid(), hours })).max(500),
  faq: z.array(z.strictObject({ question: text, answer: text })).max(20),
  events: z
    .array(
      z
        .strictObject({ name: text, from: z.int().positive(), until: z.int().positive(), location: text })
        .refine((e) => e.from < e.until),
    )
    .max(20),
});
export type Options = z.infer<typeof options>;
const defaults: Options = {
  keepDays: 0,
  hours: { opens: 600, closes: 1320, days: [] },
  exceptions: [],
  faq: [],
  events: [],
};
const changes = z.discriminatedUnion('scope', [
  z.strictObject({ scope: z.literal('platform'), mallId: z.uuid(), allocation: nano }),
  z.strictObject({
    scope: z.literal('mall'),
    enabled: z.boolean(),
    monthly: nano,
    daily: nano,
    perSession: nano,
    settings: options,
  }),
]);
async function scope(tx: Tx, a: Actor, mallId?: string) {
  const platform = a.permissions.includes('platform');
  requireAccess(!a.preview && (platform ? !!mallId : a.permissions.includes('ai') && !!a.mallId && !mallId));
  const mall = mallId ?? a.mallId!;
  if (platform) await bind(tx, 'mall', mall);
  requireAccess((await tx.execute(sql`select id from mall where id=${mall}`)).rowCount, 404);
  return mall;
}
export type StoreTime = { id: string; hours: Options['hours'] | null; until_ms: number | null };
export function effectiveHours(settings: Options | null, times: StoreTime[]) {
  if (!settings) return defaults;
  for (const row of times) {
    const h = row.until_ms != null ? { ...defaults.hours, days: [] } : row.hours;
    if (h) settings.exceptions.unshift({ storeId: row.id, hours: h });
  }
  return settings;
}
export async function policy(tx: Tx, includeStoreHours = true) {
  const {
    rows: [p],
  } = await tx.execute<{
    settings: Options;
    enabled: boolean;
    monthly: number;
    daily: number;
    perSession: number;
    revision: string;
  }>(
    sql`select settings,enabled,monthly::float8,daily::float8,per_session::float8 as "perSession",revision::text from agent_policy where mall_id=scope_id('mall')`,
  );
  if (p && includeStoreHours) {
    const times = await tx.execute<StoreTime>(sql`select * from store_times()`);
    effectiveHours(p.settings, times.rows);
  }
  return p ?? { settings: defaults, enabled: false, monthly: 0, daily: 0, perSession: 0, revision: '0' };
}
export async function controls(tx: Tx, a: Actor, input: unknown, engine?: Engine) {
  const q = z.strictObject({ mallId: z.uuid().optional() }).parse(input);
  const mall = await scope(tx, a, q.mallId);
  const {
    rows: [fund],
  } = await tx.execute(sql`select allocation::float8,revision::text from agent_fund where mall_id=${mall}`);
  const p = await policy(tx);
  const totals = (
    await tx.execute(sql`select split_part(bucket,':',1) as period,spent::float8,held::float8,blocked,
 array(select threshold from agent_alert a where a.bucket=b.bucket order by threshold) as alerts
 from agent_meter b join mall m on m.id=${mall} where bucket in ('platform:'||to_char(now() at time zone 'UTC','YYYY-MM'),
 'month:'||m.id||':'||to_char(now() at time zone m.timezone,'YYYY-MM'),'day:'||m.id||':'||to_char(now() at time zone m.timezone,'YYYY-MM-DD'))`)
  ).rows;
  const {
    rows: [{ summary }],
  } = await tx.execute<{ summary: { counts: unknown; averages: unknown; usage: unknown } }>(
    sql`select agent_month_summary() as summary`,
  );
  const stores = q.mallId
    ? []
    : (await tx.execute(sql`select id,name from store where mall_id=${mall} order by name,id`)).rows;
  const zone = (await tx.execute<{ timezone: string }>(sql`select timezone from mall where id=${mall}`))
    .rows[0].timezone;
  return {
    ...p,
    ...summary,
    zone,
    stores,
    totals,
    allocation: fund?.allocation ?? 0,
    revision: q.mallId ? (fund?.revision ?? '0') : p.revision,
    configured: !!engine,
    ceiling: q.mallId ? (engine?.ceiling ?? 0) : undefined,
    models: q.mallId ? engine?.models : undefined,
  };
}
export async function updateControls(tx: Tx, a: Actor, key: string, revision: unknown, input: unknown) {
  const rev = z
    .string()
    .regex(/^(0|[1-9]\d{0,8})$/)
    .parse(revision);
  const body = changes.parse(input);
  requireAccess(!a.readOnly);
  const mall = await scope(tx, a, body.scope === 'platform' ? body.mallId : undefined);
  return once(tx, a, key, 'agent', [rev, body], async () => {
    if (body.scope === 'mall') {
      const ids = body.settings.exceptions.map((e) => e.storeId);
      if (ids.length)
        requireAccess(
          (
            await tx.execute(
              sql`select id from store where mall_id=${mall} and id=any(${sql.param(ids)}::uuid[])`,
            )
          ).rowCount === ids.length,
          422,
        );
    }
    const table = body.scope === 'platform' ? sql`agent_fund` : sql`agent_policy`;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'ai:' + mall},0))`);
    const {
      rows: [current],
    } = await tx.execute(sql`select revision::text from ${table} where mall_id=${mall}`);
    requireAccess((current?.revision ?? '0') === rev, 409);
    if (body.scope === 'platform')
      await tx.execute(sql`insert into agent_fund(mall_id,allocation) values(${mall},${body.allocation})
   on conflict(mall_id) do update set allocation=excluded.allocation,revision=agent_fund.revision+1`);
    else
      await tx.execute(sql`insert into agent_policy(mall_id,enabled,monthly,daily,per_session,settings)
    values(${mall},${body.enabled},${body.monthly},${body.daily},${body.perSession},${JSON.stringify(body.settings)}::jsonb)
    on conflict(mall_id) do update set enabled=excluded.enabled,monthly=excluded.monthly,daily=excluded.daily,
    per_session=excluded.per_session,settings=excluded.settings,revision=agent_policy.revision+1`);
    await audit(tx, a.id, mall, 'agent.' + body.scope, mall, {
      rev,
      ...(body.scope === 'platform'
        ? { allocation: body.allocation }
        : { enabled: body.enabled, monthly: body.monthly, daily: body.daily, perSession: body.perSession }),
    });
    return { revision: String(Number(rev) + 1) };
  });
}
