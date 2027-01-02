import { management, manage } from './manage.ts';
import { reports } from './reports.ts';
import { operationView, operations, operationCommand } from './operations.ts';
import { storeAvailability, campaignOps, campaignView, campaignCommand } from './campaigns.ts';
import { register, activity } from './coupons.ts';
import { controls, updateControls } from './agentSettings.ts';
import type { Engine } from './agentProvider.ts';
import { billingOps, billingView, billingCommand } from './billing.ts';
import { catalogOps, catalogCommand, catalogStaff } from './catalog.ts';
import { structure, editStructure, forgetPublished } from './directory.ts';
import { randomUUID, createHmac } from 'node:crypto';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import rateLimit, { normalizeIP } from '@fastify/rate-limit';
import { z } from 'zod';
import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { hashPassword } from 'better-auth/crypto';
import { bind, checkRuntime, database, type Tx } from './db.ts';
import { code, identity, password, phone, type Settings, type Sender } from './identity.ts';
import {
  audit,
  credentialsChanged,
  changeAccess,
  Fault,
  loadContext,
  contextVersion,
  once,
  reason,
  requireAccess,
  resolve,
  staff,
  view,
  type Context,
} from './access.ts';
import { guestRoutes, rateBucket } from './guest.ts';

const headersFor = (r: FastifyRequest) => new Headers({ cookie: r.headers.cookie ?? '' });
const empty = z.strictObject({});
const path = '/v1/commands/auth/';
// A whole mall can share one public address (its Wi-Fi). Accounts are protected by throttle(), so this only stops floods.
const limited = { config: { rateLimit: { max: 60, timeWindow: 60000 } } };
const key = (r: FastifyRequest) => z.string().trim().min(8).max(128).parse(r.headers['idempotency-key']);
const revision = (r: FastifyRequest) =>
  z
    .string()
    .regex(/^[1-9]\d{0,8}$/)
    .parse(r.headers['if-match']);
