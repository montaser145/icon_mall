import { createHmac } from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { type Actor, audit, once, requireAccess, Fault } from './access.ts';
import { bind, type Tx } from './db.ts';
import { phone, password } from './identity.ts';
import type { Engine } from './agentProvider.ts';
import { editStructure } from './directory.ts';
import { hours } from './agentSettings.ts';

const id = z.uuid(),
  label = z.string().trim().min(1).max(120),
  rev = z.int().nonnegative();
const create = { name: label, account: label, phone, password };
const command = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('mall'), ...create }),
  z.strictObject({ op: z.literal('store'), ...create, existing: id.optional() }),
  z.strictObject({
    op: z.literal('schedule'),
    hours: hours.nullable(),
    minutes: z.int().min(0).max(10080).nullable(),
    revision: rev,
  }),
  z.strictObject({ op: z.literal('move'), unit: id, note: z.string().trim().max(240), revision: rev }),
  z.strictObject({ op: z.literal('cancel'), revision: rev }),
  z
    .strictObject({
      op: z.literal('decision'),
      storeId: id,
      revision: rev,
      approve: z.boolean(),
      reason: z.string().trim().max(240),
    })
    .refine((x) => x.approve || !!x.reason),
  z.strictObject({ op: z.literal('probe') }),
  z.strictObject({
    op: z.literal('settle'),
    mallId: id,
    id,
    input: z.int().min(0).max(1e8),
    output: z.int().min(0).max(1e8),
    reference: label.min(6),
  }),
]);
const canCreate = (a: Actor) =>
  a.role === 'admin' && a.permissions.includes('stores') && a.permissions.includes('staff');
const canMove = (a: Actor) =>
  a.role === 'admin' && a.permissions.includes('structure') && a.permissions.includes('stores');

export async function management(tx: Tx, a: Actor, query: unknown, provider?: Engine) {
  const { mallId } = z.strictObject({ mallId: id.optional() }).parse(query);
  requireAccess(!a.preview);
  if (a.role === 'super') {
    if (!mallId) return { configured: !!provider, pending: [] };
    await bind(tx, 'mall', mallId);
    const pending = (
      await tx.execute(sql`select id,model,started_at as "started",reserved::float8,input_max as "inputMax",output_max as "outputMax",
    input_rate::float8 as "inputRate",output_rate::float8 as "outputRate",started_at<=now()-interval '15 minutes' as ready
    from agent_attempt where mall_id=${mallId} and completed_at is null order by started_at,id limit 100`)
    ).rows;
    return { pending, configured: !!provider };
  }
  requireAccess(!mallId);
  if (a.storeId) {
    requireAccess(a.permissions.includes('m.store'));
    const row = (
      await tx.execute(sql`select hours,revision,case when closed_until>now() then extract(epoch from closed_until)*1000::float8 end as "closedUntil",status,note,reason,target
    from store_service where mall_id=${a.mallId} and store_id=${a.storeId}`)
    ).rows[0];
    const zone = (await tx.execute(sql`select timezone from mall where id=${a.mallId}`)).rows[0].timezone;
    const { placed } = (await tx.execute(sql`select store_placed() as placed`)).rows[0];
    const units = placed ? (await tx.execute(sql`select * from vacant_units()`)).rows : [];
    return { revision: 0, ...row, zone, placed, units };
  }
  requireAccess(canCreate(a) || canMove(a));
  return {
    stores: canCreate(a) ? (await tx.execute(sql`select * from unowned_stores()`)).rows : [],
    requests: canMove(a)
      ? (
          await tx.execute(sql`select s.store_id as "storeId",t.name,s.note,s.revision,u.number,f.name as floor
 from store_service s join store t on (t.mall_id,t.id)=(s.mall_id,s.store_id)
 join mall_unit u on u.mall_id=s.mall_id and u.id=s.target
 join mall_floor f on f.mall_id=u.mall_id and f.id=u.floor_id where s.mall_id=${a.mallId} and s.status='pending' order by t.name`)
        ).rows
      : [],
  };
}

