import { agentRoutes } from './agent.ts';
import type { Engine } from './agentProvider.ts';
import { catalogVisitor } from './catalog.ts';
import { anchor, slug, directory, route } from './directory.ts';
import { randomBytes, createHmac } from 'node:crypto';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { bind, type DB } from './db.ts';
import { requireAccess } from './access.ts';
import type { Settings } from './identity.ts';

type Visit = { id: string; visitorId: string; expiresAt: string };
const token = () => randomBytes(32).toString('hex');
const read = (r: FastifyRequest, name: string) =>
  r.headers.cookie
    ?.split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith(name + '='))
    ?.slice(name.length + 1);
const opaque = z.string().regex(/^[0-9a-f]{64}$/);

export function guestRoutes(app: FastifyInstance, db: DB, config: Settings, provider?: Engine) {
  const digest = (value: string) => createHmac('sha256', config.secret).update(value).digest('hex');
  const cookie = (reply: FastifyReply, name: string, value: string, age: number) =>
    reply.header(
      'set-cookie',
      name +
        '=' +
        value +
        '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
        age +
        (config.origin.startsWith('https:') ? '; Secure' : ''),
    );
  agentRoutes(app, db, config.secret, provider, (r, mall) => {
    const device = opaque.safeParse(read(r, 'icon_device')).data;
    const token = opaque.safeParse(read(r, 'icon_guest_' + mall)).data;
    requireAccess(device && token, 401);
    return { subject: digest(mall + ':' + device), digest: digest(token) };
  });
  const endpoint = '/v1/visitor/:mallId/session';
  for (const view of ['directory', 'route', 'catalog'] as const) {
    // Everyone on the mall Wi-Fi shares one address, and open pages refresh every minute.
    const shared = { config: { rateLimit: { max: 6000, timeWindow: 60000 } } };
    app.get('/v1/visitor/:mallId/' + view, shared, async (r) => {
      const { mallId } = z.strictObject({ mallId: z.uuid() }).parse(r.params);
      const device = opaque.safeParse(read(r, 'icon_device')).data;
      const bearer = opaque.safeParse(read(r, 'icon_guest_' + mallId)).data;
      requireAccess(device && bearer, 401);
      const data = await db.transaction(
        async (tx) => {
          await bind(tx, 'mall', mallId);
          await bind(tx, 'subject', digest(mallId + ':' + device));
          const {
            rows: [visit],
          } = await tx.execute<{ id: string }>(
            sql`select g.id from guest_session g join mall x on x.id=g.mall_id where g.token_digest=${digest(bearer)} and g.revoked_at is null and g.expires_at>now() and x.active and (x.saas_end is null or x.saas_end>now())`,
          );
          requireAccess(visit, 401);
          await bind(tx, 'visit', visit.id);
          if (view === 'catalog') return catalogVisitor(tx, r.query, mallId, visit.id, config.secret);
          return view === 'directory' ? directory(tx, visit.id, r.query, config.secret) : route(tx, r.query);
        },
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      );
      return { ok: true, requestId: r.id, data };
    });
  }
  for (const method of ['POST', 'GET', 'DELETE'] as const) {
    app.route({
      method,
      url: endpoint,
      handler: async (r, reply) => {
        const { mallId } = z.strictObject({ mallId: z.uuid() }).parse(r.params);
        if (method === 'DELETE') requireAccess(r.headers.origin === config.origin);
        const zone =
          method === 'POST' ? z.strictObject({ zone: slug.optional() }).parse(r.body).zone : undefined;
        const device = opaque.safeParse(read(r, 'icon_device')).data;
        const cookieName = 'icon_guest_' + mallId;
        const bearer = opaque.safeParse(read(r, cookieName)).data;
        const create = method === 'POST';
        requireAccess(create || (device && bearer), 401);
        const subjectToken = device ?? token();
        const subject = digest(mallId + ':' + subjectToken);
        const issued = token();
        const data = await db.transaction(async (tx) => {
          await bind(tx, 'mall', mallId);
          await bind(tx, 'subject', subject);
          const {
            rows: [mall],
          } = await tx.execute(
            sql`select name from mall where id=${mallId} and active and (saas_end is null or saas_end>now())`,
          );
          requireAccess(mall, 404);
          if (bearer) {
            const {
              rows: [active],
            } =
              await tx.execute<Visit>(sql`select id,visitor_id as "visitorId",floor(extract(epoch from expires_at)*1000)::bigint as "expiresAt"
            from guest_session where token_digest=${digest(bearer)} and revoked_at is null and expires_at>now()`);
            if (active) {
              if (method === 'DELETE')
                await tx.execute(sql`update guest_session set revoked_at=now() where id=${active.id}`);
              let { expiresAt } = active;
              if (create && Number(expiresAt) - Date.now() < 20 * 60000) {
                const {
                  rows: [longer],
                } = await tx.execute<{ expiresAt: string }>(sql`update guest_session
                  set expires_at=greatest(expires_at,least(now()+interval '30 minutes',started_at+interval '12 hours'))
                  where id=${active.id} returning floor(extract(epoch from expires_at)*1000)::bigint as "expiresAt"`);
                expiresAt = longer.expiresAt;
              }
              return {
                ...active,
                expiresAt,
                location: method === 'DELETE' ? null : await anchor(tx, active.id, zone),
                mallName: mall.name,
                created: false,
              };
            }
          }
          requireAccess(create, 401);
          await tx.execute(
            sql`insert into guest(mall_id,subject) values(${mallId},${subject}) on conflict do nothing`,
          );
          const {
            rows: [session],
          } =
            await tx.execute<Visit>(sql`insert into guest_session(mall_id,visitor_id,token_digest,expires_at)
          select mall_id,id,${digest(issued)},now()+interval '30 minutes' from guest where subject=${subject}
          returning id,visitor_id as "visitorId",floor(extract(epoch from expires_at)*1000)::bigint as "expiresAt"`);
          return {
            ...session,
            location: await anchor(tx, session.id, zone),
            mallName: mall.name,
            created: true,
          };
        });
        if (data.created) {
          if (!device) cookie(reply, 'icon_device', subjectToken, 86400 * 30);
          cookie(reply, cookieName, issued, 1800);
        }
        if (create && !data.created && bearer)
          cookie(reply, cookieName, bearer, Math.max(1, Math.ceil((Number(data.expiresAt) - Date.now()) / 1000)));
        if (method === 'DELETE') cookie(reply, cookieName, '', 0);
        return {
          ok: true,
          requestId: r.id,
          data:
            method === 'DELETE'
              ? { signedOut: true }
              : {
                  role: 'visitor',
                  location: data.location,
                  mallName: data.mallName,
                  mallId,
                  visitorId: data.visitorId,
                  sessionId: data.id,
                  expiresAt: Number(data.expiresAt),
                },
        };
      },
    });
  }
}