function forward(reply: FastifyReply, res: Response) {
  for (const cookie of res.headers.getSetCookie()) reply.header('set-cookie', cookie);
}
async function checked(res: Response) {
  requireAccess(res.ok, res.status >= 500 ? 503 : res.status === 429 ? 429 : 401);
  return res.json();
}
export async function buildApp(
  pool: pg.Pool,
  config: Settings,
  sender?: Sender,
  provider?: Engine,
  // For the readiness page of the mall. It never decides whether the server takes visitors.
  upkeep: () => boolean = () => true,
) {
  await checkRuntime(pool);
  // Do not wait for the provider. Its delay or failure would reveal which phone numbers have an account.
  const send: Sender | undefined =
    sender &&
    (async (message) => {
      void sender(message).catch((error) => console.error('SMS delivery failed', reason(error)));
    });
  const db = database(pool);
  const auth = identity(pool, config, send).api;
  const app = Fastify({
    bodyLimit: 16384,
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    trustProxy: config.proxies?.length ? config.proxies : false,
    requestTimeout: 15000,
  });
  // A visit with a ticket of ours counts by itself: one busy phone does not use up the limit of the mall Wi-Fi.
  // Everything else counts by address, with room for a full mall behind one.
  await app.register(rateLimit, {
    max: 1200,
    timeWindow: 60000,
    keyGenerator: (r) => rateBucket(r, config.secret),
  });
  app.addHook('onRequest', async (r, reply) => {
    reply
      .header('cache-control', 'no-store')
      .header('x-request-id', r.id)
      .header('x-content-type-options', 'nosniff')
      .header('cross-origin-resource-policy', 'same-origin')
      .header('referrer-policy', 'no-referrer')
      .header('content-security-policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    requireAccess(r.headers['sec-fetch-site'] !== 'cross-site');
    if (r.method === 'POST') {
      requireAccess(r.headers.origin === config.origin);
      requireAccess(r.headers['content-type']?.split(';')[0].trim() === 'application/json', 415);
      key(r);
    }
  });
  app.setErrorHandler((err, req, reply) => {
    const status =
      err instanceof Fault
        ? err.status
        : err instanceof z.ZodError
          ? 422
          : err instanceof Error &&
              'statusCode' in err &&
              typeof err.statusCode === 'number' &&
              err.statusCode < 500
            ? err.statusCode
            : 503;
    const codes: Record<number, string> = {
      400: 'invalid',
      401: 'unauthenticated',
      403: 'forbidden',
      404: 'missing',
      409: 'stale',
      410: 'expired',
      413: 'invalid',
      415: 'invalid',
      422: 'invalid',
      429: 'limit',
    };
    if (status >= 500 && !(err instanceof Fault)) console.error('API unavailable', req.id, reason(err));
    reply.code(status).send({
      ok: false,
      code: codes[status] ?? 'unavailable',
      requestId: req.id,
    });
  });
  app.setNotFoundHandler({ preHandler: app.rateLimit() }, async () => {
    throw new Fault(404);
  });
  const result = <T>(r: FastifyRequest, data: T) => ({
    ok: true,
    data,
    requestId: r.id,
  });
  async function scoped<T>(r: FastifyRequest, run: (tx: Tx, c: Context) => Promise<T>) {
    const session = await auth.getSession({ headers: headersFor(r) });
    requireAccess(session, 401);
    return result(
      r,
      await db.transaction(async (tx) => {
        const c = await loadContext(tx, session, r.method !== 'GET');
        if (r.routeOptions.url !== '/v1/session')
          requireAccess(r.headers['x-icon-context'] === contextVersion(c), 409);
        return run(tx, c);
      }),
    );
  }
  // Never forward auth response bodies or bearer tokens to the client.
  async function signIn(
    r: FastifyRequest,
    reply: FastifyReply,
    res: Response,
    method: 'login' | 'mfa' | 'recover',
    totp?: string,
  ) {
    const assured = method !== 'login';
    const body = await checked(res);
    if (body.twoFactorRedirect) {
      forward(reply, res);
      return result(r, { step: 'verify-mfa' });
    }
    const cookies = res.headers
      .getSetCookie()
      .map((s) => s.split(';')[0])
      .join('; ');
    const headers = cookies ? new Headers({ cookie: cookies }) : headersFor(r);
    const s = await auth.getSession({ headers });
    requireAccess(s, 401);
    const info = await db
      .transaction(async (tx) => {
        await bind(tx, 'actor', s.user.id);
        await bind(tx, 'sid', s.session.id);
        if (totp) {
          const digest = createHmac('sha256', config.secret)
            .update(s.user.id + totp)
            .digest('hex');
          await tx.execute(
            sql`delete from totp_used where user_id=${s.user.id} and at<now()-interval '5 minutes'`,
          );
          const fresh = await tx.execute(
            sql`insert into totp_used(user_id,digest) values(${s.user.id},${digest}) on conflict do nothing`,
          );
          requireAccess(fresh.rowCount, 401);
        }
        await tx.execute(sql`insert into auth_context(session_id,assured) values(${s.session.id},${assured})
        on conflict(session_id) do update set assured=auth_context.assured or excluded.assured`);
        const c = await loadContext(tx, s);
        if (!c.platform_owner && !c.selection && c.members.length === 1) {
          c.selection = c.members[0].id;
          await tx.execute(sql`update auth_context set selection=${c.selection} where session_id=${c.sid}`);
        }
        await audit(tx, c.user, null, method, null);
        return view(tx, c);
      })
      .catch(async (error) => {
        // The library already stored a session. Do not leave it behind when sign-in is refused.
        if (cookies) await pool.query('delete from "session" where id=$1', [s.session.id]);
        throw error;
      });
    forward(reply, res);
    return result(r, info);
  }
  // A second bound independent of client IP, shared across application instances.
  async function throttle(value: string, limit: number) {
    const bucket = createHmac('sha256', config.secret).update(value).digest('hex');
    const hit = await pool.query(
      `insert into login_limit as l(bucket,hits,until_at) values($1,1,now()+interval '5 minutes')
      on conflict(bucket) do update set hits=case when l.until_at<=now() then 1 else l.hits+1 end,
      until_at=case when l.until_at<=now() then excluded.until_at else l.until_at end returning hits`,
      [bucket],
    );
    requireAccess(hit.rows[0].hits <= limit, 429);
  }
  app.get('/health/live', { config: { rateLimit: false } }, async () => ({
    ok: true,
  }));
  let checking: Promise<void> | undefined;
  app.get('/health/ready', async () => {
    // Several probes at the same moment share one look at the catalogue.
    checking ??= checkRuntime(pool).finally(() => (checking = undefined));
    try {
      await checking;
    } catch {
      throw new Fault(503);
    }
    return { ok: true };
  });
  app.get('/v1/identity/options', async (r) => result(r, { sms: !!send }));
  app.get('/v1/views/manage', (r) =>
    scoped(r, async (tx, c) => management(tx, await resolve(tx, c), r.query, provider)),
  );
  app.post('/v1/commands/manage', { config: { rateLimit: { max: 30, timeWindow: 60000 } } }, (r) =>
    scoped(r, async (tx, c) => manage(tx, await resolve(tx, c), key(r), r.body, config.secret, provider)),
  );
  app.get('/v1/platform/malls', (r) =>
    scoped(r, async (tx, c) => {
      requireAccess(c.platform_owner && !c.step && !c.preview);
      return (
        await tx.execute(
          sql`select id,name,(active and (saas_end is null or saas_end>now())) as active from mall order by name,id`,
        )
      ).rows;
    }),
  );
  for (const viewName of ['support', 'inbox', 'audit']) {
    app.get('/v1/views/' + viewName, (r) =>
      scoped(r, async (tx, c) => operationView(tx, await resolve(tx, c), viewName, r.query)),
    );
  }
  for (const op of operations) {
    app.post('/v1/commands/' + op, (r) => {
      z.strictObject({}).parse(r.query);
      return scoped(r, async (tx, c) =>
        operationCommand(
          tx,
          await resolve(tx, c),
          key(r),
          r.headers['if-match'] === undefined ? null : revision(r),
          op,
          r.body,
        ),
      );
    });
  }
  app.get('/v1/views/pilot', async (r) => {
    z.strictObject({}).parse(r.query);
    return scoped(r, async (tx, c) => {
      const actor = await resolve(tx, c);
      requireAccess(
        actor.role === 'admin' &&
          !actor.preview &&
          !actor.storeId &&
          actor.mallId &&
          (['staff', 'structure', 'moderation', 'subs', 'ai'] as const).every((p) =>
            actor.permissions.includes(p),
          ),
      );
      const {
        rows: [row],
      } = await tx.execute<{ snapshot: { shops: { id: string }[] } | null }>(
        sql`select pilot_snapshot() as snapshot`,
      );
      requireAccess(row?.snapshot);
      const available = await storeAvailability(tx);
      return {
        ...row.snapshot,
        shops: row.snapshot.shops.map((s) => ({ ...s, openNow: available.get(s.id) ?? false })),
        providerConfigured: !!provider,
        maintenance: upkeep(),
      };
    });
  });
  app.get('/v1/views/reports', (r) => scoped(r, async (tx, c) => reports(tx, await resolve(tx, c), r.query)));
  app.get('/v1/views/campaigns', (r) =>
    scoped(r, async (tx, c) => campaignView(tx, await resolve(tx, c), r.query)),
  );
  for (const op of campaignOps)
    app.post('/v1/commands/' + op, (r) =>
      scoped(r, async (tx, c) =>
        campaignCommand(
          tx,
          await resolve(tx, c),
          key(r),
          r.headers['if-match'] === undefined ? null : revision(r),
          op,
          r.body,
        ),
      ),
    );
  app.get('/v1/views/billing', (r) =>
    scoped(r, async (tx, c) => billingView(tx, await resolve(tx, c), r.query)),
  );
  for (const op of billingOps)
    app.post('/v1/commands/' + op, (r) =>
      scoped(r, async (tx, c) =>
        billingCommand(
          tx,
          await resolve(tx, c),
          key(r),
          r.headers['if-match'] === undefined ? null : revision(r),
          op,
          r.body,
        ),
      ).finally(forgetPublished),
    );
  // All cashiers of the mall may share one address. Wrong codes are limited per cashier in the database.
  const registers = { config: { rateLimit: { max: 6000, timeWindow: 60000 } } };
  for (const op of ['check', 'redeem'] as const)
    app.post('/v1/commands/shop/' + op, registers, (r) => {
      z.strictObject({}).parse(r.query);
      return scoped(r, async (tx, c) =>
        register(tx, await resolve(tx, c), op, r.body, key(r), config.secret),
      );
    });
  app.get('/v1/views/coupons', (r) => {
    z.strictObject({}).parse(r.query);
    return scoped(r, async (tx, c) => activity(tx, await resolve(tx, c)));
  });
  app.get('/v1/views/dashboard', (r) =>
    scoped(r, async (tx, c) => {
      const a = await resolve(tx, c);
      if (a.permissions.includes('platform')) {
        const { rows } = await tx.execute(sql`select count(*)::int as malls,
          count(*) filter (where active and (saas_end is null or saas_end>now()))::int as active
          from mall`);
        return rows[0];
      }
      requireAccess(
        a.mallId &&
          a.permissions.some((p) =>
            ['m.offers', 'm.products', 'm.store', 'moderation', 'content'].includes(p),
          ),
      );
      // Counts follow the same draft visibility and store boundary as catalogStaff.
      const { rows } = await tx.execute(sql`select
        count(*) filter (where kind='offer')::int as offers,
        count(*) filter (where kind='product')::int as products,
        count(*) filter (where state='pending')::int as pending,
        count(*) filter (where state='rejected')::int as rejected,
        coalesce((select features from catalog_grant where mall_id=${a.mallId} and store_id=${a.storeId}
          and state='active' and starts_at<=now() and now()<ends_at),'{}') as features
        from catalog_item where mall_id=${a.mallId}
        and ${a.storeId ? sql`store_id=${a.storeId}` : sql`(state<>'draft' or approved is not null)`}`);
      return rows[0];
    }),
  );
  // Photos are addressed by the SHA-256 of their bytes, so they never change and the address cannot be guessed.
  const photos = { config: { rateLimit: { max: 6000, timeWindow: 60000 } } };
  app.get('/v1/media/:mallId/:storeId/:digest', photos, async (r, reply) => {
    const { mallId, storeId, digest } = z
      .strictObject({
        mallId: z.uuid(),
        storeId: z.uuid(),
        digest: z.string().regex(/^[0-9a-f]{64}$/),
      })
      .parse(r.params);
    const found = await pool.query('select catalog_photo($1,$2,$3) as body', [mallId, storeId, digest]);
    requireAccess(found.rows[0].body, 404);
    return reply
      .header('cache-control', 'public, max-age=31536000, immutable')
      .header('content-security-policy', "default-src 'none'")
      .type('image/jpeg')
      .send(found.rows[0].body);
  });
  app.get('/v1/views/catalog', (r) =>
    scoped(r, async (tx, c) => catalogStaff(tx, await resolve(tx, c), r.query, config.secret)),
  );
  for (const op of catalogOps)
    app.post('/v1/commands/' + op, { bodyLimit: 150000 }, (r) =>
      scoped(r, async (tx, c) =>
        catalogCommand(
          tx,
          await resolve(tx, c),
          key(r),
          r.headers['if-match'] === undefined ? null : revision(r),
          op,
          r.body,
        ),
      ),
    );
  app.get('/v1/session', (r) => scoped(r, view));
  app.post(path + 'password', limited, async (r, reply) => {
    const input = z.strictObject({ phone, password }).parse(r.body);
    // A strict bound per source and a wide one per account, so guessing from one place cannot lock staff out.
    await throttle('password:' + input.phone + ':' + normalizeIP(r.ip), 10);
    await throttle('password:' + input.phone, 200);
    const known = await pool.query(
      'select 1 from "user" u where u."phoneNumber"=$1 and delivery_allowed(u.id,true)',
      [input.phone],
    );
    if (!known.rowCount) {
      await hashPassword(input.password); // Same work as a real check, so timing does not reveal accounts.
      throw new Fault(401);
    }
    return signIn(
      r,
      reply,
      await auth.signInPhoneNumber({
        body: {
          phoneNumber: input.phone,
          password: input.password,
          rememberMe: false,
        },
        asResponse: true,
      }),
      'login',
    );
  });
  app.post(path + 'find', limited, async (r) => {
    const input = z.strictObject({ phone }).parse(r.body);
    requireAccess(send, 503);
    await throttle('sms:' + input.phone, 3);
    const id = randomUUID();
    const active = await pool.query(
      `select 1 from "user" u where u."phoneNumber"=$1 and delivery_allowed(u.id,false)`,
      [input.phone],
    );
    if (active.rowCount) {
      await pool.query(
        `insert into login_challenge(id,phone,expires_at) values($1,$2,now()+interval '5 minutes')
        on conflict(phone) do update set id=excluded.id,expires_at=excluded.expires_at,attempts=0`,
        [id, input.phone],
      );
      const sent = await auth.sendPhoneNumberOTP({
        body: { phoneNumber: input.phone },
        asResponse: true,
      });
      requireAccess(sent.ok, 503);
    }
    return result(r, { challengeId: id });
  });
  app.post(path + 'verify', limited, async (r, reply) => {
    const input = z.strictObject({ challengeId: z.uuid(), code }).parse(r.body);
    requireAccess(send, 503);
    const challenge = await pool.query(
      `update login_challenge set attempts=attempts+1
      where id=$1 and expires_at>now() and attempts<3 returning phone`,
      [input.challengeId],
    );
    requireAccess(challenge.rowCount, 401);
    const res = await auth.verifyPhoneNumber({
      body: { phoneNumber: challenge.rows[0].phone, code: input.code },
      asResponse: true,
    });
    if (res.ok) await pool.query('delete from login_challenge where id=$1', [input.challengeId]);
    return signIn(r, reply, res, 'login');
  });
  app.post(path + 'enrollMfa', limited, async (r) => {
    const body = z.strictObject({ password }).parse(r.body);
    await scoped(r, async (_tx, c) => requireAccess(c.step === 'enroll-mfa'));
    const setup = await checked(
      await auth.enableTwoFactor({
        headers: headersFor(r),
        body,
        asResponse: true,
      }),
    );
    return result(r, {
      totpURI: setup.totpURI,
      backupCodes: setup.backupCodes,
    });
  });
  app.post(path + 'verifyMfa', limited, async (r, reply) => {
    const body = z.strictObject({ code }).parse(r.body);
    const headers = headersFor(r);
    const existing = await auth.getSession({ headers });
    if (existing) {
      await scoped(r, async (_tx, c) => requireAccess(c.step && !c.assured));
      await throttle('mfa:' + existing.user.id, 5);
    }
    return signIn(r, reply, await auth.verifyTOTP({ headers, body, asResponse: true }), 'mfa', body.code);
  });
  app.post(path + 'recoverMfa', limited, async (r, reply) => {
    const body = z.strictObject({ code: z.string().min(6).max(128) }).parse(r.body);
    const headers = headersFor(r);
    requireAccess(!(await auth.getSession({ headers })));
    return signIn(r, reply, await auth.verifyBackupCode({ headers, body, asResponse: true }), 'recover');
  });
  app.post(path + 'requestReset', limited, async (r) => {
    const input = z.strictObject({ phone }).parse(r.body);
    requireAccess(send, 503);
    await throttle('reset:' + input.phone, 3);
    const {
      rows: [user],
    } = await pool.query('select email from "user" where "phoneNumber"=$1', [input.phone]);
    await checked(
      await auth.requestPasswordReset({
        body: { email: user?.email ?? randomUUID() + '@staff.invalid' },
        asResponse: true,
      }),
    );
    return result(r, { requested: true });
  });
  app.post(path + 'setPassword', limited, async (r) => {
    const input = z.strictObject({ resetTicket: z.string().min(20).max(128), password }).parse(r.body);
    await checked(
      await auth.resetPassword({
        body: { token: input.resetTicket, newPassword: input.password },
        asResponse: true,
      }),
    );
    return result(r, { step: 'login' });
  });
  app.post(path + 'logout', async (r, reply) => {
    empty.parse(r.body);
    const res = await auth.signOut({
      headers: headersFor(r),
      asResponse: true,
    });
    await checked(res);
    forward(reply, res);
    return result(r, { signedOut: true });
  });
  app.post(path + 'changePassword', limited, async (r) => {
    const body = z.strictObject({ currentPassword: password, password }).parse(r.body);
    // Replacing a leaked password stays possible while a mall or store is suspended.
    const { data: user } = await scoped(r, async (_tx, c) => {
      requireAccess(!c.step && !c.preview);
      return c.user;
    });
    const res = await auth.changePassword({
      headers: headersFor(r),
      body: {
        currentPassword: body.currentPassword,
        newPassword: body.password,
        revokeOtherSessions: true,
      },
      asResponse: true,
    });
    const changed = await checked(res);
    // A credential change requires a new login and MFA.
    await pool.query('delete from "session" where token=$1', [changed.token]);
    await credentialsChanged(pool, user, 'change-password');
    return result(r, { step: 'login' });
  });
  app.post(path + 'select', (r) =>
    scoped(r, async (tx, c) => {
      const { membershipId } = z.strictObject({ membershipId: z.uuid() }).parse(r.body);
      requireAccess(!c.step && !c.platform_owner && c.members.some((m) => m.id === membershipId));
      await tx.execute(
        sql`update auth_context set selection=${membershipId},epoch=gen_random_uuid() where session_id=${c.sid}`,
      );
      await audit(tx, c.user, null, 'select', membershipId);
      return view(tx, await loadContext(tx, { session: { id: c.sid }, user: { id: c.user } }));
    }),
  );
  for (const start of [true, false]) {
    app.post(path + (start ? 'preview' : 'endPreview'), (r) =>
      scoped(r, async (tx, c) => {
        requireAccess(c.platform_owner && !c.step);
        const mall = start ? z.strictObject({ mallId: z.uuid() }).parse(r.body).mallId : null;
        if (!start) empty.parse(r.body);
        requireAccess(!start || !c.preview);
        if (mall) requireAccess((await tx.execute(sql`select 1 from mall where id=${mall}`)).rowCount, 404);
        await tx.execute(sql`update auth_context set epoch=gen_random_uuid(), preview_mall=${mall},
        preview_until=${mall ? sql`now()+interval '10 minutes'` : sql`null`} where session_id=${c.sid}`);
        await audit(tx, c.user, null, start ? 'preview' : 'end-preview', mall ?? c.preview);
        return view(
          tx,
          await loadContext(tx, {
            session: { id: c.sid },
            user: { id: c.user },
          }),
        );
      }),
    );
  }
  app.get('/v1/profile', (r) =>
    scoped(r, async (tx, c) => {
      const a = await resolve(tx, c);
      requireAccess(!a.preview);
      const {
        rows: [profile],
      } = await tx.execute(
        sql`select contact_email as email,notify,revision::text from principal where id=${a.id}`,
      );
      return { ...profile, name: a.name };
    }),
  );
  app.post(path + 'profile', (r) =>
    scoped(r, async (tx, c) => {
      const a = await resolve(tx, c);
      requireAccess(!a.readOnly);
      const input = z
        .strictObject({
          name: z.string().trim().min(1).max(120),
          email: z.email().max(254),
          notify: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,39}$/), z.boolean()).optional(),
        })
        .parse(r.body);
      return once(tx, a, key(r), 'profile', [revision(r), input], async () => {
        const changed = await tx.execute(sql`update principal set contact_email=${input.email},
      notify=coalesce(${input.notify ? JSON.stringify(input.notify) : null}::jsonb,notify),
      revision=revision+1 where id=${a.id} and revision::text=${revision(r)} returning revision::text`);
        requireAccess(changed.rowCount, 409);
        await tx.execute(sql`update "user" set name=${input.name},"updatedAt"=now() where id=${a.id}`);
        await audit(tx, a.id, a.mallId, 'profile', a.id);
        return changed.rows[0];
      });
    }),
  );
  app.get('/v1/scope', (r) =>
    scoped(r, async (tx, c) => {
      const a = await resolve(tx, c);
      requireAccess(a.mallId);
      await bind(tx, 'mall', a.mallId);
      const {
        rows: [mall],
      } = await tx.execute(sql`select id,name,timezone from mall where id=${a.mallId}`);
      const store = a.storeId
        ? (await tx.execute(sql`select id,name from store where id=${a.storeId}`)).rows[0]
        : null;
      return { mall, store, readOnly: a.readOnly };
    }),
  );
  app.get('/v1/staff', (r) =>
    scoped(r, async (tx, c) =>
      staff(tx, await resolve(tx, c), z.strictObject({ after: z.uuid().optional() }).parse(r.query).after),
    ),
  );
  app.post(path + 'access', (r) =>
    scoped(r, async (tx, c) =>
      changeAccess(
        tx,
        await resolve(tx, c),
        key(r),
        revision(r),
        z
          .strictObject({
            id: z.uuid(),
            permissions: z.array(z.string().max(40)).max(30).nullable(),
            active: z.boolean(),
          })
          .parse(r.body),
      ),
    ),
  );
  app.get('/v1/views/admin-structure', (r) =>
    scoped(r, async (tx, c) => structure(tx, await resolve(tx, c))),
  );
  app.post('/v1/commands/admin/structure', async (r) => {
    try {
      return await scoped(r, async (tx, c) =>
        editStructure(tx, await resolve(tx, c), key(r), revision(r), r.body),
      );
    } catch (e) {
      if (e instanceof Error && e.cause instanceof Error && 'code' in e.cause && e.cause.code === '23505')
        throw new Fault(409);
      throw e;
    }
  });
  app.get('/v1/views/agent', (r) =>
    scoped(r, async (tx, c) => controls(tx, await resolve(tx, c), r.query, provider)),
  );
  app.post('/v1/commands/agent/settings', (r) =>
    scoped(r, async (tx, c) =>
      updateControls(tx, await resolve(tx, c), key(r), r.headers['if-match'], r.body),
    ),
  );
  guestRoutes(app, db, config, provider);
  return app;
}
