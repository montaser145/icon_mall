import { catalogClock, wake } from './catalog.ts';
import { createHmac } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { type Tx, bind } from './db.ts';
import { type Actor, requireAccess, once, audit } from './access.ts';

const id = z.uuid();
export const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const name = z.strictObject({
  ar: z.string().trim().min(1).max(100),
  en: z.string().trim().min(1).max(100),
});
const query = z.strictObject({
  q: z.string().trim().max(100).default(''),
  floorId: id.optional(),
  categoryId: id.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: z.string().max(128).optional(),
});
const fold = (v: string) =>
  v
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\p{M}ـ]/gu, '')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
export async function anchor(tx: Tx, session: string, zone?: string) {
  await bind(tx, 'visit', session);
  const {
    rows: [point],
  } = await tx.execute<{
    id: string;
    nodeId: string;
    floorId: string;
    name: object;
    slug: string;
  }>(sql`
  select q.id,n.id as "nodeId",n.floor_id as "floorId",n.name,q.slug from mall_qr q
  join map_version v on (v.mall_id,v.id)=(q.mall_id,q.map_id) and v.published_at is not null
  join map_node n on (n.mall_id,n.map_id,n.id)=(q.mall_id,q.map_id,q.node_id)
  where q.enabled and n.active and n.kind<>'unit' and ${zone === undefined ? sql`q.id=(select qr_id from guest_session where id=${session})` : sql`q.slug=${zone}`}`);
  if (zone !== undefined) {
    requireAccess(point, 404);
    await tx.execute(
      sql`update guest_session set arrived_node=null,arrived_map=null,arrived_revision=null,qr_id=${point.id} where id=${session}`,
    );
  }
  return point ?? null;
}

export async function edition(tx: Tx) {
  const {
    rows: [map],
  } = await tx.execute<{ id: string; revision: number; asset: string }>(
    sql`select id,revision,asset from map_version where published_at is not null`,
  );
  requireAccess(map, 404);
  return map;
}
// Public mall data is the same for every visitor. Share it for a few seconds instead of joining it per request.
// The caller has already read this map edition under row security. Every management edit raises the revision,
// so it shows at once. Only an operator suspending a store waits for the short expiry.
const shelf = new Map<string, { until: number; value: Promise<unknown> }>();
// Subscriptions decide which stores have a catalog link. Call once such a change is committed.
export function forgetPublished() {
  for (const k of shelf.keys()) if (/^(published|boundary):/.test(k)) shelf.delete(k);
}
// Visitors asking the same question at the same moment get one query. Nothing is kept once it is answered,
// so a hold or a sold-out product is never delayed.
const flying = new Map<string, Promise<unknown>>();
export function together<T>(key: string, load: () => Promise<T>): Promise<T> {
  const held = flying.get(key);
  if (held) return held as Promise<T>;
  const value = load().finally(() => flying.delete(key));
  flying.set(key, value);
  return value;
}
export function shared<T>(key: string, load: () => Promise<T>, ends?: (value: T) => number): Promise<T> {
  const now = Date.now();
  const held = shelf.get(key);
  if (held && held.until > now) return held.value as Promise<T>;
  for (const [k, v] of shelf) if (v.until <= now) shelf.delete(k);
  const value = load();
  const entry = { until: now + 5000, value };
  shelf.set(key, entry);
  value.then(
    (v) => ends && (entry.until = Math.min(entry.until, ends(v))),
    () => shelf.get(key) === entry && shelf.delete(key),
  );
  return value;
}
type Label = { ar: string; en: string };
type Entry = {
  id: string;
  name: Label;
  way: Label;
  categoryId: string | null;
  floorId: string;
  floorName: Label;
  unit: number;
  unitId: string;
  shapeId: string | null;
  accuracy: string | null;
  nodeId: string | null;
  listed: boolean;
};
export async function entries(tx: Tx, map: string, admin = false) {
  return (
    await tx.execute<Entry>(sql`select l.store_id as id,l.name,l.way,f.name as "floorName",l.category_id as "categoryId",u.floor_id as "floorId",u.number as unit,
 u.id as "unitId",s.shape_id as "shapeId",s.accuracy,n.id as "nodeId",l.listed
 from listing l join store t on (t.mall_id,t.id)=(l.mall_id,l.store_id) and (t.active or ${admin})
 join occupancy o on (o.mall_id,o.store_id)=(l.mall_id,l.store_id)
 join mall_unit u on (u.mall_id,u.id)=(o.mall_id,o.unit_id)
 join mall_floor f on (f.mall_id,f.id)=(u.mall_id,u.floor_id)
 left join unit_shape s on (s.mall_id,s.map_id,s.unit_id)=(u.mall_id,${map},u.id)
 left join map_node n on (n.mall_id,n.map_id,n.unit_id)=(u.mall_id,${map},u.id) and n.active
 where o.ended_at is null and (l.listed or ${admin})
 order by f.level,u.number,l.store_id`)
  ).rows;
}
export async function position(
  tx: Tx,
  session: string,
  map: { id: string; revision: number },
  stores: Entry[],
) {
  const {
    rows: [last],
  } = await tx.execute<{ node: string }>(sql`select arrived_node as node from guest_session
 where id=${session} and arrived_map=${map.id} and arrived_node is not null`);
  // Any management edit raises the revision. The point stays valid while the same store is still there.
  const store = last && stores.find((s) => s.nodeId === last.node && s.shapeId);
  return store
    ? { nodeId: last.node, name: store.name, floorId: store.floorId, arrival: true }
    : anchor(tx, session);
}
export async function meta(tx: Tx, map: string) {
  const floors = (await tx.execute(sql`select id,level,name from mall_floor order by level`)).rows;
  const categories = (
    await tx.execute<{ id: string; name: Label }>(sql`select id,name from directory_category order by id`)
  ).rows;
  const places = (
    await tx.execute(
      sql`select id,kind,name,floor_id as "floorId",x,y from map_node where map_id=${map} and active and kind<>'unit' order by floor_id,kind,id`,
    )
  ).rows;
  return { floors, categories, places };
}
export const listed = (tx: Tx, map: { id: string; revision: number }) =>
  shared(`entries:${map.id}:${map.revision}`, () => entries(tx, map.id));
