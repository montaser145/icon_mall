// Each case reproduces a defect found in the P1 review. The migration owner here is NOT a superuser, as on managed hosts.
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { base32 } from '@better-auth/utils/base32';
import { createOTP } from '@better-auth/utils/otp';
import { connect } from '../src/db.ts';
import { migrate } from '../src/migrate.ts';
import { provision } from '../src/provision.ts';
import { cleanup } from '../src/cleanup.ts';
import { settings } from '../src/identity.ts';
import { buildApp } from '../src/app.ts';

const adminUrl = new URL(process.env.TEST_ADMIN_URL ?? '');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(adminUrl.hostname));
const secret = () => randomBytes(32).toString('hex');
const name = 'icon_hard_' + randomBytes(6).toString('hex');
const operator = connect(adminUrl.href);
const login = (user: string, password: string) => {
  const url = new URL('/' + name, adminUrl);
  url.username = user;
  url.password = password;
  return url.href;
};
const ownerPw = secret(),
  appPw = secret(),
  pw = secret();
const owner = connect(login(name + '_own', ownerPw));
const pool = connect(login(name, appPw), 5);
const proxy = '10.9.0.2';
const config = {
  origin: 'http://localhost:3000',
  secret: secret(),
  proxies: [proxy],
};
const phones = {
  cash: '0590000001',
  admin: '0590000002',
  shop: '0590000003',
  boss: '0590000004',
};
const ids: Record<string, string> = {};
let app: Awaited<ReturnType<typeof buildApp>>;
let mall: string, store: string;
let provider: (m: { phoneNumber: string; code: string }) => Promise<void>;
let next = 0;
function client(ip = '198.51.100.' + ++next) {
  const jar = new Map<string, string>();
  let context = '';
  return async (method: string, payload: object | undefined, status = 200) => {
    const res = await app.inject({
      method: payload ? 'POST' : 'GET',
      url: method.startsWith('/') ? method : '/v1/commands/auth/' + method,
      remoteAddress: proxy,
      headers: {
        origin: config.origin,
        'x-forwarded-for': ip,
        'idempotency-key': randomUUID(),
        'x-icon-context': context,
        cookie: Array.from(jar, ([k, v]) => k + '=' + v).join('; '),
      },
      payload,
    });
    for (const c of res.cookies)
      if (c.value) jar.set(c.name, encodeURIComponent(c.value));
      else jar.delete(c.name);
    assert.equal(res.statusCode, status, method + ' ' + res.body);
    const { data } = res.json();
    if (data?.context) context = data.context;
    return data;
  };
}
const actions = async (who: string) =>
  (await owner.query('select action from access_log where actor=$1 order by at', [ids[who]])).rows.map(
    (r) => r.action,
  );
