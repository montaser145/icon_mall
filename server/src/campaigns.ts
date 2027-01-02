import { isDeepStrictEqual } from 'node:util';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { bind, type Tx } from './db.ts';
import { audit, once, requireAccess, type Actor } from './access.ts';
import { open } from './agentTools.ts';
import type { Options } from './agentSettings.ts';

const id = z.uuid(),
  text = z.string().trim().max(300),
  stamp = z.int().positive().max(8640000000000000);
const details = { offerId: id, start: stamp, end: stamp, note: text };
const schema = {
  'shop/campaign': z.strictObject(details),
  'shop/dropCampaign': z.strictObject({ id }),
  'admin/campaign': z.strictObject({ ...details, id: id.optional(), slot: z.boolean() }),
  'admin/campaignReview': z.strictObject({ id, ok: z.boolean(), reason: text, slot: z.boolean() }),
  'admin/campaignPause': z.strictObject({ id, paused: z.boolean() }),
  'admin/placement': z.strictObject({ enabled: z.boolean() }),
  'platform/placement': z.strictObject({ mallId: id, enabled: z.boolean() }),
  'admin/visibility': z.strictObject({ storeId: id, hidden: z.boolean(), reason: text }),
};
type Op = keyof typeof schema;
export const campaignOps = Object.keys(schema) as Op[];
type Label = { ar: string; en: string };
type Snapshot = { name: Label; priceMinor: number; start: number; end: number };
type Offer = {
  offer: string | null;
  shop: string;
  title: Label;
  details: Snapshot | null;
  blocker: string | null;
  hours: Options['hours'] | null;
  agent: boolean;
  grant_end: string | null;
};
type Campaign = {
  id: string;
  store_id: string;
  offer_id: string;
  starts: string;
  ends: string;
  snapshot: Snapshot;
  state: string;
  paused: boolean;
  revision: number;
  note: string;
  reason: string;
};

