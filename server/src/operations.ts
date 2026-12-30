import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { once, requireAccess, Fault, type Actor } from './access.ts';
import type { Tx } from './db.ts';

const id = z.uuid(),
  ticket = { subject: z.string().trim().min(2).max(120), body: z.string().trim().min(2).max(2000) };
const mark = z.strictObject({
  ids: z
    .array(id)
    .min(1)
    .max(50)
    .refine((v) => new Set(v).size === v.length),
});
const reply = z.strictObject({ id, text: z.string().trim().min(1).max(2000), done: z.boolean() });
const requests = {
  'shop/request': z.strictObject({ ...ticket, kind: z.enum(['support', 'upgrade', 'renewal']) }),
  'admin/askPlatform': z.strictObject({ ...ticket, parent: id.optional() }),
  'admin/reply': reply,
  'shop/followUp': reply,
  'admin/followUp': reply,
  'system/read': mark,
};
export const operations = Object.keys(requests) as (keyof typeof requests)[];
const support = (a: Actor) =>
  a.permissions.some((p) => ['m.billing', 'm.settings', 'settings', 'platform'].includes(p));
const page = { after: id.optional() };
const query = z.strictObject({ ...page, id: id.optional(), status: z.enum(['open', 'done']).optional() });
const ms = z
  .string()
  .regex(/^\d{1,13}$/)
  .transform(Number);
const limit = 25;
function windowOf<T extends { id: string }>(rows: T[]) {
  return { items: rows.slice(0, limit), after: rows.length > limit ? rows[limit - 1].id : null };
}
async function tickets(tx: Tx, input: unknown) {
  const q = query.parse(input);
  requireAccess(!q.id || (!q.after && !q.status), 422);
  const { rows } = await tx.execute<{
    id: string;
  }>(sql`select t.id,t.subject,t.kind,t.source,t.done,t.revision,
 floor(extract(epoch from t.created_at)*1000)::float8 as at,
 floor(extract(epoch from t.updated_at)*1000)::float8 as updated,m.name as mall,s.name as store,
 ${
   q.id
     ? sql`t.body,(select jsonb_agg(jsonb_build_object('origin',r.origin,'text',r.body,'at',floor(extract(epoch from r.at)*1000),'revision',r.revision) order by r.revision)
 from help_reply r where r.ticket_id=t.id) as replies,`
     : sql.empty()
 }
 (select child.id from help_ticket child where child.parent=t.id) as escalation
 from help_ticket t join mall m on m.id=t.mall_id
 left join store s on (s.mall_id,s.id)=(t.mall_id,t.store_id)
 where true ${q.id ? sql`and t.id=${q.id}` : sql.empty()}
 ${q.status ? sql`and t.done=${q.status === 'done'}` : sql.empty()}
 ${q.after ? sql`and (t.updated_at,t.id)<(select updated_at,id from help_ticket where id=${q.after})` : sql.empty()}
 order by t.updated_at desc,t.id desc limit ${limit + 1}`);
  if (q.id) requireAccess(rows.length, 404);
  return windowOf(rows);
}
async function inbox(tx: Tx, input: unknown, recipient: string) {
  const q = z
    .strictObject({ ...page, unread: z.literal('1').optional(), count: z.literal('1').optional() })
    .parse(input);
  const {
    rows: [summary],
  } = await tx.execute(
    sql`select count(*)::int unread from notification where recipient=${recipient} and read_at is null`,
  );
  if (q.count) return summary;
  const { rows } = await tx.execute<{ id: string }>(sql`select id,event,perm,n,read_at is not null as read,
 case when event like 'support.%' then target end as ticket,
 floor(extract(epoch from at)*1000)::float8 as at from notification
 where recipient=${recipient} ${q.unread ? sql`and read_at is null` : sql.empty()}
 ${q.after ? sql`and (at,id)<(select at,id from notification where id=${q.after})` : sql.empty()}
 order by at desc,id desc limit ${limit + 1}`);
  return { ...summary, ...windowOf(rows) };
}
export async function operationView(tx: Tx, a: Actor, view: string, input: unknown) {
  requireAccess(!a.preview);
  if (view === 'inbox') return inbox(tx, input, a.scope);
  if (view === 'support') {
    requireAccess(support(a));
    return tickets(tx, input);
  }
  requireAccess(a.permissions.includes('audit') || a.permissions.includes('platform'));
  const q = z
    .strictObject({
      ...page,
      from: ms.optional(),
      until: ms.optional(),
      action: z
        .string()
        .trim()
        .min(1)
        .max(60)
        .regex(/^[a-zA-Z./_-]+$/)
        .optional(),
    })
    .parse(input);
  requireAccess(q.from === undefined || q.until === undefined || q.from < q.until, 422);
  const { rows } = await tx.execute<{ id: string }>(sql`select e.id,role,action,change,u.name as who,
 left(actor::text,8) as actor,left(target::text,8) as reference,
 floor(extract(epoch from at)*1000)::float8 as at from operation_event e left join "user" u on u.id=e.actor
 where ${a.mallId ? sql`mall_id=${a.mallId}` : sql`mall_id is null`} ${q.action ? sql`and starts_with(action,${q.action})` : sql.empty()}
 ${q.from !== undefined ? sql`and at>=to_timestamp(${q.from}::float8/1000)` : sql.empty()}
 ${q.until !== undefined ? sql`and at<to_timestamp(${q.until}::float8/1000)` : sql.empty()}
 ${q.after ? sql`and (at,e.id)<(select at,id from operation_event where id=${q.after})` : sql.empty()}
 order by at desc,e.id desc limit ${limit + 1}`);
  return windowOf(rows);
}