export async function manage(
  tx: Tx,
  a: Actor,
  key: string,
  value: unknown,
  secret: string,
  provider?: Engine,
) {
  const c = command.parse(value);
  requireAccess(!a.readOnly && !a.preview);
  const platform = a.role === 'super';
  if (c.op === 'probe') {
    requireAccess(platform);
    if (!provider) return { configured: false, models: [] };
    // Metadata only. No generation, guest text, provider errors or tokens returned to the browser.
    const models = await Promise.all(
      provider.models.map(async ({ model }) => {
        try {
          const res = await provider.transport(
            'https://api.openai.com/v1/models/' + encodeURIComponent(model),
            {
              headers: { Authorization: 'Bearer ' + provider.key },
              signal: AbortSignal.timeout(4500),
              redirect: 'error',
            },
          );
          return { model, ok: res.ok && (await res.json()).id === model };
        } catch {
          return { model, ok: false };
        }
      }),
    );
    await audit(tx, a.id, null, 'platform.probe', null, { models });
    return { configured: true, models };
  }
  if (c.op === 'mall' || c.op === 'store') {
    requireAccess(c.op === 'mall' ? platform : canCreate(a));
    const marker = createHmac('sha256', secret)
      .update('setup:' + c.password)
      .digest('hex');
    return once(tx, a, key, 'manage', { ...c, password: marker }, async () => {
      const hash = await hashPassword(c.password);
      const existing = c.op === 'store' ? (c.existing ?? null) : null;
      const created = await tx
        .execute<{ id: string }>(
          sql`select enroll_business(${c.op === 'mall'},${c.name},${c.account},${c.phone},${hash},${existing}) id`,
        )
        .catch((err) => {
          if ((err.cause ?? err).code === '23505') throw new Fault(409);
          throw err;
        });
      const target = created.rows[0].id;
      requireAccess(target, 409);
      await audit(tx, a.id, a.mallId, 'create.' + c.op, target, { existing: !!existing });
      return { id: target };
    });
  }
  if (c.op === 'settle') {
    requireAccess(platform);
    await bind(tx, 'mall', c.mallId);
    return once(tx, a, key, 'manage', c, async () => {
      const ok = await tx.execute(sql`select reconcile_attempt(${c.id},${c.input},${c.output}) ok`);
      requireAccess(ok.rows[0].ok, 409);
      await audit(tx, a.id, c.mallId, 'agent.reconcile', c.id, {
        input: c.input,
        output: c.output,
        reference: c.reference,
      });
      return { id: c.id };
    });
  }
  requireAccess(c.op === 'decision' ? canMove(a) : a.storeId && a.permissions.includes('m.store'));
  const store = c.op === 'decision' ? c.storeId : a.storeId!;
  return once(tx, a, key, 'manage', c, async () => {
    if (c.op !== 'decision')
      await tx.execute(
        sql`insert into store_service(mall_id,store_id) values(${a.mallId},${store}) on conflict do nothing`,
      );
    const [old] = (
      await tx.execute<{ status: string; target: string; revision: number }>(
        sql`select status,target,revision from store_service where mall_id=${a.mallId} and store_id=${store} for update`,
      )
    ).rows;
    requireAccess(old && old.revision === c.revision, 409);
    let update;
    if (c.op === 'schedule') {
      const close =
        c.minutes === null
          ? sql`closed_until`
          : c.minutes === 0
            ? sql`null`
            : sql`now()+${c.minutes}::integer*interval '1 minute'`;
      update = sql`hours=${c.hours ? JSON.stringify(c.hours) : null}::jsonb,closed_until=${close}`;
    } else if (c.op === 'move') {
      requireAccess(old.status !== 'pending', 409);
      // A store without a unit has nothing to move from. Management gives it the first one, with its place in the directory.
      requireAccess((await tx.execute(sql`select store_placed() as ok`)).rows[0].ok, 409);
      requireAccess((await tx.execute(sql`select from vacant_units() where id=${c.unit}`)).rowCount, 409);
      update = sql`target=${c.unit},note=${c.note},status='pending',reason=null`;
    } else {
      requireAccess(old.status === 'pending', 409);
      if (c.op === 'cancel') update = sql`status='cancelled'`;
      else {
        if (c.approve) {
          const [map] = (
            await tx.execute(
              sql`select revision from map_version where published_at is not null and mall_id=${a.mallId}`,
            )
          ).rows;
          requireAccess(map, 409);
          await editStructure(tx, a, 'decision:' + key, String(map.revision), {
            kind: 'move',
            storeId: store,
            unitId: old.target,
          });
        }
        update = sql`status=${c.approve ? 'approved' : 'rejected'},reason=${c.reason}`;
      }
    }
    const changed = await tx.execute(
      sql`update store_service set revision=revision+1,${update} where mall_id=${a.mallId} and store_id=${store} returning revision`,
    );
    requireAccess(changed.rowCount, 409);
    await audit(tx, a.id, a.mallId, 'service.' + c.op, store, {
      revision: c.revision,
      approved: c.op === 'decision' ? c.approve : undefined,
    });
    return { id: store };
  });
}