async function scope(tx: Tx, a: Actor, mallId?: string) {
  requireAccess(
    !a.preview &&
      (a.role === 'super'
        ? mallId && a.permissions.includes('platform')
        : !mallId && a.mallId && a.permissions.includes(a.storeId ? 'm.offers' : 'campaigns')),
  );
  if (mallId) await bind(tx, 'mall', mallId);
  const {
    rows: [mall],
  } = await tx.execute<{
    id: string;
    timezone: string;
    currency: string;
    active: boolean;
    day: number;
    minute: number;
    ms: number;
  }>(sql`select id,timezone,currency,active and (saas_end is null or saas_end>now()) active,
 extract(dow from local_at)::int as day,(extract(hour from local_at)*60+extract(minute from local_at))::int as minute,
 floor(extract(epoch from now())*1000)::float8 ms from (select *, now() at time zone timezone as local_at from mall where id=scope_id('mall')) x`);
  requireAccess(mall, 404);
  return mall;
}
async function switches(tx: Tx) {
  const { rows } = await tx.execute<{ level: string; enabled: boolean; revision: number }>(
    sql`select * from campaign_gate where mall_id=scope_id('mall')`,
  );
  const get = (level: string) => {
    const g = rows.find((r) => r.level === level);
    return { enabled: g?.enabled ?? false, revision: g?.revision ?? null };
  };
  return { platform: get('platform'), mall: get('mall') };
}
export async function storeAvailability(tx: Tx) {
  const { rows } = await tx.execute<{
    shop: string;
    hours: Options['hours'] | null;
    day: number;
    minute: number;
  }>(sql`select * from staff_schedule()`);
  return new Map(rows.map((r) => [r.shop, !!r.hours && open(r.hours, r.day, r.minute)]));
}
export async function campaignView(tx: Tx, a: Actor, input: unknown) {
  const q = z.strictObject({ mallId: id.optional() }).parse(input);
  const m = await scope(tx, a, q.mallId);
  const flags = await switches(tx);
  const base = { currency: m.currency, asOf: m.ms, timezone: m.timezone, ...flags };
  if (a.role === 'super') return { ...base, stores: [], offers: [], campaigns: [], activity: [] };
  const { rows } = await tx.execute<Offer>(sql`select * from campaign_offers() order by shop,offer`);
  const { rows: rules } = await tx.execute<{
    store_id: string;
    hidden: boolean;
    reason: string;
    revision: number;
  }>(sql`select * from campaign_store`);
  const byShop = new Map(rules.map((r) => [r.store_id, r]));
  const stores = Array.from(
    new Map(
      rows.map((o) => {
        const v = byShop.get(o.shop);
        return [
          o.shop,
          {
            id: o.shop,
            name: o.title,
            hidden: v?.hidden ?? false,
            reason: v?.reason ?? '',
            revision: v?.revision ?? null,
          },
        ];
      }),
    ).values(),
  );
  const offers = rows.flatMap((o) =>
    o.details && !o.blocker && o.details.end > m.ms
      ? [
          {
            id: o.offer,
            storeId: o.shop,
            name: o.details.name,
            start: o.details.start,
            end: o.details.end,
            priceMinor: o.details.priceMinor,
          },
        ]
      : [],
  );
  const byId = new Map(rows.map((o) => [o.offer, o]));
  const { rows: queue } = await tx.execute<Campaign & { today: number; total: number }>(
    sql`select c.*,coalesce(h.today,0) today,coalesce(h.total,0) total from campaign c left join campaign_counts() h on h.campaign_id=c.id order by c.created_at desc,c.id`,
  );
  const available = await storeAvailability(tx);
  const campaigns = queue.map((c) => {
    const o = byId.get(c.offer_id),
      start = Number(c.starts),
      end = Number(c.ends);
    const blocker =
      !m.active || !flags.platform.enabled
        ? 'platform'
        : !flags.mall.enabled
          ? 'slot'
          : !o
            ? 'offer'
            : (o.blocker ??
              (!isDeepStrictEqual(o.details, c.snapshot)
                ? 'changed'
                : byShop.get(c.store_id)?.hidden
                  ? 'hidden'
                  : !o.agent
                    ? 'agent'
                    : !available.get(c.store_id)
                      ? 'closed'
                      : null));
    const status =
      c.state === 'withdrawn' || c.state === 'rejected'
        ? c.state
        : end <= m.ms
          ? 'expired'
          : c.state === 'pending'
            ? 'pending'
            : c.paused
              ? 'paused'
              : start > m.ms
                ? 'scheduled'
                : blocker
                  ? 'blocked'
                  : 'active';
    return {
      id: c.id,
      storeId: c.store_id,
      offerId: c.offer_id,
      start,
      end,
      title: c.snapshot.name,
      priceMinor: c.snapshot.priceMinor,
      note: c.note,
      reason: c.reason,
      state: c.state,
      status,
      blocker,
      paused: c.paused,
      revision: c.revision,
      today: c.today,
      total: c.total,
    };
  });
  const activity = a.storeId
    ? []
    : (await tx.execute(sql`select id,ms::float8 as at,target,event from campaign_history()`)).rows;
  return { ...base, stores, offers, campaigns, activity };
}

