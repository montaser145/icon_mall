import { catalogClock, type MallClock, wake } from './catalog.ts';
import { createHmac } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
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
export async function anchor(tx: Tx, session: string, scan?: { zone: string; key: string; value: string }) {
  await bind(tx, 'visit', session);
  // Validate the published location and record its replay key in the same statement.
  const source = sql`mall_qr q
    join map_version v on (v.mall_id,v.id)=(q.mall_id,q.map_id) and v.published_at is not null
    join map_node n on (n.mall_id,n.map_id,n.id)=(q.mall_id,q.map_id,q.node_id)
    where q.enabled and n.active and n.kind<>'unit'`;
  const fields = sql`q.id,n.id as "nodeId",n.floor_id as "floorId",n.name,q.slug`;
  const {
    rows: [point],
  } = await tx.execute<{
    id: string;
    nodeId: string;
    floorId: string;
    name: object;
    slug: string;
  }>(
    scan
      ? sql`update guest_session g set arrived_node=null,arrived_map=null,arrived_revision=null,
        qr_id=q.id,entry_keys=g.entry_keys||jsonb_build_object(${scan.key}::text,${scan.value}::text)
        from ${source} and g.mall_id=q.mall_id and g.id=${session} and q.slug=${scan.zone}
        returning ${fields}`
      : sql`select ${fields} from ${source} and q.id=(select qr_id from guest_session where id=${session})`,
  );
  if (scan) requireAccess(point, 404);
  return point ?? null;
}

export async function edition(tx: Tx) {
  const {
    rows: [map],
  } = await tx.execute<{ id: string; revision: number; asset: string; generation: string }>(
    sql`select id,revision,asset,public_generation as generation from map_version where published_at is not null`,
  );
  requireAccess(map, 404);
  return map;
}
// Public mall data is the same for every visitor. Share it instead of joining it per request. The caller has already
// read this map edition under row security. The database gives the edition a new, random generation in the same
// transaction as any change to a store, unit, floor or path, so a key never outlives what it describes and never
// belongs to two malls. Catalog hints have no generation and live for five seconds.
const LONG = 600000;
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
export function shared<T>(
  key: string,
  load: () => Promise<T>,
  ends?: (value: T) => number,
  life = 5000,
): Promise<T> {
  const now = Date.now();
  const held = shelf.get(key);
  if (held && held.until > now) return held.value as Promise<T>;
  for (const [k, v] of shelf) if (v.until <= now) shelf.delete(k);
  const value = load();
  const entry = { until: now + life, value };
  shelf.set(key, entry);
  // Oldest first. A few hundred malls at a time are plenty.
  if (shelf.size > 2000) shelf.delete(shelf.keys().next().value!);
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
  return (await tx.execute<Entry>(sql`select * from directory_entries(${map},${admin})`)).rows;
}
export type Marker = {
  manual: boolean;
  node: string | null;
  id: string | null;
  nodeId: string | null;
  floorId: string;
  name: Label;
  slug: string;
};
const markerQuery = (session: string | SQL, map: string | SQL) => sql`select case when g.arrived_map=${map}
     then g.arrived_node end as node,(g.arrived_node is not null and g.arrived_revision is null) as manual,q.id,n.id as "nodeId",n.floor_id as "floorId",n.name,q.slug
     from guest_session g left join mall_qr q on (q.mall_id,q.id)=(g.mall_id,g.qr_id)
       and q.enabled and q.map_id=${map}
     left join map_node n on n.mall_id=g.mall_id and n.map_id=${map}
       and n.id=case when g.arrived_map=${map} and g.arrived_revision is null then g.arrived_node else q.node_id end
       and n.active and n.kind<>'unit'
     where g.id=${session}`;
