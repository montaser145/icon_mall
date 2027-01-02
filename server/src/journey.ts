import { createHash, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from './db.ts';
import { requireAccess } from './access.ts';
import { thread, type Visit } from './agentMemory.ts';
import { open, type Item } from './agentTools.ts';
import { policy } from './agentSettings.ts';
import { catalogClock, personal, wake, type MallClock } from './catalog.ts';
import { resolvePosition, visitMarker, type Marker, listed, route, together } from './directory.ts';

const id = z.uuid(),
  money = z.int().min(0).max(999999999);
const pick = z.discriminatedUnion('source', [
  z.strictObject({ source: z.literal('directory'), storeId: id }),
  z.strictObject({ source: z.literal('catalog'), storeId: id, itemId: id }),
  z.strictObject({
    source: z.literal('assistant'),
    storeId: id,
    itemId: id,
    conversation: id,
    revision: z.int().nonnegative(),
  }),
]);
const edit = { revision: id, stopId: id };
const command = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('prepare'),
    revision: id.nullable(),
    add: z.array(pick).max(3),
    budget: money.nullable(),
  }),
  z.strictObject({ op: z.literal('confirm'), proof: id }),
  z.strictObject({ op: z.literal('arrive'), ...edit }),
  z.strictObject({ op: z.literal('skip'), ...edit }),
  z.strictObject({ op: z.literal('undo'), ...edit }),
  z.strictObject({ op: z.literal('remove'), ...edit }),
  z.strictObject({ op: z.literal('spend'), ...edit, paidMinor: money }),
  z.strictObject({ op: z.literal('finish'), revision: id }),
  z.strictObject({ op: z.literal('reorder'), revision: id, stopIds: z.array(id).min(1).max(3) }),
]);
export const directions = z.strictObject({
  stopId: id,
  revision: id,
  from: id,
  version: id,
  mapRevision: z.coerce.number().int(),
  mode: z.enum(['lift', 'any']),
});
type Label = { ar: string; en: string };
type Quote = {
  name: Label;
  title: Label | null;
  priceMinor: number | null;
  quantity: number;
  unit: number;
  floorId: string;
  floorName: Label;
  way: Label;
  nodeId: string | null;
  kind: 'product' | 'offer' | null;
  validUntil: number | null;
};
// What the visitor agreed to: the thing, its price and its place. A renewed subscription or a reworded
// direction is not a change to review.
const agreed = (a: Quote | null, b: Quote) =>
  !!a &&
  (['priceMinor', 'quantity', 'kind', 'unit', 'floorId', 'nodeId'] as const).every((k) => a[k] === b[k]) &&
  a.name.ar === b.name.ar &&
  a.title?.ar === b.title?.ar;
type Target = {
  source: 'assistant' | 'catalog' | 'directory';
  storeId: string;
  itemId: string | null;
  people: number | null;
};
type Stop = Target & {
  id: string;
  quote: Quote;
  state: 'todo' | 'skipped' | 'done';
  paidMinor: number | null;
};
type Plan = { revision: string | null; budget: number | null; stops: Stop[] };
type Prepare = Extract<z.infer<typeof command>, { op: 'prepare' }>;

async function current(tx: Tx) {
  const {
    rows: [plan],
  } = await tx.execute<Plan>(sql`select j.revision,j.budget::float8,
    coalesce((select jsonb_agg(to_jsonb(t)-'position' order by t.position) from (
      select s.position,s.id,s.store_id as "storeId",s.item_id as "itemId",s.source,s.people,
        s.quote,s.state,s.paid::float8 as "paidMinor"
      from journey_stop s where s.mall_id=j.mall_id and s.visitor_id=j.visitor_id
    ) t),'[]'::jsonb) as stops from journey j where j.expires_at>now()`);
  return plan ?? { revision: null, budget: null, stops: [] };
}

