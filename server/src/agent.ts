import { Readable } from 'node:stream';
import { createHmac } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Fault, requireAccess } from './access.ts';
import { bind, type DB, type Tx } from './db.ts';
import { interpret, type Engine, type Intent, type Mode } from './agentProvider.ts';
import { classify, answer } from './agentTools.ts';

type Decision = { mode: Mode; call?: Intent };
const bodySchema = z.strictObject({
  message: z.string().trim().min(1).max(400),
  lang: z.enum(['ar', 'en']),
  conversation: z.uuid(),
  consent: z.boolean(),
});
// A phone that loses its connection repeats the same question. It joins the running one instead of being refused.
const running = new Map<string, Promise<unknown>>();
const perMinute = 20;
export function agentRoutes(
  app: FastifyInstance,
  db: DB,
  secret: string,
  provider: Engine | undefined,
  credentials: (r: FastifyRequest, mall: string) => { subject: string; digest: string },
) {
  app.post(
    '/v1/visitor/:mallId/agent',
    // Everyone on the mall Wi-Fi shares one address. Each visitor has a limit of their own below.
    { config: { rateLimit: { max: 6000, timeWindow: 60000 } } },
    async (r, reply) => {
      const { mallId: mall } = z.strictObject({ mallId: z.uuid() }).parse(r.params);
      const { subject, digest } = credentials(r, mall);
      const body = bodySchema.parse(r.body);
      const nonce = z.string().min(8).max(128).parse(r.headers['idempotency-key']);
      const signature = createHmac('sha256', secret).update(JSON.stringify(body)).digest('hex');
      async function authorized<T>(work: (tx: Tx, session: string) => Promise<T>, snapshot = false) {
        return db.transaction(
          async (tx) => {
            await bind(tx, 'mall', mall);
            await bind(tx, 'subject', subject);
            const {
              rows: [session],
            } = await tx.execute<{
              id: string;
            }>(sql`select v.id from guest_session v join mall m on m.id=v.mall_id
     where v.token_digest=${digest} and v.mall_id=${mall} and v.expires_at>now() and v.revoked_at is null and m.active and (m.saas_end is null or m.saas_end>now())`);
            requireAccess(session, 401);
            await bind(tx, 'visit', session.id);
            return work(tx, session.id);
          },
          snapshot ? { isolationLevel: 'repeatable read' } : undefined,
        );
      }
      const open = () =>
        authorized(async (tx, session) => {
          const inserted =
            await tx.execute(sql`insert into agent_turn(mall_id,session_id,nonce,digest,conversation)
     values(${mall},${session},${nonce},${signature},${body.conversation}) on conflict do nothing`);
          const {
            rows: [turn],
          } = await tx.execute<{ id: string; digest: string; decision: Decision | null }>(
            sql`select id,digest,decision from agent_turn where session_id=${session} and nonce=${nonce}`,
          );
          requireAccess(turn && turn.digest === signature, 409);
          if (inserted.rowCount) {
            const {
              rows: [recent],
            } = await tx.execute<{ n: number }>(
              sql`select count(*)::int as n from agent_turn where session_id=${session} and created_at>now()-interval '1 minute'`,
            );
            requireAccess(recent.n <= perMinute, 429);
          }
          const { enabled, call } = await classify(tx, body.message);
          return {
            mall,
            subject,
            session,
            turn: turn.id,
            prior: turn.decision,
            // Without a decision the first run was cut off, perhaps after paying. Finish it without paying again.
            useModel: !!inserted.rowCount && enabled && body.consent && call.tool === 'recommend',
          };
        });
      async function answerOnce(request: Awaited<ReturnType<typeof open>>) {
        let choice: Decision = request.prior ?? { mode: 'local' };
        if (!request.prior && request.useModel && provider) {
          const safe = body.message
            .replace(/[\w.+-]+@[\w.-]+/g, '…')
            .replace(/(?:[+٠-٩۰-۹\d][- .]*){7,}/g, '…');
          choice = await interpret(db, provider, request, safe);
        }
        return authorized(async (tx, session) => {
          requireAccess(request.session === session, 401);
          if (!request.prior) {
            const clean = choice.call ? { ...choice, call: { ...choice.call, anchor: '' } } : choice;
            requireAccess(
              (
                await tx.execute(
                  sql`update agent_turn set decision=${JSON.stringify(clean)}::jsonb where id=${request.turn} and decision is null`,
                )
              ).rowCount,
              409,
            );
          }
          const data = await answer(tx, session, body.message, body.lang, choice.mode, choice.call);
          return {
            ok: true,
            requestId: r.id,
            data: { ...data, messageId: request.turn, conversationId: body.conversation },
          };
        }, true);
      }
      const key = JSON.stringify([mall, digest, nonce, signature]);
      let work = running.get(key) as ReturnType<typeof answerOnce> | undefined;
      if (!work) {
        const opened = open();
        work = opened.then(answerOnce);
        running.set(key, work);
        const done = () => running.delete(key);
        work.then(done, done);
        // Refusals such as an ended visit are answered before the stream starts.
        await opened;
      }
      const result = work;
      if (r.headers.accept !== 'text/event-stream') return result;
      async function* events() {
        yield 'event: progress\ndata: {"stage":"checking"}\n\n';
        try {
          yield 'event: answer\ndata: ' + JSON.stringify(await result) + '\n\n';
        } catch (e) {
          yield (
            'event: error\ndata: ' + JSON.stringify({ status: e instanceof Fault ? e.status : 503 }) + '\n\n'
          );
        }
      }
      return reply
        .type('text/event-stream; charset=utf-8')
        .header('x-accel-buffering', 'no')
        .send(Readable.from(events()));
    },
  );
}
