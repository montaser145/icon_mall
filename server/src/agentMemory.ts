import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from './db.ts';
import { requireAccess } from './access.ts';
import { answer } from './agentTools.ts';
import {
  filters,
  meaningful,
  remember,
  restore,
  same,
  references,
  summary,
  type Filters,
  type Working,
} from './agentContext.ts';

export type Visit = { id: string; visitor: string; active: string | null; days: number; currency: string };
type Thread = {
  id: string;
  generation: number;
  revision: number;
  state: Working | null;
  pinned: boolean;
  transient: boolean;
};
type Preference = { revision: string; filters: Filters };
const target = { conversation: z.uuid(), revision: z.int().nonnegative() };
const command = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('new') }),
  z.strictObject({ op: z.literal('resume'), ...target }),
  z.strictObject({ op: z.literal('pin'), ...target, pinned: z.boolean() }),
  z.strictObject({ op: z.literal('restore'), ...target, index: z.int().min(0).max(11) }),
  z.strictObject({ op: z.literal('reuse'), ...target, preference: z.uuid() }),
  z.strictObject({ op: z.literal('prepare'), action: z.enum(['save', 'forget', 'delete']), ...target }),
  z.strictObject({ op: z.literal('remove'), preference: z.uuid() }),
  z.strictObject({ op: z.literal('confirm'), proof: z.uuid() }),
]);
export const memoryQuery = z.strictObject({ lang: z.enum(['ar', 'en']), conversation: z.uuid().optional() });
const deadline = (v: Visit) =>
  v.days
    ? sql`now()+make_interval(days=>${v.days}::int)`
    : sql`(select expires_at from guest_session where id=${v.id})`;

