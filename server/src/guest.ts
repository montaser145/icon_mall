import { policy } from './agentSettings.ts';
import { agentRoutes, perVisit } from './agent.ts';
import type { Engine } from './agentProvider.ts';
import { catalogVisitor, type MallClock } from './catalog.ts';
import {
  anchor,
  slug,
  directory,
  route,
  cachedRoute,
  visitMarker,
  overview,
  listed,
  position,
  type Marker,
} from './directory.ts';
import { randomUUID, randomBytes, createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { bindGuest, type DB, type Tx } from './db.ts';
import { requireAccess } from './access.ts';
import type { Settings } from './identity.ts';

type Visit = { id: string; visitorId: string; expiresAt: string; asOf: string };
const token = () => randomBytes(32).toString('hex');
const read = (r: FastifyRequest, name: string) =>
  r.headers.cookie
    ?.split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith(name + '='))
    ?.slice(name.length + 1);
const mallParams = z.strictObject({ mallId: z.uuid() });
const entryInput = z.union([
  z.strictObject({ zone: slug.optional() }),
  z.strictObject({ activity: z.uuid() }),
]);
const opaque = z.string().regex(/^[0-9a-f]{64}$/);

// Separate issued visitor sessions on shared mall Wi-Fi. This ticket only
// selects a rate bucket, never grants access. Anonymous entry and staff stay IP-limited.
const ticket = (secret: string, mall: string, bearer: string, until: string) =>
  createHmac('sha256', secret).update(`limit:${mall}:${bearer}:${until}`).digest('hex');