// Correlate both fields to the verified visit. No position goes into a shared entry.
export const visitMarker = sql`(select row_to_json(marker) from (${markerQuery(sql`v.id`, sql`v.map_id`)}) marker)`;
export async function position(
  tx: Tx,
  session: string,
  map: { id: string; revision: number },
  stores: Entry[],
) {
  const {
    rows: [last],
  } = await tx.execute<Marker>(markerQuery(session, map.id));
  return resolvePosition(last, stores);
}
export function resolvePosition(last: Marker | null, stores: Entry[]) {
  // Any management edit raises the revision. The point stays valid while the same store is still there.
  const store = last?.node && stores.find((s) => s.nodeId === last.node && s.shapeId);
  if (store)
    return {
      nodeId: last.node!,
      name: store.name,
      floorId: store.floorId,
      ...(last.manual ? { manual: true } : { arrival: true }),
    };
  if (!last?.nodeId) return null;
  const { id, nodeId, floorId, name, slug } = last;
  if (last.manual) return { nodeId, floorId, name, manual: true };
  return { id, nodeId, floorId, name, slug };
}
export async function meta(tx: Tx, map: string) {
  const {
    rows: [info],
  } = await tx.execute<{
    floors: { id: string; level: number; name: Label }[];
    categories: { id: string; name: Label }[];
    places: { id: string; kind: string; name: Label; floorId: string; x: number; y: number }[];
  }>(sql`select
    coalesce((select json_agg(f) from (select id,level,name from mall_floor order by level) f),'[]'::json) as floors,
    coalesce((select json_agg(c) from (select id,name from directory_category order by id) c),'[]'::json) as categories,
    coalesce((select json_agg(n) from (select id,kind,name,floor_id as "floorId",x,y
      from map_node where map_id=${map} and active and kind<>'unit' order by floor_id,kind,id) n),'[]'::json) as places`);
  return info;
}
type Edition = Awaited<ReturnType<typeof edition>>;
export const listed = (tx: Tx, map: Edition) =>
  shared('entries:' + map.generation, () => entries(tx, map.id), undefined, LONG);
export const overview = (tx: Tx, map: Edition) =>
  shared('meta:' + map.generation, () => meta(tx, map.id), undefined, LONG);
// What a search compares with, folded once per edition instead of once per visitor and store.
const haystack = (tx: Tx, map: Edition) =>
  shared(
    'search:' + map.generation,
    async () => {
      const categories = new Map((await overview(tx, map)).categories.map((c) => [c.id, c.name]));
      return new Map(
        (await listed(tx, map)).map((s) => {
          const category = categories.get(s.categoryId ?? '');
          return [s.id, fold([s.name.ar, s.name.en, category?.ar, category?.en].join(' '))];
        }),
      );
    },
    undefined,
    LONG,
  );
// Only public fields belong in this bundle. The clock, cursor and location
// are resolved separately for each request, even on a warm directory.
async function publicDirectory(tx: Tx, current: Edition, clock: MallClock) {
  const info = await overview(tx, current);
  const all = await listed(tx, current);
  const text = await haystack(tx, current);
  const { soonest } = await catalogClock(tx, current.generation, clock);
  const published = new Set(
    (await tx.execute(sql`select distinct store_id from shelf_catalog()`)).rows.map((r) => r.store_id),
  );
  const occupancy = all
    .filter((s) => s.shapeId)
    .map(({ id, name, floorId, shapeId, nodeId, unit, accuracy }) => ({
      id,
      name,
      floorId,
      shapeId,
      nodeId,
      unit,
      accuracy,
    }));
  return { info, all, text, published, soonest, occupancy };
}
export async function directory(
  tx: Tx | null,
  session: string,
  input: unknown,
  secret: string,
  clock: MallClock,
  current: Edition,
  marker: Marker | null,
) {
  const name = 'published:' + current.generation;
  const held = shelf.get(name);
  const bundle = tx
    ? await shared(
        name,
        () => publicDirectory(tx, current, clock),
        (v) => v.soonest,
      )
    : held && held.until > Date.now()
      ? ((await held.value) as Awaited<ReturnType<typeof publicDirectory>>)
      : undefined;
  if (!bundle || !marker) return;
  const { info, all, text, published, occupancy } = bundle;
  const opts = query.parse(input);
  const { cursor, ...filter } = opts;
  // The generation is a key of ours. It is not part of the answer.
  const map = { id: current.id, revision: current.revision, asset: current.asset };
  requireAccess(!opts.floorId || info.floors.some((f) => f.id === opts.floorId), 422);
  requireAccess(!opts.categoryId || info.categories.some((c) => c.id === opts.categoryId), 422);
  const words = fold(opts.q).split(' ').filter(Boolean);
  const rows = all.filter((s) => {
    if ((opts.floorId && s.floorId !== opts.floorId) || (opts.categoryId && s.categoryId !== opts.categoryId))
      return false;
    return words.every((w) => text.get(s.id)!.includes(w));
  });
  const key = (id: string) =>
    createHmac('sha256', secret)
      .update(JSON.stringify([session, map, filter, id]))
      .digest('base64url');
  const start = cursor === undefined ? 0 : rows.findIndex((s) => key(s.id) === cursor) + 1;
  requireAccess(cursor === undefined || start > 0, 409);
  const page = rows.slice(start, start + opts.limit);
  const asOf = Number(clock.ms);
  const soonest = Math.min(bundle.soonest, Number(clock.paid ?? Infinity));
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
      occupancy,
    },
    location: resolvePosition(marker, all),
  };
}