async function read(tx: Tx, ids: string[]) {
  const list = sql`array(select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)`;
  const { rowCount } = await tx.execute(
    sql`update notification set read_at=coalesce(read_at,clock_timestamp()) where id=any(${list})`,
  );
  requireAccess(rowCount === ids.length, 404);
  return { read: rowCount };
}
export async function operationCommand(
  tx: Tx,
  a: Actor,
  key: string,
  rev: string | null,
  op: keyof typeof requests,
  raw: unknown,
) {
  // When its contract ends a mall is read only, and needs the platform more than before.
  requireAccess(
    !a.preview && (!a.readOnly || ['system/read', 'admin/askPlatform', 'admin/followUp'].includes(op)),
  );
  const data = requests[op].parse(raw);
  if ('ids' in data) return read(tx, data.ids);
  requireAccess(support(a));
  if ('text' in data) {
    requireAccess(rev, 422);
    requireAccess(
      op === 'admin/reply'
        ? a.permissions.includes('settings') || a.role === 'super'
        : op === 'shop/followUp'
          ? !!a.storeId
          : a.permissions.includes('settings'),
    );
    // The policy of the table decides who may see it: technical help its sender, a renewal every owner of the store.
    // Re-authorize the exact ticket even for a previously committed request.
    // A shop may have retained billing access while losing support access or vice versa.
    if (op === 'shop/followUp')
      requireAccess(
        (
          await tx.execute(
            sql`select 1 from help_ticket where id=${data.id} and source='shop' and store_id=${a.storeId}`,
          )
        ).rowCount,
        404,
      );
  } else if ('kind' in data)
    requireAccess(a.storeId && a.permissions.includes(data.kind === 'support' ? 'm.settings' : 'm.billing'));
  else requireAccess(a.permissions.includes('settings'));
  try {
    return await once(tx, a, key, 'operations', [op, rev, data], async () => {
      if ('text' in data) {
        const {
          rows: [r],
        } = await tx.execute<{ version: number }>(
          sql`select ticket_reply(${data.id},${Number(rev)},${data.text},${data.done},${op !== 'admin/reply'}) version`,
        );
        if (r.version < 0) throw new Fault(-r.version);
        return { id: data.id, revision: r.version };
      }
      const parent = 'parent' in data ? data.parent : null;
      if (parent)
        requireAccess(
          (await tx.execute(sql`select from help_ticket where id=${parent} and source<>'mall' and not done`))
            .rowCount,
          404,
        );
      const {
        rows: [created],
      } =
        await tx.execute(sql`insert into help_ticket(mall_id,store_id,sender,source,kind,subject,body,parent)
 values(${a.mallId},${a.storeId},${a.scope},${a.storeId ? 'shop' : 'mall'},${'kind' in data ? data.kind : 'support'},${data.subject},${data.body},${parent ?? null}) returning id,revision`);
      return created;
    });
  } catch (e) {
    const code = (e as { cause?: { code?: string } }).cause?.code;
    if (code === '23505' || code === '23514') throw new Fault(409);
    throw e;
  }
}
export async function guestSupport(tx: Tx, visitor: string, op: string, input: unknown, key?: string) {
  if (op === 'support') return tickets(tx, input);
  if (op === 'inbox') return inbox(tx, input, visitor);
  if (op === 'read') return read(tx, mark.parse(input).ids);
  if (op === 'followUp') {
    const d = reply.omit({ done: true }).extend({ revision: z.int().positive() }).parse(input);
    const {
      rows: [r],
    } = await tx.execute<{ version: number }>(
      sql`select ticket_reply(${d.id},${d.revision},${d.text},false,true) version`,
    );
    if (r.version < 0) throw new Fault(-r.version);
    return { id: d.id, revision: r.version };
  }
  const d = z.strictObject(ticket).parse(input);
  const {
    rows: [prior],
  } = await tx.execute(sql`select id,subject,body from help_ticket where sender=${visitor} and nonce=${key}`);
  if (prior) {
    requireAccess(d.subject === prior.subject && d.body === prior.body, 409);
    return { id: prior.id };
  }
  const {
    rows: [count],
  } = await tx.execute<{ n: number }>(
    sql`select count(*)::int n from help_ticket where sender=${visitor} and created_at>now()-interval '1 hour'`,
  );
  requireAccess(count.n < 5, 429);
  const {
    rows: [created],
  } = await tx.execute(sql`insert into help_ticket(mall_id,sender,source,kind,subject,body,nonce)
 values(scope_id('mall'),${visitor},'visitor','complaint',${d.subject},${d.body},${key}) returning id`);
  return created;
}