export function rateBucket(r: FastifyRequest, secret: string) {
  const path = r.routeOptions.url;
  if (!path?.startsWith('/v1/visitor/:mallId/')) return r.ip;
  const mall = (r.params as { mallId: string }).mallId;
  const bearer = read(r, 'icon_guest_' + mall);
  const proof = read(r, 'icon_limit_' + mall)?.match(/^(\d{13})\.([0-9a-f]{64})$/);
  if (!bearer || !proof || Number(proof[1]) <= Date.now()) return r.ip;
  const expected = ticket(secret, mall, bearer, proof[1]);
  return timingSafeEqual(Buffer.from(expected), Buffer.from(proof[2])) ? 'visit:' + expected : r.ip;
}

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
  // Share the verified origin with directions, the assistant and the active journey.
  // A manual starting point is not a completed stop. A later QR or arrival replaces it.
  app.post('/v1/visitor/:mallId/location', { config: { rateLimit: perVisit } }, async (r) => {
    const { mallId } = mallParams.parse(r.params);
    const input = z
      .strictObject({ version: z.uuid(), revision: z.int().nonnegative(), node: z.uuid().nullable() })
      .parse(r.body);
    const device = opaque.safeParse(read(r, 'icon_device')).data;
    const bearer = opaque.safeParse(read(r, 'icon_guest_' + mallId)).data;
    requireAccess(device && bearer, 401);
    const data = await db.transaction(async (tx) => {
      const {
        rows: [v],
      } = await tx.execute<{
        id: string;
        map_id: string;
        revision: number;
        asset: string;
        generation: string;
      }>(sql`select * from visitor_read(${mallId},${digest(mallId + ':' + device)},${digest(bearer)},true)`);
      requireAccess(v, 401);
      requireAccess(v.map_id === input.version && v.revision === input.revision, 409);
      const map = { id: v.map_id, revision: v.revision, asset: v.asset, generation: v.generation };
      const stores = await listed(tx, map);
      if (input.node)
        requireAccess(
          stores.some((s) => s.nodeId === input.node && s.shapeId) ||
            (await overview(tx, map)).places.some((p) => p.id === input.node),
          404,
        );
      const saved =
        await tx.execute(sql`update guest_session set arrived_map=${input.node ? map.id : null}, arrived_node=${input.node},arrived_revision=null,qr_id=null
        where id=${v.id} and expires_at>clock_timestamp() and revoked_at is null and exists(select 1 from map_version where id=${map.id} and published_at is not null and revision=${map.revision}) returning id`);
      requireAccess(saved.rows.length, 409);
      return { location: await position(tx, v.id, map, stores) };
    });
    return { ok: true, requestId: r.id, data };
  });
  for (const view of ['directory', 'route', 'catalog', 'home'] as const) {
    // Everyone on the mall Wi-Fi shares one address, and open pages refresh every minute.
    const shared = { config: { rateLimit: perVisit } };
    app.get('/v1/visitor/:mallId/' + view, shared, async (r) => {
      const { mallId } = mallParams.parse(r.params);
      const device = opaque.safeParse(read(r, 'icon_device')).data;
      const bearer = opaque.safeParse(read(r, 'icon_guest_' + mallId)).data;
      requireAccess(device && bearer, 401);
      const mapView = view === 'directory' || view === 'route';
      const readVisit = async (source: Pick<Tx, 'execute'>) => {
        const {
          rows: [visit],
        } = await source.execute<
          MallClock & {
            id: string;
            marker: Marker | null;
            map_id: string | null;
            revision: number;
            asset: string;
            generation: string;
          }
        >(
          sql`select v.*, ${view === 'directory' ? visitMarker : sql`null`} as marker from visitor_read(${mallId},${digest(mallId + ':' + device)},${digest(bearer)},${mapView}) v`,
        );
        requireAccess(visit, 401);
        return visit;
      };
      const mapOf = (visit: Awaited<ReturnType<typeof readVisit>>) => {
        requireAccess(visit.map_id, 404);
        return {
          id: visit.map_id,
          revision: visit.revision,
          asset: visit.asset,
          generation: visit.generation,
        };
      };
      if (mapView) {
        const visit = await readVisit(db);
        const map = mapOf(visit);
        const warm =
          view === 'route'
            ? await cachedRoute(r.query, map)
            : await directory(null, visit.id, r.query, config.secret, visit, map, visit.marker);
        if (warm) return { ok: true, requestId: r.id, data: warm };
      }
      // A miss requires a fresh scope and a consistent snapshot for every geometry query.
      const data = await db.transaction(
        async (tx) => {
          const visit = await readVisit(tx);
          if (view === 'home') {
            z.strictObject({}).parse(r.query);
            const clock = { asOf: Number(visit.ms), timezone: visit.timezone };
            const { rows: categories } = await tx.execute(
              sql`select id,name from directory_category where mall_id=${mallId} order by name->>'ar',id`,
            );
            const { settings } = await policy(tx, false);
            // Public fields only. Never expose inference policy, overrides or spending limits.
            const events = settings.events
              .filter((e) => e.from <= clock.asOf && e.until > clock.asOf)
              .map(({ name, location, until }) => ({ name, location, until }))
              .sort((a, b) => a.until - b.until);
            return { ...clock, categories, hours: settings.hours, events };
          }
          if (view === 'catalog') return catalogVisitor(tx, r.query, mallId, visit.id, config.secret, visit);
          const map = mapOf(visit);
          if (view === 'route') return route(tx, r.query, map);
          requireAccess(visit.marker, 401);
          return directory(tx, visit.id, r.query, config.secret, visit, map, visit.marker);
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
        const { mallId } = mallParams.parse(r.params);
        if (method === 'DELETE') requireAccess(r.headers.origin === config.origin);
        const input = method === 'POST' ? entryInput.parse(r.body) : {};
        const zone = 'zone' in input ? input.zone : undefined;
        const activity = 'activity' in input ? input.activity : undefined;
        const device = opaque.safeParse(read(r, 'icon_device')).data;
        const cookieName = 'icon_guest_' + mallId;
        const bearer = opaque.safeParse(read(r, cookieName)).data;
        const create = method === 'POST' && !activity;
        requireAccess(create || (device && bearer), 401);
        const subjectToken = device ?? token();
        const subject = digest(mallId + ':' + subjectToken);
        const issued = token();
        const scanKey = (id: string) =>
          digest('entry:' + id + ':' + String(r.headers['idempotency-key']).trim());
        const scanValue = (id: string) => digest('zone:' + id + ':' + zone);
        const start = async (source: Pick<Tx, 'execute'>) => {
          requireAccess(create, 401);
          const id = randomUUID();
          const {
            rows: [session],
          } = await source.execute<
            Visit & { mallName: string; location: Awaited<ReturnType<typeof anchor>> }
          >(
            sql`select * from start_visit(${mallId},${subject},${digest(issued)},${id},
              ${zone ?? null},${zone ? scanKey(id) : null},${zone ? scanValue(id) : null})`,
          );
          requireAccess(session, 404);
          return { ...session, created: true };
        };
        const locate = async (tx: Tx, id: string) => {
          if (!zone) return anchor(tx, id);
          // Serialise scans on this visit. A delayed retry must not undo a subsequent scan.
          const key = scanKey(id);
          const value = scanValue(id);
          const {
            rows: [scan],
          } = await tx.execute<{
            prior: string | null;
            full: boolean;
          }>(sql`select entry_keys->>${key}::text as prior,
            pg_column_size(entry_keys)>20000 as "full" from guest_session where id=${id} and revoked_at is null and expires_at>clock_timestamp() for update`);
          requireAccess(scan, 401);
          if (scan.prior) {
            requireAccess(scan.prior === value, 409);
            return anchor(tx, id);
          }
          requireAccess(!scan.full, 429);
          return anchor(tx, id, { zone, key, value });
        };
        const data = !bearer
          ? await start(db)
          : await db.transaction(async (tx) => {
              await bindGuest(tx, mallId, subject);
              const {
                rows: [mall],
              } = await tx.execute(
                sql`select name from mall where id=${mallId} and active and (saas_end is null or saas_end>now())`,
              );
              requireAccess(mall, 404);
              const {
                rows: [active],
              } =
                await tx.execute<Visit>(sql`select id,visitor_id as "visitorId",floor(extract(epoch from expires_at)*1000)::bigint as "expiresAt",floor(extract(epoch from clock_timestamp())*1000)::bigint as "asOf"
            from guest_session where token_digest=${digest(bearer)} and revoked_at is null and expires_at>clock_timestamp() for update`);
              if (active) {
                requireAccess(!activity || activity === active.id, 401);
                // Activity and scans renew at once, opening the page again only in the last 20 minutes. Never past 12 hours.
                if (
                  activity ||
                  zone ||
                  (create && Number(active.expiresAt) - Number(active.asOf) < 20 * 60000)
                ) {
                  const {
                    rows: [extended],
                  } =
                    await tx.execute<Visit>(sql`update guest_session set expires_at=greatest(expires_at,least(clock_timestamp()+interval '30 minutes',started_at+interval '12 hours'))
                  where id=${active.id} and expires_at>clock_timestamp() and revoked_at is null
                  returning floor(extract(epoch from expires_at)*1000)::bigint as "expiresAt",floor(extract(epoch from clock_timestamp())*1000)::bigint as "asOf"`);
                  requireAccess(extended, 401);
                  Object.assign(active, extended);
                }
                if (method === 'DELETE')
                  await tx.execute(sql`update guest_session set revoked_at=now() where id=${active.id}`);
                return {
                  ...active,
                  location: method === 'DELETE' ? null : await locate(tx, active.id),
                  mallName: mall.name,
                  created: false,
                };
              }
              return start(tx);
            });
        if (data.created) {
          if (!device) cookie(reply, 'icon_device', subjectToken, 86400 * 30);
          cookie(reply, cookieName, issued, 1800);
        }
        // Renewed together with the visit, which lasts longer than its first half hour.
        const holder = data.created ? issued : bearer;
        if (method === 'POST' && holder) {
          const until = String(data.expiresAt);
          cookie(
            reply,
            'icon_limit_' + mallId,
            until + '.' + ticket(config.secret, mallId, holder, until),
            Math.max(1, Math.ceil((Number(until) - Date.now()) / 1000)),
          );
        }
        if (method === 'DELETE') {
          cookie(reply, cookieName, '', 0);
          cookie(reply, 'icon_limit_' + mallId, '', 0);
        }
        if (method === 'POST' && !data.created && bearer)
          cookie(
            reply,
            cookieName,
            bearer,
            Math.max(1, Math.ceil((Number(data.expiresAt) - Date.now()) / 1000)),
          );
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
                  asOf: Number(data.asOf),
                },
        };
      },
    });
  }
}
