import { createHash, createHmac } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit, once, requireAccess, type Actor } from './access.ts';
import type { Tx } from './db.ts';
import { shared, together } from './directory.ts';

const id = z.uuid(),
  kind = z.enum(['product', 'offer', 'profile']);
type Kind = z.infer<typeof kind>;
const label = z.string().trim().min(1).max(100);
const name = z.strictObject({ ar: label, en: label });
// A new photo arrives as data and is stored once. An unchanged photo comes back as its address.
const image = z
  .string()
  .max(100000)
  .regex(
    /^(data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+=*|\/v1\/media\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f]{64})$/,
  )
  .optional();
// Read the real dimensions. A small file can declare a huge picture that freezes a phone.
function validJpeg(b: Buffer) {
  if (b.length < 100 || b.readUInt16BE(0) !== 0xffd8 || b.readUInt16BE(b.length - 2) !== 0xffd9) return false;
  for (let i = 2; i + 9 < b.length;) {
    const marker = b[i + 1];
    if (b[i] !== 0xff || marker === 0xda) return false;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const height = b.readUInt16BE(i + 5),
        width = b.readUInt16BE(i + 7);
      return width > 0 && height > 0 && width <= 1600 && height <= 1600;
    }
    i += 2 + b.readUInt16BE(i + 2);
  }
  return false;
}
async function keepPhoto(tx: Tx, a: Actor, value?: string) {
  if (!value) return undefined;
  const base = `/v1/media/${a.mallId}/${a.storeId}/`;
  if (value.startsWith('data:')) {
    const body = Buffer.from(value.slice(value.indexOf(',') + 1), 'base64');
    requireAccess(validJpeg(body), 422);
    const digest = createHash('sha256').update(body).digest('hex');
    await tx.execute(sql`insert into catalog_image(mall_id,store_id,digest,body)
 values(${a.mallId},${a.storeId},${digest},${body}) on conflict do nothing`);
    return base + digest;
  }
  requireAccess(value.startsWith(base), 422);
  const kept = await tx.execute(
    sql`select 1 where catalog_photo(${a.mallId},${a.storeId},${value.slice(base.length)}) is not null`,
  );
  requireAccess(kept.rowCount, 422);
  return value;
}
const money = z.int().positive().max(999999999);
const product = z.strictObject({
  name,
  image,
  priceMinor: money,
  keywords: z.array(label).max(20).default([]),
  catId: id.optional(),
  serves: z.int().positive().max(1000).optional(),
});
const profile = z.strictObject({
  name,
  image,
  desc: z.string().trim().min(1).max(600),
  phone: z.string().regex(/^\+?[0-9]{7,15}$/),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
});
const offer = z
  .strictObject({
    name,
    image,
    productId: id.optional(),
    type: z.enum(['percent', 'amount', 'price', 'bundle', 'bogo']),
    beforeMinor: money,
    value: money,
    start: z.int().positive().max(8640000000000000),
    end: z.int().positive().max(8640000000000000),
    terms: z.string().trim().max(600),
    qty: z.int().positive().max(1000000),
    perVisitor: z.int().positive(),
  })
  .refine(
    (v) =>
      v.start < v.end &&
      v.qty >= v.perVisitor &&
      (v.type === 'percent' ? v.value < 100 : v.type === 'bogo' ? v.value === 1 : v.value < v.beforeMinor),
  )
  .transform((v) => ({
    ...v,
    priceMinor:
      v.type === 'percent'
        ? Math.round((v.beforeMinor * (100 - v.value)) / 100)
        : v.type === 'amount'
          ? v.beforeMinor - v.value
          : v.type === 'bogo'
            ? v.beforeMinor
            : v.value,
  }))
  .refine((v) => v.priceMinor > 0 && (v.type === 'bogo' || v.priceMinor < v.beforeMinor));
