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
import { classify, answer, needsInterpretation } from './agentTools.ts';

import { activate, memory, memoryQuery, record, snapshot, thread, type Visit } from './agentMemory.ts';
import { continuation, remember, redact } from './agentContext.ts';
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
  for (const op of ['complaint', 'support', 'inbox', 'read']) {
    const post = op === 'complaint' || op === 'read';
    app.route({
      method: post ? 'POST' : 'GET',
      url: '/v1/visitor/:mallId/' + op,
      config: { rateLimit: { max: op === 'complaint' ? 15 : 120, timeWindow: 60000 } },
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
    config: { rateLimit: { max: 90, timeWindow: 60000 } },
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
    config: { rateLimit: { max: 120, timeWindow: 60000 } },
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
  app.get(
    '/v1/visitor/:mallId/journey/route',
    { config: { rateLimit: { max: 90, timeWindow: 60000 } } },
    async (r) => {
      const q = directions.parse(r.query);
      return {
        ok: true,
        requestId: r.id,
        data: await authorized(r, (tx, v) => journey(tx, v, undefined, undefined, q)),
      };
    },
  );
  app.route({
    method: ['GET', 'POST'],
    url: '/v1/visitor/:mallId/memory',
    config: { rateLimit: { max: 100, timeWindow: 60000 } },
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
  app.post(
    '/v1/visitor/:mallId/impressions',
    { config: { rateLimit: { max: 90, timeWindow: 60000 } } },
    async (r) => {
      z.strictObject({}).parse(r.query);
      const { items } = z.strictObject({ items: z.array(z.uuid()).min(1).max(30) }).parse(r.body);
      return authorized(r, async (tx) => {
        await tx.execute(
          sql`select capture_views(array(select jsonb_array_elements_text(${JSON.stringify(items)}::jsonb)::uuid))`,
        );
        return { ok: true, requestId: r.id, data: { recorded: true } };
      });
    },
  );
  app.post(
    '/v1/visitor/:mallId/agent',
    { config: { rateLimit: { max: 60, timeWindow: 60000 } } },
    async (r, reply) => {
      const mall = mallOf(r);
      const { subject } = credentials(r, mall);
      const body = bodySchema.parse(r.body);
      const nonce = nonceOf(r);
      const signature = createHmac('sha256', secret).update(JSON.stringify(body)).digest('hex');
      const request = await authorized(r, async (tx, v) => {
        const session = v.id;
        const inserted =
          await tx.execute(sql`insert into agent_turn(mall_id,session_id,nonce,digest,conversation)
     values(${mall},${session},${nonce},${signature},${body.conversation}) on conflict do nothing`);
        const {
          rows: [turn],
        } = await tx.execute<{ id: string; digest: string; decision: Decision | null }>(
          sql`select id,digest,decision from agent_turn where session_id=${session} and nonce=${nonce}`,
        );
        requireAccess(turn && turn.digest === signature && (inserted.rowCount || turn.decision), 409);
        const row = await thread(tx, v, body.conversation, !!inserted.rowCount);
        const rev = turn.decision?.revision ?? body.revision ?? row.revision;
        const generation = turn.decision?.generation ?? body.generation ?? 1;
        requireAccess(
          row.revision === rev &&
            row.generation === generation &&
            (!turn.decision || turn.decision.revision !== undefined),
          409,
        );
        if (!turn.decision) await activate(tx, v, row.id);
        const { enabled, call } = await classify(tx, redact(body.message));
        const selection = turn.decision
          ? row.state
            ? { ...row.state, ambiguous: turn.decision.ambiguous }
            : undefined
          : continuation(redact(body.message), call, row.state);
        return {
          mall,
          subject,
          session,
          turn: turn.id,
          prior: turn.decision,
          rev,
          generation,
          selection,
          useModel:
            !selection &&
            enabled &&
            body.consent &&
            (!call.currencyRequested || call.currencyRequested === v.currency) &&
            needsInterpretation(call),
        };
      });
      async function run(progress?: (stage: string) => void) {
        let choice: Decision = request.prior ?? { mode: 'local' };
        if (!request.prior && request.useModel && provider) {
          progress?.('interpreting');
          const safe = redact(body.message);
          choice = await interpret(db, provider, request, safe);
        }
        progress?.('searching');
        return authorized(r, async (tx, v) => {
          requireAccess(request.session === v.id, 401);
          const row = await thread(tx, v, body.conversation);
          requireAccess(row.revision === request.rev && row.generation === request.generation, 409);
          const metrics = { searched: false, categories: new Set<string>(), eligible: new Set<string>() };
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
              const ids = (items: unknown[]) =>
                sql`array(select jsonb_array_elements_text(${JSON.stringify(items)}::jsonb)::uuid)`;
              await tx.execute(
                sql`select capture_search(${request.turn},${ids([...metrics.categories])},${ids([...metrics.eligible])},${ids(result.cards.map((c) => c.storeId).filter(Boolean))})`,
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
        });
      }
      if (r.headers.accept !== 'text/event-stream') return run();
      // Send only execution stages until authorization and the final transaction succeed.
      const events = new PassThrough();
      const frame = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
      const progress = (stage: string) => {
        if (!events.destroyed) events.write(frame('progress', { stage }));
      };
      progress('checking');
      void run(progress).then(
        (result) => events.end(frame('answer', result)),
        (e) => events.end(frame('error', { status: e instanceof Fault ? e.status : 503 })),
      );
      return reply.type('text/event-stream; charset=utf-8').header('x-accel-buffering', 'no').send(events);
    },
  );
}