// Reads only need the sources referenced by this plan. Commands may add
// stops or confirm a previously prepared proposal, so check every source.
async function live(tx: Tx, v: Visit, existing?: Stop[]) {
  const assistant = !existing || existing.some((s) => s.source === 'assistant');
  const shop = !existing || existing.some((s) => s.source === 'catalog');
  const {
    rows: [clock],
  } = await tx.execute<
    MallClock & {
      day: number;
      minute: number;
      expiresAt: number;
      marker: Marker | null;
      map_id: string;
      revision: number;
      asset: string;
      generation: string;
    }
  >(sql`
 select v.map_id,v.revision,v.asset,v.generation,${visitMarker} as marker,timezone,floor(extract(epoch from now())*1000)::text as ms,
 floor(extract(epoch from saas_end)*1000)::text as paid,extract(dow from t)::int as "day", (extract(hour from t)*60+extract(minute from t))::int as "minute",
 (extract(epoch from ((t::date+case when late and closes>extract(hour from t)*60+extract(minute from t) then 0 else 1 end)::timestamp
  +make_interval(mins=>case when late then closes else 0 end)) at time zone timezone)*1000)::float8 as "expiresAt"
 from (select now() at time zone timezone t,timezone,saas_end,closes,coalesce(closes<opens,false) as late from mall m
  left join (select mall_id,(settings#>>'{hours,opens}')::int as opens,(settings#>>'{hours,closes}')::int as closes from agent_policy) h on h.mall_id=m.id
  where m.id=scope_id('mall')) c
 cross join (select ${v.id}::uuid as id, id as map_id, revision, asset, public_generation as generation
   from map_version where mall_id=scope_id('mall') and published_at is not null) v`);
  requireAccess(clock, 404);
  const map = {
    id: clock.map_id,
    revision: clock.revision,
    asset: clock.asset,
    generation: clock.generation,
  };
  const stores = await listed(tx, map);
  const origin = resolvePosition(clock.marker, stores)?.nodeId ?? null;
  const p = assistant ? await policy(tx) : null;
  // The same for every visitor. Those asking at the same moment share one query, and nothing is kept.
  const offers = assistant
    ? await personal(
        tx,
        await together(
          'visits:' + map.generation,
          async () => (await tx.execute<Item>(sql`select * from visit_inventory()`)).rows,
        ),
      )
    : [];
  const shelves = shop
    ? await together(
        'shelves:' + map.generation,
        async () =>
          (
            await tx.execute<Item>(
              sql`select id,store_id,kind,data,boundary from shelf_catalog() where kind in ('offer','product')`,
            )
          ).rows,
      )
    : [];
  const catalog = await personal(tx, shelves);
  // A coupon in the wallet keeps its price, also when the offer is gone for everyone else, and after it was used.
  const promised =
    assistant || shop
      ? (
          await tx.execute<Item>(sql`select distinct on (offer_id) offer_id as id,store_id,'offer' as kind,
 jsonb_build_object('name',promise->'title','priceMinor',promise->'priceMinor') as data,
 floor(extract(epoch from expires_at)*1000)::bigint as boundary
 from coupon where cancelled_at is null and (redeemed_at is not null or expires_at>now())
 order by offer_id,redeemed_at nulls first`)
        ).rows
      : [];
  function quote(target: Target): Quote | null {
    const store = stores.find((s) => s.id === target.storeId);
    if (!store) return null;
    const product = target.source !== 'directory';
    const ai = target.source === 'assistant';
    if (ai) {
      if (!p?.enabled) return null;
      const hours = p.settings.exceptions.find((e) => e.storeId === store.id)?.hours ?? p.settings.hours;
      if (!open(hours, clock.day, clock.minute)) return null;
    }
    const wanted = (x: Item) => x.store_id === store.id && x.id === target.itemId;
    const row = product ? (promised.find(wanted) ?? (ai ? offers : catalog).find(wanted)) : undefined;
    if (product && !row) return null;
    // The assistant already refused food without a serving size. Shoes in a plan for two are still one pair.
    const quantity = target.people && row?.data.serves ? Math.ceil(target.people / row.data.serves) : 1;
    if (
      quantity > Math.min(row?.units ?? Infinity, row?.data.qty ?? Infinity, row?.data.perVisitor ?? Infinity)
    )
      return null;
    return {
      name: store.name,
      title: row?.data.name ?? null,
      priceMinor: row ? row.data.priceMinor * quantity : null,
      quantity,
      unit: store.unit,
      floorId: store.floorId,
      floorName: store.floorName,
      way: store.way,
      nodeId: store.shapeId ? store.nodeId : null,
      kind: row?.kind ?? null,
      validUntil: row ? Number(row.boundary) : null,
    };
  }
  const { timezone, asOf, soonest } = await catalogClock(tx, map.generation, clock);
  return {
    quote,
    meta: {
      timezone,
      asOf,
      nextAt: wake(soonest, asOf),
      expiresAt: clock.expiresAt,
      origin: origin as string | null,
      version: map.id,
      mapRevision: map.revision,
      currency: v.currency,
    },
  };
}
type Live = Awaited<ReturnType<typeof live>>;
function project(plan: Plan, env: Live) {
  const stops = plan.stops.map((s) => {
    const offer = s.state === 'done' ? s.quote : env.quote(s);
    const situation =
      s.state === 'skipped'
        ? 'ready'
        : !offer
          ? 'unavailable'
          : !agreed(offer, s.quote)
            ? 'changed'
            : 'ready';
    return { id: s.id, storeId: s.storeId, state: s.state, paidMinor: s.paidMinor, quote: offer, situation };
  });
  const paid = stops.reduce((a, s) => a + (s.paidMinor ?? 0), 0);
  const total = stops.reduce(
    (a, s) => a + (s.state === 'skipped' ? 0 : (s.paidMinor ?? s.quote?.priceMinor ?? 0)),
    0,
  );
  const incomplete = stops.some(
    (s) => s.state !== 'skipped' && s.paidMinor === null && s.quote?.priceMinor == null,
  );
  return {
    revision: plan.revision,
    budget: plan.budget,
    paid,
    total,
    incomplete,
    remaining: plan.budget === null ? null : plan.budget - paid,
    over: plan.budget !== null && total > plan.budget,
    stops,
  };
}