const save = { id: id.optional(), submit: z.boolean() };
const reason = z.string().trim().min(1).max(400);
const item = { id, kind };
const schemas = {
  'shop/product': z.strictObject({ ...save, data: product }),
  'shop/profile': z.strictObject({ ...save, data: profile }),
  'shop/offer': z.strictObject({ ...save, data: offer }),
  'shop/stock': z
    .strictObject({
      id,
      stock: z.enum(['in', 'out']),
      units: z.int().min(0).max(1000000).optional(),
    })
    .refine((v) => v.units === undefined || (v.stock === 'out') === (v.units === 0)),
  'shop/publication': z.strictObject({
    ...item,
    pub: z.enum(['active', 'paused', 'ended', 'archived']),
  }),
  'shop/duplicate': z.strictObject(item),
  'shop/withdraw': z.strictObject(item),
  'admin/review': z.union([
    z.strictObject({ ...item, ok: z.literal(true) }),
    z.strictObject({ ...item, ok: z.literal(false), reason }),
  ]),
  'admin/hold': z.strictObject({ ...item, on: z.boolean(), reason }),
  'admin/suspendSelected': z.strictObject({
    rows: z
      .array(
        z.strictObject({
          ...item,
          revision: z.string().regex(/^[1-9]\d{0,8}$/),
        }),
      )
      .min(1)
      .max(100),
    reason,
  }),
};
type Op = keyof typeof schemas;
export const catalogOps = Object.keys(schemas) as Op[];
const perm = {
  product: 'm.products',
  offer: 'm.offers',
  profile: 'm.store',
} as const;
const canView = (a: Actor) =>
  a.permissions.some((p) => ['m.products', 'm.store', 'm.offers', 'moderation', 'content'].includes(p));
const page = {
  limit: z.coerce.number().int().min(1).max(100).default(30),
  after: z.string().max(100).optional(),
};
const now = sql`floor(extract(epoch from now())*1000)::bigint`;

// A page token cannot be reused with another identity, mall or filter.
function pagination(secret: string, scope: string[], query: { after?: string }) {
  const { after, ...filters } = query;
  const token = (key: string) =>
    key +
    '.' +
    createHmac('sha256', secret)
      .update(JSON.stringify(['catalog', scope, filters, key]))
      .digest('base64url');
  const key = after?.split('.')[0];
  if (after !== undefined) requireAccess(key && id.safeParse(key).success && token(key) === after, 409);
  return { key, token };
}
export type MallClock = { ms: string; paid: string | null; timezone: string };
export async function catalogClock(tx: Tx, mall: string, known?: MallClock) {
  const clock =
    known ??
    (
      await tx.execute<MallClock>(
        sql`select ${now}::text as ms,floor(extract(epoch from saas_end)*1000)::text as paid,timezone from mall where id=scope_id('mall')`,
      )
    ).rows[0];
  // Only decides when open pages look again. What they show is always checked live.
  const next = await shared(
    'boundary:' + mall,
    async () =>
      (await tx.execute(sql`select catalog_next_change()::text as next`)).rows[0].next as string | null,
    (at) => Number(at ?? Infinity),
  );
  const soonest = Math.min(Number(next ?? Infinity), Number(clock.paid ?? Infinity));
  return {
    timezone: clock.timezone as string,
    asOf: Number(clock.ms),
    soonest,
  };
}
export const wake = (soonest: number, asOf: number) =>
  Number.isFinite(soonest) ? Math.max(soonest, asOf + 100) : null;