export async function activate(tx: Tx, v: Visit, id: string | null) {
  await tx.execute(sql`update guest_session set active_thread=${id} where id=${v.id}`);
  v.active = id;
}
export async function thread(tx: Tx, v: Visit, id: string, create = false) {
  if (create && id !== v.active) {
    const inserted =
      await tx.execute<Thread>(sql`insert into agent_thread(mall_id,visitor_id,session_id,id,expires_at,transient)
 values(scope_id('mall'),${v.visitor},${v.id},${id},${deadline(v)},${!v.days}) on conflict do nothing
 returning id,revision,generation,state,pinned,transient`);
    // The new row is already locked by this transaction. Existing threads still require a scoped lookup.
    if (inserted.rows[0]) return inserted.rows[0];
  }
  const {
    rows: [row],
  } = await tx.execute<Thread>(sql`select id,revision,generation,state,pinned,transient from agent_thread
 where id=${id} and not deleted and expires_at>now() for update`);
  requireAccess(row, 404);
  return row;
}
export async function record(tx: Tx, v: Visit, row: Thread, state: Working) {
  const transient = row.transient || !v.days;
  await tx.execute(sql`update agent_thread set revision=revision+1,state=${JSON.stringify(state)}::jsonb,
 updated_at=now(),expires_at=${deadline({ ...v, days: transient ? 0 : v.days })},transient=${transient},session_id=${v.id} where id=${row.id}`);
  row.revision++;
  row.state = state;
}
function active(row: Thread) {
  const call = row.state?.call;
  const focus = row.state?.focus ? [row.state.focus].flat() : [];
  return {
    id: row.id,
    revision: row.revision,
    generation: row.generation,
    pinned: row.pinned,
    current: call ? summary(call) : null,
    optionCount: row.state?.results.length ?? 0,
    selected: focus.length === 1 ? (row.state?.results.findIndex((x) => same(x, focus[0])) ?? -1) + 1 : 0,
    canUndo: (row.state?.cursor ?? (row.state?.history.length ?? 0) - 1) > 0,
    canSave: !!call && call.tool === 'recommend' && meaningful(filters(call)),
    history: row.state?.history.map(summary) ?? [],
    exclusions: call?.exclude ?? [],
    skipped: row.state?.skip.length ?? 0,
  };
}
async function preference(tx: Tx) {
  const {
    rows: [pref],
  } = await tx.execute<Preference>(
    sql`select revision,filters from agent_preference where expires_at>now() order by transient asc limit 1 for update`,
  );
  return pref ?? null;
}
export async function snapshot(tx: Tx, v: Visit, row: Thread | null) {
  const {
    rows: [{ threads, saved }],
  } = await tx.execute<{
    threads: { id: string; revision: number; pinned: boolean; topic: string; tool: string; at: number }[];
    saved: Preference | null;
  }>(sql`select coalesce((select json_agg(t) from (
    select id,revision,pinned,state->'call'->>'query' as topic,state->'call'->>'tool' as tool,
      floor(extract(epoch from updated_at)*1000)::float8 as at
    from agent_thread where state is not null and not deleted and expires_at>now()
    order by pinned desc,updated_at desc limit 50) t),'[]'::json) as threads,
    (select json_build_object('revision',revision,'filters',filters) from agent_preference
      where expires_at>now() order by transient asc limit 1 for update) as saved`);
  return {
    days: v.days,
    currency: v.currency,
    threads,
    active: row ? active(row) : null,
    saved,
  };
}
export async function memory(
  tx: Tx,
  v: Visit,
  q: z.infer<typeof memoryQuery>,
  body?: unknown,
  nonce?: string,
) {
  let review;
  if (body !== undefined) {
    const cmd = command.parse(body);
    const pref = await preference(tx);
    if (cmd.op === 'new') await activate(tx, v, null);
    else if (cmd.op === 'confirm') {
      const {
        rows: [proof],
      } = await tx.execute<{
        id: string;
        action: string;
        thread_id: string | null;
        revision: number;
        preference: string | null;
        consumed: string | null;
      }>(sql`select * from agent_proof where id=${cmd.proof} and expires_at>clock_timestamp() for update`);
      requireAccess(proof && (!proof.consumed || proof.consumed === nonce), 409);
      if (!proof.consumed) {
        requireAccess(proof.preference === (pref?.revision ?? null), 409);
        const row = proof.thread_id ? await thread(tx, v, proof.thread_id) : null;
        requireAccess(!row || row.revision === proof.revision, 409);
        if (proof.action === 'remove') {
          await tx.execute(
            sql`delete from agent_preference where mall_id=scope_id('mall') and visitor_id=${v.visitor}`,
          );
        } else if (proof.action === 'save') {
          requireAccess(row?.state && active(row).canSave, 409);
          await tx.execute(
            sql`delete from agent_preference where mall_id=scope_id('mall') and visitor_id=${v.visitor}`,
          );
          await tx.execute(sql`insert into agent_preference(mall_id,visitor_id,session_id,filters,expires_at,transient)
     values(scope_id('mall'),${v.visitor},${v.id},${JSON.stringify(filters(row.state.call))}::jsonb,${deadline(v)},${!v.days})`);
        } else {
          requireAccess(row, 409);
          await tx.execute(sql`update agent_thread set state=null,pinned=false,revision=revision+1,generation=generation+1,
     deleted=${proof.action === 'delete'} where id=${row.id}`);
          if (v.active === row.id && proof.action === 'delete') await activate(tx, v, null);
        }
        await tx.execute(sql`update agent_proof set consumed=${nonce} where id=${proof.id}`);
      }
    } else {
      const row = cmd.op === 'remove' ? null : await thread(tx, v, cmd.conversation);
      if (cmd.op !== 'remove') requireAccess(row && row.revision === cmd.revision, 409);
      if (cmd.op === 'prepare' || cmd.op === 'remove') {
        const action = cmd.op === 'remove' ? 'remove' : cmd.action;
        if (cmd.op === 'remove') requireAccess(pref && pref.revision === cmd.preference, 409);
        if (action === 'save') requireAccess(row && active(row).canSave, 409);
        const {
          rows: [ticket],
        } = await tx.execute<{
          proof: string;
          expiresAt: number;
        }>(sql`insert into agent_proof(mall_id,visitor_id,session_id,action,thread_id,revision,preference)
    values(scope_id('mall'),${v.visitor},${v.id},${action},${row?.id ?? null},${row?.revision ?? null},${pref?.revision ?? null})
    returning id as proof, floor(extract(epoch from expires_at)*1000)::float8 as "expiresAt"`);
        review = {
          ...ticket,
          action,
          filters: action === 'save' ? filters(row!.state!.call) : undefined,
          topic: row?.state?.call.query,
        };
      } else if (cmd.op === 'pin') {
        await tx.execute(sql`update agent_thread set pinned=${cmd.pinned} where id=${cmd.conversation}`);
      } else if (cmd.op === 'resume') {
        await activate(tx, v, cmd.conversation);
      } else if (cmd.op === 'restore') {
        requireAccess(row?.state && row.state.history[cmd.index] && v.active === row.id, 409);
        const selection = restore(row.state, cmd.index);
        const data = await answer(tx, v.id, '', q.lang, 'local', undefined, selection);
        await record(tx, v, row, remember(row.state, selection, data.cards));
      } else if (cmd.op === 'reuse') {
        requireAccess(
          row?.state &&
            row.state.call.tool === 'recommend' &&
            pref?.revision === cmd.preference &&
            v.active === row.id,
          409,
        );
        const call = {
          ...row.state.call,
          minMinor: null,
          currencyRequested: undefined,
          ...pref.filters,
        };
        const selection = { call, skip: [] };
        const data = await answer(tx, v.id, '', q.lang, 'local', undefined, selection);
        await record(tx, v, row, remember(row.state, selection, data.cards));
      }
    }
  }
  const id = q.conversation ?? v.active;
  const row = id
    ? (
        await tx.execute<Thread>(sql`select id,generation,revision,pinned,state,transient from agent_thread
   where id=${id} and expires_at>now() and not deleted for update`)
      ).rows[0]
    : null;
  if (q.conversation) requireAccess(row, 404);
  if (row?.state) {
    const { resolved, ...result } = await answer(tx, v.id, '', q.lang, 'local', undefined, row.state);
    // An ordinal after a refresh refers to the visible order. Never extend retention on reads.
    // While one result is being looked at, the numbers still belong to its list.
    const next = row.state.focus || row.state.aside ? row.state.results : references(result.cards);
    const previous = references(row.state.results);
    if (previous.length !== next.length || previous.some((r, i) => !same(r, next[i]))) {
      row.state.results = next;
      row.revision++;
      await tx.execute(
        sql`update agent_thread set state=${JSON.stringify(row.state)}::jsonb,revision=revision+1 where id=${row.id}`,
      );
    }
    return { memory: await snapshot(tx, v, row), review, result: { ...result, tool: resolved.tool } };
  }
  return { memory: await snapshot(tx, v, row ?? null), review };
}