export const overview = (tx: Tx, map: { id: string; revision: number }) =>
  shared(`meta:${map.id}:${map.revision}`, () => meta(tx, map.id));
export async function directory(tx: Tx, session: string, input: unknown, secret: string) {
  const opts = query.parse(input);
  const { cursor, ...filter } = opts;
  const map = await edition(tx);
  const edited = map.id + ':' + map.revision;
  const info = await shared('meta:' + edited, () => meta(tx, map.id));
  requireAccess(!opts.floorId || info.floors.some((f) => f.id === opts.floorId), 422);
  requireAccess(!opts.categoryId || info.categories.some((c) => c.id === opts.categoryId), 422);
  const all = await shared('entries:' + edited, () => entries(tx, map.id));
  const words = fold(opts.q).split(' ').filter(Boolean);
  const rows = all.filter((s) => {
    if ((opts.floorId && s.floorId !== opts.floorId) || (opts.categoryId && s.categoryId !== opts.categoryId))
      return false;
    const category = info.categories.find((c) => c.id === s.categoryId);
    const text = fold([s.name.ar, s.name.en, category?.name.ar, category?.name.en].join(' '));
    return words.every((w) => text.includes(w));
  });
  const key = (id: string) =>
    createHmac('sha256', secret)
      .update(JSON.stringify([session, map, filter, id]))
      .digest('base64url');
  const start = cursor === undefined ? 0 : rows.findIndex((s) => key(s.id) === cursor) + 1;
  requireAccess(cursor === undefined || start > 0, 409);
  const page = rows.slice(start, start + opts.limit);
  const { asOf, soonest } = await catalogClock(tx, map.id);
  // A hint for a link only. The catalog itself is always read live.
  const published = await shared(
    'published:' + map.id,
    async () =>
      new Set(
        (await tx.execute(sql`select distinct store_id from visitor_catalog()`)).rows.map((r) => r.store_id),
      ),
    () => soonest,
  );
  return {
    asOf,
    nextAt: wake(soonest, asOf),
    revision: String(map.revision),
    ...info,
    directory: page.map((row) => ({
      ...row,
      hasCatalog: published.has(row.id),
    })),
    total: rows.length,
    nextCursor: start + page.length < rows.length ? key(page.at(-1)!.id) : undefined,
    map: {
      ...map,
      occupancy: all
        .filter((s) => s.shapeId)
        .map(({ id, name, floorId, shapeId, nodeId, unit, accuracy }) => ({
          id,
          name,
          floorId,
          shapeId,
          nodeId,
          unit,
          accuracy,
        })),
    },
    location: await position(tx, session, map, all),
  };
}