type Offered = { id: string; kind: string; data: { qty?: number; perVisitor?: number } };
// Shared reads are the same for everyone. Take away what this visitor already used before showing them.
export async function personal<T extends Offered>(tx: Tx, rows: T[]): Promise<T[]> {
  if (!rows.some((row) => row.kind === 'offer')) return rows;
  const taken = new Map(
    (
      await tx.execute<{ id: string; n: number }>(
        sql`select offer_id as id,sum(quantity)::int as n from coupon where cancelled_at is null group by 1`,
      )
    ).rows.map((r) => [r.id, r.n]),
  );
  return rows.flatMap((row) => {
    if (row.kind !== 'offer') return [row];
    const { qty = 0, perVisitor = 0 } = row.data;
    const left = Math.min(qty, perVisitor - (taken.get(row.id) ?? 0));
    return left > 0 ? [{ ...row, data: { ...row.data, perVisitor: left } }] : [];
  });
}
const catalogQuery = z.strictObject({
  ...page,
  storeId: id.optional(),
  itemId: id.optional(),
  kind: kind.optional(),
  q: z.string().trim().max(100).default(''),
});
export async function catalogVisitor(
  tx: Tx,
  query: unknown,
  mall: string,
  visit: string,
  secret: string,
  clock: MallClock,
) {
  const q = catalogQuery.parse(query);
  const cursor = pagination(secret, ['visitor', visit], q);
  const question = JSON.stringify([mall, q.itemId, q.storeId, q.kind, q.q, q.limit, cursor.key]);
  const { rows } = await together('catalog:' + question, () =>
    tx.execute<{
      id: string;
      kind: string;
      data: Offered['data'];
      boundary: string;
    }>(sql`select id,store_id as "storeId",store_name as "storeName",kind,data,revision::text,boundary::text
 from shelf_catalog() where true ${q.itemId ? sql`and id=${q.itemId}` : sql.empty()} ${q.storeId ? sql`and store_id=${q.storeId}` : sql.empty()}
 ${q.kind ? sql`and kind=${q.kind}` : sql.empty()} ${cursor.key ? sql`and id>${cursor.key}` : sql.empty()}
 ${
   q.q
     ? sql`and (select bool_and(strpos(hay,word)>0) from (select catalog_fold(concat_ws(' ',data->'name'->>'ar',data->'name'->>'en',
 (select string_agg(k,' ') from jsonb_array_elements_text(case when jsonb_typeof(data->'keywords')='array' then data->'keywords' else '[]' end) k),
 store_name->>'ar',store_name->>'en')) hay) h, regexp_split_to_table(catalog_fold(${q.q}),'\\s+') word)`
     : sql.empty()
 }
 order by id limit ${q.limit + 1}`),
  );
  const { timezone, asOf, soonest } = await catalogClock(tx, mall, clock);
  const shown = rows.slice(0, q.limit);
  const items = await personal(tx, shown);
  return {
    items,
    timezone,
    asOf,
    nextAt: wake(Math.min(soonest, ...items.map((i) => Number(i.boundary))), asOf),
    after: rows.length > q.limit ? cursor.token(shown.at(-1)!.id) : null,
  };
}
export async function catalogStaff(tx: Tx, a: Actor, query: unknown, secret: string) {
  requireAccess(canView(a));
  const q = z
    .strictObject({
      ...page,
      state: z.enum(['draft', 'pending', 'approved', 'rejected']).optional(),
      kind: kind.optional(),
      storeId: id.optional(),
    })
    .parse(query);
  const cursor = pagination(secret, ['staff', a.session, a.scope], q);
  const { rows } = await tx.execute<{
    id: string;
  }>(sql`select i.id,i.kind,i.revision::text,i.store_id as "storeId",s.name as "storeName",case when i.state='draft' and scope_id('store') is null then i.approved else i.candidate end as candidate,i.approved,i.state,i.stock,i.units,case when i.kind='product' and scope_id('store') is not null then stock_snapshot(i.id,null) end as inventory,i.pub,i.held,
 (select p.approved->'name' from catalog_item p where p.id=i.draft_product_id and p.mall_id=i.mall_id and (scope_id('store') is not null or i.state<>'draft')) as "productName",
 (select p.approved->'name' from catalog_item p where p.id=i.product_id and p.mall_id=i.mall_id) as "approvedProductName",
 coalesce((select p.approved->'priceMinor'<>i.approved->'beforeMinor' from catalog_item p where p.id=i.product_id and p.mall_id=i.mall_id),false) as "priceChanged",
 (select jsonb_agg(h order by h.revision desc) from (select action,reason,revision,floor(extract(epoch from at)*1000) as at from catalog_event e
 where e.mall_id=i.mall_id and e.item_id=i.id order by revision desc limit 20) h) as history
 from catalog_item i join store s on s.mall_id=i.mall_id and s.id=i.store_id
 where i.mall_id=${a.mallId} and (scope_id('store') is not null or i.state<>'draft' or i.approved is not null)
 ${q.storeId ? sql`and i.store_id=${q.storeId}` : sql.empty()}
 ${q.state ? sql`and i.state=${q.state}` : sql.empty()}
 ${q.kind ? sql`and i.kind=${q.kind}` : sql.empty()}
 ${cursor.key ? sql`and i.id>${cursor.key}` : sql.empty()} order by i.id limit ${q.limit + 1}`);
  const {
    rows: [meta],
  } = await tx.execute(sql`select ${now}::text as ms,timezone,
 (select features from catalog_grant where mall_id=${a.mallId} and store_id=${a.storeId} and state='active' and now()>=starts_at and now()<ends_at) as features
 from mall where id=${a.mallId}`);
  const { rows: categories } = await tx.execute(
    sql`select id,name from directory_category where mall_id=${a.mallId} order by id`,
  );
  const profileRow =
    a.storeId && a.permissions.includes('m.store')
      ? (
          await tx.execute(
            sql`select id,state from catalog_item where mall_id=${a.mallId} and store_id=${a.storeId} and kind='profile'`,
          )
        ).rows[0]
      : null;
  const products = a.storeId
    ? (
        await tx.execute(sql`select id,approved->'name' as name,(approved->>'priceMinor')::int as "priceMinor" from catalog_item
 where store_id=${a.storeId} and mall_id=${a.mallId} and kind='product' and approved is not null and pub='active' and not held and stock='in' order by id`)
      ).rows
    : [];
  return {
    items: rows.slice(0, q.limit),
    profile: profileRow ?? null,
    products,
    features: meta.features ?? [],
    categories,
    timezone: meta.timezone,
    asOf: Number(meta.ms),
    after: rows.length > q.limit ? cursor.token(rows[q.limit - 1].id) : null,
  };
}