export async function campaignCommand(
  tx: Tx,
  a: Actor,
  key: string,
  revision: string | null,
  op: Op,
  input: unknown,
) {
  type Parsed = { [K in Op]: z.infer<(typeof schema)[K]> & { op: K } }[Op];
  const d = { op, ...schema[op].parse(input) } as Parsed;
  requireAccess(
    !a.readOnly && op.startsWith(a.role === 'super' ? 'platform/' : a.storeId ? 'shop/' : 'admin/'),
  );
  const m = await scope(tx, a, 'mallId' in d ? d.mallId : undefined);
  requireAccess(m.active || a.role === 'super');
  return once(tx, a, key, 'campaign', [op, revision, d], async () => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended('promotion:'||scope_id('mall')::text,0))`,
    );
    const flags = await switches(tx);
    const matches = (rev?: number | null) => requireAccess((rev ? String(rev) : null) === revision, 409);
    async function gate(level: 'mall' | 'platform', enabled: boolean) {
      const old = flags[level];
      const {
        rows: [row],
      } =
        await tx.execute(sql`insert into campaign_gate(mall_id,level,enabled) values(${m.id},${level},${enabled})
 on conflict(mall_id,level) do update set enabled=excluded.enabled,revision=campaign_gate.revision+1 returning revision`);
      await audit(tx, a.id, m.id, 'placement.' + level, m.id, { from: old.enabled, enabled });
      return row;
    }
    if ('enabled' in d) {
      const level = 'mallId' in d ? 'platform' : 'mall';
      matches(flags[level].revision);
      return gate(level, d.enabled);
    }
    if ('hidden' in d) {
      requireAccess(!d.hidden || d.reason.length >= 3, 422);
      const {
        rows: [v],
      } = await tx.execute<{ revision: number }>(
        sql`select revision from campaign_store where store_id=${d.storeId}`,
      );
      matches(v?.revision);
      requireAccess(
        (await tx.execute(sql`select from campaign_offers() where shop=${d.storeId} limit 1`)).rowCount,
        404,
      );
      const {
        rows: [row],
      } =
        await tx.execute(sql`insert into campaign_store(mall_id,store_id,hidden,reason) values(${m.id},${d.storeId},${d.hidden},${d.hidden ? d.reason : ''})
 on conflict(mall_id,store_id) do update set hidden=excluded.hidden,reason=excluded.reason,revision=campaign_store.revision+1 returning revision`);
      await audit(tx, a.id, m.id, op, d.storeId, { hidden: d.hidden, reason: d.reason });
      return row;
    }
    const current =
      'id' in d && d.id
        ? (await tx.execute<Campaign>(sql`select * from campaign where id=${d.id} for update`)).rows[0]
        : undefined;
    if ('id' in d && d.id) requireAccess(current, 404);
    matches(current?.revision);
    const now = Number(
      (await tx.execute(sql`select floor(extract(epoch from clock_timestamp())*1000) ms`)).rows[0].ms,
    );
    async function changed(result: Record<string, unknown>, event: object) {
      requireAccess(result, 409);
      await audit(tx, a.id, m.id, op, String(result.id), { ...event, revision: result.revision });
      return result;
    }
    if ('paused' in d) {
      requireAccess(
        current?.state === 'approved' && current.paused !== d.paused && Number(current.ends) > now,
        409,
      );
      return changed(
        (
          await tx.execute(
            sql`update campaign set paused=${d.paused},revision=revision+1 where id=${d.id} returning id,revision`,
          )
        ).rows[0],
        { paused: d.paused },
      );
    }
    if (!('offerId' in d)) {
      requireAccess(current);
      if ('ok' in d) requireAccess(current.state === 'pending', 409);
      else requireAccess(['pending', 'rejected', 'approved'].includes(current.state), 409);
      if (!('ok' in d) || !d.ok) {
        const state = 'ok' in d ? 'rejected' : 'withdrawn';
        if ('ok' in d) requireAccess(d.reason.length >= 3, 422);
        const reason = 'ok' in d ? d.reason : current.reason;
        return changed(
          (
            await tx.execute(
              sql`update campaign set state=${state},reason=${reason},paused=false,revision=revision+1 where id=${d.id} returning id,revision`,
            )
          ).rows[0],
          { state, reason },
        );
      }
    } else if (current)
      requireAccess(
        current.state === 'approved' && current.offer_id === d.offerId && Number(current.ends) > now,
        409,
      );
    const { offerId, start, end, note } =
      'offerId' in d
        ? d
        : {
            offerId: current!.offer_id,
            start: Number(current!.starts),
            end: Number(current!.ends),
            note: current!.note,
          };
    const {
      rows: [o],
    } = await tx.execute<Offer>(sql`select * from campaign_offers() where offer=${offerId}`);
    requireAccess(o, 404);
    requireAccess(
      flags.platform.enabled && !o.blocker && o.details && o.grant_end && Number(o.grant_end) > start,
      409,
    );
    if ('ok' in d) requireAccess(isDeepStrictEqual(current!.snapshot, o.details), 409);
    requireAccess(start >= o.details.start && end <= o.details.end && end > start && end > now, 422);
    requireAccess(
      !(
        await tx.execute(sql`select from campaign where offer_id=${offerId} and state in ('pending','approved')
 and id is distinct from ${current?.id ?? null}::uuid and starts<${end} and ends>${start}`)
      ).rowCount,
      409,
    );
    if ('slot' in d && d.slot && !flags.mall.enabled) await gate('mall', true);
    const state = a.storeId ? 'pending' : 'approved',
      snapshot = JSON.stringify(o.details);
    const result = await tx.execute(
      current
        ? sql`update campaign set starts=${start},ends=${end},note=${note},snapshot=${snapshot}::jsonb,state=${state},revision=revision+1 where id=${current.id} returning id,revision`
        : sql`insert into campaign(mall_id,store_id,offer_id,starts,ends,note,state,snapshot,author) values(${m.id},${o.shop},${offerId},${start},${end},${note},${state},${snapshot}::jsonb,${a.id}) returning id,revision`,
    );
    return changed(result.rows[0], { offerId, state, start, end });
  });
}