type XY = [number, number];
type Edge = { a: string; b: string; length: number; flipped?: boolean };
type Node = { id: string; floor: string; kind: string; x: number; y: number };
export async function distances(
  tx: Tx,
  map: { id: string; revision: number },
  opts: { from: string; to?: string; mode: 'any' | 'lift' },
) {
  const nodes = (
    await tx.execute<Node>(
      sql`select id,kind,floor_id as floor,x,y from map_node where map_id=${map.id} and active`,
    )
  ).rows;
  const active = new Set(
    (await shared(`entries:${map.id}:${map.revision}`, () => entries(tx, map.id))).map((x) => x.nodeId),
  );
  const visible = new Map(nodes.filter((x) => x.kind !== 'unit' || active.has(x.id)).map((x) => [x.id, x]));
  requireAccess(visible.has(opts.from) && (!opts.to || visible.has(opts.to)), 404);
  const edges = await shared(
    `edges:${map.id}:${opts.mode}`,
    async () =>
      (
        await tx.execute<Edge>(
          sql`select a,b,length from map_edge where map_id=${map.id} and (accessible or ${opts.mode === 'any'})`,
        )
      ).rows,
  );
  const adj = new Map([...visible.keys()].map((k) => [k, [] as Edge[]]));
  for (const e of edges) {
    if (!visible.has(e.a) || !visible.has(e.b)) continue;
    adj.get(e.a)!.push(e);
    adj.get(e.b)!.push({ ...e, a: e.b, b: e.a, flipped: true });
  }
  const prev = new Map<string, Edge>(),
    dist = new Map([[opts.from, 0]]),
    pending = new Set([opts.from]);
  while (pending.size) {
    const a = [...pending].reduce((u, v) => (dist.get(u)! < dist.get(v)! ? u : v));
    if (a === opts.to) break;
    pending.delete(a);
    for (const edge of adj.get(a)!) {
      const cost = dist.get(a)! + edge.length;
      if (cost < (dist.get(edge.b) ?? Infinity)) {
        prev.set(edge.b, edge);
        dist.set(edge.b, cost);
        pending.add(edge.b);
      }
    }
  }
  return { dist, prev, nextNode: visible };
}
export async function route(tx: Tx, input: unknown) {
  const opts = z
    .strictObject({
      from: id,
      to: id,
      version: id,
      revision: z.coerce.number().int(),
      mode: z.enum(['any', 'lift']).default('any'),
    })
    .parse(input);
  const map = await edition(tx);
  requireAccess(map.id === opts.version && opts.revision === map.revision, 409);
  const { dist, prev, nextNode: visible } = await distances(tx, map, opts);
  requireAccess(dist.has(opts.to), 404);
  const path: Edge[] = [];
  for (let cur = opts.to; cur !== opts.from;) {
    const e = prev.get(cur)!;
    path.unshift(e);
    cur = e.a;
  }
  // Load drawn lines for the chosen path only, not for every pair of units in the mall.
  const keys = path.map((e) => (e.flipped ? { a: e.b, b: e.a } : { a: e.a, b: e.b }));
  const lines = new Map(
    (
      await tx.execute<{ a: string; b: string; points: XY[] }>(
        sql`select e.a,e.b,e.points from map_edge e join jsonb_to_recordset(${JSON.stringify(keys)}::jsonb) k(a uuid,b uuid)
          on (k.a,k.b)=(e.a,e.b) where e.map_id=${map.id}`,
      )
    ).rows.map((x) => [x.a + x.b, x.points]),
  );
  const drawn = (e: Edge) => (e.flipped ? [...lines.get(e.b + e.a)!].reverse() : lines.get(e.a + e.b)!);
  const leg = (n: Node) => ({
    floorId: n.floor,
    points: [[n.x, n.y] as XY],
    transfer: '',
  });
  const legs = [leg(visible.get(opts.from)!)];
  for (const e of path) {
    const next = visible.get(e.b)!;
    const last = legs.at(-1)!;
    if (next.floor === last.floorId) last.points.push(...drawn(e).slice(1));
    else {
      last.transfer = next.kind;
      legs.push(leg(next));
    }
  }
  return { legs, version: map.id, revision: map.revision };
}

