import { personal } from './personal.ts';
import { guestSupport } from './operations.ts';
import { wallet } from './coupons.ts';
import { journey, directions } from './journey.ts';
import { PassThrough } from 'node:stream';
import { createHmac } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Fault, requireAccess } from './access.ts';
import { bindGuest, type DB, type Tx } from './db.ts';
import { interpret, type Engine, type Intent, type Mode } from './agentProvider.ts';
import { classify, answer, grounded, type Metrics } from './agentTools.ts';

import { activate, memory, memoryQuery, record, snapshot, thread, type Visit } from './agentMemory.ts';
import { about, remember, redact } from './agentContext.ts';
type Decision = { ambiguous?: boolean; mode: Mode; call?: Intent; revision?: number; generation?: number };
const nonceOf = (r: FastifyRequest) => z.string().min(8).max(128).parse(r.headers['idempotency-key']);
const mallOf = (r: FastifyRequest) => z.strictObject({ mallId: z.uuid() }).parse(r.params).mallId;
const bodySchema = z.strictObject({
  message: z.string().trim().min(1).max(400),
  lang: z.enum(['ar', 'en']),
  conversation: z.uuid(),
  consent: z.boolean(),
  revision: z.int().nonnegative().optional(),
  generation: z.int().positive().optional(),
});
// A phone that loses its connection repeats the same question. It joins the running one instead of being refused.
type Running<T = Promise<unknown>> = {
  ready: Promise<void>;
  result: T;
  stage: string;
  listeners: Set<(stage: string) => void>;
};
const running = new Map<string, Running>();
const perMinute = 20;
// A visit may ask five times a second. Without a ticket the whole address shares the wider limit.
export const perVisit = {
  max: (_: FastifyRequest, key: string) => (key.startsWith('visit:') ? 300 : 6000),
  timeWindow: 60000,
};
export function agentRoutes(
  app: FastifyInstance,
  db: DB,
  secret: string,
  provider: Engine | undefined,
  credentials: (r: FastifyRequest, mall: string) => { subject: string; digest: string },
) {
  async function authorized<T>(r: FastifyRequest, work: (tx: Tx, visit: Visit) => Promise<T>) {
    const mall = mallOf(r);
    const { subject, digest } = credentials(r, mall);
    return db.transaction(async (tx) => {
      await bindGuest(tx, mall, subject);
      const {
        rows: [visit],
      } = await tx.execute<Visit>(sql`select v.id,v.visitor_id as visitor,v.active_thread as active,m.currency
  from guest_session v join mall m on m.id=v.mall_id
  where v.token_digest=${digest} and v.mall_id=${mall} and v.expires_at>now() and v.revoked_at is null and m.active
  and (m.saas_end is null or m.saas_end>now()) for update of v`);
      requireAccess(visit, 401);
      await tx.execute(
        sql`select set_config('icon.visit',${visit.id},true),pg_advisory_xact_lock_shared(hashtextextended(${'ai:' + mall},0)),pg_advisory_xact_lock(hashtextextended(${'memory:' + visit.visitor},0))`,
      );
      const {
        rows: [config],
      } = await tx.execute<{ days: number }>(
        sql`select (settings->>'keepDays')::int as days from agent_policy where mall_id=${mall}`,
      );
      visit.days = config?.days ?? 0;
      return work(tx, visit);
    });
  }
  app.route({
    method: ['GET', 'POST'],
    url: '/v1/visitor/:mallId/personal',
    config: { rateLimit: perVisit },
    handler: async (r) => {
      z.strictObject({}).parse(r.query);
      requireAccess(r.method !== 'POST' || !!r.body, 422);
      const data = await authorized(r, (tx, v) =>
        personal(
          tx,
          v.visitor,
          v.days,
          r.method === 'POST' ? r.body : undefined,
          r.method === 'POST' ? nonceOf(r) : undefined,
        ),
      );
      return { ok: true, requestId: r.id, data };
    },
  });
  for (const op of ['complaint', 'followUp', 'support', 'inbox', 'read']) {
    const post = op === 'complaint' || op === 'followUp' || op === 'read';
    app.route({
      method: post ? 'POST' : 'GET',
      url: '/v1/visitor/:mallId/' + op,
      // Everyone on the mall Wi-Fi shares one address. Each visitor has a limit of their own on messages.
      config: { rateLimit: op === 'complaint' ? { max: 60, timeWindow: 60000 } : perVisit },
      handler: async (r) => {
        if (post) z.strictObject({}).parse(r.query);
        const data = await authorized(r, (tx, v) =>
          guestSupport(tx, v.visitor, op, post ? r.body : r.query, post ? nonceOf(r) : undefined),
        );
        return { ok: true, requestId: r.id, data };
      },
    });
  }
  app.route({
    method: ['GET', 'POST'],
    url: '/v1/visitor/:mallId/coupons',
    config: { rateLimit: perVisit },
    handler: async (r) => {
      const post = r.method === 'POST';
      z.strictObject({}).parse(r.query);
      requireAccess(!post || !!r.body, 422);
      const data = await authorized(r, (tx, v) =>
        wallet(tx, secret, mallOf(r), v.visitor, post ? r.body : undefined, post ? nonceOf(r) : undefined),
      );
      return { ok: true, requestId: r.id, data };
    },
  });
  app.route({
    method: ['GET', 'POST'],
    url: '/v1/visitor/:mallId/journey',
    // Everyone on the mall Wi-Fi shares one address, and an open plan looks again each minute.
    config: { rateLimit: perVisit },
    handler: async (r) => {
      const post = r.method === 'POST';
      requireAccess(!post || !!r.body, 422);
      z.strictObject({}).parse(r.query);
      return {
        ok: true,
        requestId: r.id,
        data: await authorized(r, (tx, v) =>
          journey(tx, v, post ? r.body : undefined, post ? nonceOf(r) : undefined),
        ),
      };
    },
  });
  app.get('/v1/visitor/:mallId/journey/route', { config: { rateLimit: perVisit } }, async (r) => {
    const q = directions.parse(r.query);
    return {
      ok: true,
      requestId: r.id,
      data: await authorized(r, (tx, v) => journey(tx, v, undefined, undefined, q)),
    };
  });
  app.route({
    method: ['GET', 'POST'],
    url: '/v1/visitor/:mallId/memory',
    // Every open assistant on the mall Wi-Fi looks again each minute from the same address.
    config: { rateLimit: perVisit },
    handler: async (r) => {
      const q = memoryQuery.parse(r.query);
      const post = r.method === 'POST';
      requireAccess(!post || (!q.conversation && !!r.body), 422);
      const data = await authorized(r, (tx, v) =>
        memory(tx, v, q, post ? r.body : undefined, post ? nonceOf(r) : undefined),
      );
      return { ok: true, requestId: r.id, data };
    },
  });
  app.post('/v1/visitor/:mallId/impressions', { config: { rateLimit: perVisit } }, async (r) => {
    z.strictObject({}).parse(r.query);
    const { items } = z.strictObject({ items: z.array(z.uuid()).min(1).max(30) }).parse(r.body);
    return authorized(r, async (tx) => {
      await tx.execute(
        sql`select capture_views(array(select jsonb_array_elements_text(${JSON.stringify(items)}::jsonb)::uuid))`,
      );
      return { ok: true, requestId: r.id, data: { recorded: true } };
    });
  });
  app.post(
    '/v1/visitor/:mallId/agent',
    // Everyone on the mall Wi-Fi shares one address. Each visitor has a limit of their own below.
    { config: { rateLimit: perVisit } },
    async (r, reply) => {
      const mall = mallOf(r);
      const { subject, digest } = credentials(r, mall);
      const body = bodySchema.parse(r.body);
      const nonce = nonceOf(r);
      const signature = createHmac('sha256', secret).update(JSON.stringify(body)).digest('hex');
      async function prepare(tx: Tx, v: Visit) {
        const session = v.id;
        type Turn = { id: string; digest: string; decision: Decision | null };
        // Only retries need a second lookup. Keep the digest check on both paths.
        const inserted =
          await tx.execute<Turn>(sql`insert into agent_turn(mall_id,session_id,nonce,digest,conversation)
            values(${mall},${session},${nonce},${signature},${body.conversation})
            on conflict do nothing returning id,digest,decision`);
        const turn =
          inserted.rows[0] ??
          (
            await tx.execute<Turn>(
              sql`select id,digest,decision from agent_turn where session_id=${session} and nonce=${nonce}`,
            )
          ).rows[0];
        requireAccess(turn && turn.digest === signature, 409);
        if (inserted.rowCount) {
          const {
            rows: [recent],
          } = await tx.execute<{ n: number }>(
            sql`select count(*)::int as n from agent_turn where session_id=${session} and created_at>now()-interval '1 minute'`,
          );
          requireAccess(recent.n <= perMinute, 429);
        }
        const row = await thread(tx, v, body.conversation, !turn.decision);
        const rev = turn.decision?.revision ?? body.revision ?? row.revision;
        const generation = turn.decision?.generation ?? body.generation ?? 1;
        requireAccess(
          row.revision === rev &&
            row.generation === generation &&
            (!turn.decision || turn.decision.revision !== undefined),
          409,
        );
        if (!turn.decision && v.active !== row.id) await activate(tx, v, row.id);
        const { unclear, selection: next } = await classify(
          tx,
          redact(body.message),
          row.state,
          v.currency,
          // Without a decision the first run was cut off, perhaps after paying. Finish it without paying again.
          !!inserted.rowCount && body.consent && !!provider,
        );
        const selection = turn.decision
          ? row.state
            ? { ...row.state, ambiguous: turn.decision.ambiguous }
            : undefined
          : next;
        return {
          row,
          request: {
            mall,
            subject,
            session,
            turn: turn.id,
            prior: turn.decision,
            rev,
            generation,
            selection,
            // The model sees what the search is about now, so it can change it. Never the text of earlier messages.
            context: row.state ? about(row.state) : undefined,
            useModel: unclear,
          },
        };
      }
      type Prepared = Awaited<ReturnType<typeof prepare>>;
      async function finishTurn(
        tx: Tx,
        v: Visit,
        row: Prepared['row'],
        request: Prepared['request'],
        choice: Decision,
        progress: (stage: string) => void,
      ) {
        progress('searching');
        requireAccess(row.revision === request.rev && row.generation === request.generation, 409);
        const metrics: Metrics = {
          searched: false,
          closed: false,
          categories: new Set(),
          eligible: new Set(),
          missing: new Set(),
        };
        const { resolved, ...result } = await answer(
          tx,
          v.id,
          redact(body.message),
          body.lang,
          choice.mode,
          choice.call,
          request.selection,
          request.prior ? undefined : request.turn,
          request.prior ? undefined : metrics,
          progress,
        );
        if (!request.prior) {
          if (metrics.searched && !request.selection?.ambiguous) {
            const list = (items: Iterable<unknown>) =>
              sql`select jsonb_array_elements_text(${JSON.stringify([...items])}::jsonb)`;
            const shown = result.cards.map((c) => c.storeId).filter(Boolean);
            // "Cheaper" and "something else" continue the same wish.
            const last = row.state?.task?.call ?? row.state?.call;
            const fresh = !request.selection || last?.query !== resolved.query;
            await tx.execute(
              sql`select capture_demand(${request.turn},array(${list(metrics.categories)})::uuid[],array(${list(metrics.eligible)})::uuid[],
 array(${list(shown)})::uuid[],${fresh},${!shown.length && !metrics.closed},array(${list(metrics.missing)}))`,
            );
          }
          const selection = {
            ...request.selection,
            placementTurn: request.turn,
            call: resolved,
            skip: request.selection?.skip ?? [],
          };
          const state = remember(row.state, selection, result.cards);
          await record(tx, v, row, state);
          const decision = {
            ambiguous: request.selection?.ambiguous,
            mode: choice.mode,
            revision: row.revision,
            generation: row.generation,
          };
          requireAccess(
            (
              await tx.execute(
                sql`update agent_turn set decision=${JSON.stringify(decision)}::jsonb where id=${request.turn} and decision is null`,
              )
            ).rowCount,
            409,
          );
        }
        return {
          ok: true,
          requestId: r.id,
          data: {
            ...result,
            messageId: request.turn,
            conversationId: row.id,
            memory: await snapshot(tx, v, row),
          },
        };
      }
      async function answerOnce(checked: () => void, progress: (stage: string) => void) {
        const prepared = await authorized(r, async (tx, v) => {
          const { row, request } = await prepare(tx, v);
          checked();
          // Local questions need just one locked session and one read of the conversation.
          if (!request.prior && request.useModel && provider) return { request, provider };
          const answer = await finishTurn(tx, v, row, request, request.prior ?? { mode: 'local' }, progress);
          return { answer };
        });
        if (prepared.answer) return prepared.answer;
        // Never hold the visitor lock or an open transaction while waiting for a provider.
        const { request } = prepared;
        progress('interpreting');
        const safe = redact(body.message);
        const choice = await interpret(db, prepared.provider, request, safe, request.context);
        if (choice.call) choice.call = grounded(choice.call, safe, request.context);
        return authorized(r, async (tx, v) => {
          requireAccess(request.session === v.id, 401);
          const row = await thread(tx, v, body.conversation);
          return finishTurn(tx, v, row, request, choice, progress);
        });
      }
      const key = JSON.stringify([mall, subject, digest, nonce, signature]);
      let work = running.get(key) as Running<ReturnType<typeof answerOnce>> | undefined;
      if (!work) {
        const listeners = new Set<(stage: string) => void>();
        let checked!: () => void;
        const ready = new Promise<void>((resolve) => {
          checked = resolve;
        });
        const fresh: Running<ReturnType<typeof answerOnce>> = {
          stage: 'checking',
          listeners,
          ready,
          result: answerOnce(checked, (stage) => {
            fresh.stage = stage;
            for (const tell of listeners) tell(stage);
          }),
        };
        work = fresh;
        running.set(key, work);
        const done = () => running.delete(key);
        work.result.then(done, done);
      }
      // Refusals before authorization are normal HTTP errors, also for an in-flight retry.
      await Promise.race([work.ready, work.result]);
      const { result, listeners, stage } = work;
      if (r.headers.accept !== 'text/event-stream') return result;
      // Only real steps are sent until authorization and the final transaction succeed.
      const events = new PassThrough();
      const frame = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
      const tell = (stage: string) => {
        if (events.writable) events.write(frame('progress', { stage }));
      };
      const finish = (name: string, data: unknown) => {
        listeners.delete(tell);
        if (events.writable) events.end(frame(name, data));
      };
      tell('checking');
      if (stage !== 'checking') tell(stage);
      listeners.add(tell);
      events.on('close', () => listeners.delete(tell));
      void result.then(
        (answer) => finish('answer', answer),
        (e) => finish('error', { status: e instanceof Fault ? e.status : 503 }),
      );
      return reply.type('text/event-stream; charset=utf-8').header('x-accel-buffering', 'no').send(events);
    },
  );
}