type Data = z.infer<typeof product> | z.infer<typeof profile> | z.infer<typeof offer>;
type Row = {
  id: string;
  store_id: string;
  kind: Kind;
  revision: string;
  candidate: Data;
  approved: Data | null;
  state: string;
  pub: string;
  stock: string;
  held: boolean;
  submitted_by: string | null;
};
async function eligible(tx: Tx, a: Actor, store: string, k: Kind, d: Data, copy = false) {
  const grant =
    await tx.execute(sql`select 1 from catalog_grant g join store s on s.mall_id=g.mall_id and s.id=g.store_id
 where g.mall_id=${a.mallId} and g.store_id=${store} and g.state='active' and s.active and ${k}=any(g.features) and starts_at<=now() and ends_at>now()`);
  requireAccess(grant.rowCount);
  if ('catId' in d && d.catId)
    requireAccess(
      (await tx.execute(sql`select id from directory_category where mall_id=${a.mallId} and id=${d.catId}`))
        .rowCount,
      422,
    );
  // A copy starts as a draft, usually of an ended offer. Its dates and price are checked when it is saved.
  if (copy || !('end' in d)) return;
  requireAccess((await tx.execute(sql`select 1 where ${now}<${d.end}`)).rowCount, 410);
  if (d.productId)
    requireAccess(
      (
        await tx.execute(sql`select p.id from catalog_item p join catalog_grant g using(mall_id,store_id)
 where p.mall_id=${a.mallId} and p.store_id=${store} and p.id=${d.productId} and p.kind='product'
 and g.state='active' and g.starts_at<=now() and now()<g.ends_at and 'product'=any(g.features) and not p.held and p.pub='active' and p.stock='in'
 and (p.approved->>'priceMinor')::integer=${d.beforeMinor} for share of p`)
      ).rowCount,
      422,
    );
}
// Stock changes all day. It must not cancel a review in progress, nor the other way round.
// Anything that touches the same part of the item is still a conflict.
const stockActions = ['in', 'out'];
const pubActions = ['active', 'paused', 'ended', 'archived'];
const independent: Partial<Record<Op, string[]>> = {
  'admin/review': [...stockActions, ...pubActions, 'hold', 'release'],
  'admin/hold': [...stockActions, ...pubActions],
  'shop/stock': [...pubActions, 'hold', 'release', 'submit', 'draft', 'withdraw', 'approve', 'reject'],
};
async function current(tx: Tx, a: Actor, row: Row, seen: string, op: Op) {
  if (row.revision === seen) return true;
  const ignore = independent[op];
  if (!ignore || Number(seen) > Number(row.revision)) return false;
  const { rowCount } =
    await tx.execute(sql`select 1 from catalog_event where mall_id=${a.mallId} and item_id=${row.id}
 and revision>${seen}::int and not action=any(array(select jsonb_array_elements_text(${JSON.stringify(ignore)}::jsonb))) limit 1`);
  return !rowCount;
}
async function event(tx: Tx, a: Actor, row: { id: string; revision: string }, action: string, why?: string) {
  await tx.execute(sql`insert into catalog_event(mall_id,store_id,item_id,kind,revision,actor,action,reason,snapshot)
 select mall_id,store_id,id,kind,revision,${a.id},${action},${why ?? null},jsonb_build_object('data',candidate,'stock',stock,'units',units,'held',held,'pub',pub,'state',state)
 from catalog_item where mall_id=${a.mallId} and id=${row.id}`);
  await audit(tx, a.id, a.mallId, 'catalog.' + action, row.id, {
    revision: row.revision,
  });
  return row;
}
export async function catalogCommand(
  tx: Tx,
  a: Actor,
  key: string,
  revision: string | null,
  op: Op,
  input: unknown,
) {
  requireAccess(!a.readOnly && !a.preview && a.mallId);
  const body = schemas[op].parse(input);
  const k = 'kind' in body ? body.kind : op === 'shop/stock' ? 'product' : (op.slice(5) as Kind);
  if (op.startsWith('admin/'))
    requireAccess(!a.storeId && a.permissions.includes(op === 'admin/review' ? 'moderation' : 'content'));
  else requireAccess(a.storeId && a.permissions.includes(perm[k]));
  if ('rows' in body) {
    requireAccess(!revision && new Set(body.rows.map((r) => r.id)).size === body.rows.length, 422);
    return once(tx, a, key, 'catalog', [op, body], async () => {
      const results = [];
      for (const r of [...body.rows].sort((x, y) => x.id.localeCompare(y.id))) {
        const {
          rows: [row],
        } = await tx.execute<{
          id: string;
          revision: string;
        }>(sql`update catalog_item set held=true,revision=revision+1,updated_at=clock_timestamp()
 where mall_id=${a.mallId} and id=${r.id} and kind=${r.kind} and revision=${r.revision} and not held returning id,revision::text`);
        requireAccess(row, 409);
        results.push(await event(tx, a, row, 'hold', body.reason));
      }
      return { results };
    });
  }
  requireAccess(!!body.id === !!revision, 422);
  return once(tx, a, key, 'catalog', [op, revision, body], async () => {
    let old: Row | undefined;
    if (body.id) {
      const res =
        await tx.execute<Row>(sql`select id,store_id,kind,revision::text,candidate,approved,pub,state,stock,held,submitted_by
 from catalog_item where mall_id=${a.mallId} and id=${body.id} and kind=${k} for update`);
      old = res.rows[0];
      requireAccess(old, 404);
      requireAccess(await current(tx, a, old, revision!, op), 409);
    }
    if ('data' in body || op === 'shop/duplicate') {
      requireAccess(!old || op === 'shop/duplicate' || old.state !== 'pending', 409);
      requireAccess(op !== 'shop/duplicate' || k !== 'profile', 422);
      const data = 'data' in body ? { ...body.data } : old!.candidate;
      const submit = 'submit' in body && body.submit;
      await eligible(tx, a, a.storeId!, k, data, op === 'shop/duplicate');
      if ('data' in body) data.image = await keepPhoto(tx, a, data.image);
      const state = submit ? 'pending' : 'draft';
      const payload = JSON.stringify(data);
      const {
        rows: [row],
      } = await tx.execute<{ id: string; revision: string }>(
        old && op !== 'shop/duplicate'
          ? sql`update catalog_item set candidate=${payload}::jsonb,state=${state},submitted_by=${a.id},revision=revision+1,updated_at=clock_timestamp()
 where mall_id=${a.mallId} and id=${old.id} returning id,revision::text`
          : sql`insert into catalog_item(mall_id,store_id,kind,candidate,state,submitted_by)
 values(${a.mallId},${a.storeId},${k},${payload}::jsonb,${state},${a.id}) on conflict do nothing returning id,revision::text`,
      );
      requireAccess(row, 409);
      return event(tx, a, row, submit ? 'submit' : op === 'shop/duplicate' ? 'duplicate' : 'draft');
    }
    requireAccess(old, 404);
    let change, action: string;
    if ('ok' in body) {
      requireAccess(old.state === 'pending' && old.submitted_by !== a.id, 409);
      if (body.ok) await eligible(tx, a, old.store_id, k, old.candidate);
      action = body.ok ? 'approve' : 'reject';
      change = body.ok ? sql`state='approved',approved=candidate` : sql`state='rejected'`;
    } else if ('on' in body) {
      requireAccess(old.held !== body.on, 409);
      action = body.on ? 'hold' : 'release';
      change = sql`held=${body.on}`;
    } else if ('stock' in body) {
      // The product lock above serializes quantity edits with coupon claims and redemptions.
      const [{ held }] = (
        await tx.execute<{ held: number }>(sql`select (stock_snapshot(${old.id},null)->>'held')::int as held`)
      ).rows;
      // Fewer pieces than were promised is a mistake. Stopping the sale is always allowed: issued coupons stay valid.
      requireAccess(body.stock === 'out' || body.units === undefined || body.units >= held, 409);
      action = body.stock;
      change = sql`stock=${body.stock},units=${body.units ?? (body.stock === 'out' ? 0 : null)}`;
    } else if ('pub' in body) {
      requireAccess(old.approved, 409);
      if (body.pub === 'active') {
        requireAccess(!old.held, 409);
        await eligible(tx, a, old.store_id, k, old.approved);
      }
      action = schemas['shop/publication'].shape.pub.parse(body.pub);
      change = sql`pub=${body.pub}`;
    } else {
      requireAccess(op === 'shop/withdraw' && old.state === 'pending', 409);
      action = 'withdraw';
      change = sql`state='draft'`;
    }
    const {
      rows: [row],
    } = await tx.execute<{
      id: string;
      revision: string;
    }>(sql`update catalog_item set ${change},revision=revision+1,updated_at=clock_timestamp()
 where mall_id=${a.mallId} and id=${old.id} returning id,revision::text`);
    return event(tx, a, row, action, 'reason' in body ? reason.parse(body.reason) : undefined);
  });
}