async function prepare(tx: Tx, v: Visit, plan: Plan, cmd: Prepare, env: Live) {
  requireAccess(cmd.revision === plan.revision, 409);
  const stops: Stop[] = [];
  for (const s of plan.stops) {
    // A stop that sold out keeps its place. It is marked, not counted, and does not block the others.
    stops.push({ ...s, quote: (s.state === 'todo' && env.quote(s)) || s.quote });
  }
  for (const add of cmd.add) {
    let people = null;
    if (add.source === 'assistant') {
      const row = await thread(tx, v, add.conversation);
      requireAccess(
        v.active === row.id &&
          row.revision === add.revision &&
          row.state?.results.some((r) => r.storeId === add.storeId && r.itemId === add.itemId),
        409,
      );
      people = row.state!.call.people;
      requireAccess(people === null || (people >= 1 && people <= 100), 422);
    }
    const target: Target = {
      storeId: add.storeId,
      itemId: add.source === 'directory' ? null : add.itemId,
      source: add.source,
      people,
    };
    const quote = env.quote(target);
    requireAccess(quote, 409);
    stops.push({ ...target, id: randomUUID(), quote, state: 'todo', paidMinor: null });
  }
  requireAccess(
    stops.length > 0 && stops.length <= 3 && new Set(stops.map((s) => s.storeId)).size === stops.length,
    422,
  );
  const proposed = { revision: plan.revision, stops, budget: cmd.budget };
  const review = project(proposed, env);
  requireAccess(!review.over, 422);
  const payload = { cmd, proposed, currency: env.meta.currency };
  const {
    rows: [ticket],
  } = await tx.execute<{
    proof: string;
    until: number;
  }>(sql`insert into journey_proposal(mall_id,visitor_id,session_id,payload,expires_at)
 values(scope_id('mall'),${v.visitor},${v.id},${JSON.stringify(payload)}::jsonb,least(now()+interval '5 minutes',to_timestamp(${env.meta.expiresAt}::float8/1000)))
 returning id as proof,(extract(epoch from expires_at)*1000)::float8 as "until"`);
  return { ...ticket, review };
}

async function accept(tx: Tx, v: Visit, plan: Plan, proof: string, env: Live) {
  const {
    rows: [row],
  } = await tx.execute<{
    payload: { cmd: Prepare; proposed: Plan; currency: string };
  }>(sql`
 delete from journey_proposal where id=${proof} and expires_at>clock_timestamp() returning payload`);
  requireAccess(row, 409);
  // The place of every stop is part of its quote, so an edit elsewhere on the map changes nothing here.
  const { proposed, cmd, currency } = row.payload;
  requireAccess(proposed.revision === plan.revision && currency === v.currency, 409);
  for (const add of cmd.add) {
    if (add.source === 'assistant') {
      const chat = await thread(tx, v, add.conversation);
      requireAccess(v.active === chat.id && chat.revision === add.revision, 409);
    }
  }
  requireAccess(
    project(proposed, env).stops.every(
      (s) =>
        s.situation === 'ready' ||
        (s.situation === 'unavailable' && plan.stops.some((known) => known.id === s.id)),
    ),
    409,
  );
  return proposed;
}

async function save(tx: Tx, v: Visit, plan: Plan, env: Live) {
  // Serialize with the visitor lock taken by authorized(). Replacing at most three rows
  // avoids transient duplicate positions on reorder. Only server-owned snapshots are copied.
  const {
    rows: [previous],
  } = await tx.execute<{
    key: string | null;
  }>(sql`delete from journey where visitor_id=${v.visitor} and mall_id=scope_id('mall')
    returning case when expires_at>now() then analytics_id end as key`);
  plan.revision = null;
  if (!plan.stops.length) return;
  plan.revision = randomUUID();
  await tx.execute(
    sql`insert into journey(analytics_id,mall_id,visitor_id,revision,budget,expires_at) values(coalesce(${previous?.key ?? null}::uuid,gen_random_uuid()),scope_id('mall'),${v.visitor},${plan.revision},${plan.budget},to_timestamp(${env.meta.expiresAt}::float8/1000))`,
  );
  for (const [index, s] of plan.stops.entries()) {
    await tx.execute(sql`insert into journey_stop(mall_id,visitor_id,id,position,store_id,item_id,kind,source,people,quantity,quote,state,paid)
 values(scope_id('mall'),${v.visitor},${s.id},${index + 1},${s.storeId},${s.itemId},${s.quote.kind},${s.source},${s.people},${s.quote.quantity},${JSON.stringify(s.quote)}::jsonb,${s.state},${s.paidMinor})`);
  }
}

