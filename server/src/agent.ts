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
import type { DB, Tx } from './db.ts';
import { interpret, type Engine, type Intent, type Mode } from './agentProvider.ts';
import { classify, answer, grounded, type Metrics } from './agentTools.ts';

import { memory, memoryQuery, snapshot, thread, type Visit } from './agentMemory.ts';
import { about, remember, redact } from './agentContext.ts';
type Decision = { ambiguous?: boolean; mode: Mode; call?: Intent; revision?: number; generation?: number };
const nonceSchema = z.string().min(8).max(128);
const nonceOf = (r: FastifyRequest) => nonceSchema.parse(r.headers['idempotency-key']);
const mallParams = z.strictObject({ mallId: z.uuid() });
const impressions = z.strictObject({ items: z.array(z.uuid()).min(1).max(30) });
const empty = z.strictObject({});
const mallOf = (r: FastifyRequest) => mallParams.parse(r.params).mallId;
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
      const {
        rows: [visit],
      } = await tx.execute<Visit>(sql`select * from lock_visit(${mall},${subject},${digest})`);
      requireAccess(visit, 401);
      return work(tx, visit);
    });
  }
  app.route({
    method: ['GET', 'POST'],
    url: '/v1/visitor/:mallId/personal',
    config: { rateLimit: perVisit },
    handler: async (r) => {
      empty.parse(r.query);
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
        if (post) empty.parse(r.query);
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
      empty.parse(r.query);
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
      empty.parse(r.query);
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
    empty.parse(r.query);
    const { items } = impressions.parse(r.body);
    const mall = mallOf(r);
    const { subject, digest } = credentials(r, mall);
    // A single statement is atomic. capture_views only runs for a verified visit.
    const seen =
      await db.execute(sql`select capture_views(array(select jsonb_array_elements_text(${JSON.stringify(items)}::jsonb)::uuid))
      from lock_visit(${mall},${subject},${digest})`);
    requireAccess(seen.rowCount, 401);
    return { ok: true, requestId: r.id, data: { recorded: true } };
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
      async function prepare(tx: Tx, checked: () => void) {
        const {
          rows: [turn],
        } = await tx.execute<{
          visit: Visit;
          status: number;
          turn_id: string;
          prior: Decision | null;
          fresh: boolean;
          memory: Awaited<ReturnType<typeof thread>>;
        }>(sql`select to_jsonb(v) as visit, q.* from lock_visit(${mall},${subject},${digest}) v
          cross join lateral open_question(${nonce},${signature},${body.conversation},${perMinute},v.days) q`);
        requireAccess(turn, 401);
        const v = turn.visit;
        const session = v.id;
        requireAccess(turn.status === 200, turn.status);
        const row = turn.memory;
        const rev = turn.prior?.revision ?? body.revision ?? row.revision;
        const generation = turn.prior?.generation ?? body.generation ?? 1;
        requireAccess(
          row.revision === rev &&
            row.generation === generation &&
            (!turn.prior || turn.prior.revision !== undefined),
          409,
        );
        // A streaming retry may also have joined an ordinary JSON request.
        checked();
        const {
          context,
          unclear,
          selection: next,
        } = await classify(
          tx,
          redact(body.message),
          row.state,
          v.currency,
          // Without a decision the first run was cut off, perhaps after paying. Finish it without paying again.
          turn.fresh && body.consent && !!provider,
        );
        const selection = turn.prior
          ? row.state
            ? { ...row.state, ambiguous: turn.prior.ambiguous }
            : undefined
          : next;
        return {
          v,
          row,
          context,
          request: {
            mall,
            subject,
            session,
            turn: turn.turn_id,
            prior: turn.prior,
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
        context?: Prepared['context'],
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
          context,
        );
        if (!request.prior) {
          const shown = result.cards.map((c) => c.storeId).filter(Boolean);
          const last = row.state?.task?.call ?? row.state?.call;
          const demand =
            metrics.searched && !request.selection?.ambiguous
              ? JSON.stringify({
                  categories: [...metrics.categories],
                  eligible: [...metrics.eligible],
                  shown,
                  fresh: !request.selection || last?.query !== resolved.query,
                  missed: !shown.length && !metrics.closed,
                  missing: [...metrics.missing],
                })
              : null;
          const selection = {
            ...request.selection,
            placementTurn: request.turn,
            call: resolved,
            skip: request.selection?.skip ?? [],
          };
          const state = remember(row.state, selection, result.cards);
          const decision = {
            ambiguous: request.selection?.ambiguous,
            mode: choice.mode,
            revision: row.revision + 1,
            generation: row.generation,
          };
          const {
            rows: [saved],
          } = await tx.execute<{ ok: boolean }>(
            sql`select save_question(${request.turn},${row.id},${row.revision},${v.days},
              ${JSON.stringify(state)}::jsonb,${JSON.stringify(decision)}::jsonb,${demand}::jsonb) as ok`,
          );
          requireAccess(saved.ok, 409);
          row.revision = decision.revision;
          row.state = state;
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
        if (r.headers.accept === 'text/event-stream') {
          // Release the connection after a short authenticated read. A burst of
          // streams should not queue its first feedback behind entire answers.
          // Only "checking" is available here. Recheck under lock before any work.
          const visit = await db.execute(sql`select id from visitor_read(${mall},${subject},${digest},false)`);
          requireAccess(visit.rowCount, 401);
          checked();
        }
        const prepared = await db.transaction(async (tx) => {
          const { v, row, request, context } = await prepare(tx, checked);
          // Local questions need just one locked session and one read of the conversation.
          if (!request.prior && request.useModel && provider) return { request, provider };
          const answer = await finishTurn(
            tx,
            v,
            row,
            request,
            request.prior ?? { mode: 'local' },
            progress,
            context,
          );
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
