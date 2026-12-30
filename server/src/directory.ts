import { catalogTimeFields, type CatalogTime } from './catalog.ts';
import { createHmac } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { type Tx, bind } from './db.ts';
import { type Actor, requireAccess, once, audit } from './access.ts';

const id = z.uuid();
export const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const name = z.strictObject({ ar: z.string().trim().min(1).max(100), en: z.string().trim().min(1).max(100) });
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
  } = await tx.execute<{ id: string; nodeId: string; floorId: string; name: object; slug: string }>(sql`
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
type LastPosition = {
  node: string | null;
  id: string | null;
  nodeId: string;
  floorId: string;
  name: Label;
  slug: string;
};
function positionQuery(session: string, map: { id: string; revision: number }) {
  // These callers already set the visit scope. Fetch the verified QR fallback
  // alongside the arrival, without rebinding or reading another session.
  return sql`select case when g.arrived_map=${map.id} and g.arrived_revision=${map.revision}
     then g.arrived_node end as node,q.id,n.id as "nodeId",n.floor_id as "floorId",n.name,q.slug
     from guest_session g left join mall_qr q on (q.mall_id,q.id)=(g.mall_id,g.qr_id)
       and q.enabled and q.map_id=${map.id}
     left join map_node n on (n.mall_id,n.map_id,n.id)=(q.mall_id,q.map_id,q.node_id)
       and n.active and n.kind<>'unit'
     where g.id=${session}`;
}
export async function position(
  tx: Tx,
  session: string,
  map: { id: string; revision: number },
  stores: Entry[],
) {
  const {
    rows: [last],
  } = await tx.execute<LastPosition>(positionQuery(session, map));
  return resolvePosition(last, stores);
}
function resolvePosition(last: LastPosition | null, stores: Entry[]) {
  const store = last?.node && stores.find((s) => s.nodeId === last.node && s.shapeId);
  if (store) return { nodeId: last.node!, name: store.name, floorId: store.floorId, arrival: true };
  if (!last?.nodeId) return null;
  const { id, nodeId, floorId, name, slug } = last;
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
// Per app. Never share sessions, positions, catalog flags, unpublished stores
// or route results. Only the repeatable-read guest paths pass this cache.
// Share the first read per generation and evict failed reads immediately.
type MapData = {
  stores?: Promise<Entry[]>;
  search?: Map<string, string>;
  info?: ReturnType<typeof meta>;
  graph?: ReturnType<typeof topology>;
};
export function mapCache() {
  const cache = new Map<string, MapData>();
  return async (tx: Tx) => {
    // Always read through RLS, even on hits. Don't expose the cache key in the DTO.
    const {
      rows: [row],
    } = await tx.execute<{ id: string; revision: number; asset: string; generation: string; mall: string }>(
      sql`select id,revision,asset,mall_id as mall,public_generation as generation
          from map_version where published_at is not null`,
    );
    requireAccess(row, 404);
    const { mall, generation, ...map } = row;
    const key = [mall, map.id, map.revision, generation].join(':');
    const data = cache.get(key) ?? {};
    cache.delete(key);
    cache.set(key, data);
    if (cache.size > 128) cache.delete(cache.keys().next().value!);
    return { map, data };
  };
}
type Cache = ReturnType<typeof mapCache>;
export async function directory(tx: Tx, session: string, input: unknown, secret: string, cache: Cache) {
  const opts = query.parse(input);
  const { cursor, ...filter } = opts;
  const { map, data } = await cache(tx);
  const info = await (data.info ??= meta(tx, map.id).catch((error) => {
    delete data.info;
    throw error;
  }));
  requireAccess(!opts.floorId || info.floors.some((f) => f.id === opts.floorId), 422);
  requireAccess(!opts.categoryId || info.categories.some((c) => c.id === opts.categoryId), 422);
  const all = await (data.stores ??= entries(tx, map.id).catch((error) => {
    delete data.stores;
    throw error;
  }));
  const words = fold(opts.q).split(' ').filter(Boolean);
  if (words.length && !data.search) {
    const categories = new Map(info.categories.map((c) => [c.id, c.name]));
    data.search = new Map(
      all.map((s) => {
        const category = categories.get(s.categoryId ?? '');
        return [s.id, fold([s.name.ar, s.name.en, category?.ar, category?.en].join(' '))];
      }),
    );
  }
  const rows = all.filter((s) => {
    if ((opts.floorId && s.floorId !== opts.floorId) || (opts.categoryId && s.categoryId !== opts.categoryId))
      return false;
    if (!words.length) return true;
    const text = data.search!.get(s.id)!;
    return words.every((w) => text.includes(w));
  });
  const key = (id: string) =>
    createHmac('sha256', secret)
      .update(JSON.stringify([session, map, filter, id]))
      .digest('base64url');
  const start = cursor === undefined ? 0 : rows.findIndex((s) => key(s.id) === cursor) + 1;
  requireAccess(cursor === undefined || start > 0, 409);
  const page = rows.slice(start, start + opts.limit);
  const {
    rows: [{ published: ids, last, ...clock }],
  } = await tx.execute<
    CatalogTime & { published: string[]; last: LastPosition | null }
  >(sql`select ${catalogTimeFields},
    (select row_to_json(loc) from (${positionQuery(session, map)}) loc) as last,
    array(select distinct store_id from visitor_catalog()) as published
    from mall where id=scope_id('mall')`);
  const published = new Set(ids);
  return {
    ...clock,
    revision: String(map.revision),
    ...info,
    directory: page.map((row) => ({ ...row, hasCatalog: published.has(row.id) })),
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
    location: resolvePosition(last, all),
  };
}

type XY = [number, number];
type Edge = { a: string; b: string; length: number; accessible: boolean; reverse?: boolean };
type Node = { id: string; floor: string; kind: string; x: number; y: number };
async function topology(tx: Tx, map: { id: string }) {
  const nodes = (
    await tx.execute<Node>(
      sql`select n.id,n.kind,n.floor_id as floor,n.x,n.y from map_node n
      where n.map_id=${map.id} and n.active and (n.kind<>'unit' or exists(
        select from occupancy o join listing l using(mall_id,store_id)
        join store s on (s.mall_id,s.id)=(l.mall_id,l.store_id)
        where o.mall_id=n.mall_id and o.unit_id=n.unit_id and o.ended_at is null and l.listed and s.active))`,
    )
  ).rows;
  const visible = new Map(nodes.map((x) => [x.id, x]));
  const edges = (
    await tx.execute<Edge>(sql`select a,b,length,accessible from map_edge where map_id=${map.id}`)
  ).rows;
  const adj = new Map([...visible.keys()].map((k) => [k, [] as Edge[]]));
  for (const e of edges) {
    if (!visible.has(e.a) || !visible.has(e.b)) continue;
    adj.get(e.a)!.push(e);
    adj.get(e.b)!.push({ ...e, a: e.b, b: e.a, reverse: true });
  }
  return { visible, adj };
}
export async function distances(
  tx: Tx,
  map: { id: string },
  opts: { from: string; to?: string; mode: 'any' | 'lift' },
  data: MapData = {},
) {
  const { visible, adj } = await (data.graph ??= topology(tx, map).catch((error) => {
    delete data.graph;
    throw error;
  }));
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
export async function route(tx: Tx, input: unknown, cache?: Cache) {
  const opts = z
    .strictObject({
      from: id,
      to: id,
      version: id,
      revision: z.coerce.number().int(),
      mode: z.enum(['any', 'lift']).default('any'),
    })
    .parse(input);
  const { map, data } = cache ? await cache(tx) : { map: await edition(tx), data: undefined };
  requireAccess(map.id === opts.version && opts.revision === map.revision, 409);
  const { dist, prev, nextNode: visible } = await distances(tx, map, opts, data);
  requireAccess(dist.has(opts.to), 404);
  const path: Edge[] = [];
  for (let cur = opts.to; cur !== opts.from;) {
    const e = prev.get(cur)!;
    path.unshift(e);
    cur = e.a;
  }
  // Transfer geometry only for the selected path, in traversal order. Keep
  // the original edge orientation for the composite index lookup.
  const geometry = path.length
    ? (
        await tx.execute<{ points: XY[] }>(sql`
    select e.points from jsonb_to_recordset(${JSON.stringify(
      path.map((e, i) => ({
        i,
        a: e.reverse ? e.b : e.a,
        b: e.reverse ? e.a : e.b,
      })),
    )}::jsonb) as p(i int,a uuid,b uuid)
    join map_edge e on e.map_id=${map.id} and e.a=p.a and e.b=p.b order by p.i`)
      ).rows
    : [];
  requireAccess(geometry.length === path.length, 409);
  const leg = (n: Node) => ({ floorId: n.floor, points: [[n.x, n.y] as XY], transfer: '' });
  const legs = [leg(visible.get(opts.from)!)];
  for (const [i, e] of path.entries()) {
    const next = visible.get(e.b)!;
    const last = legs.at(-1)!;
    if (next.floor === last.floorId) {
      const points = geometry[i].points;
      last.points.push(...(e.reverse ? points.reverse() : points).slice(1));
    } else {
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
  const stores = (await tx.execute(sql`select id,name from store where active order by name,id`)).rows;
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
  z.strictObject({ kind: z.literal('floor'), level: z.number().int().min(-10).max(200), name }),
  z.strictObject({ kind: z.literal('rename'), id, name }),
  z.strictObject({ kind: z.literal('unit'), floorId: id, number: z.number().int().min(1).max(99999) }),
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
  z.strictObject({ kind: z.literal('move'), storeId: id, unitId: id, swapWith: id.optional() }),
]);
export async function editStructure(tx: Tx, a: Actor, key: string, revision: string, body: unknown) {
  manager(a);
  requireAccess(!a.readOnly);
  const input = command.parse(body);
  if (input.kind === 'listing') requireAccess(a.permissions.includes('stores'));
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
    await audit(tx, a.id, mall, 'structure.' + input.kind, target, { revision, input });
    return { id: target, revision: String(map.revision) };
  });
}