before(async () => {
  await operator.query(`create role ${name}_own login password '${ownerPw}'`);
  await operator.query(`create role ${name} login password '${appPw}'`);
  await operator.query(`create database ${name} owner ${name}_own`);
  await migrate(owner, name);
  mall = await provision(owner, { kind: 'mall', name: 'M' });
  await owner.query(`update mall set saas_end=now()+interval '1 year'`);
  store = await provision(owner, { kind: 'store', mallId: mall, name: 'S' });
  for (const [who, phone] of Object.entries(phones))
    ids[who] = await provision(owner, {
      kind: 'account',
      name: who,
      phone,
      password: pw,
      platformOwner: who === 'boss',
    });
  for (const [who, role] of [
    ['cash', 'cashier'],
    ['shop', 'owner'],
    ['admin', 'admin'],
  ])
    await provision(owner, {
      kind: 'membership',
      accountId: ids[who],
      mallId: mall,
      storeId: role === 'admin' ? null : store,
      role,
    });
  app = await buildApp(pool, config, (m) => provider(m));
});
after(async () => {
  await app?.close();
  await Promise.all([pool.end(), owner.end()]);
  await operator.query(`drop database if exists ${name} with (force)`);
  await operator.query(`drop role if exists ${name}`);
  await operator.query(`drop role if exists ${name}_own`);
  await operator.end();
});
test('password sessions last 8 hours, not the library default of 24', async () => {
  await client()('password', { phone: phones.cash, password: pw });
  const { rows } = await owner.query(
    `select extract(epoch from "expiresAt"-now())/3600 as hours from "session" where "userId"=$1`,
    [ids.cash],
  );
  assert.ok(rows.length === 1 && rows[0].hours > 7.9 && rows[0].hours <= 8);
});
test('visitors behind the trusted proxy have separate limits and cannot forge an address', async () => {
  for (let i = 0; i < 70; i++) await client('203.0.113.' + i)('password', {}, 422);
  // A client-supplied prefix is ignored: the proxy appends the real peer last.
  for (let i = 0; i < 60; i++) await client(`9.9.9.${i}, 203.0.113.200`)('password', {}, 422);
  await client('9.9.9.99, 203.0.113.200')('password', {}, 429);
  // Requests that do not come from the proxy cannot choose an address at all.
  const direct = (i: number) =>
    app.inject({
      method: 'POST',
      url: '/v1/commands/auth/password',
      remoteAddress: '192.0.2.9',
      headers: {
        origin: config.origin,
        'idempotency-key': randomUUID(),
        'x-forwarded-for': '203.0.114.' + i,
      },
      payload: {},
    });
  for (let i = 0; i < 60; i++) assert.equal((await direct(i)).statusCode, 422);
  assert.equal((await direct(61)).statusCode, 429);
  assert.throws(() => settings.parse({ ...config, proxies: ['everyone'] }));
});
test('guessing from other addresses does not lock the real person out', async () => {
  for (let i = 0; i < 14; i++) await client()('password', { phone: phones.shop, password: secret() }, 401);
  assert.equal((await client()('password', { phone: phones.shop, password: pw })).role, 'owner');
});
test('unknown phones take as long as known ones', async () => {
  const median = async (phone: string) => {
    const times: number[] = [];
    for (let i = 0; i < 7; i++) {
      const c = client(),
        at = performance.now();
      await c('password', { phone, password: secret() }, 401);
      times.push(performance.now() - at);
    }
    return times.sort((a, b) => a - b)[3];
  };
  const known = await median(phones.shop),
    unknown = await median('0598888888');
  assert.ok(unknown > known * 0.5 && unknown < known * 2, `${known} ${unknown}`);
});
test('a slow or failing SMS provider does not reveal which phones have accounts', async () => {
  const log = console.error;
  const lines: string[] = [];
  console.error = (...v) => void lines.push(v.join(' '));
  try {
    provider = async () => {
      throw new Error('down for ' + phones.shop);
    };
    for (const route of ['find', 'requestReset'])
      for (const phone of [phones.shop, '0597777777']) await client()(route, { phone });
    provider = () => new Promise((done) => setTimeout(done, 1500).unref());
    const at = performance.now();
    await client()('find', { phone: phones.shop });
    assert.ok(performance.now() - at < 1000);
  } finally {
    console.error = log;
  }
  assert.ok(lines.length >= 2 && lines.every((l) => !l.includes(phones.shop)));
});
test('one password reset cancels older tickets; tickets are unreadable in the database; both changes are audited', async () => {
  const tickets: string[] = [];
  provider = async (m) => void tickets.push(m.code);
  await client()('requestReset', { phone: phones.cash });
  await client()('requestReset', { phone: phones.cash });
  assert.equal(tickets.length, 2);
  const stored = JSON.stringify((await owner.query('select * from verification')).rows);
  assert.ok(tickets.every((t) => !stored.includes(t)));
  const second = secret();
  await client()('setPassword', { resetTicket: tickets[0], password: second });
  await client()('setPassword', { resetTicket: tickets[1], password: secret() }, 401);
  const c = client();
  await c('password', { phone: phones.cash, password: second });
  await c('changePassword', { currentPassword: second, password: pw });
  const seen = await actions('cash');
  assert.ok(seen.includes('reset-password') && seen.includes('change-password'));
});
test('an authenticator code works once, and an operator can recover a lost device', async () => {
  const first = client();
  await first('password', { phone: phones.boss, password: pw });
  const setup = await first('enrollMfa', { password: pw });
  const totp = createOTP(base32.decode(new URL(setup.totpURI).searchParams.get('secret')!));
  const code = await totp.totp();
  await first('verifyMfa', { code });
  const thief = client();
  await thief('password', { phone: phones.boss, password: pw });
  await thief('verifyMfa', { code }, 401);
  const count = async () =>
    (await owner.query('select 1 from "session" where "userId"=$1', [ids.boss])).rowCount;
  assert.equal(await count(), 1, 'a refused sign-in leaves no session behind');
  const backup = client();
  await backup('password', { phone: phones.boss, password: pw });
  await backup('recoverMfa', { code: setup.backupCodes[0] });
  await provision(owner, { kind: 'resetMfa', accountId: ids.boss });
  assert.equal(await count(), 0);
  assert.equal((await client()('password', { phone: phones.boss, password: pw })).step, 'enroll-mfa');
  const seen = await actions('boss');
  assert.ok(seen.includes('recover') && seen.includes('reset-mfa'));
  await assert.rejects(provision(owner, { kind: 'resetMfa', accountId: randomUUID() }));
});
test('takeover attempts: MFA bypass by SMS, cross-mall changes, self and upward grants, forged cookies', async () => {
  const codes: string[] = [];
  provider = async (m) => void codes.push(m.code);
  // Administrators never receive an SMS sign-in code, with or without a second factor.
  await client()('find', { phone: phones.admin });
  assert.equal(codes.length, 0);
  const sms = client();
  assert.equal((await sms('password', { phone: phones.admin, password: pw })).step, 'enroll-mfa');
  await sms('/v1/staff', undefined, 403);
  await sms('enrollMfa', { password: secret() }, 401);
  const setup = await sms('enrollMfa', { password: pw });
  const totp = createOTP(base32.decode(new URL(setup.totpURI).searchParams.get('secret')!));
  assert.equal((await sms('verifyMfa', { code: await totp.totp() })).role, 'admin');
  await client()('find', { phone: phones.admin });
  assert.equal(codes.length, 0);

  const foreignMall = await provision(owner, { kind: 'mall', name: 'Other' });
  await owner.query(`update mall set saas_end=now()+interval '1 year'`);
  const person = await provision(owner, {
    kind: 'account',
    name: 'foreign',
    phone: '0590000009',
    password: pw,
  });
  const add = (mallId: string, storeId: string | null, role: string) =>
    provision(owner, {
      kind: 'membership',
      accountId: person,
      mallId,
      storeId,
      role,
    });
  const foreign = await add(foreignMall, null, 'finance');
  const cashier = await add(mall, store, 'cashier');
  const local = await add(mall, null, 'moderator');
  const own = (await owner.query('select id from membership where user_id=$1', [ids.admin])).rows[0].id;
  const change = async (id: string, permissions: string[] | null, status: number) => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/commands/auth/access',
      remoteAddress: '192.0.2.77',
      headers: {
        origin: config.origin,
        'idempotency-key': randomUUID(),
        'if-match': '1',
        'x-icon-context': second.json().data.context,
        cookie: cookies,
      },
      payload: { id, permissions, active: true },
    });
    assert.equal(res.statusCode, status, res.body);
  };
  const relogin = await app.inject({
    method: 'POST',
    url: '/v1/commands/auth/password',
    remoteAddress: '192.0.2.78',
    headers: { origin: config.origin, 'idempotency-key': randomUUID() },
    payload: { phone: phones.admin, password: pw },
  });
  const jar = (res: typeof relogin) =>
    res.cookies.map((c) => c.name + '=' + encodeURIComponent(c.value)).join('; ');
  const second = await app.inject({
    method: 'POST',
    url: '/v1/commands/auth/verifyMfa',
    remoteAddress: '192.0.2.78',
    headers: {
      origin: config.origin,
      'idempotency-key': randomUUID(),
      cookie: jar(relogin),
    },
    payload: { code: await totp.hotp(Math.floor(Date.now() / 30000) + 1) },
  });
  assert.equal(second.statusCode, 200, second.body);
  const cookies = second.cookies
    .filter((c) => c.value)
    .map((c) => c.name + '=' + encodeURIComponent(c.value))
    .join('; ');
  await change(foreign, null, 404); // another mall
  await change(cashier, null, 404); // a store's staff belongs to its owner
  await change(own, null, 403); // self
  await change(local, ['staff'], 403); // above the role ceiling
  await change(local, ['platform'], 403);
  await change(local, ['content'], 200);
  const forged = await app.inject({
    url: '/v1/session',
    headers: { cookie: cookies.replace(/(session_token=.{4})./, '$1!') },
  });
  assert.equal(forged.statusCode, 401);
});
test('a leaked password can be replaced while the mall is suspended', async () => {
  const c = client();
  await c('password', { phone: phones.shop, password: pw });
  await owner.query('update mall set active=false where id=$1', [mall]);
  try {
    await c('changePassword', { currentPassword: pw, password: secret() }, 409); // the open page is out of date
    await c('/v1/session', undefined);
    await c('changePassword', { currentPassword: pw, password: secret() });
    await c('/v1/session', undefined, 401);
  } finally {
    await owner.query('update mall set active=true where id=$1', [mall]);
  }
});
test('cleanup removes expired rows only, and the runtime role still cannot read or edit the audit log', async () => {
  const visitor = client();
  await visitor(`/v1/visitor/${mall}/session`, {});
  await visitor(`/v1/visitor/${mall}/session`, undefined);
  await owner.query(
    `insert into guest_session(mall_id,visitor_id,token_digest,expires_at)
    select mall_id,visitor_id,'old',now()-interval '2 days' from guest_session limit 1`,
  );
  await owner.query(`insert into login_limit values('old',1,now()-interval '1 minute')`);
  await owner.query(`update "session" set "expiresAt"=now()-interval '1 minute' where "userId"=$1`, [
    ids.boss,
  ]);
  const audit = (await owner.query('select 1 from access_log')).rowCount;
  assert.ok(audit);
  const removed = await cleanup(owner);
  assert.equal(removed.guest_session, 1);
  assert.ok(removed.login_limit >= 1 && removed.session >= 1);
  await visitor(`/v1/visitor/${mall}/session`, undefined);
  assert.equal((await owner.query('select 1 from access_log')).rowCount, audit);
  for (const statement of [
    'select * from access_log',
    'delete from access_log',
    'delete from command_result',
  ])
    await assert.rejects(pool.query(statement), { code: '42501' });
  assert.equal((await pool.query('select * from guest_session')).rowCount, 0);
});