type XY = [number, number];
type Edge = { a: string; b: string; length: number; accessible: boolean; flipped?: boolean };
type Node = { id: string; floor: string; kind: string; x: number; y: number };
async function topology(tx: Tx, map: Edition) {
  const {
    rows: [{ nodes, edges }],
  } = await tx.execute<{ nodes: Node[]; edges: Edge[] }>(sql`select
    coalesce((select json_agg(points) from (
      select n.id,n.kind,n.floor_id as floor,n.x,n.y from map_node n
      where n.map_id=${map.id} and n.active and (n.kind<>'unit' or exists(
        select from occupancy o join listing l using(mall_id,store_id)
        join store s on (s.mall_id,s.id)=(l.mall_id,l.store_id)
        where o.mall_id=n.mall_id and o.unit_id=n.unit_id and o.ended_at is null and l.listed and s.active))
    ) points),'[]'::json) as nodes,
    coalesce((select json_agg(links) from (
      select a,b,length,accessible from map_edge where map_id=${map.id}
    ) links),'[]'::json) as edges`);
  const visible = new Map(nodes.map((x) => [x.id, x]));
  const adj = new Map([...visible.keys()].map((k) => [k, [] as Edge[]]));
  for (const e of edges) {
    if (!visible.has(e.a) || !visible.has(e.b)) continue;
    adj.get(e.a)!.push(e);
    adj.get(e.b)!.push({ ...e, a: e.b, b: e.a, flipped: true });
  }
  return { visible, adj };
}
export async function distances(
  tx: Tx,
  map: Edition,
  opts: { from: string; to?: string; mode: 'any' | 'lift' },
) {
  const { visible, adj } = await shared('graph:' + map.generation, () => topology(tx, map), undefined, LONG);
  requireAccess(visible.has(opts.from) && (!opts.to || visible.has(opts.to)), 404);
  const prev = new Map<string, Edge>(),
    dist = new Map([[opts.from, 0]]),
    pending = new Set([opts.from]);
  while (pending.size) {
    const a = [...pending].reduce((u, v) => (dist.get(u)! < dist.get(v)! ? u : v));
    if (a === opts.to) break;
    pending.delete(a);
    for (const edge of adj.get(a)!) {
      if (!edge.accessible && opts.mode !== 'any') continue;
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
const routeQuery = z.strictObject({
  from: id,
  to: id,
  version: id,
  revision: z.coerce.number().int(),
  mode: z.enum(['any', 'lift']).default('any'),
});
function routeKey(map: Edition, opts: z.infer<typeof routeQuery>) {
  requireAccess(map.id === opts.version && opts.revision === map.revision, 409);
  return ['path', map.generation, map.id, map.revision, opts.from, opts.to, opts.mode].join(':');
}
// Only inspect public paths after reading the current generation under the verified visit.
export function cachedRoute(input: unknown, map: Edition) {
  const entry = shelf.get(routeKey(map, routeQuery.parse(input)));
  return entry && entry.until > Date.now() ? entry.value : undefined;
}
export async function route(tx: Tx, input: unknown, current?: Edition) {
  const opts = routeQuery.parse(input);
  const map = current ?? (await edition(tx));
  const key = routeKey(map, opts);
  return shared(
    key,
    async () => {
      const { dist, prev, nextNode: visible } = await distances(tx, map, opts);
      requireAccess(dist.has(opts.to), 404);
      const path: Edge[] = [];
      for (let cur = opts.to; cur !== opts.from;) {
        const e = prev.get(cur)!;
        path.unshift(e);
        cur = e.a;
      }
      // Load drawn lines for the chosen path only, not for every pair of units in the mall. The lateral lookup keeps the
      // database from reading all edges when it guesses that the path is long.
      const keys = path.map((e) => (e.flipped ? { a: e.b, b: e.a } : { a: e.a, b: e.b }));
      const lines = new Map(
        (
          await tx.execute<{ a: string; b: string; points: XY[] }>(
            sql`select k.a,k.b,e.points from jsonb_to_recordset(${JSON.stringify(keys)}::jsonb) k(a uuid,b uuid)
          cross join lateral (select points from map_edge where map_id=${map.id} and a=k.a and b=k.b limit 1) e`,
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
    },
    undefined,
    60000,
  );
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
  const landmarks = (
    await tx.execute(
      sql`select id,kind,name,active,floor_id as "floorId" from map_node where map_id=${map.id} and kind in ('entrance','facility') order by floor_id,id`,
    )
  ).rows;
  return { ...info, map, units, qrs, stores, landmarks, directory: await entries(tx, map.id, true) };
}
const command = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('place'),
    floorId: id,
    anchor: id.optional(),
    type: z.enum(['entrance', 'facility']),
    name,
  }),
  z.strictObject({ kind: z.literal('placeEdit'), id, name, active: z.boolean() }),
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
      case 'place': {
        // Co-locate with a verified waypoint. Do not invent a path through store walls.
        await changed(sql`select id from mall_floor where id=${input.floorId}`);
        if (input.anchor) {
          target = await changed(sql`insert into map_node(mall_id,map_id,floor_id,kind,name,x,y)
          select mall_id,map_id,floor_id,${input.type},${data(input.name)},x,y from map_node
          where id=${input.anchor} and map_id=${map.id} and floor_id=${input.floorId} and kind<>'unit' and active returning id`);
          await tx.execute(sql`insert into map_edge(mall_id,map_id,a,b,length,accessible,points)
          select mall_id,map_id,id,${target},1,true,jsonb_build_array(jsonb_build_array(x,y),jsonb_build_array(x,y)) from map_node
          where id=${input.anchor} and map_id=${map.id}`);
        } else {
          target = await changed(
            sql`insert into map_node(mall_id,map_id,floor_id,kind,name,x,y)
          select ${mall},${map.id},${input.floorId},${input.type},${data(input.name)},0,0
          where not exists(select from map_node where map_id=${map.id} and floor_id=${input.floorId} and active) returning id`,
            409,
          );
        }
        break;
      }
      case 'placeEdit':
        target = await changed(
          sql`update map_node set name=${data(input.name)},active=${input.active} where id=${input.id} and map_id=${map.id} and kind in ('entrance','facility') returning id`,
        );
        if (!input.active)
          await tx.execute(
            sql`update mall_qr set enabled=false where node_id=${target} and map_id=${map.id}`,
          );
        break;
      case 'qr':
        target = await changed(sql`insert into mall_qr(mall_id,map_id,node_id,slug)
 select mall_id,map_id,id,${input.slug} from map_node where id=${input.nodeId} and map_id=${map.id} and active and kind<>'unit' returning id`);
        break;
      case 'toggle':
        target = await changed(
          sql`update mall_qr set enabled=${input.enabled} where id=${input.id} and map_id=${map.id} and (not ${input.enabled} or exists(select from map_node n where n.map_id=mall_qr.map_id and n.id=mall_qr.node_id and n.active)) returning id`,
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