export async function journey(
  tx: Tx,
  v: Visit,
  body?: unknown,
  nonce?: string,
  query?: z.infer<typeof directions>,
) {
  let plan = await current(tx);
  const cmd = body === undefined ? null : command.parse(body);
  if (!plan.revision && !cmd && !query) return { plan: null };
  const env = await live(tx, v, cmd ? undefined : plan.stops);
  const response = () => ({ ...env.meta, plan: plan.revision ? project(plan, env) : null });
  const next = () => plan.stops.find((s) => s.state === 'todo');
  if (query) {
    const dest = next();
    requireAccess(
      dest &&
        query.revision === plan.revision &&
        dest.id === query.stopId &&
        dest.quote.nodeId &&
        agreed(env.quote(dest), dest.quote),
      409,
    );
    return route(tx, {
      from: query.from,
      to: dest.quote.nodeId,
      version: query.version,
      revision: query.mapRevision,
      mode: query.mode,
    });
  }
  if (!cmd) return response();
  if (cmd.op === 'prepare') return { ...response(), ...(await prepare(tx, v, plan, cmd, env)) };
  const digest = createHash('sha256').update(JSON.stringify(cmd)).digest('hex');
  const inserted =
    await tx.execute(sql`insert into journey_receipt(mall_id,visitor_id,session_id,nonce,digest,expires_at)
 values(scope_id('mall'),${v.visitor},${v.id},${nonce},${digest},(select expires_at from guest_session where id=${v.id})) on conflict do nothing`);
  if (!inserted.rowCount) {
    requireAccess(
      (await tx.execute(sql`select 1 from journey_receipt where nonce=${nonce} and digest=${digest}`))
        .rowCount,
      409,
    );
    return response();
  }
  if (cmd.op === 'confirm') plan = await accept(tx, v, plan, cmd.proof, env);
  else {
    requireAccess(plan.revision === cmd.revision, 409);
    if (cmd.op === 'finish') plan.stops = [];
    else if (cmd.op === 'reorder') {
      const todo = plan.stops.filter((s) => s.state === 'todo');
      const order = cmd.stopIds;
      requireAccess(order.length === todo.length && todo.every((s) => order.includes(s.id)), 422);
      plan.stops = [
        ...plan.stops.filter((s) => s.state !== 'todo'),
        ...order.map((i) => todo.find((s) => s.id === i)!),
      ];
    } else {
      const stop = plan.stops.find((s) => s.id === cmd.stopId);
      requireAccess(stop, 404);
      if (cmd.op === 'spend') {
        requireAccess(stop.state === 'done', 409);
        stop.paidMinor = cmd.paidMinor;
      } else if (cmd.op === 'undo') {
        // A wrong tap. Recorded money is a statement of its own, so it is not undone with it.
        requireAccess(stop.state !== 'todo' && stop.paidMinor === null, 409);
        if (stop.state === 'done' && env.meta.origin === stop.quote.nodeId) {
          env.meta.origin = null;
          await tx.execute(
            sql`update guest_session set arrived_node=null,arrived_map=null,arrived_revision=null where id=${v.id}`,
          );
        }
        stop.state = 'todo';
      } else if (cmd.op === 'remove') {
        requireAccess(stop.state !== 'done', 409);
        plan.stops = plan.stops.filter((s) => s !== stop);
      } else {
        requireAccess(stop === next(), 409);
        if (cmd.op === 'skip') stop.state = 'skipped';
        else {
          requireAccess(agreed(env.quote(stop), stop.quote), 409);
          stop.state = 'done';
          env.meta.origin = stop.quote.nodeId;
          await tx.execute(
            sql`update guest_session set arrived_node=${env.meta.origin},arrived_map=${env.meta.version},arrived_revision=${env.meta.mapRevision},qr_id=null where id=${v.id}`,
          );
        }
      }
    }
  }
  await save(tx, v, plan, env);
  await tx.execute(sql`delete from journey_proposal where session_id=${v.id}`);
  return response();
}