function manager(a: Actor) {
  requireAccess(a.mallId && !a.preview && !a.storeId && a.permissions.includes('structure'));
}
export async function structure(tx: Tx, a: Actor) {
  manager(a);
  const map = await edition(tx);
  const info = await meta(tx, map.id);
  const units = (
    await tx.execute(sql`select u.id,u.number,u.floor_id as "floorId",s.shape_id as "shapeId",o.store_id as "storeId"
 from mall_unit u left join unit_shape s on (s.mall_id,s.map_id,s.unit_id)=(u.mall_id,${map.id},u.id)
 left join occupancy o on (o.mall_id,o.unit_id)=(u.mall_id,u.id) and o.ended_at is null order by u.number`)
  ).rows;
  const qrs = (
    await tx.execute(
      sql`select id,slug,enabled,node_id as "nodeId" from mall_qr where map_id=${map.id} order by slug`,
    )
  ).rows;
  const stores = (
    await tx.execute(
      sql`select id,name,active from store s where active or exists(select from occupancy o where o.store_id=s.id and o.ended_at is null) order by name,id`,
    )
  ).rows;
  return {
    ...info,
    map,
    units,
    qrs,
    stores,
    directory: await entries(tx, map.id, true),
  };
}
const command = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('qr'), nodeId: id, slug }),
  z.strictObject({ kind: z.literal('toggle'), id, enabled: z.boolean() }),
  z.strictObject({
    kind: z.literal('floor'),
    level: z.number().int().min(-10).max(200),
    name,
  }),
  z.strictObject({ kind: z.literal('rename'), id, name }),
  z.strictObject({
    kind: z.literal('unit'),
    floorId: id,
    number: z.number().int().min(1).max(99999),
  }),
  z.strictObject({ kind: z.literal('category'), name }),
  z.strictObject({
    kind: z.literal('listing'),
    storeId: id,
    unitId: id,
    name,
    categoryId: id,
    listed: z.boolean(),
    way: z.strictObject({ ar: z.string().max(200), en: z.string().max(200) }),
  }),
  z.strictObject({ kind: z.literal('vacate'), storeId: id }),
  z.strictObject({
    kind: z.literal('move'),
    storeId: id,
    unitId: id,
    swapWith: id.optional(),
  }),
]);
export async function editStructure(tx: Tx, a: Actor, key: string, revision: string, body: unknown) {
  manager(a);
  requireAccess(!a.readOnly);
  const input = command.parse(body);
  if (input.kind === 'listing' || input.kind === 'vacate') requireAccess(a.permissions.includes('stores'));
  if (input.kind === 'category') requireAccess(a.permissions.includes('categories'));
  const mall = a.mallId;
  return once(tx, a, key, 'structure', [revision, input], async () => {
    const {
      rows: [map],
    } = await tx.execute(
      sql`update map_version set revision=revision+1 where published_at is not null and revision::text=${revision} returning id,revision`,
    );
    requireAccess(map, 409);
    const data = (v: Label) => sql`${JSON.stringify(v)}::jsonb`;
    let target: string;
    const changed = async (q: ReturnType<typeof sql>, status = 404) => {
      const {
        rows: [row],
      } = await tx.execute<{ id: string }>(q);
      requireAccess(row, status);
      return row.id;
    };
    switch (input.kind) {
      case 'qr':
        target = await changed(sql`insert into mall_qr(mall_id,map_id,node_id,slug)
 select mall_id,map_id,id,${input.slug} from map_node where id=${input.nodeId} and map_id=${map.id} and active and kind<>'unit' returning id`);
        break;
      case 'toggle':
        target = await changed(
          sql`update mall_qr set enabled=${input.enabled} where id=${input.id} and map_id=${map.id} returning id`,
        );
        break;
      case 'floor':
        target = await changed(
          sql`insert into mall_floor(mall_id,level,name) values(${mall},${input.level},${data(input.name)}) returning id`,
        );
        break;
      case 'rename':
        target = await changed(
          sql`update mall_floor set name=${data(input.name)} where id=${input.id} returning id`,
        );
        break;
      case 'unit':
        target = await changed(
          sql`insert into mall_unit(mall_id,floor_id,number) select mall_id,id,${input.number} from mall_floor where id=${input.floorId} returning id`,
        );
        break;
      case 'category':
        target = await changed(
          sql`insert into directory_category(mall_id,name) values(${mall},${data(input.name)}) returning id`,
        );
        break;
      // A store left. Free its unit for the next tenant and keep the history.
      case 'vacate':
        target = await changed(
          sql`update occupancy set ended_at=clock_timestamp() where store_id=${input.storeId} and ended_at is null returning store_id as id`,
        );
        await tx.execute(
          sql`update listing set listed=false,way='{"ar":"","en":""}' where store_id=${target}`,
        );
        break;
      case 'listing':
      case 'move': {
        target = input.storeId;
        const unit = await changed(sql`select id from mall_unit where id=${input.unitId}`);
        const {
          rows: [old],
        } = await tx.execute(
          sql`select unit_id from occupancy where store_id=${target} and ended_at is null`,
        );
        const {
          rows: [other],
        } = await tx.execute(
          sql`select store_id from occupancy where unit_id=${unit} and ended_at is null and store_id<>${target}`,
        );
        if (input.kind === 'listing') {
          requireAccess(!other && (!old || old.unit_id === unit), 409);
          await changed(sql`insert into listing(mall_id,store_id,name,way,category_id,listed)
     select t.mall_id,t.id,${data(input.name)},${data(input.way)},c.id,${input.listed}
     from store t join directory_category c on c.mall_id=t.mall_id where t.id=${target} and t.active and c.id=${input.categoryId}
     on conflict(mall_id,store_id) do update set name=excluded.name,way=excluded.way,category_id=excluded.category_id,listed=excluded.listed returning store_id as id`);
        } else {
          requireAccess(old, 404);
          requireAccess(other?.store_id === input.swapWith && old.unit_id !== unit, 409);
          await tx.execute(
            sql`update occupancy set ended_at=clock_timestamp() where (store_id=${target} or unit_id=${unit}) and ended_at is null`,
          );
          if (other)
            await tx.execute(
              sql`insert into occupancy(mall_id,store_id,unit_id) values(${mall},${other.store_id},${old.unit_id})`,
            );
          // Directions written for the previous unit must not follow a relocated shop.
          await tx.execute(
            sql`update listing set way='{"ar":"","en":""}' where store_id=${target} or store_id=${other?.store_id ?? null}`,
          );
        }
        if (!old || input.kind === 'move')
          await tx.execute(
            sql`insert into occupancy(mall_id,store_id,unit_id) values(${mall},${target},${unit})`,
          );
        break;
      }
    }
    await audit(tx, a.id, mall, 'structure.' + input.kind, target, {
      revision,
      input,
    });
    return { id: target, revision: String(map.revision) };
  });
}
