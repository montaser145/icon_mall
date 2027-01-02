import { engine } from '../src/agentProvider.ts';
import { importIcon } from '../src/importIcon.ts';
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { base32 } from '@better-auth/utils/base32';
import { createOTP } from '@better-auth/utils/otp';
import { connect, checkRuntime } from '../src/db.ts';
import { migrate } from '../src/migrate.ts';
import { provision } from '../src/provision.ts';
import { buildApp } from '../src/app.ts';

const adminUrl = new URL(process.env.TEST_ADMIN_URL ?? '');
assert.ok(
  ['localhost', '127.0.0.1', '[::1]'].includes(adminUrl.hostname),
  'Use a disposable local PostgreSQL cluster',
);
const name = 'icon_test_' + randomBytes(8).toString('hex');
const operator = connect(adminUrl.href);
const dbUrl = new URL('/' + name, adminUrl);
const owner = connect(dbUrl.href);
const secret = () => randomBytes(32).toString('hex');
dbUrl.username = name;
dbUrl.password = secret();
const pool = connect(dbUrl.href, 3);
const config = { origin: 'http://localhost:3000', secret: secret() };
const pw = secret();
const sms = new Map<string, string>();
let app: Awaited<ReturnType<typeof buildApp>>;
const ids: Record<string, string> = {};
const phones: Record<string, string> = {};
const member: Record<string, string> = {};
let a: string, b: string, one: string, two: string;
const prefix = '/v1/commands/auth/';
let clients = 0;
function client(remoteAddress = '127.0.0.' + ++clients) {
  let context = '';
  const jar = new Map<string, string>();
  async function request(
    url: string,
    body?: object,
    status = 200,
    headers: Record<string, string> = {},
    method: 'GET' | 'POST' | 'DELETE' = body ? 'POST' : 'GET',
  ) {
    const response = await app.inject({
      remoteAddress,
      method,
      url: url.startsWith('/') ? url : prefix + url,
      headers: {
        cookie: Array.from(jar, ([k, v]) => k + '=' + v).join('; '),
        origin: config.origin,
        'idempotency-key': randomUUID(),
        'x-icon-context': context,
        ...headers,
      },
      payload: body,
    });
    const data = response.json();
    assert.equal(
      response.statusCode,
      status,
      url + ' ' + response.statusCode + ' ' + (data.code ?? data.data?.step ?? ''),
    );
    for (const cookie of response.cookies) {
      if (cookie.value) jar.set(cookie.name, encodeURIComponent(cookie.value));
      else jar.delete(cookie.name);
    }
    assert.ok(!response.body.includes(pw));
    assert.ok(!data.data?.token);
    if (data.data?.context) context = data.data.context;
    return data.data;
  }
  const login = (who: string, status = 200) =>
    request('password', { phone: phones[who], password: pw }, status);
  return {
    jar,
    request,
    login,
    get context() {
      return context;
    },
  };
}
async function account(who: string, role: string, mallId: string, storeId: string | null = null) {
  phones[who] = '059' + String(Object.keys(phones).length + 1).padStart(7, '0');
  ids[who] = await provision(owner, {
    kind: 'account',
    name: who,
    phone: phones[who],
    password: pw,
    platformOwner: role === 'super',
  });
  if (role !== 'super')
    member[who] = await provision(owner, {
      kind: 'membership',
      accountId: ids[who],
      role,
      mallId,
      storeId,
    });
}
before(async () => {
  await operator.query('CREATE DATABASE ' + name);
  await operator.query('CREATE ROLE ' + name + " LOGIN PASSWORD '" + dbUrl.password + "'");
  assert.equal(await migrate(owner, name), 35);
  assert.deepEqual(
    (await owner.query('select name from icon_migrations order by name desc limit 2')).rows.map(
      (r) => r.name,
    ),
    ['035_search_and_budget.sql', '034_visitor_latency.sql'],
  );
  assert.equal(await migrate(owner, name), 0);
  a = await provision(owner, { kind: 'mall', name: 'أ' });
  b = await provision(owner, { kind: 'mall', name: 'ب' });
  await owner.query("update mall set saas_end=now()+interval '1 month'");
  one = await provision(owner, { kind: 'store', name: 'A1', mallId: a });
  two = await provision(owner, { kind: 'store', name: 'A2', mallId: a });
  await account('owner', 'owner', a, one);
  await account('other', 'owner', a, two);
  await account('cash', 'cashier', a, one);
  await account('employee', 'employee', a, one);
  await account('finance', 'finance', b);
  await account('moderator', 'moderator', a);
  await account('admin', 'admin', a);
  await account('platform', 'super', a);
  app = await buildApp(
    pool,
    config,
    async (m) => {
      sms.set(m.phoneNumber, m.code);
    },
    provider,
  );
});
after(async () => {
  await app?.close();
  await Promise.all([pool.end(), owner.end()]);
  await operator.query('DROP DATABASE IF EXISTS ' + name);
  await operator.query('DROP ROLE IF EXISTS ' + name);
  await operator.end();
});
test('real restricted runtime, closed by default, no cross-mall foreign references', async () => {
  await assert.rejects(checkRuntime(owner));
  for (const table of ['principal', 'auth_context', 'mall', 'membership', 'store', 'guest', 'guest_session'])
    assert.equal((await pool.query('select * from ' + table)).rowCount, 0);
  await assert.rejects(pool.query('update principal set platform_owner=true'), {
    code: '42501',
  });
  await assert.rejects(
    provision(owner, {
      kind: 'membership',
      accountId: ids.cash,
      mallId: b,
      storeId: one,
      role: 'owner',
    }),
    { code: '23503' },
  );
  await assert.rejects(
    provision(owner, {
      kind: 'membership',
      accountId: ids.cash,
      mallId: b,
      storeId: null,
      role: 'owner',
    }),
    { code: '23514' },
  );
  await assert.rejects(pool.query('delete from access_log'), { code: '42501' });
});
test('credential login and logout invalidate the old session cookie', async () => {
  const c = client();
  await c.request('/v1/session', undefined, 401);
  await c.request('password', { phone: phones.cash, password: secret() }, 401);
  assert.equal((await c.login('cash')).role, 'cashier');
  const copy = client();
  for (const [k, v] of c.jar) copy.jar.set(k, v);
  assert.deepEqual((await c.request('/v1/session')).permissions, ['m.redeem', 'm.settings']);
  await c.request('/v1/staff', undefined, 403);
  await c.request('logout', {});
  await copy.request('/v1/session', undefined, 401);
});
test('team pagination rejects another store or mall cursor and scope overrides', async () => {
  const c = client();
  await c.login('owner');
  const first = await c.request('/v1/staff');
  assert.deepEqual(await c.request('/v1/staff?after=' + first[0].id), first.slice(1));
  await c.request('/v1/staff?after=' + member.other, undefined, 404);
  await c.request('/v1/staff?after=' + member.finance, undefined, 404);
  await c.request('/v1/staff?mallId=' + b, undefined, 422);
});
test('same-store staff and narrowed permission, replay and revocation in existing session', async () => {
  const c = client(),
    emp = client();
  await c.login('owner');
  await emp.login('employee');
  assert.deepEqual((await c.request('/v1/staff')).map((x: { name: string }) => x.name).sort(), [
    'cash',
    'employee',
    'owner',
  ]);
  const opt = { 'if-match': '1', 'idempotency-key': randomUUID() };
  const input = {
    id: member.employee,
    permissions: ['m.redeem'],
    active: true,
  };
  await c.request('access', { ...input, id: member.other }, 404, opt);
  await c.request('access', { ...input, id: member.owner }, 403, opt);
  await c.request('access', { ...input, id: member.cash, permissions: ['m.billing'] }, 403, opt);
  const result = await c.request('access', input, 200, opt);
  assert.equal(result.revision, '2');
  assert.deepEqual(await c.request('access', input, 200, opt), result);
  await c.request('access', { ...input, active: false }, 409, opt);
  assert.equal((await owner.query("select * from access_log where action='access'")).rowCount, 1);
  assert.deepEqual((await emp.request('/v1/session')).permissions, ['m.redeem']);
  await c.request('access', { ...input, active: false }, 200, {
    'if-match': '2',
  });
  await emp.request('/v1/session', undefined, 403);
});
test('enroll and require a real second factor on subsequent admin and platform logins', async () => {
  for (const who of ['admin', 'platform']) {
    const c = client();
    assert.equal((await c.login(who)).step, 'enroll-mfa');
    await c.request('/v1/staff', undefined, 403);
    const setup = await c.request('enrollMfa', { password: pw });
    const totp = createOTP(base32.decode(new URL(setup.totpURI).searchParams.get('secret')!));
    const first = await c.request('verifyMfa', { code: await totp.totp() });
    assert.equal(first.role, who === 'platform' ? 'super' : 'admin');
    await c.request('logout', {});
    assert.equal((await c.login(who)).step, 'verify-mfa');
    await c.request('/v1/session', undefined, 401);
    // A code already used for enrollment is refused. The next interval is accepted within clock tolerance.
    const current = await totp.hotp(Math.floor(Date.now() / 30000) + 1);
    await c.request('verifyMfa', { code: current === '000000' ? '999999' : '000000' }, 401);
    assert.equal((await c.request('verifyMfa', { code: current })).role, first.role);
    if (who === 'platform') {
      assert.equal((await c.request('/v1/platform/malls')).length, 2);
      const beforePreview = c.context;
      assert.equal((await c.request('preview', { mallId: a })).readOnly, true);
      await c.request('/v1/platform/malls', undefined, 403);
      await c.request('preview', { mallId: b }, 403);
      await c.request('/v1/profile', undefined, 409, {
        'x-icon-context': beforePreview,
      });
      assert.equal((await c.request('/v1/scope')).mall.id, a);
      await c.request('/v1/profile', undefined, 403);
      await c.request('/v1/staff', undefined, 403);
      assert.equal((await c.request('endPreview', {})).preview, false);
      await c.request('logout', {});
      await c.login(who);
      const backup = { code: setup.backupCodes[0] };
      assert.equal((await c.request('recoverMfa', backup)).role, 'super');
      await c.request('logout', {});
      await c.login(who);
      await c.request('recoverMfa', backup, 401);
    }
  }
});
test('guest identity is scoped by mall and a revoked session cannot be replayed', async () => {
  const c = client();
  const url = '/v1/visitor/' + a + '/session';
  const other = '/v1/visitor/' + b + '/session';
  const first = await c.request(url, {});
  assert.ok(first.sessionId && first.visitorId);
  const sameVisit = (current: typeof first, expected = first) => {
    assert.ok(current.asOf >= expected.asOf && current.asOf < expected.expiresAt);
    assert.deepEqual(current, { ...expected, asOf: current.asOf });
  };
  sameVisit(await c.request(url, {}));
  await c.request(other, undefined, 401);
  await c.request('/v1/visitor/' + randomUUID() + '/session', {}, 404);
  sameVisit(await c.request(url));
  await c.request('/v1/session', undefined, 401);
  const original = new Map(c.jar);
  await c.request(url, undefined, 200, {}, 'DELETE');
  for (const [key, value] of original) c.jar.set(key, value);
  await c.request(url, undefined, 401);
  const second = await c.request(url, {});
  assert.equal(first.visitorId, second.visitorId);
  assert.notEqual(first.sessionId, second.sessionId);
  assert.notEqual((await c.request(other, {})).visitorId, first.visitorId);
  sameVisit(await c.request(url), second);
});
test('no scope leaks between concurrent requests sharing three pooled connections', async () => {
  const c = client(),
    d = client();
  await c.login('owner');
  await d.login('other');
  await Promise.all(
    Array.from({ length: 36 }, async (_, i) => {
      const people = await (i % 2 ? c : d).request('/v1/staff');
      assert.deepEqual(
        people.map((x: { name: string }) => x.name).sort(),
        i % 2 ? ['cash', 'employee', 'owner'] : ['other'],
      );
    }),
  );
  assert.equal((await pool.query('select * from membership')).rowCount, 0);
});
test('strict validation, wrong origin, no public signup or demo shortcut, IP limit', async () => {
  const c = client();
  await c.request('password', { phone: phones.cash, password: pw, role: 'super' }, 422);
  await c.request('password', { phone: phones.cash, password: pw }, 403, {
    origin: 'https://other.invalid',
  });
  await c.request('enter', { userId: ids.platform }, 404);
  await c.request('/api/auth/sign-up/email', {}, 404);
  await c.request('password', { phone: phones.cash, password: pw }, 422, {
    'idempotency-key': '',
  });
  const d = client();
  for (let i = 0; i < 60; i++) await d.request('password', {}, 422);
  await d.request('password', {}, 429);
});
test('memberships must be selected explicitly and cannot target another account', async () => {
  const extra = await provision(owner, {
    kind: 'membership',
    mallId: a,
    accountId: ids.finance,
    role: 'cashier',
    storeId: two,
  });
  const c = client();
  assert.equal((await c.login('finance')).step, 'select');
  await c.request('select', { membershipId: member.owner }, 403);
  assert.equal((await c.request('select', { membershipId: member.finance })).mallId, b);
  assert.equal((await c.request('select', { membershipId: extra })).storeId, two);
  await c.request('/v1/staff', undefined, 403);
  await owner.query('update principal set active=false where id=$1', [ids.finance]);
  await c.request('/v1/session', undefined, 401);
  await c.login('finance', 401);
});
test('real OTP generated by Better Auth, simulated sender, wrong code and replay denied', async () => {
  const c = client();
  const fake = await c.request('find', { phone: '0500000999' });
  assert.ok(fake.challengeId && !sms.has('0500000999'));
  const challenge = await c.request('find', { phone: phones.cash });
  const code = sms.get(phones.cash)!;
  assert.match(code, /^\d{6}$/);
  await c.request('verify', { ...challenge, code: code === '000000' ? '999999' : '000000' }, 401);
  const session = await c.request('verify', { ...challenge, code });
  assert.equal(session.role, 'cashier');
  await c.request('verify', { ...challenge, code }, 401);
});
test('stale concurrent staff updates have only one winner and one audit', async () => {
  const c = client(),
    d = client();
  await c.login('owner');
  await d.login('owner');
  const responses = await Promise.all(
    [c, d].map((x) =>
      app.inject({
        method: 'POST',
        url: prefix + 'access',
        headers: {
          origin: config.origin,
          'if-match': '1',
          'idempotency-key': randomUUID(),
          'x-icon-context': x.context,
          cookie: Array.from(x.jar, ([k, v]) => k + '=' + v).join('; '),
        },
        payload: { id: member.cash, permissions: ['m.redeem'], active: true },
      }),
    ),
  );
  assert.deepEqual(responses.map((r) => r.statusCode).sort(), [200, 409]);
  assert.equal(
    (await owner.query("select * from access_log where target=$1 and action='access'", [member.cash]))
      .rowCount,
    1,
  );
});
test('password change invalidates both existing sessions and old password', async () => {
  const c = client(),
    d = client();
  await c.login('moderator');
  await d.login('moderator');
  const next = secret();
  await c.request('changePassword', { currentPassword: pw, password: next });
  await c.request('/v1/session', undefined, 401);
  await d.request('/v1/session', undefined, 401);
  await c.login('moderator', 401);
  assert.equal((await c.request('password', { phone: phones.moderator, password: next })).role, 'moderator');
});
test('contact update uses revisions and cannot set an auth role or switch sign-in identity', async () => {
  const c = client();
  await c.login('other');
  const profile = {
    name: 'فرع ٢',
    email: 'staff@example.org',
    notify: { notices: true },
  };
  const rev = { 'if-match': '1', 'idempotency-key': randomUUID() };
  await c.request('profile', { ...profile, role: 'super' }, 422, rev);
  assert.equal((await c.request('profile', profile, 200, rev)).revision, '2');
  assert.equal((await c.request('profile', profile, 200, rev)).revision, '2');
  await c.request('profile', { ...profile, name: 'stale' }, 409, rev);
  await c.request('profile', profile, 409, { 'if-match': '1' });
  assert.deepEqual(await c.request('/v1/profile'), {
    ...profile,
    revision: '2',
  });
  assert.equal((await c.request('/v1/scope')).store.id, two);
});
test('password recovery ticket is private, single use, and revokes sessions', async () => {
  const who = 'other';
  const c = client();
  await c.login(who);
  const d = client();
  const req = await d.request('requestReset', { phone: phones[who] });
  assert.deepEqual(req, { requested: true });
  const resetTicket = sms.get(phones[who]);
  assert.ok(resetTicket && resetTicket.length >= 20);
  const password = secret();
  await d.request('setPassword', { resetTicket, password });
  await d.request('setPassword', { resetTicket, password }, 401);
  await c.request('/v1/session', undefined, 401);
  assert.equal((await d.request('password', { phone: phones[who], password })).role, 'owner');
});
test('suspension blocks changes but does not prevent sign-out', async () => {
  const c = client();
  await c.login('owner');
  await owner.query('update mall set active=false where id=$1', [a]);
  assert.equal((await c.request('/v1/session')).readOnly, true);
  await c.request('access', { id: member.cash, permissions: null, active: false }, 403, { 'if-match': '2' });
  await c.request('/v1/visitor/' + a + '/session', {}, 404);
  await c.request('logout', {});
  await owner.query('update mall set active=true where id=$1', [a]);
});
test('real loopback HTTP sign-in sets a private cookie, with SMS disabled by default', async () => {
  const live = await buildApp(pool, config);
  try {
    const url = await live.listen({ port: 0, host: '127.0.0.1' });
    const post = (method: string, data: object) =>
      fetch(url + prefix + method, {
        method: 'POST',
        headers: {
          origin: config.origin,
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify(data),
      });
    assert.equal((await fetch(url + '/health/ready')).status, 200);
    assert.equal((await post('find', { phone: phones.cash })).status, 503);
    const login = await post('password', { phone: phones.cash, password: pw });
    assert.equal(login.status, 200);
    assert.match(login.headers.get('set-cookie') ?? '', /HttpOnly/i);
    const cookie = login.headers
      .getSetCookie()
      .map((v) => v.split(';')[0])
      .join('; ');
    const session = await fetch(url + '/v1/session', { headers: { cookie } });
    assert.equal(session.status, 200);
    assert.equal((await session.json()).data.role, 'cashier');
    assert.equal(session.headers.get('cache-control'), 'no-store');
  } finally {
    await live.close();
  }
});
test('database policies block foreign reads and writes even without a WHERE scope filter', async () => {
  const signed = client();
  await signed.login('owner');
  const sid = (
    await owner.query('select id from "session" where "userId"=$1 order by "createdAt" desc limit 1', [
      ids.owner,
    ])
  ).rows[0].id;
  const connection = await pool.connect();
  try {
    await connection.query('BEGIN');
    await connection.query(
      `select set_config('icon.actor',$1,true),set_config('icon.mall',$2,true),
      set_config('icon.store',$3,true),set_config('icon.staff','on',true),set_config('icon.sid',$4,true)`,
      [ids.owner, a, one, sid],
    );
    assert.deepEqual((await connection.query('select id from principal')).rows, [{ id: ids.owner }]);
    assert.equal((await connection.query('select * from auth_context')).rowCount, 1);
    assert.equal(
      (await connection.query("update principal set contact_email='x@example.org' where id=$1", [ids.other]))
        .rowCount,
      0,
    );
    assert.deepEqual((await connection.query('select id from mall')).rows, [{ id: a }]);
    assert.deepEqual((await connection.query('select id from store')).rows, [{ id: one }]);
    assert.equal((await connection.query('select * from membership where store_id=$1', [two])).rowCount, 0);
    assert.equal(
      (await connection.query('update membership set active=false where user_id=$1', [ids.finance])).rowCount,
      0,
    );
    assert.equal(
      (await connection.query('update membership set active=false where user_id=$1', [ids.owner])).rowCount,
      0,
    );
    await connection.query("select set_config('icon.store',$1,true)", [two]);
    assert.equal((await connection.query('select * from membership')).rowCount, 0);
    assert.equal((await connection.query('select * from store')).rowCount, 0);
    await connection.query('ROLLBACK');
    assert.equal((await connection.query('select * from membership')).rowCount, 0);
  } finally {
    connection.release(true);
  }
});
test('expired session and suspended store immediately lose access', async () => {
  const c = client();
  await c.login('owner');
  await owner.query('update store set active=false where id=$1', [one]);
  await c.request('/v1/staff', undefined, 403);
  await owner.query('update store set active=true where id=$1', [one]);
  await owner.query('update "session" set "expiresAt"=now() where "userId"=$1', [ids.owner]);
  await c.request('/v1/session', undefined, 401);
});
test('old tabs cannot read or write across membership changes even after switching back', async () => {
  const alt = await provision(owner, {
    kind: 'membership',
    mallId: b,
    storeId: null,
    role: 'moderator',
    accountId: ids.cash,
  });
  const c = client();
  const choices = await c.login('cash');
  assert.equal(choices.step, 'select');
  assert.equal(choices.memberships.find((m: { id: string }) => m.id === member.cash).storeName, 'A1');
  await c.request('select', { membershipId: member.cash });
  const stale = { 'x-icon-context': c.context };
  await c.request('select', { membershipId: alt });
  await c.request('/v1/scope', undefined, 409, stale);
  await c.request('/v1/profile', undefined, 409, { 'x-icon-context': '' });
  assert.equal((await c.request('/v1/scope')).mall.id, b);
  await c.request('select', { membershipId: member.cash });
  await c.request('profile', { name: 'old', email: 'user@example.com' }, 409, {
    ...stale,
    'if-match': '1',
  });
  assert.equal((await c.request('/v1/profile')).name, 'cash');
});
const structureUrl = '/v1/views/admin-structure',
  write = '/v1/commands/admin/structure';
const guest = (mall: string) => '/v1/visitor/' + mall;
const operatorSession = client();
test('install an approximate map explicitly and expose structure only to an assured manager', async () => {
  const result = await importIcon(owner, a, true);
  assert.ok(result.examples >= 100);
  await assert.rejects(importIcon(owner, a, true));
  await importIcon(owner, b);
  await account('mapper', 'admin', a);
  const manager = operatorSession;
  await manager.login('mapper');
  await manager.request(structureUrl, undefined, 403);
  const setup = await manager.request('enrollMfa', { password: pw });
  const otp = createOTP(base32.decode(new URL(setup.totpURI).searchParams.get('secret')!));
  await manager.request('verifyMfa', { code: await otp.totp() });
  const data = await manager.request(structureUrl);
  assert.equal(data.floors.length, 6);
  assert.equal(data.qrs.length, 6);
  const staff = client();
  await staff.login('owner');
  await staff.request(structureUrl, undefined, 403);
  await staff.request(write, { kind: 'toggle', id: data.qrs[0].id, enabled: false }, 403, {
    'if-match': '1',
  });
  assert.equal((await pool.query('select * from map_node')).rowCount, 0);
});
test('P15 pilot checks are scoped to an assured admin and reflect current map and role changes', async () => {
  const path = '/v1/views/pilot';
  const foreign = await provision(owner, { kind: 'store', name: 'Foreign', mallId: b });
  const report = await operatorSession.request(path);
  assert.equal(report.anchors.length, 6);
  assert.equal(report.connected, true);
  assert.ok(report.shops.some((x: { connected: boolean; mapped: boolean }) => x.connected && x.mapped));
  assert.equal(
    report.shops.some((x: { id: string }) => x.id === foreign),
    false,
  );
  assert.equal(report.agent, false);
  const target = report.shops.find((x: { mapped: boolean }) => x.mapped);
  assert.equal(target.visible, true);
  await owner.query(
    "insert into campaign_store(mall_id,store_id,hidden,reason) values($1,$2,true,'on hold')",
    [a, target.id],
  );
  try {
    const hidden = await operatorSession.request(path);
    assert.equal(hidden.shops.find((x: { id: string }) => x.id === target.id).visible, false);
  } finally {
    await owner.query('delete from campaign_store where mall_id=$1 and store_id=$2', [a, target.id]);
  }
  assert.equal((await pool.query('select pilot_snapshot() as snap')).rows[0].snap, null);
  const shop = client();
  await shop.login('owner');
  await shop.request(path, undefined, 403);
  await operatorSession.request(path + '?mallId=' + b, undefined, 422);
  await owner.query('update mall_qr set enabled=false where mall_id=$1', [a]);
  try {
    const paused = await operatorSession.request(path);
    assert.equal(paused.connected, false);
    assert.deepEqual(paused.anchors, []);
  } finally {
    await owner.query('update mall_qr set enabled=true where mall_id=$1', [a]);
  }
  await owner.query("update membership set permissions=array['structure'] where id=$1", [member.mapper]);
  try {
    await operatorSession.request('/v1/session');
    await operatorSession.request(path, undefined, 403);
  } finally {
    await owner.query('update membership set permissions=null where id=$1', [member.mapper]);
    await operatorSession.request('/v1/session');
  }
});
test('P15 guests sharing Wi-Fi keep independent browsing limits, sign-in stays IP bound', async () => {
  const ip = '192.0.2.89';
  const people = [client(ip), client(ip), client(ip)];
  const sessions = await Promise.all(people.map((v) => v.request(guest(a) + '/session', {})));
  // Authenticated activity shares the guest's own allowance, never the anonymous entry quota.
  for (let i = 0; i < 41; i++)
    await Promise.all(
      people.map((v, index) => v.request(guest(a) + '/session', { activity: sessions[index].sessionId })),
    );
  const path = guest(a) + '/directory?limit=1';
  for (let i = 0; i < 42; i++) await Promise.all(people.map((v) => v.request(path)));
  for (let i = 42; i < 300; i++) await people[0].request(path);
  await people[0].request(path, undefined, 429);
  await people[1].request(path);
  for (let i = 0; i < 60; i++) await people[i % 3].request('password', {}, 422);
  await people[2].request('password', {}, 429);
});
test('P16 QR replay cannot move a visitor back or rebind a key', async () => {
  const v = client(),
    url = guest(a) + '/session',
    h = { 'idempotency-key': randomUUID() };
  const first = { zone: 'floor-1-gate-a' },
    last = { zone: 'floor-3-gate-a' };
  const entry = await v.request(url, first, 200, h);
  await v.request(url, last);
  const replay = await v.request(url, first, 200, h);
  assert.equal(replay.location.slug, last.zone);
  await v.request(url, last, 409, h);
  assert.equal((await v.request(url)).location.slug, last.zone);
  assert.ok(entry.expiresAt - entry.asOf <= 1800000 && entry.expiresAt - entry.asOf > 1700000);
});
test('QR validation is atomic, preserves a valid session and isolates mall cookies', async () => {
  const v = client(),
    url = guest(a) + '/session';
  await v.request(guest(a) + '/directory', undefined, 401);
  const scan = await v.request(url, { zone: 'floor-1-gate-a' });
  assert.equal(scan.location.slug, 'floor-1-gate-a');
  const unchanged = async () => {
    const current = await v.request(url);
    assert.ok(current.asOf >= scan.asOf);
    assert.deepEqual(current, { ...scan, asOf: current.asOf });
  };
  await v.request(url, { zone: 'unknown' }, 404);
  await v.request(guest(b) + '/session', { zone: 'unknown' }, 404);
  await unchanged();
  await v.request(guest(b) + '/session', { zone: 'floor-0-gate-a' });
  const bData = await v.request(guest(b) + '/directory');
  assert.equal(bData.total, 0);
  await v.request(guest(a) + '/directory?floorId=' + bData.floors[0].id, undefined, 422);
  const admin = operatorSession;
  const info = await admin.request(structureUrl);
  const toggle = { kind: 'toggle', id: info.qrs[3].id, enabled: false };
  const headers = {
    'if-match': String(info.map.revision),
    'idempotency-key': randomUUID(),
  };
  const next = await admin.request(write, toggle, 200, headers);
  assert.deepEqual(await admin.request(write, toggle, 200, headers), next);
  await admin.request(write, toggle, 409, { 'if-match': headers['if-match'] });
  await v.request(url, { zone: info.qrs[3].slug }, 404);
  await unchanged();
  await v.request(url, undefined, 200, {}, 'DELETE');
  await v.request(guest(a) + '/directory', undefined, 401);
  assert.equal((await v.request(guest(b) + '/directory')).total, 0);
});
test('neutral bilingual results, stable pagination and stale or foreign cursors', async () => {
  const v = client(),
    base = guest(a) + '/directory';
  await v.request(guest(a) + '/session', {});
  const first = await v.request(base + '?limit=2');
  const next = await v.request(base + '?limit=2&cursor=' + first.nextCursor);
  assert.equal(new Set([...first.directory, ...next.directory].map((x) => x.id)).size, 4);
  await v.request(base + '?limit=3&cursor=' + first.nextCursor, undefined, 409);
  await v.request(base + '?limit=101', undefined, 422);
  for (const q of ['بيتزا', 'pizza']) {
    const page = await v.request(base + '?q=' + encodeURIComponent(q));
    assert.equal(page.total, 1);
    assert.equal(page.directory[0].name.en, 'Pizza');
    assert.ok(!('price' in page.directory[0]) && !('phone' in page.directory[0]));
  }
});
test('database route crosses floors by lift, then relocation changes shape and invalidates the old route', async () => {
  const v = client(),
    base = guest(a);
  const start = await v.request(base + '/session', { zone: 'floor-0-gate-a' });
  const snapshot = await v.request(base + '/directory?q=Pizza');
  const pizza = snapshot.directory[0];
  const path =
    base +
    '/route?from=' +
    start.location.nodeId +
    '&version=' +
    snapshot.map.id +
    '&mode=lift&revision=' +
    snapshot.revision +
    '&to=';
  const trip = await v.request(path + pizza.nodeId);
  assert.equal(trip.legs.length, 6);
  assert.equal(trip.legs[0].transfer, 'lift');
  const back = await v.request(path.replace(start.location.nodeId, pizza.nodeId) + start.location.nodeId);
  assert.deepEqual(
    back.legs.map((leg: { points: number[][] }) => leg.points),
    trip.legs.map((leg: { points: number[][] }) => leg.points.toReversed()).reverse(),
  );
  const stationary = await v.request(path + start.location.nodeId);
  assert.equal(stationary.legs.length, 1);
  assert.equal(stationary.legs[0].points.length, 1);
  // A change outside editStructure still invalidates both cached views.
  await owner.query('update store set active=false where mall_id=$1 and id=$2', [a, pizza.id]);
  try {
    assert.equal((await v.request(base + '/directory?q=Pizza')).total, 0);
    await v.request(path + pizza.nodeId, undefined, 404);
  } finally {
    await owner.query('update store set active=true where mall_id=$1 and id=$2', [a, pizza.id]);
  }
  assert.equal((await v.request(base + '/directory?q=Pizza')).directory[0].id, pizza.id);
  await v.request(path + pizza.nodeId);
  await v.request(path + randomUUID(), undefined, 404);
  const admin = operatorSession;
  const info = await admin.request(structureUrl);
  const free = info.units.find(
    (x: { storeId: string | null; floorId: string }) => !x.storeId && x.floorId === info.floors[0].id,
  );
  const change = { kind: 'move', storeId: pizza.id, unitId: free.id };
  const headers = { 'if-match': snapshot.revision };
  await admin.request(write, { ...change, unitId: randomUUID() }, 404, headers);
  await admin.request(write, change, 200, headers);
  await v.request(path + pizza.nodeId, undefined, 409);
  const moved = (await v.request(base + '/directory?q=pizza')).directory[0];
  assert.equal(moved.shapeId, free.shapeId);
  assert.notEqual(moved.nodeId, pizza.nodeId);
  assert.equal(moved.id, pizza.id);
});
test('concurrent guest directory requests cannot mix malls and never grant guest writes', async () => {
  const v = client();
  const scan = await v.request(guest(a) + '/session', {
    zone: 'floor-0-gate-a',
  });
  await v.request(guest(b) + '/session', { zone: 'floor-0-gate-a' });
  await Promise.all(
    Array.from({ length: 18 }, async (_, i) => {
      const data = await v.request(guest(i % 2 ? a : b) + '/directory?limit=1');
      assert.equal(data.directory.length, i % 2);
      assert.equal(data.location.nodeId === scan.location.nodeId, Boolean(i % 2));
    }),
  );
  const db = await pool.connect();
  try {
    await db.query('begin');
    const {
      rows: [g],
    } = await owner.query('select subject from guest where id=$1', [scan.visitorId]);
    await db.query(
      "select set_config('icon.mall',$1,true),set_config('icon.visit',$2,true),set_config('icon.subject',$3,true)",
      [a, scan.sessionId, g.subject],
    );
    assert.equal((await db.query('select id from mall_floor')).rowCount, 6);
    assert.equal((await db.query('select id from mall_floor where mall_id=$1', [b])).rowCount, 0);
    assert.equal((await db.query('update mall_qr set enabled=false')).rowCount, 0);
    await db.query("select set_config('icon.mall',$1,true)", [b]);
    assert.equal((await db.query('select * from unit_shape')).rowCount, 0);
  } finally {
    await db.query('rollback');
    db.release();
  }
});
test('admin swaps require both occupants, reject duplicate floors and keep unmapped stores out of 3D', async () => {
  const c = operatorSession;
  const current = await c.request(structureUrl);
  const [x, y] = current.directory;
  const move = { kind: 'move', storeId: x.id, unitId: y.unitId };
  let headers = { 'if-match': String(current.map.revision) };
  await c.request(write, move, 409, headers);
  const swapped = await c.request(write, { ...move, swapWith: y.id }, 200, headers);
  const changes = await c.request(structureUrl);
  const byId = (id: string) => changes.directory.find((u: { id: string }) => u.id === id);
  assert.equal(byId(x.id).shapeId, y.shapeId);
  assert.equal(byId(y.id).shapeId, x.shapeId);
  headers = { 'if-match': swapped.revision };
  const newFloor = {
    kind: 'floor',
    level: 8,
    name: { ar: 'مكاتب', en: 'Offices' },
  };
  await c.request(write, { ...newFloor, level: 0 }, 409, headers);
  const f = await c.request(write, newFloor, 200, headers);
  const u = await c.request(write, { kind: 'unit', floorId: f.id, number: 1 }, 200, {
    'if-match': f.revision,
  });
  await c.request(write, { ...move, unitId: u.id }, 200, {
    'if-match': u.revision,
  });
  const v = client();
  await v.request(guest(a) + '/session', {});
  const result = await v.request(guest(a) + '/directory?floorId=' + f.id);
  assert.equal(result.total, 1);
  assert.equal(result.directory[0].shapeId, null);
  assert.equal(result.directory[0].nodeId, null);
  assert.ok(!result.map.occupancy.some((o: { id: string }) => o.id === x.id));
});

const shop = client(),
  reviewer = client(),
  buyer = client(),
  otherShop = client();
const commands = '/v1/commands/',
  catalog = '/v1/views/catalog';
let store: string, productId: string, offerId: string;
const productData = { name: { ar: 'قهوة', en: 'Coffee' }, priceMinor: 1250 };
const match = (revision: number) => ({ 'if-match': String(revision) });
const published = async () => (await buyer.request(guest(a) + '/catalog')).items;
const grant = (features = ['product', 'offer', 'profile']) =>
  owner.query(
    "insert into catalog_grant(mall_id,store_id,features,starts_at,ends_at,id) values($1,$2,$3,now()-interval '2 seconds',now()+interval '1 hour',$4) on conflict(mall_id,id) do update set starts_at=excluded.starts_at, ends_at=excluded.ends_at, features=excluded.features",
    [a, store, features, store],
  );
test('catalog defaults closed, limits access to active staff and validates integer prices', async () => {
  store = (await owner.query('select store_id from listing where mall_id=$1 and listed limit 1', [a])).rows[0]
    .store_id;
  await account('p4shop', 'owner', a, store);
  await account('p4other', 'owner', a, one);
  await account('p4mod', 'moderator', a);
  await shop.login('p4shop');
  await otherShop.login('p4other');
  await reviewer.login('p4mod');
  await buyer.request(guest(a) + '/home', undefined, 401);
  await buyer.request(guest(a) + '/catalog', undefined, 401);
  await buyer.request(guest(a) + '/session', {});
  await shop.request(commands + 'shop/product', { submit: true, data: productData }, 403);
  await grant();
  for (const priceMinor of [-1, 0, 1.25, '1'])
    await shop.request(
      commands + 'shop/product',
      { submit: true, data: { ...productData, priceMinor } },
      422,
    );
  await shop.request(commands + 'shop/product', { submit: true, data: productData, storeId: one }, 422);
  await reviewer.request(commands + 'shop/product', { submit: true, data: productData }, 403);
  for (const table of ['catalog_item', 'catalog_event', 'catalog_grant'])
    assert.equal((await pool.query('select * from ' + table)).rowCount, 0);
});
test('merchant submit, once-only decision, tenant isolation and public projection', async () => {
  const body = { submit: true, data: productData },
    headers = { 'idempotency-key': randomUUID() };
  const result = await shop.request(commands + 'shop/product', body, 200, headers);
  productId = result.id;
  assert.deepEqual(await shop.request(commands + 'shop/product', body, 200, headers), result);
  assert.deepEqual(await published(), []);
  assert.equal((await reviewer.request(catalog + '?state=pending')).items[0].id, productId);
  assert.equal((await otherShop.request(catalog)).items.length, 0);
  assert.equal((await shop.request('/v1/views/dashboard')).pending, 1);
  assert.equal((await otherShop.request('/v1/views/dashboard')).pending, 0);
  assert.equal((await reviewer.request('/v1/views/dashboard')).pending, 1);
  assert.deepEqual((await buyer.request(guest(a) + '/catalog?itemId=' + productId)).items, []);
  const publicInfo = await buyer.request(guest(a) + '/home');
  assert.deepEqual(Object.keys(publicInfo).sort(), ['asOf', 'categories', 'events', 'hours', 'timezone']);
  await buyer.request(guest(b) + '/home', undefined, 401);
  await otherShop.request(commands + 'shop/stock', { id: productId, stock: 'out' }, 404, match(1));
  const review = { id: productId, kind: 'product', ok: true };
  await shop.request(commands + 'admin/review', review, 403, match(1));
  await reviewer.request(commands + 'admin/review', { ...review, ok: false, reason: '  ' }, 422, match(1));
  await reviewer.request(commands + 'admin/review', review, 200, match(1));
  await reviewer.request(commands + 'admin/review', review, 409, match(1));
  const [p] = await published();
  assert.equal(p.data.priceMinor, 1250);
  assert.equal((await shop.request('/v1/views/dashboard')).pending, 0);
  assert.deepEqual((await buyer.request(guest(a) + '/catalog?itemId=' + productId)).items, [p]);
  assert.ok(!p.history && !p.candidate);
  const v = client();
  await v.request(guest(b) + '/session', {});
  assert.deepEqual((await v.request(guest(b) + '/catalog')).items, []);
  assert.deepEqual((await v.request(guest(b) + '/catalog?itemId=' + productId)).items, []);
});
test('linked discounts use approved price, block overrides, expire and follow stock', async () => {
  const data = {
    name: productData.name,
    productId,
    type: 'percent',
    value: 15,
    beforeMinor: 1250,
    start: Date.now() - 1000,
    end: Date.now() + 600000,
    qty: 10,
    perVisitor: 2,
    terms: '',
  };
  for (const bad of [
    { priceMinor: 888 },
    { beforeMinor: 1400 },
    { productId: randomUUID() },
    { value: 101 },
    { qty: 1 },
    { start: data.end },
  ])
    await shop.request(commands + 'shop/offer', { submit: true, data: { ...data, ...bad } }, 422);
  offerId = (await shop.request(commands + 'shop/offer', { submit: true, data })).id;
  await reviewer.request(commands + 'admin/review', { kind: 'offer', id: offerId, ok: true }, 200, match(1));
  const offer = async () => (await buyer.request(guest(a) + '/catalog?kind=offer')).items[0];
  assert.equal((await offer()).data.priceMinor, 1063);
  await shop.request(commands + 'shop/stock', { id: productId, stock: 'out' }, 200, match(2));
  assert.deepEqual(await published(), []);
  await shop.request(commands + 'shop/stock', { id: productId, stock: 'in' }, 200, match(3));
  assert.equal((await published()).length, 2);
  await grant(['offer']);
  assert.deepEqual(await published(), []);
  await grant();
  await reviewer.request(
    commands + 'admin/hold',
    { id: productId, kind: 'product', on: true, reason: 'check' },
    200,
    match(4),
  );
  assert.deepEqual(await published(), []);
  await reviewer.request(
    commands + 'admin/hold',
    { id: productId, kind: 'product', on: false, reason: 'ok' },
    200,
    match(5),
  );
  assert.equal((await published()).length, 2);
  await owner.query(
    "update catalog_item set approved=approved||jsonb_build_object('end',$2::bigint),candidate=candidate||jsonb_build_object('end',$2::bigint) where id=$1",
    [offerId, Date.now() - 1],
  );
  assert.equal(await offer(), undefined);
});
test('pending and rejected edits preserve published content, revision checks protect resubmission', async () => {
  const body = {
    id: productId,
    submit: true,
    data: { ...productData, priceMinor: 1800 },
  };
  await shop.request(commands + 'shop/product', body, 200, match(6));
  assert.equal((await published())[0].data.priceMinor, 1250);
  const decision = {
    id: productId,
    kind: 'product',
    ok: false,
    reason: 'راجع السعر',
  };
  await reviewer.request(commands + 'admin/review', decision, 200, match(7));
  assert.equal((await published())[0].data.priceMinor, 1250);
  assert.equal((await shop.request(catalog + '?kind=product')).items[0].history[0].reason, decision.reason);
  await shop.request(commands + 'shop/product', body, 409, match(6));
  await shop.request(commands + 'shop/product', body, 200, match(8));
  await reviewer.request(
    commands + 'admin/review',
    { id: productId, kind: 'product', ok: true },
    200,
    match(9),
  );
  assert.equal((await published())[0].data.priceMinor, 1800);
  const rows = [
    { id: productId, kind: 'product', revision: '10' },
    { id: offerId, kind: 'offer', revision: '1' },
  ];
  await reviewer.request(commands + 'admin/suspendSelected', { rows, reason: 'audit' }, 409);
  assert.equal((await published()).length, 1);
  await shop.request(
    commands + 'shop/publication',
    { id: productId, kind: 'product', pub: 'paused' },
    200,
    match(10),
  );
  assert.deepEqual(await published(), []);
});
test('profile is unique, can be withdrawn and is only published after approval', async () => {
  const data = {
    name: productData.name,
    phone: '0591234567',
    desc: 'قهوة طازجة',
    color: '#800021',
  };
  const { id } = await shop.request(commands + 'shop/profile', {
    submit: true,
    data,
  });
  await shop.request(commands + 'shop/profile', { submit: true, data }, 409);
  await shop.request(commands + 'shop/withdraw', { id, kind: 'profile' }, 200, match(1));
  await reviewer.request(commands + 'admin/review', { id, kind: 'profile', ok: true }, 409, match(2));
  await shop.request(commands + 'shop/profile', { id, submit: true, data }, 200, match(2));
  await reviewer.request(commands + 'admin/review', { id, kind: 'profile', ok: true }, 200, match(3));
  assert.equal((await published())[0].data.desc, data.desc);
  await owner.query(
    "update catalog_grant set starts_at=now()-interval '2 days',ends_at=now()-interval '1 day' where store_id=$1",
    [store],
  );
  assert.deepEqual(await published(), []);
});

test('quantity zero blocks sales, review races commit once and stale linked discounts stay hidden', async () => {
  await grant();
  await shop.request(
    commands + 'shop/publication',
    { id: productId, kind: 'product', pub: 'active' },
    200,
    match(11),
  );
  await shop.request(commands + 'shop/stock', { id: productId, units: 0, stock: 'in' }, 422, match(12));
  await shop.request(commands + 'shop/stock', { id: productId, units: 0, stock: 'out' }, 200, match(12));
  assert.equal((await shop.request(catalog + '?kind=product')).items[0].units, 0);
  assert.equal((await published()).length, 1);
  await shop.request(commands + 'shop/stock', { id: productId, units: 4, stock: 'in' }, 200, match(13));
  const data = {
    name: productData.name,
    productId,
    type: 'amount',
    value: 300,
    beforeMinor: 1800,
    start: Date.now() - 1000,
    end: Date.now() + 600000,
    qty: 4,
    perVisitor: 2,
    terms: '',
  };
  const { id } = await shop.request(commands + 'shop/offer', {
    submit: true,
    data,
  });
  const decision = { id, kind: 'offer', ok: true };
  const results = await Promise.allSettled(
    [reviewer, operatorSession].map((c) => c.request(commands + 'admin/review', decision, 200, match(1))),
  );
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
  const failure = results.find((x) => x.status === 'rejected');
  assert.match(String(failure?.reason), /409/);
  assert.equal(
    (await owner.query("select * from catalog_event where item_id=$1 and action='approve'", [id])).rowCount,
    1,
  );
  assert.equal((await published()).length, 3);
  await shop.request(
    commands + 'shop/product',
    { id: productId, submit: true, data: { ...productData, priceMinor: 2000 } },
    200,
    match(14),
  );
  assert.equal((await published()).length, 3);
  await reviewer.request(
    commands + 'admin/review',
    { id: productId, kind: 'product', ok: true },
    200,
    match(15),
  );
  assert.equal((await published()).length, 2);
  const copied = await shop.request(
    commands + 'shop/duplicate',
    { id: productId, kind: 'product' },
    200,
    match(16),
  );
  assert.notEqual(copied.id, productId);
  assert.equal((await shop.request(catalog + '?state=draft')).items[0].id, copied.id);
  assert.equal((await published()).length, 2);
});
test('catalog pagination is bound to the selected session and filters, merchant drafts stay private', async () => {
  const path = guest(a) + '/catalog?limit=1';
  const first = await buyer.request(path);
  const next = path + '&after=' + first.after;
  assert.notEqual(first.items[0].id, (await buyer.request(next)).items[0].id);
  await buyer.request(next + '&kind=product', undefined, 409);
  const visitor = client();
  await visitor.request(guest(a) + '/session', {});
  await visitor.request(next, undefined, 409);
  const page = await shop.request(catalog + '?limit=1');
  await reviewer.request(catalog + '?limit=1&after=' + page.after, undefined, 409);
  assert.deepEqual((await reviewer.request(catalog + '?state=draft')).items, []);
  assert.equal((await buyer.request(guest(a) + '/catalog?q=Coffee')).items.length, 2);
});
test('catalog excludes suspended malls, expired grants and restricted staff even on session reuse', async () => {
  const cashier = client();
  await account('p4cash', 'cashier', a, store);
  await cashier.login('p4cash');
  await cashier.request(catalog, undefined, 403);
  await cashier.request(commands + 'shop/stock', { id: productId, stock: 'out' }, 403, match(16));
  await owner.query("update membership set permissions=ARRAY['m.offers'] where id=$1", [member.p4shop]);
  await shop.request('/v1/session');
  assert.deepEqual((await shop.request(catalog + '?kind=product')).items, []);
  await shop.request(commands + 'shop/stock', { id: productId, stock: 'out' }, 403, match(16));
  await owner.query('update mall set active=false where id=$1', [a]);
  await buyer.request(guest(a) + '/home', undefined, 401);
  await buyer.request(guest(a) + '/catalog', undefined, 401);
  await reviewer.request('/v1/session');
  await reviewer.request(
    commands + 'admin/hold',
    { kind: 'product', id: productId, on: true, reason: 'pause' },
    403,
    match(16),
  );
  await owner.query('update mall set active=true where id=$1', [a]);
});
const billing = '/v1/views/billing',
  admin = commands + 'admin/',
  platform = commands + 'platform/';
const root = client(),
  manager = operatorSession,
  finance5 = client(),
  merchant5 = client(),
  foreign5 = client();
const plan5 = {
  name: { ar: 'احترافي', en: 'Pro' },
  priceMinor: 12550,
  months: 1,
  features: ['product', 'offer'],
  trialDays: 7,
  remindDays: 3,
  active: true,
};
let planId: string, termId: string, invoiceId: string, paidId: string;
test('billing permissions, empty entitlement and explicit trial switch', async () => {
  await account('root5', 'super', a);
  await root.login('root5');
  const setup = await root.request('enrollMfa', { password: pw });
  await root.request('verifyMfa', {
    code: await createOTP(base32.decode(new URL(setup.totpURI).searchParams.get('secret')!)).totp(),
  });
  await account('finance5', 'finance', a);
  await owner.query("update membership set permissions=ARRAY['finance'] where id=$1", [member.finance5]);
  await finance5.login('finance5');
  await account('shop5', 'owner', a, store);
  await merchant5.login('shop5');
  await account('foreign5', 'finance', b);
  await foreign5.login('foreign5');
  await manager.request('/v1/session');
  await owner.query(
    "update catalog_grant set ends_at=now()-interval '1 second',starts_at=now()-interval '2 days' where store_id=$1",
    [store],
  );
  assert.deepEqual(await published(), []);
  for (const table of ['store_plan', 'billing_invoice', 'billing_posting'])
    assert.equal((await pool.query('select * from ' + table)).rowCount, 0);
  await reviewer.request('/v1/session');
  await reviewer.request(billing, undefined, 403);
  await merchant5.request(billing + '?storeId=' + one, undefined, 422);
  await finance5.request(admin + 'plan', plan5, 403);
  await manager.request(admin + 'plan', { ...plan5, priceMinor: 1.5 }, 422);
  planId = (await manager.request(admin + 'plan', plan5)).id;
  await manager.request(admin + 'subscribe', { storeId: one, planId, planRevision: '1', trial: true }, 403);
  await root.request(
    platform + 'contract',
    { mallId: a, annualMinor: 150000, trialEnabled: true },
    200,
    match(1),
  );
});
test('one introductory trial, no charge, cancellation does not restore trial eligibility', async () => {
  const req = { storeId: one, planId, planRevision: '1', trial: true };
  const result = await manager.request(admin + 'subscribe', req);
  assert.equal(result.invoiceId, null);
  assert.equal((await finance5.request(billing + '?storeId=' + one)).invoices.length, 0);
  await manager.request(admin + 'sub', { id: result.id, act: 'cancel', reason: 'إلغاء' }, 200, match(1));
  await manager.request(admin + 'subscribe', req, 409);
});
test('explicit activation bills once, restores approved features before payment and rejects overlapping periods', async () => {
  const body = { storeId: store, planId, planRevision: '1', trial: false },
    headers = { 'idempotency-key': randomUUID() };
  const doc = await manager.request(admin + 'subscribe', body, 200, headers);
  termId = doc.id;
  invoiceId = doc.invoiceId;
  assert.deepEqual(await manager.request(admin + 'subscribe', body, 200, headers), doc);
  await manager.request(admin + 'subscribe', body, 409);
  const page = await merchant5.request(billing);
  assert.equal(page.invoices.length, 1);
  assert.equal(page.invoices[0].amountMinor, 12550);
  assert.equal(page.invoices[0].paidMinor, 0);
  assert.equal(page.terms[0].effective, true);
  assert.equal((await published()).length, 1);
  assert.equal((await published())[0].kind, 'product');
  assert.deepEqual((await otherShop.request(billing)).invoices, []);
});
test('partial payment, idempotency, bank reference and remaining balance under concurrent writers', async () => {
  const request = {
    invoiceId,
    amountMinor: 5000,
    currency: 'ILS',
    method: 'bank',
    ref: ' TX-501 ',
  };
  const headers = { ...match(1), 'idempotency-key': randomUUID() };
  await merchant5.request(admin + 'pay', request, 403, headers);
  await foreign5.request(admin + 'pay', request, 404, headers);
  await finance5.request(admin + 'pay', { ...request, currency: 'USD' }, 422, headers);
  await finance5.request(admin + 'pay', { ...request, amountMinor: 0 }, 422, headers);
  await finance5.request(admin + 'pay', { ...request, amountMinor: 12551 }, 409, headers);
  const result = await finance5.request(admin + 'pay', request, 200, headers);
  paidId = result.paymentId;
  assert.deepEqual(await finance5.request(admin + 'pay', request, 200, headers), result);
  await finance5.request(admin + 'pay', { ...request, amountMinor: 3000 }, 409, headers);
  await finance5.request(admin + 'pay', { ...request, ref: 'tx-501' }, 409, match(2));
  await finance5.request(admin + 'voidInvoice', { id: invoiceId, reason: 'خطأ' }, 409, match(2));
  const attempts = await Promise.allSettled(
    [finance5, manager].map((c) =>
      c.request(
        admin + 'pay',
        { invoiceId, method: 'cash', currency: 'ILS', amountMinor: 7550 },
        200,
        match(2),
      ),
    ),
  );
  assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1);
  assert.match(String(attempts.find((x) => x.status === 'rejected')?.reason), /409/);
  const [doc] = (await merchant5.request(billing)).invoices;
  assert.equal(doc.paidMinor, 12550);
  assert.equal(doc.receipts.length, 2);
  assert.equal(doc.receipts[1].receiptId, result.receiptId);
  await assert.rejects(pool.query('update billing_posting set amount_minor=1'), { code: '42501' });
  await assert.rejects(pool.query('delete from billing_posting'), {
    code: '42501',
  });
});
test('one exact reversal, independent access state, reference reuse and zero-net void only', async () => {
  const body = { paymentId: paidId, reason: 'حوالة خاطئة' };
  await finance5.request(admin + 'reverse', { ...body, reason: ' ' }, 422, match(3));
  await finance5.request(admin + 'reverse', body, 200, match(3));
  await finance5.request(admin + 'reverse', body, 409, match(4));
  const [doc] = (await merchant5.request(billing)).invoices;
  assert.equal(doc.paidMinor, 7550);
  assert.equal(doc.receipts[0].amountMinor, -5000);
  assert.equal(doc.receipts[0].reverses, paidId);
  assert.equal(new Set(doc.receipts.map((r: { number: string }) => r.number)).size, 3);
  await finance5.request(
    admin + 'reverse',
    { paymentId: doc.receipts[1].id, reason: 'تصحيح' },
    200,
    match(4),
  );
  await finance5.request(admin + 'voidInvoice', { id: invoiceId, reason: 'خطأ' }, 200, match(5));
  assert.equal((await published()).length, 1);
  const bill = await finance5.request(admin + 'invoice', {
    storeId: store,
    amountMinor: 4000,
    currency: 'ILS',
    description: 'رسوم',
    due: Date.now() + 60000,
  });
  await finance5.request(
    admin + 'pay',
    {
      invoiceId: bill.id,
      amountMinor: 4000,
      currency: 'ILS',
      method: 'bank',
      ref: 'tx-501',
    },
    200,
    match(1),
  );
  assert.equal(
    (await owner.query("select count(*)::int as n from access_log where action='billing.admin/reverse'"))
      .rows[0].n,
    2,
  );
});
test('suspension preserves directory, resume restores promotions, renewal schedules frozen features', async () => {
  const id = termId;
  await manager.request(admin + 'sub', { id, act: 'suspend', reason: 'مراجعة' }, 200, match(1));
  assert.deepEqual(await published(), []);
  const entry = (
    await owner.query("select name->>'ar' as name from listing where mall_id=$1 and store_id=$2", [a, store])
  ).rows[0];
  const free = (
    await buyer.request(guest(a) + '/directory?limit=100&q=' + encodeURIComponent(entry.name))
  ).directory.find((r: { id: string }) => r.id === store);
  assert.ok(free);
  assert.equal(free.hasCatalog, false);
  await manager.request(admin + 'sub', { id, act: 'resume' }, 200, match(2));
  assert.equal((await published()).length, 1);
  await manager.request(admin + 'sub', { id, act: 'extend', days: 2 }, 200, match(3));
  await manager.request(
    admin + 'plan',
    { ...plan5, id: planId, features: ['profile'], active: false },
    200,
    match(1),
  );
  await manager.request(admin + 'sub', { id, act: 'renew', planRevision: '2' }, 404, match(4));
  assert.equal((await published())[0].kind, 'product');
  await manager.request(admin + 'plan', { ...plan5, id: planId, features: ['profile'] }, 200, match(2));
  await manager.request(admin + 'sub', { id, act: 'renew', planRevision: '3' }, 200, match(4));
  const { terms } = await merchant5.request(billing);
  assert.equal(terms[0].start, terms[1].end);
  assert.equal(terms[0].effective, false);
  assert.equal(terms[1].effective, true);
  assert.equal((await published())[0].kind, 'product');
  await manager.request(admin + 'sub', { id, act: 'extend', days: 2 }, 409, match(5));
});
test('expired mall is read-only until platform renewal, SaaS USD documents are isolated', async () => {
  await owner.query("update mall set saas_end=now()-interval '1 day' where id=$1", [a]);
  await buyer.request(guest(a) + '/home', undefined, 401);
  await buyer.request(guest(a) + '/catalog', undefined, 401);
  assert.equal((await finance5.request('/v1/session')).readOnly, true);
  await finance5.request(
    admin + 'invoice',
    {
      storeId: store,
      amountMinor: 4000,
      currency: 'ILS',
      description: 'رسوم',
      due: Date.now(),
    },
    403,
  );
  const result = await root.request(platform + 'renew', { mallId: a }, 200, match(2));
  await root.request(platform + 'renew', { mallId: a }, 409, match(2));
  const page = await root.request(billing + '?mallId=' + a);
  assert.equal(page.invoices.length, 1);
  assert.equal(page.invoices[0].currency, 'USD');
  assert.equal(page.invoices[0].amountMinor, 150000);
  await finance5.request('/v1/session');
  const data = {
    invoiceId: result.invoiceId,
    currency: 'USD',
    method: 'cash',
    amountMinor: 150000,
  };
  await finance5.request(admin + 'pay', data, 404, match(1));
  await root.request(platform + 'pay', { mallId: a, data }, 200, match(1));
  const updated = await root.request(billing + '?mallId=' + a);
  assert.equal(updated.mall.saasEnd, page.mall.saasEnd);
  assert.equal(updated.invoices[0].paidMinor, 150000);
  assert.equal((await published()).length, 1);
});
const models = [
  { model: 'primary-test', input: 100, output: 300 },
  { model: 'backup-test', input: 200, output: 400 },
];
const generations: string[] = [];
let behavior = 'ok';
const provider = engine(
  { OPENAI_API_KEY: 'fixture', ICON_AI_CEILING_NANO: '100000000', ICON_AI_MODELS: JSON.stringify(models) },
  async (url, options) => {
    if (String(url).includes('/v1/models/')) return Response.json({ id: String(url).split('/').pop() });
    const data = JSON.parse(String(options?.body));
    assert.ok(!JSON.stringify(data).includes(productId ?? 'secret-not-set'));
    assert.ok(String(url).endsWith('/v1/responses'));
    generations.push(data.model);
    assert.equal(data.store, false);
    if (behavior === 'uncertain') throw Error('connection lost');
    if (behavior === 'slow') await new Promise((r) => setTimeout(r, 250));
    const args = {
      tool: 'recommend',
      query: behavior === 'wrongTopic' ? 'laptop' : 'coffee',
      anchor: '',
      limit: 3,
      offersOnly: false,
      near: false,
      people: null,
      maxMinor: null,
      floor: null,
      exclude: [],
      ...(behavior === 'extraFilters'
        ? { maxMinor: 1, people: 5, floor: 9, offersOnly: true, near: true }
        : {}),
    };
    const invalid = behavior === 'invalid' || (behavior === 'fallback' && data.model === models[0].model);
    return Response.json({
      status: 'completed',
      usage: { input_tokens: 100, output_tokens: 50 },
      output: [
        {
          type: 'function_call',
          name: 'search_mall',
          arguments: JSON.stringify(invalid ? { ...args, priceMinor: 1, tool: 'pay' } : args),
        },
      ],
    });
  },
)!;
const controls6 = '/v1/views/agent',
  save6 = '/v1/commands/agent/settings';
const day = { opens: 0, closes: 1440, days: [0, 1, 2, 3, 4, 5, 6] };
const conf = {
  scope: 'mall',
  enabled: true,
  monthly: 10000000,
  daily: 10000000,
  perSession: 10000000,
  settings: {
    hours: day,
    exceptions: [],
    events: [],
    faq: [{ question: 'هل يوجد موقف؟', answer: 'عند المدخل' }],
  },
};
const ask6 = (message: string, consent = false) => ({
  message,
  lang: 'ar',
  consent,
  conversation: randomUUID(),
});
const ask = async (message: string, consent = false) => {
  // One visitor may ask 20 questions a minute. These tests ask more than that in seconds.
  await owner.query("update agent_turn set created_at=created_at-interval '1 minute'");
  return buyer.request(guest(a) + '/agent', ask6(message, consent));
};
const caps = async (partial: object) =>
  manager.request(
    save6,
    { ...conf, ...partial },
    200,
    match(Number((await manager.request(controls6)).revision)),
  );
test('agent settings are tenant scoped and require the correct administrator', async () => {
  await manager.request('/v1/session');
  await finance5.request(controls6, undefined, 403);
  await merchant5.request(save6, conf, 403, match(0));
  await manager.request(controls6 + '?mallId=' + b, undefined, 403);
  await manager.request(save6, { scope: 'platform', mallId: a, allocation: 10000000 }, 403, match(0));
  await buyer.request(guest(b) + '/agent', ask6('coffee'), 401);
  await buyer.request(guest(a) + '/agent', { ...ask6('coffee'), storeId: store }, 422);
  assert.equal((await ask('something warm', true)).action, 'browse-directory');
  await root.request(save6, { scope: 'platform', mallId: a, allocation: 10000000 }, 200, match(0));
  await caps({});
  await manager.request(save6, conf, 409, match(0));
  assert.equal((await manager.request(controls6)).allocation, 10000000);
  assert.equal((await ask('coffee')).cards.length, 0);
  assert.equal(generations.length, 0);
});
test('free named store and explicit directory remain neutral, FAQ and facilities avoid generation', async () => {
  const { name } = (await owner.query("select name->>'en' as name from listing where store_id=$1", [store]))
    .rows[0];
  const direct = await ask('وين ' + name + '؟', true);
  assert.equal(direct.tool, 'direct');
  assert.equal(direct.cards[0].storeId, store);
  assert.ok(!('priceMinor' in direct.cards[0]));
  assert.equal((await ask('دليل المحلات', true)).tool, 'directory');
  assert.equal((await ask('هل يوجد موقف؟', true)).message, 'عند المدخل');
  assert.ok((await ask('وين المصعد؟', true)).cards[0].place);
  assert.equal(generations.length, 0);
});
test('current AI grant, price, inventory, opening time, relevance and location guard results', async () => {
  await owner.query("update catalog_grant set features=array['ai','product','offer'] where id=$1", [termId]);
  const product = (await published())[0];
  const price = product.data.priceMinor;
  const cards = (await ask('بدي قهوة')).cards;
  assert.equal((await ask('بدي قهوة بأقل من ' + price / 100 + ' شيكل')).cards.length, 0);
  assert.equal((await ask('بدي قهوة بأقل من ' + (price / 100 + 1) + ' شيكل')).cards.length, 1);
  assert.equal(cards[0].priceMinor, price);
  assert.equal(cards[0].itemId, product.id);
  for (const message of [
    'شو في عروض على لابتوب؟',
    'عروض بيتزا',
    'وين بلاقي نظارات؟',
    'قهوة بأقل من ١ شيكل',
    'قهوة لثلاثة أشخاص',
  ]) {
    assert.equal((await ask(message)).cards.length, 0, message);
  }
  assert.equal((await ask('وين أقرب قهوة؟')).action, 'set-location');
  await buyer.request(guest(a) + '/session', { zone: 'floor-0-gate-a' });
  assert.equal((await ask('وين أقرب قهوة؟')).cards[0].storeId, store);
  await caps({
    settings: { ...conf.settings, exceptions: [{ storeId: store, hours: { ...day, days: [] } }] },
  });
  assert.equal((await ask('coffee')).cards.length, 0);
  await caps({});
  await owner.query('update catalog_item set held=true where id=$1', [product.id]);
  assert.equal((await ask('coffee')).cards.length, 0);
  await owner.query('update catalog_item set held=false where id=$1', [product.id]);
});
test('model output is only an intent, duplicate replay cannot issue another paid request or reuse stale prices', async () => {
  const req = ask6('something warm', true),
    headers = { 'idempotency-key': randomUUID() };
  const url = guest(a) + '/agent';
  const result = await buyer.request(url, req, 200, headers);
  assert.equal(result.mode, 'model');
  assert.equal(result.cards.length, 1);
  await owner.query("update catalog_grant set state='suspended' where id=$1", [termId]);
  assert.equal((await buyer.request(url, req, 200, headers)).cards.length, 0);
  await owner.query("update catalog_grant set state='active' where id=$1", [termId]);
  await buyer.request(url, ask6('other', true), 409, headers);
  assert.equal(generations.length, 1);
  const { usage, totals, counts } = await manager.request(controls6);
  assert.equal(counts.visitors, 1);
  assert.ok(counts.conversations > 1);
  assert.equal(counts.questions, counts.conversations);
  assert.equal(usage[0].cost, 25000);
  assert.ok(
    totals.length === 2 &&
      totals.every((m: { held: number; spent: number }) => m.held === 0 && m.spent === 25000),
  );
});
test('strict tool and rate checks, fallback pays separately', async () => {
  behavior = 'fallback';
  assert.equal((await ask('warm drink', true)).mode, 'model');
  const { usage } = await manager.request(controls6);
  assert.equal(usage.find((x: { model: string }) => x.model === 'backup-test').cost, 40000);
  const unrelated = await ask('شو في عروض على لابتوب؟', true);
  assert.equal(unrelated.cards.length, 0);
  assert.equal((await ask('وين بلاقي نظارات؟', true)).cards.length, 0);
  behavior = 'invalid';
  const bad = await ask('warm drink', true);
  assert.equal(bad.mode, 'unavailable');
  assert.equal(bad.cards.length, 0);
  behavior = 'ok';
  assert.throws(() =>
    engine({
      OPENAI_API_KEY: 'fixture',
      ICON_AI_CEILING_NANO: '1',
      ICON_AI_MODELS: '[{"model":"x","input":0,"output":1}]',
    }),
  );
});
test('P16 model suggesting coffee cannot replace explicit unrelated shopping intent', async () => {
  for (const message of [
    'وين بلاقي شاحن؟',
    'بدي عطر',
    'محل تلفونات',
    'بدي ساعة ذكية',
    'بدي عصير',
    'phone charger',
  ]) {
    const result = await ask(message, true);
    assert.equal(result.mode, 'local');
    assert.equal(result.cards.length, 0, message);
    assert.equal(result.action, 'browse-directory');
  }
});
test('P16 local conversational Arabic preserves products and price limits', async () => {
  for (const message of ['في عندكم قهوة؟', 'كم سعر القهوة؟', 'قهوة ب٢٠ شيكل', 'عندكم قهوة؟'])
    assert.equal((await ask(message)).cards.length, 1, message);
  assert.equal((await ask('في عندكم قهوة ب١ شيكل؟')).cards.length, 0);
  assert.equal((await ask('في عندكم قهوة وشاحن؟')).cards.length, 0);
});
test('P16 facility results respect explicit floor before distance and limit', async () => {
  for (const message of ['وين أقرب مصعد بالطابق الخامس؟', 'وين المصعد بالطابق الخامس؟', 'lift floor 5']) {
    const r = await ask(message);
    assert.ok(r.cards.length);
    assert.ok(
      r.cards.every((c: { floor: string }) => c.floor === 'الخامس'),
      message,
    );
  }
  assert.equal((await ask('مدخل الطابق الثالث')).cards.length, 0);
});
test('platform, allocation, mall, day and session limits fail closed even across new chats', async () => {
  const n = generations.length;
  const blocked = async () => {
    assert.equal((await ask('something warm', true)).mode, 'budget');
    assert.equal(generations.length, n);
  };
  provider.ceiling = 1;
  await blocked();
  provider.ceiling = 100000000;
  await root.request(save6, { scope: 'platform', mallId: a, allocation: 10 }, 200, match(1));
  await blocked();
  await root.request(save6, { scope: 'platform', mallId: a, allocation: 10000000 }, 200, match(2));
  for (const name of ['monthly', 'daily', 'perSession']) {
    await caps({ [name]: 1 });
    await blocked();
  }
  assert.equal((await ask('دليل المحلات', true)).tool, 'directory');
  await caps({});
});
test('concurrent holds serialize, alerts are unique and ambiguous calls cannot consume the remainder', async () => {
  const spent = (await manager.request(controls6)).totals[0].spent;
  // Leave room for one request of about 2 KB, and not for two.
  const upper = 2700 * 100 + 512 * 300;
  await caps({ daily: spent + upper });
  behavior = 'slow';
  const before = generations.length;
  const pair = await Promise.all([ask('something warm', true), ask('something warm', true)]);
  assert.deepEqual(pair.map((v) => v.mode).sort(), ['budget', 'model']);
  assert.equal(generations.length, before + 1);
  const { totals } = await manager.request(controls6);
  const day = totals.find((m: { period: string }) => m.period === 'day');
  assert.equal(day.blocked, true);
  assert.ok(day.alerts.includes(50));
  assert.ok(!day.alerts.includes(100));
  await caps({ daily: spent + 25000 + upper });
  behavior = 'uncertain';
  assert.equal((await ask('something warm', true)).mode, 'budget');
  const { held } = (await manager.request(controls6)).totals[0];
  assert.ok(held > 512 * 300 && held <= upper);
  assert.equal((await ask('something warm', true)).mode, 'budget');
  assert.equal(generations.length, before + 2);
  assert.equal((await pool.query('select * from agent_attempt')).rowCount, 0);
  assert.equal((await pool.query('select * from agent_turn')).rowCount, 0);
  await assert.rejects(pool.query('delete from agent_meter'), { code: '42501' });
});

const m7 = () => guest(a) + '/memory?lang=ar';
async function guest7() {
  const c = client();
  const visit = await c.request(guest(a) + '/session', {});
  const memory = (body?: object, status = 200, headers = {}) => c.request(m7(), body, status, headers);
  const send = (
    message: string,
    active?: { id: string; revision: number; generation: number },
    status = 200,
    consent = false,
    headers = {},
  ) =>
    c.request(
      guest(a) + '/agent',
      {
        ...ask6(message, consent),
        ...(active
          ? { conversation: active.id, revision: active.revision, generation: active.generation }
          : {}),
      },
      status,
      headers,
    );
  const prepare = async (action: string, row: { id: string; revision: number }) =>
    (await memory({ op: 'prepare', action, conversation: row.id, revision: row.revision })).review;
  return { c, visit, memory, send, prepare };
}
test('P16.4 local specifics, bounded ranges and currency clarification', async () => {
  await caps({});
  behavior = 'ok';
  const { send } = await guest7();
  const before = generations.length;
  const r = await send('بدي قهوة بين ١٠ و٢٥ شيكل', undefined, 200, true);
  assert.equal(r.cards[0]?.priceMinor, 2000);
  assert.equal((await send('بدي قهوة بين ٢١ و٢٥ شيكل')).cards.length, 0);
  const foreign = await send('بدي قهوة معي ٢٠ دينار');
  assert.equal(foreign.action, 'clarify');
  assert.equal(foreign.memory.active.current.maxMinor, null);
  assert.equal((await send('لا قصدي ٢٥ شيكل', foreign.memory.active)).cards[0]?.priceMinor, 2000);
  assert.equal((await send('بدي قهوة بين ٢٥ و١٠ شيكل')).cards[0]?.priceMinor, 2000);
  assert.equal((await send('بدي قهوة بين عشرة وعشرين شيكل')).cards.length, 1);
  assert.equal((await send('بدي قهوة من ٢١ إلى ٢٥ شيكل')).cards.length, 0);
  assert.equal((await send('بدي قهوة', undefined, 200, true)).mode, 'local');
  assert.equal(generations.length, before);
});
test('P16.4 provider may resolve a vague topic but never invent a price, floor or group', async () => {
  behavior = 'extraFilters';
  try {
    const r = await (await guest7()).send('بدي إشي يدفيني', undefined, 200, true);
    assert.equal(r.mode, 'model');
    assert.equal(r.memory.active.current.maxMinor, null);
    assert.equal(r.cards[0]?.priceMinor, 2000);
  } finally {
    behavior = 'ok';
  }
});
test('P16.4 repeated privacy clear cannot erase a newer conversation', async () => {
  const g = await guest7(),
    path = guest(a) + '/personal';
  const key = { 'idempotency-key': randomUUID() };
  const cmd = { op: 'clear', confirmed: true, revision: (await g.c.request(path)).revision };
  await g.c.request(path, cmd, 200, key);
  await g.send('بدي قهوة');
  await g.c.request(path, cmd, 200, key);
  assert.equal((await g.memory()).memory.threads.length, 1);
  await g.c.request(path, cmd, 409);
});
test('P16.4 real visitor activity renews idle deadline, polling does not', async () => {
  const g = await guest7(),
    path = guest(a) + '/session';
  assert.equal((await g.c.request(path)).expiresAt, g.visit.expiresAt);
  const again = await g.c.request(path, { zone: 'floor-1-gate-a' });
  assert.ok(again.expiresAt > g.visit.expiresAt);
  assert.equal(again.sessionId, g.visit.sessionId);
  const renewed = await g.c.request(path, { activity: g.visit.sessionId });
  assert.ok(renewed.expiresAt > again.expiresAt);
  assert.equal(renewed.location.slug, 'floor-1-gate-a');
  await g.c.request(path, { activity: randomUUID() }, 401);
  await g.c.request(path, undefined, 200, {}, 'DELETE');
  await g.c.request(path, { activity: g.visit.sessionId }, 401);
});
test('P7 follows dialect corrections and resets topic limits, exclusions and group size', async () => {
  behavior = 'ok';
  await caps({});
  const { send, memory } = await guest7();
  const start = generations.length;
  let r = await send('بدي قهوة بأقل من ١٠ شيكل');
  assert.equal(r.cards.length, 0);
  r = await send('لا، قصدي ٤٠', r.memory.active, 200, true);
  assert.equal(r.cards.length, 1);
  assert.equal(r.memory.active.current.maxMinor, 4000);
  r = await send('وين الثاني؟', r.memory.active);
  assert.equal(r.action, 'clarify');
  assert.equal(r.memory.active.history.length, 2);
  r = await send('وين الأول؟', r.memory.active);
  assert.equal(r.cards[0].itemId, (await published())[0].id);
  r = await send('غيرهم', r.memory.active);
  assert.equal(r.action, 'browse-directory');
  r = await send('clear exclusions', r.memory.active);
  assert.equal(r.cards.length, 1);
  r = await send('لشخصين', r.memory.active);
  assert.equal(r.memory.active.current.people, 2);
  r = await send('بيتزا بنفس الميزانية', r.memory.active);
  assert.equal(r.memory.active.current.people, null);
  assert.equal(r.memory.active.current.maxMinor, 4000);
  r = await send('coffee', r.memory.active);
  assert.equal(r.memory.active.current.maxMinor, null);
  assert.equal(r.cards.length, 1);
  r = await send('without coffee', r.memory.active);
  assert.equal(r.cards.length, 0);
  assert.equal((await memory()).memory.active.history.length, 9);
  const restored = await memory({
    op: 'restore',
    conversation: r.memory.active.id,
    revision: r.memory.active.revision,
    index: 0,
  });
  assert.equal(restored.memory.active.current.maxMinor, 999);
  assert.equal(restored.result.cards.length, 0);
  r = await send('actually 40', restored.memory.active);
  assert.equal(r.cards.length, 1);
  r = await send('بالطابق الثاني', r.memory.active);
  assert.equal(r.memory.active.current.floor, 2);
  r = await send('ارجع للطلب السابق', r.memory.active);
  assert.equal(r.memory.active.current.floor, null);
  assert.equal(r.cards.length, 1);
  assert.equal(r.memory.active.history.length, 12);
  assert.equal((await memory()).memory.saved, null);
  r = await send('لا قصدي بيتزا مش قهوة', r.memory.active);
  assert.equal(r.memory.active.current.query, 'بيتزا');
  assert.equal(r.memory.active.current.maxMinor, null);
  r = await send('شو في عروض اليوم؟', r.memory.active);
  assert.equal(r.memory.active.current.query, '');
  assert.equal(generations.length, start);
});
test('P16.3 Palestinian budget, group, correction and genuine topic reset', async () => {
  const { send, memory } = await guest7();
  let r = await send('يعطيك العافية، وين بقدر ألاقي قهوة معي عشرين شيكل؟');
  assert.equal(r.cards.length, 1);
  assert.equal(r.memory.active.current.maxMinor, 2000);
  r = await send('طب خليها بعشرة بس', r.memory.active, 200, true);
  assert.equal(r.cards.length, 0);
  assert.equal(r.memory.active.current.maxMinor, 1000);
  r = await send('لا قصدي خمسة وعشرين', r.memory.active);
  assert.equal(r.cards.length, 1);
  assert.equal(r.memory.active.current.maxMinor, 2500);
  r = await send('احنا تلاتة', r.memory.active);
  assert.equal(r.memory.active.current.people, 3);
  assert.equal(r.cards.length, 0);
  r = await send('لا لحالي', r.memory.active);
  assert.equal(r.cards.length, 1);
  r = await send('بس اللي عليها عروض', r.memory.active);
  assert.equal(r.memory.active.current.offersOnly, true);
  r = await send('مش شرط عرض', r.memory.active);
  assert.equal(r.memory.active.current.query, 'قهوه');
  assert.equal(r.cards.length, 1);
  r = await send('طيب بدي شوز رياضي', r.memory.active);
  assert.equal(r.memory.active.current.maxMinor, null);
  assert.equal(r.cards.length, 0);
  assert.equal((await memory()).memory.saved, null);
});
test('P16.3 ambiguity, exclusions, consecutive undo and context recovery', async () => {
  const { send, memory } = await guest7();
  assert.equal((await send('وين التاني؟')).action, 'clarify');
  let r = await send('قهوة بعشرين شيكل');
  r = await send('ما بدي الأول', r.memory.active);
  assert.equal(r.cards.length, 0);
  assert.equal(r.memory.active.skipped, 1);
  r = await send('خليها بعشرة', r.memory.active);
  r = await send('ارجع خطوة', r.memory.active);
  assert.equal(r.memory.active.current.maxMinor, 2000);
  assert.equal(r.memory.active.skipped, 1);
  assert.equal(r.cards.length, 0);
  r = await send('ارجع خطوة', r.memory.active);
  assert.equal(r.cards.length, 1);
  assert.equal(r.memory.active.skipped, 0);
  r = await send('قديش حقها؟', r.memory.active);
  assert.equal(r.cards.length, 1);
  assert.equal((await memory()).result.cards[0].itemId, r.cards[0].itemId);
});
test('P16.3 exact product survives a conflicting model and no store-name substitution', async () => {
  behavior = 'wrongTopic';
  const r = await ask('بدي قهوة بعشرين شيكل', true);
  behavior = 'ok';
  assert.equal(r.mode, 'local');
  assert.equal(r.cards.length, 1);
  assert.equal(r.memory.active.current.maxMinor, 2000);
  const name = r.cards[0].name;
  assert.equal((await ask('اقترح علي ' + name + ' شاحن')).cards.length, 0);
  assert.equal((await ask('وين بلاقي قهوة تحت ١٢٫٥٠ شيكل؟')).cards.length, 0);
});
test('P16.3 consent gates vague dialect needs and generic offers never reserve a call', async () => {
  const before = generations.length;
  const direct = await ask('شو في عروض اليوم؟', true);
  assert.equal(direct.mode, 'local');
  assert.equal(direct.memory.active.current.query, '');
  const local = await ask('بدي اشي يدفيني');
  assert.equal(local.cards.length, 0);
  assert.equal(generations.length, before);
  const smart = await ask('بدي إشي يدفيني', true);
  assert.equal(smart.mode, 'model');
  assert.equal(smart.cards[0].itemId, productId);
  assert.equal(generations.length, before + 1);
});
test('P7 recall keeps FAQs distinct from hours and removes personal contact data and session anchors', async () => {
  const { send, memory } = await guest7();
  await send('هل يوجد موقف؟');
  assert.equal((await memory()).result.message, 'عند المدخل');
  const row = (await send('أنا عند المدخل، وين أقرب قهوة؟ بدون 0591234567 contact@example.org')).memory
    .active;
  const data = await owner.query('select state from agent_thread where id=$1', [row.id]);
  assert.doesNotMatch(JSON.stringify(data.rows), /المدخل|0591234567|contact|example|priceMinor|validUntil/);
});
test('P7 visitor and mall isolation, reviewed filters only, stale/foreign/expired proofs and single consumption', async () => {
  const { send, c, memory, prepare } = await guest7();
  const other = await guest7();
  const r = await send('coffee under 40');
  const row = r.memory.active;
  await other.c.request(m7() + '&conversation=' + row.id, undefined, 404);
  await other.send('more', row, 404);
  await c.request(guest(b) + '/session', {});
  await c.request(guest(b) + '/memory?lang=en&conversation=' + row.id, undefined, 404);
  await memory(
    { op: 'prepare', action: 'save', conversation: row.id, revision: row.revision, query: 'extra' },
    422,
  );
  const stale = await prepare('save', row);
  assert.equal((await memory()).memory.saved, null);
  const changed = (await send('actually 50', row)).memory.active;
  await memory({ op: 'confirm', proof: stale.proof }, 409);
  const old = await prepare('save', changed);
  await owner.query("update agent_proof set expires_at=now()-interval '1 second' where id=$1", [old.proof]);
  await memory({ op: 'confirm', proof: old.proof }, 409);
  const ticket = await prepare('save', changed);
  const cmd = { op: 'confirm', proof: ticket.proof };
  await other.memory(cmd, 409);
  const headers = { 'idempotency-key': randomUUID() };
  const saved = (await memory(cmd, 200, headers)).memory.saved;
  assert.deepEqual(saved.filters, { people: null, floor: null, maxMinor: 5000, offersOnly: false });
  assert.deepEqual((await memory(cmd, 200, headers)).memory.saved, saved);
  await memory(cmd, 409);
  assert.equal((await other.memory()).memory.saved, null);
  const fresh = (await send('coffee')).memory.active;
  assert.equal(fresh.current.maxMinor, null);
  const reused = await memory({
    op: 'reuse',
    conversation: fresh.id,
    revision: fresh.revision,
    preference: saved.revision,
  });
  assert.equal(reused.memory.active.current.maxMinor, 5000);
  const clear = await memory({ op: 'remove', preference: saved.revision });
  assert.equal((await memory({ op: 'confirm', proof: clear.review.proof })).memory.saved, null);
  assert.equal((await pool.query('select * from agent_thread')).rowCount, 0);
});
test('P7 forget invalidates late completions, preserves paid evidence and blocks stale retries', async () => {
  const { send, memory, prepare, visit } = await guest7();
  const row = (await send('coffee under 50')).memory.active;
  const proof = (await prepare('forget', row)).proof;
  behavior = 'slow';
  const before = generations.length;
  const pending = send('something warm', row, 409, true);
  for (let i = 0; i < 100 && generations.length === before; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(generations.length, before + 1);
  const after = await memory({ op: 'confirm', proof });
  await pending;
  behavior = 'ok';
  assert.equal(after.memory.active.generation, row.generation + 1);
  assert.equal((await memory()).memory.active.current, null);
  assert.deepEqual((await memory()).memory.threads, []);
  await send('more', row, 409);
  const audit = await owner.query('select cost from agent_attempt where session_id=$1', [visit.sessionId]);
  assert.equal(Number(audit.rows[0].cost), 25000);
  const active = (await send('coffee', after.memory.active)).memory.active;
  const del = await prepare('delete', active);
  assert.equal((await memory({ op: 'confirm', proof: del.proof })).memory.active, null);
  await send('coffee', active, 404);
  assert.equal(
    (await owner.query('select state from agent_thread where id=$1', [row.id])).rows[0].state,
    null,
  );
});
test('P7 pin does not extend lifetime, cross-session recall is explicit and live inventory is rechecked', async () => {
  await caps({ settings: { ...conf.settings, keepDays: 2 } });
  const { c, send, memory, prepare } = await guest7();
  const first = await send('coffee under 40');
  const row = first.memory.active;
  const expiry = async () =>
    Number(
      (
        await owner.query('select extract(epoch from expires_at) as e from agent_thread where id=$1', [
          row.id,
        ])
      ).rows[0].e,
    );
  const until = await expiry();
  await memory({ op: 'pin', conversation: row.id, revision: row.revision, pinned: true });
  const review = await prepare('save', row);
  await memory({ op: 'confirm', proof: review.proof });
  await c.request(guest(a) + '/session', undefined, 200, {}, 'DELETE');
  await c.request(guest(a) + '/session', {});
  const previous = (await memory()).memory;
  assert.equal(previous.active, null);
  assert.equal(previous.threads[0].pinned, true);
  assert.equal(previous.saved.filters.maxMinor, 3999);
  await owner.query('update catalog_item set held=true where id=$1', [first.cards[0].itemId]);
  try {
    const resumed = await memory({ op: 'resume', conversation: row.id, revision: row.revision });
    assert.equal(resumed.result.cards.length, 0);
    assert.equal(resumed.memory.active.revision, row.revision + 1);
    assert.equal(await expiry(), until);
  } finally {
    await owner.query('update catalog_item set held=false where id=$1', [first.cards[0].itemId]);
  }
  await caps({});
  assert.equal((await memory()).memory.saved, null);
  assert.deepEqual((await memory()).memory.threads, []);
  await pool.query('select purge_agent_memory()');
  assert.equal((await owner.query('select * from agent_thread where id=$1', [row.id])).rowCount, 0);
});
test('P7 session-only preferences disappear on logout and concurrent edits cannot silently win', async () => {
  const { c, send, memory, prepare, visit } = await guest7();
  const row = (await send('coffee under 100')).memory.active;
  await memory({ op: 'confirm', proof: (await prepare('save', row)).proof });
  await c.request(guest(a) + '/session', { activity: visit.sessionId });
  const times = await owner.query(
    `select t.expires_at=g.expires_at and p.expires_at=g.expires_at as matches
    from guest_session g join agent_thread t on t.session_id=g.id join agent_preference p on p.session_id=g.id
    where g.id=$1 and t.transient and p.transient`,
    [visit.sessionId],
  );
  assert.equal(times.rows[0]?.matches, true);
  const changes = await Promise.allSettled([send('under 25', row), send('under 40', row)]);
  assert.equal(changes.filter((x) => x.status === 'fulfilled').length, 1);
  assert.match(String(changes.find((x) => x.status === 'rejected')?.reason), /409/);
  await c.request(guest(a) + '/session', undefined, 200, {}, 'DELETE');
  await c.request(guest(a) + '/session', {});
  assert.equal((await memory()).memory.saved, null);
  assert.deepEqual((await memory()).memory.threads, []);
});

async function p8() {
  const me = await guest7(),
    url = guest(a) + '/journey';
  const call = (cmd?: object, status = 200, headers = {}) => me.c.request(url, cmd, status, headers);
  const scanned = await me.c.request(guest(a) + '/session', { zone: 'floor-0-gate-a' });
  const items = (await me.c.request(guest(a) + '/directory?limit=100')).directory as {
    id: string;
    nodeId: string;
    floorId: string;
  }[];
  const places = items
    .filter((s) => s.id !== store && s.nodeId)
    .sort(
      (x, y) =>
        Number(x.floorId === scanned.location.floorId) - Number(y.floorId === scanned.location.floorId),
    )
    .slice(0, 3)
    .map((s) => ({ source: 'directory', storeId: s.id }));
  const draft = { op: 'prepare', add: places, revision: null, budget: 4000 };
  return { ...me, url, call, places, draft };
}
test('P8 assisted multi-stop plans use verified products, show partial coverage, respect prior budget and cannot act by text', async () => {
  const { send, call, memory } = await p8();
  const n = generations.length;
  const r = await send('رتبلي زيارة قهوة وبيتزا وعطر وهدية بميزانية ٤٠ شيكل', undefined, 200, true);
  assert.equal(generations.length, n);
  assert.equal(r.cards.length, 1);
  assert.equal(r.suggestion.overflow, true);
  assert.equal(r.suggestion.missing.length, 2);
  assert.equal(r.suggestion.total, r.cards[0].priceMinor);
  assert.equal(r.memory.active.current.maxMinor, 4000);
  assert.equal((await call()).plan, null);
  const add = {
    storeId: r.cards[0].storeId,
    itemId: r.cards[0].itemId,
    source: 'assistant',
    conversation: r.conversationId,
    revision: r.memory.active.revision,
  };
  const review = await call({ op: 'prepare', revision: null, add: [add], budget: 4000 });
  assert.equal((await memory()).result.suggestion.total, r.suggestion.total);
  const low = await send('لا قصدي ١٠', r.memory.active);
  assert.equal(low.cards.length, 0);
  await call({ op: 'confirm', proof: review.proof }, 409);
  await call({ op: 'prepare', revision: null, add: [add], budget: 4000 }, 409);
  const same = await send('رتبلي زيارة قهوة بنفس الميزانية', low.memory.active);
  assert.equal(same.memory.active.current.maxMinor, 1000);
  assert.equal(same.cards.length, 0);
});
test('P8 review, proof scope and expiration, RLS, strict payload and idempotent retry', async () => {
  const { call, draft, places, c } = await p8(),
    other = await p8();
  assert.equal(places.length, 3);
  await call({ ...draft, add: [...places, places[0]] }, 422);
  await call({ ...draft, add: [places[0], places[0]] }, 422);
  await call({ ...draft, add: [{ ...places[0], priceMinor: 0 }] }, 422);
  await call({ ...draft, add: [{ source: 'directory', storeId: randomUUID() }] }, 409);
  const stale = await call(draft);
  await owner.query("update journey_proposal set expires_at=now()-interval '1 second' where id=$1", [
    stale.proof,
  ]);
  await call({ op: 'confirm', proof: stale.proof }, 409);
  const { proof, review } = await call(draft);
  assert.equal(review.incomplete, true);
  assert.equal((await call()).plan, null);
  const confirm = { op: 'confirm', proof };
  await other.call(confirm, 409);
  await c.request(guest(b) + '/session', {});
  await c.request(guest(b) + '/journey', confirm, 409);
  const key = { 'idempotency-key': randomUUID() };
  const { plan } = await call(confirm, 200, key);
  assert.deepEqual((await call(confirm, 200, key)).plan, plan);
  await call(confirm, 409);
  await call({ op: 'finish', revision: plan.revision }, 409, key);
  assert.equal((await other.call()).plan, null);
  assert.equal((await c.request(guest(b) + '/journey')).plan, null);
  assert.equal((await pool.query('select * from journey_stop')).rowCount, 0);
});
test('P8 QR route across floors, map revision, next-only explicit arrival, concurrent edits, spend, reorder and finish', async () => {
  const { call, draft, url, c, places } = await p8();
  const { proof } = await call(draft);
  const start = await call({ op: 'confirm', proof });
  const [first, second, third] = start.plan.stops;
  const revision = start.plan.revision;
  const params = new URLSearchParams({
    stopId: first.id,
    revision,
    from: start.origin,
    mode: 'lift',
    version: start.version,
    mapRevision: start.mapRevision,
  });
  const legs = (await c.request(url + '/route?' + params)).legs;
  assert.equal(legs[0].transfer, 'lift');
  assert.equal(legs.at(-1).floorId, first.quote.floorId);
  params.set('mapRevision', String(start.mapRevision - 1));
  await c.request(url + '/route?' + params, undefined, 409);
  await call({ op: 'arrive', revision, stopId: second.id }, 409);
  await call({ op: 'spend', revision, stopId: first.id, paidMinor: 150 }, 409);
  await call({ op: 'reorder', revision, stopIds: [second.id, second.id, third.id] }, 422);
  const results = await Promise.allSettled(
    [1, 2].map(() => call({ op: 'arrive', revision, stopId: first.id })),
  );
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
  assert.match(String(results.find((x) => x.status === 'rejected')?.reason), /409/);
  const arrived = await call();
  assert.equal(arrived.origin, first.quote.nodeId);
  const { location } = await c.request(guest(a) + '/directory');
  assert.equal(location.arrival, true);
  assert.equal(location.nodeId, first.quote.nodeId);
  assert.ok(first.quote.floorName.ar);
  const scan = await c.request(guest(a) + '/session', { zone: 'floor-0-gate-a' });
  assert.equal((await call()).origin, scan.location.nodeId);
  assert.equal(arrived.plan.stops[0].state, 'done');
  let p = (await call({ op: 'spend', stopId: first.id, paidMinor: 1125, revision: arrived.plan.revision }))
    .plan;
  assert.equal(p.remaining, 2875);
  p = (await call({ op: 'reorder', revision: p.revision, stopIds: [third.id, second.id] })).plan;
  assert.equal(p.stops[1].storeId, places[2].storeId);
  p = (await call({ op: 'skip', revision: p.revision, stopId: third.id })).plan;
  assert.equal(p.stops[1].state, 'skipped');
  p = (await call({ op: 'remove', revision: p.revision, stopId: second.id })).plan;
  await call({ op: 'remove', revision: p.revision, stopId: first.id }, 409);
  assert.equal((await call({ op: 'finish', revision: p.revision })).plan, null);
  assert.equal((await call()).plan, null);
});
test('P8 live offer gates, exact confirmation, changed quote review and immutable completed price', async () => {
  const { call, send } = await p8();
  const r = await send('coffee');
  const card = r.cards[0];
  const add = [
    {
      storeId: card.storeId,
      itemId: card.itemId,
      source: 'assistant',
      conversation: r.conversationId,
      revision: r.memory.active.revision,
    },
  ];
  const proposal = { op: 'prepare', add, revision: null, budget: 5000 };
  await call({ ...proposal, budget: 1 }, 422);
  const old = await call(proposal);
  const grant = async (state: string) =>
    owner.query('update catalog_grant set state=$1 where id=$2', [state, termId]);
  const price = async (value: number) =>
    owner.query(
      "update catalog_item set candidate=jsonb_set(candidate,'{priceMinor}',to_jsonb($1::int)), approved=jsonb_set(approved,'{priceMinor}',to_jsonb($1::int)) where id=$2",
      [value, card.itemId],
    );
  try {
    await grant('suspended');
    await call({ op: 'confirm', proof: old.proof }, 409);
    await grant('active');
    const ticket = await call(proposal);
    const { plan } = await call({ op: 'confirm', proof: ticket.proof });
    await grant('suspended');
    assert.equal((await call()).plan.stops[0].quote, null);
    await grant('active');
    await price(3210);
    const arrive = { op: 'arrive', revision: plan.revision, stopId: plan.stops[0].id };
    const now = (await call()).plan;
    assert.equal(now.total, 3210);
    assert.equal(now.stops[0].situation, 'changed');
    await call(arrive, 409);
    const reviewed = await call({ ...proposal, add: [], revision: plan.revision });
    const updated = await call({ op: 'confirm', proof: reviewed.proof });
    await call({ ...arrive, revision: updated.plan.revision });
    await price(1300);
    await grant('suspended');
    assert.equal((await call()).plan.stops[0].quote.priceMinor, 3210);
  } finally {
    await price(card.priceMinor);
    await grant('active');
  }
});
test('P8 active journey outlives chat and session but location does not, cleanup expires at mall midnight', async () => {
  const { call, draft, c, send, visit, prepare, memory } = await p8();
  const r = await send('coffee');
  const { proof } = await call(draft);
  const result = await call({ op: 'confirm', proof });
  const forget = await prepare('forget', r.memory.active);
  await memory({ op: 'confirm', proof: forget.proof });
  assert.equal((await call()).plan.revision, result.plan.revision);
  await c.request(guest(a) + '/session', undefined, 200, {}, 'DELETE');
  await c.request(guest(a) + '/session', {});
  const resumed = await call();
  assert.equal(resumed.origin, null);
  assert.equal(resumed.plan.revision, result.plan.revision);
  const expiry = await owner.query(
    "select (expires_at at time zone timezone)::time='00:00'::time ok from journey j join mall m on m.id=j.mall_id where visitor_id=$1",
    [visit.visitorId],
  );
  assert.ok(expiry.rows[0].ok);
  await owner.query("update journey set expires_at=now()-interval '1 second' where visitor_id=$1", [
    visit.visitorId,
  ]);
  assert.equal((await call()).plan, null);
  await pool.query('select purge_journeys()');
  assert.equal(
    (await owner.query('select * from journey_stop where visitor_id=$1', [visit.visitorId])).rowCount,
    0,
  );
});

test('P8 allocates distinct stops within one shared budget, rechecks stock and preserves completed spend', async () => {
  const { call, send } = await p8();
  const ids = (
    await owner.query(
      `select distinct l.store_id from listing l join occupancy o using(mall_id,store_id)
  join store s on s.mall_id=l.mall_id and s.id=l.store_id
  where l.mall_id=$1 and s.active and l.listed and o.ended_at is null and not exists
    (select from catalog_grant g where g.mall_id=l.mall_id and g.store_id=l.store_id)
  order by l.store_id limit 3`,
      [a],
    )
  ).rows.map((r) => r.store_id);
  assert.equal(ids.length, 3);
  for (const id of ids)
    await owner.query(
      `insert into catalog_grant(mall_id,store_id,features,starts_at,ends_at,id)
  values($1,$2,array['product','ai'],now()-interval '1 minute',now()+interval '1 hour',$2)`,
      [a, id],
    );
  async function addItem(index: number, ar: string, en: string, priceMinor: number) {
    await owner.query(
      `insert into catalog_item(mall_id,store_id,kind,state,candidate,approved,units)
     values($1,$2,'product','approved',$3,$3,1)`,
      [a, ids[index], { name: { ar, en }, priceMinor }],
    );
  }
  await addItem(0, 'قلم', 'Pen', 200);
  await addItem(0, 'دفتر', 'Notebook', 1000);
  await addItem(1, 'قلم', 'Pen', 500);
  await addItem(2, 'وشاح', 'Scarf', 1700);
  const r = await send('Plan a visit for pen and notebook and scarf with a budget of 32 ILS');
  assert.equal(r.suggestion.total, 3200);
  assert.deepEqual(r.suggestion.missing, []);
  assert.deepEqual(
    r.cards.map((x: { storeId: string }) => x.storeId),
    [ids[1], ids[0], ids[2]],
  );
  const add = r.cards.map(({ storeId, itemId }: { storeId: string; itemId: string }) => ({
    storeId,
    itemId,
    source: 'assistant',
    conversation: r.conversationId,
    revision: r.memory.active.revision,
  }));
  const request = { op: 'prepare', add, budget: 3200, revision: null };
  await call({ ...request, budget: 3199 }, 422);
  const { proof } = await call(request);
  const { plan } = await call({ op: 'confirm', proof });
  const stopId = plan.stops[0].id;
  const arrived = await call({ op: 'arrive', stopId, revision: plan.revision });
  const spent = await call({ op: 'spend', stopId, revision: arrived.plan.revision, paidMinor: 550 });
  assert.equal(spent.plan.over, true);
  assert.equal(spent.plan.remaining, 2650);
  await owner.query("update catalog_item set stock='out', units=0 where id=$1", [add[1].itemId]);
  const blocked = (await call()).plan;
  assert.equal(blocked.stops[1].situation, 'unavailable');
  assert.equal(blocked.stops[1].quote, null);
  assert.equal(blocked.stops[0].paidMinor, 550);
  assert.equal(blocked.incomplete, true);
  await call({ op: 'arrive', revision: blocked.revision, stopId: blocked.stops[1].id }, 409);
});

const desk9 = client(),
  deskB9 = client(),
  foreign9 = client();
const pos9 = commands + 'shop/';

async function wallet9() {
  const c = client();
  const path = guest(a) + '/coupons';
  await c.request(guest(a) + '/session', {});
  const send = (input?: object, status = 200, key = randomUUID()) =>
    c.request(path, input, status, { 'idempotency-key': key });
  const review = async (offerId: string) => (await send({ op: 'claim', offerId })).proof;
  const confirm = (proof: string, status = 200, key = randomUUID()) =>
    send({ op: 'confirm', proof }, status, key);
  const issue = async (offerId: string) => {
    const result = await confirm(await review(offerId));
    return result.coupons.find((x: { id: string }) => x.id === result.id);
  };
  return { c, path, send, review, confirm, issue };
}
async function deal9(qty = 2, perVisitor = 1) {
  const data = {
    name: { ar: 'خصم الورد', en: 'Rose special' },
    priceMinor: 850,
    beforeMinor: 1000,
    type: 'price',
    value: 850,
    terms: 'One item',
    start: Date.now() - 1000,
    end: Date.now() + 600000,
    qty,
    perVisitor,
  };
  return (
    await owner.query(
      `insert into catalog_item(mall_id,store_id,kind,state,candidate,approved)
 values($1,$2,'offer','approved',$3,$3) returning id`,
      [a, store, data],
    )
  ).rows[0].id;
}
test('P9 proofs and encrypted wallet are scoped by mall, device, session and exact approved price', async () => {
  await owner.query("update catalog_grant set features=array['ai','product','offer','coupons'] where id=$1", [
    termId,
  ]);
  await account('register', 'cashier', a, store);
  await account('secondRegister', 'cashier', a, store);
  await account('unrelated', 'cashier', a, one === store ? two : one);
  await desk9.login('register');
  await deskB9.login('secondRegister');
  await foreign9.login('unrelated');
  const w = await wallet9(),
    another = await wallet9(),
    offerId = await deal9();
  await w.send({ op: 'claim', offerId, priceMinor: 1 }, 422);
  const proof = await w.review(offerId);
  assert.equal((await w.send()).coupons.length, 0);
  await another.confirm(proof, 409);
  await w.c.request(guest(b) + '/session', {});
  await w.c.request(guest(b) + '/coupons', { op: 'confirm', proof }, 409);
  await owner.query(
    'update catalog_item set approved=approved||\'{"priceMinor":900}\',candidate=candidate||\'{"priceMinor":900}\' where id=$1',
    [offerId],
  );
  await w.confirm(proof, 409);
  const p = await w.review(offerId),
    key = randomUUID();
  const result = await w.confirm(p, 200, key);
  const coupon = result.coupons[0];
  assert.equal(coupon.priceMinor, 900);
  assert.equal(coupon.code.length, 12);
  assert.equal((await w.confirm(p, 200, key)).coupons[0].code, coupon.code);
  await w.confirm(p, 409);
  await w.send({ op: 'claim', offerId }, 409);
  await another.send({ op: 'cancel', id: coupon.id }, 404);
  assert.deepEqual((await another.send()).coupons, []);
  assert.equal((await pool.query('select * from coupon')).rowCount, 0);
  assert.ok(!JSON.stringify((await owner.query('select * from coupon')).rows).includes(coupon.code));
  await w.c.request(guest(a) + '/session', undefined, 200, {}, 'DELETE');
  await w.send(undefined, 401);
  await w.c.request(guest(a) + '/session', {});
  assert.equal((await w.send()).coupons[0].code, coupon.code);
  const late = await another.review(offerId);
  await owner.query("update coupon_review set expires_at=now()-interval '1 minute' where id=$1", [late]);
  await another.confirm(late, 410);
});
test('P9 one last unit across parallel visitors, cancellation restores quota only once', async () => {
  const offerId = await deal9(1),
    left = await wallet9(),
    right = await wallet9();
  const visitors = [left, right];
  const proofs = await Promise.all(visitors.map((w) => w.review(offerId)));
  const results = await Promise.allSettled(visitors.map((w, i) => w.confirm(proofs[i])));
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
  assert.match(String(results.find((x) => x.status === 'rejected')?.reason), /409/);
  const index = results.findIndex((r) => r.status === 'fulfilled'),
    winner = visitors[index],
    loser = visitors[1 - index];
  const coupon = (await winner.send()).coupons[0];
  assert.ok(
    !(await loser.c.request(guest(a) + '/catalog?kind=offer')).items.some(
      (x: { id: string }) => x.id === offerId,
    ),
  );
  const cancel = await winner.send({ op: 'cancel', id: coupon.id });
  await winner.confirm(cancel.proof);
  await winner.confirm(cancel.proof, 409);
  assert.equal((await desk9.request(pos9 + 'redeem', { code: coupon.code })).result, 'cancelled');
  assert.ok((await loser.issue(offerId)).code);
  await loser.send({ op: 'claim', offerId }, 409);
});
test('P9 two cashiers scan one issued promise after suspension, one audit and safe retry', async () => {
  const w = await wallet9(),
    offerId = await deal9(),
    coupon = await w.issue(offerId);
  const code = coupon.code;
  const other = await foreign9.request(pos9 + 'check', { code });
  assert.equal(other.result, 'invalid');
  assert.ok(!other.quote);
  assert.equal((await foreign9.request(pos9 + 'redeem', { code })).result, 'invalid');
  await desk9.request(pos9 + 'redeem', { code, storeId: store }, 422);
  await desk9.request('/v1/views/coupons', undefined, 403);
  const pending = await w.send({ op: 'cancel', id: coupon.id });
  await owner.query("update catalog_grant set state='suspended' where id=$1", [termId]);
  try {
    await owner.query("update catalog_item set pub='ended' where id=$1", [offerId]);
    const scans = await Promise.all([desk9, deskB9].map((d) => d.request(pos9 + 'check', { code })));
    assert.ok(scans.every((s) => s.result === 'valid' && s.quote.priceMinor === 850));
    assert.equal((await w.send()).coupons[0].state, 'ready');
    const keys = [randomUUID(), randomUUID()];
    const desks = [desk9, deskB9];
    const attempts = await Promise.all(
      desks.map((d, i) => d.request(pos9 + 'redeem', { code }, 200, { 'idempotency-key': keys[i] })),
    );
    assert.deepEqual(attempts.map((r) => r.result).sort(), ['used', 'valid']);
    const winner = attempts.findIndex((x) => x.result === 'valid');
    const headers = { 'idempotency-key': keys[winner] };
    const replay = await desks[winner].request(pos9 + 'redeem', { code }, 200, headers);
    assert.ok(replay.replayed);
    assert.equal(replay.attemptId, attempts[winner].attemptId);
    await desks[winner].request(pos9 + 'redeem', { code: '222222222222' }, 409, headers);
    await w.confirm(pending.proof, 409);
    const closed = (await w.send()).coupons[0];
    assert.equal(closed.state, 'used');
    assert.ok(!closed.code);
    const evidence = (await owner.query('select * from coupon_attempt')).rows;
    assert.equal(
      evidence.filter((r) => r.operation === 'redeem' && r.outcome === 'valid' && r.coupon_id === coupon.id)
        .length,
      1,
    );
    assert.ok(!JSON.stringify(evidence).includes(code));
    await shop.request('/v1/views/coupons', undefined, 403);
    await account('couponManager', 'owner', a, store);
    const manager9 = client();
    await manager9.login('couponManager');
    const summary = await manager9.request('/v1/views/coupons');
    assert.equal(summary.redeemed, 1);
    assert.ok(!JSON.stringify(summary).includes(code));
  } finally {
    await owner.query("update catalog_grant set state='active' where id=$1", [termId]);
  }
});
async function linked16(units: number) {
  const data = { name: { ar: 'ليمون', en: 'Lemon' }, priceMinor: 1000, serves: 1 };
  const product = (
    await owner.query(
      `insert into catalog_item(mall_id,store_id,kind,state,candidate,approved,units)
 values($1,$2,'product','approved',$3,$3,$4) returning id`,
      [a, store, data, units],
    )
  ).rows[0].id;
  const offerId = await deal9(10, 4);
  const link = { productId: product, name: data.name };
  await owner.query(
    'update catalog_item set approved=approved||$2::jsonb,candidate=candidate||$2::jsonb where id=$1',
    [offerId, link],
  );
  return { product, offerId };
}
test('P16 redemption consumes physical stock and cannot reopen the final unit', async () => {
  const { product, offerId } = await linked16(1);
  const w = await wallet9(),
    other = await wallet9(),
    ticket = await w.issue(offerId);
  const ready = async () =>
    (await other.c.request(guest(a) + '/catalog?storeId=' + store + '&q=Lemon')).items.length;
  const reserved = await ready();
  const key = { 'idempotency-key': randomUUID() };
  for (let i = 0; i < 2; i++)
    assert.equal((await desk9.request(pos9 + 'redeem', { code: ticket.code }, 200, key)).result, 'valid');
  const row = (await owner.query('select units,stock from catalog_item where id=$1', [product])).rows[0];
  assert.deepEqual(row, { units: 0, stock: 'out' });
  assert.deepEqual(
    (
      await owner.query(
        "select snapshot->'units' as units from catalog_event where item_id=$1 and action='redeem'",
        [product],
      )
    ).rows,
    [{ units: 0 }],
  );
  assert.equal(reserved, 0);
  assert.equal(await ready(), 0);
  await other.send({ op: 'claim', offerId }, 409);
});
test('P16 group coupon binds quantity and total, release and redeem operate in units', async () => {
  const { product, offerId } = await linked16(4);
  const w = await wallet9(),
    other = await wallet9();
  const body = { op: 'claim', offerId, quantity: 2 };
  const k = randomUUID();
  const rev = await w.send(body, 200, k);
  assert.equal(rev.quote.priceMinor, 1700);
  assert.equal(rev.quote.quantity, 2);
  await w.send({ ...body, quantity: 1 }, 409, k);
  await w.send({ ...body, quantity: 0 }, 422);
  await w.send({ ...body, quantity: 5 }, 409);
  const issued = await w.confirm(rev.proof);
  const coupon = issued.coupons[0];
  assert.equal(coupon.quantity, 2);
  const check = await desk9.request(pos9 + 'check', { code: coupon.code });
  assert.equal(check.quote.priceMinor, 1700);
  assert.equal(check.quote.quantity, 2);
  assert.deepEqual(check.inventory, { physical: 4, held: 2, available: 2 });
  const keeper = client();
  await account('stock16', 'owner', a, store);
  await keeper.login('stock16');
  await keeper.request(commands + 'shop/stock', { id: product, units: 1, stock: 'in' }, 409, match(1));
  await other.send({ ...body, quantity: 3 }, 409);
  const cancel = await w.send({ op: 'cancel', id: coupon.id });
  await w.confirm(cancel.proof);
  const reviews = await Promise.all([w, other].map((v) => v.send({ ...body, quantity: 3 })));
  const outcomes = await Promise.allSettled([w, other].map((v, i) => v.confirm(reviews[i].proof)));
  const success = outcomes.filter((v) => v.status === 'fulfilled');
  assert.equal(success.length, 1);
  assert.match(String(outcomes.find((r) => r.status === 'rejected')?.reason), /409/);
  const live = success[0].value.coupons.find((c: { state: string }) => c.state === 'ready');
  assert.equal((await desk9.request(pos9 + 'redeem', { code: live.code })).result, 'valid');
  assert.equal((await owner.query('select units from catalog_item where id=$1', [product])).rows[0].units, 1);
  await other.send(body, 409);
  await owner.query("update catalog_item set pub='ended' where id=any($1::uuid[])", [[product, offerId]]);
});
test('P16 shared product holds expire in units across offers without restoring spent campaign quota', async () => {
  const { product, offerId } = await linked16(3);
  const second = await deal9(3, 2);
  const link = { productId: product };
  await owner.query(
    'update catalog_item set approved=approved||$2::jsonb,candidate=candidate||$2::jsonb where id=$1',
    [second, link],
  );
  const w = await wallet9(),
    other = await wallet9();
  const group = { op: 'claim', offerId: second, quantity: 2 };
  const { proof } = await w.send(group);
  const ticket = (await w.confirm(proof)).coupons[0];
  await w.send({ ...group, quantity: 1 }, 409);
  await other.send({ ...group, offerId }, 409);
  await owner.query(
    "update coupon set issued_at=now()-interval '2 minutes',expires_at=now()-interval '1 minute' where id=$1",
    [ticket.id],
  );
  await other.send(group, 409);
  await other.send({ ...group, quantity: 1 });
  const available = await other.send({ ...group, offerId, quantity: 3 });
  assert.equal(available.quote.priceMinor, 2550);
  assert.equal(available.quote.unitPriceMinor, 850);
  assert.equal((await owner.query('select units from catalog_item where id=$1', [product])).rows[0].units, 3);
  await owner.query("update catalog_item set pub='ended' where id=any($1::uuid[])", [
    [product, offerId, second],
  ]);
});
test('P9 simultaneous cancellation and redemption have one terminal state, check and review retries are safe', async () => {
  const w = await wallet9(),
    offerId = await deal9(1);
  const key = randomUUID();
  const order = { op: 'claim', offerId };
  const { proof } = await w.send(order, 200, key);
  assert.equal((await w.send(order, 200, key)).proof, proof);
  await w.send({ ...order, offerId: randomUUID() }, 409, key);
  const {
    coupons: [coupon],
  } = await w.confirm(proof);
  const { code, id } = coupon;
  const { proof: cancel } = await w.send({ op: 'cancel', id });
  const headers = { 'idempotency-key': randomUUID() };
  const checked = await desk9.request(pos9 + 'check', { code }, 200, headers);
  assert.equal((await desk9.request(pos9 + 'check', { code }, 200, headers)).attemptId, checked.attemptId);
  const [redemption, cancellation] = await Promise.allSettled([
    desk9.request(pos9 + 'redeem', { code }),
    w.confirm(cancel),
  ]);
  assert.equal(redemption.status, 'fulfilled');
  const state = (await w.send()).coupons[0].state;
  if (redemption.status === 'fulfilled' && redemption.value.result === 'valid') {
    assert.equal(state, 'used');
    assert.equal(cancellation.status, 'rejected');
    if (cancellation.status === 'rejected') assert.match(String(cancellation.reason), /409/);
    await w.send(order, 409);
  } else {
    assert.equal(state, 'cancelled');
    assert.equal(cancellation.status, 'fulfilled');
    assert.ok(await w.review(offerId));
  }
  await desk9.request(pos9 + 'check', { code }, 409, headers);
  assert.equal(
    (
      await owner.query(
        `select count(*)::int n from coupon_attempt where coupon_id=$1 and operation='check'`,
        [id],
      )
    ).rows[0].n,
    1,
  );
});
test('P9 twenty simultaneous confirmations from independent cashier sessions consume exactly once', async () => {
  const w = await wallet9(),
    offerId = await deal9(1),
    ticket = await w.issue(offerId);
  const terminals = Array.from({ length: 20 }, () => client());
  // Establish sessions first to exercise concurrent redemption independently of login throttling.
  for (const [i, terminal] of terminals.entries()) {
    const staff = 'terminal-' + i;
    await account(staff, 'cashier', a, store);
    await terminal.login(staff);
  }
  const responses = await Promise.all(
    terminals.map((d) => d.request(pos9 + 'redeem', { code: ticket.code })),
  );
  assert.equal(responses.filter((r) => r.result === 'valid').length, 1);
  assert.equal(responses.filter((r) => r.result === 'used').length, 19);
  const evidence = await owner.query(
    `select count(*)::int total,count(*) filter(where outcome='valid')::int wins
 from coupon_attempt where coupon_id=$1 and operation='redeem'`,
    [ticket.id],
  );
  assert.deepEqual(evidence.rows, [{ total: 20, wins: 1 }]);
});

test('P9 per-visitor cap persists through redemption and expiry, invalid attempts throttled', async () => {
  const w = await wallet9(),
    offerId = await deal9(3, 2);
  const first = await w.issue(offerId),
    second = await w.issue(offerId);
  assert.notEqual(first.code, second.code);
  await desk9.request(pos9 + 'redeem', { code: first.code });
  await owner.query(
    "update coupon set issued_at=now()-interval '2 minutes', expires_at=now()-interval '1 minute',promise=promise||jsonb_build_object('expiresAt',1) where id=$1",
    [second.id],
  );
  for (const op of ['check', 'redeem'])
    assert.equal((await desk9.request(pos9 + op, { code: second.code })).result, 'expired');
  await w.send({ op: 'cancel', id: second.id }, 410);
  await w.send({ op: 'claim', offerId }, 409);
  assert.equal((await w.send()).coupons.find((c: { id: string }) => c.id === second.id).state, 'expired');
  for (let i = 0; i < 9; i++)
    await foreign9.request(pos9 + 'check', { code: 'ZZZZZZZZZZZZ' }, i === 8 ? 429 : 200);
  await owner.query("update membership set permissions='{}',revision=revision+1 where id=$1", [
    member.register,
  ]);
  await desk9.request(pos9 + 'redeem', { code: second.code }, 409);
  await desk9.request('/v1/session');
  await desk9.request(pos9 + 'redeem', { code: second.code }, 403);
});

test('P9 AI recommendations and catalog honor coupon rights and individual remaining quantities', async () => {
  const offerId = await deal9(2, 1);
  const { c, send } = await guest7();
  await owner.query(
    `update catalog_item set candidate=jsonb_set(candidate,'{name,ar}',to_jsonb('توت'::text)),approved=jsonb_set(approved,'{name,ar}',to_jsonb('توت'::text)) where id=$1`,
    [offerId],
  );
  const url = guest(a) + '/coupons';
  const features = (list: string[]) =>
    owner.query('update catalog_grant set features=$1 where id=$2', [list, termId]);
  const rights = ['ai', 'product', 'offer', 'coupons'];
  const catalog = async () =>
    (await c.request(guest(a) + '/catalog?kind=offer')).items.find((x: { id: string }) => x.id === offerId);
  try {
    await features(rights.slice(0, 3));
    assert.equal((await catalog()).data.claimable, false);
    await c.request(url, { op: 'claim', offerId }, 409);
    await features(rights);
    const choice = await send('عروض توت');
    assert.equal(choice.cards[0].itemId, offerId);
    assert.equal(choice.cards[0].claimable, true);
    assert.deepEqual((await c.request(url)).coupons, []);
    const { proof } = await c.request(url, { op: 'claim', offerId });
    await c.request(url, { op: 'confirm', proof });
    assert.equal(await catalog(), undefined);
    assert.equal((await send('عروض توت')).cards.length, 0);
    const other = await wallet9();
    const available = (await other.c.request(guest(a) + '/catalog?kind=offer')).items.find(
      (x: { id: string }) => x.id === offerId,
    );
    assert.equal(available.data.qty, 1);
    const pending = await other.review(offerId);
    await features(rights.slice(0, 3));
    await other.confirm(pending, 409);
  } finally {
    await features(rights);
  }
});

const queue10 = '/v1/views/campaigns',
  request10 = commands + 'shop/campaign';
const fixed10 = { start: Date.now() - 1000, end: Date.now() + 240000, note: 'Weekend' };
let first10: string, second10: string, firstOffer10: string, secondOffer10: string;
test('P10 switches are independent, operations scoped, replay safe, overlapping schedules rejected', async () => {
  await caps({});
  await shop.request('/v1/session');
  await finance5.request(queue10, undefined, 403);
  await manager.request(queue10 + '?mallId=' + b, undefined, 403);
  await manager.request(platform + 'placement', { mallId: a, enabled: true }, 403);
  const before = await manager.request(queue10);
  assert.equal(before.platform.enabled, false);
  assert.equal(before.mall.enabled, false);
  const mint = async (shopId: string, priceMinor: number) => {
    const data = {
      ...fixed10,
      start: fixed10.start - 100,
      end: fixed10.end + 60000,
      name: { ar: 'زعفران', en: 'Saffron' },
      priceMinor,
      beforeMinor: 2500,
      type: 'price',
      value: priceMinor,
      terms: 'fresh',
      qty: 100,
      perVisitor: 1,
    };
    return (
      await owner.query(
        `insert into catalog_item(mall_id,store_id,kind,state,candidate,approved)
 values($1,$2,'offer','approved',$3,$3) returning id`,
        [a, shopId, data],
      )
    ).rows[0].id;
  };
  firstOffer10 = await mint(store, 1800);
  const shopId = (
    await owner.query(
      `select l.store_id from listing l join occupancy o using(mall_id,store_id)
 join store s on s.mall_id=l.mall_id and s.id=l.store_id where l.mall_id=$1 and s.active and l.listed and o.ended_at is null and not exists(select from catalog_grant g where g.mall_id=l.mall_id and g.store_id=l.store_id) limit 1`,
      [a],
    )
  ).rows[0].store_id;
  await owner.query(
    `insert into catalog_grant(mall_id,store_id,features,starts_at,ends_at,id)
 values($1,$2,array['offer','ai','coupons'],now()-interval '1 minute',now()+interval '1 hour',$2)`,
    [a, shopId],
  );
  secondOffer10 = await mint(shopId, 900);
  const draft = { ...fixed10, offerId: firstOffer10 };
  await shop.request(request10, draft, 409);
  await root.request(platform + 'placement', { mallId: a, enabled: true });
  assert.equal((await root.request(queue10 + '?mallId=' + b)).platform.enabled, false);
  await otherShop.request(request10, draft, 404);
  await shop.request(request10, { ...draft, end: fixed10.end + 120000 }, 422);
  const key = { 'idempotency-key': randomUUID() };
  first10 = (await shop.request(request10, draft, 200, key)).id;
  assert.equal((await shop.request(request10, draft, 200, key)).id, first10);
  await shop.request(request10, draft, 409);
  assert.equal((await otherShop.request(queue10)).campaigns.length, 0);
  const review = { id: first10, ok: true, slot: false, reason: '' };
  await shop.request(admin + 'campaignReview', review, 403, match(1));
  await reviewer.request(admin + 'campaignReview', { ...review, ok: false }, 422, match(1));
  await reviewer.request(admin + 'campaignReview', review, 200, match(1));
  await manager.request(admin + 'campaignReview', review, 409, match(1));
  assert.equal((await shop.request(queue10)).campaigns[0].blocker, 'slot');
  const r = await (await guest7()).send('عروض زعفران');
  assert.equal(r.cards.length, 2);
  assert.equal(r.cards[0].itemId, secondOffer10);
  assert.ok(!r.cards[0].sponsored);
  second10 = (await manager.request(admin + 'campaign', { ...fixed10, offerId: secondOffer10, slot: true }))
    .id;
  assert.equal((await manager.request(queue10)).campaigns[0].status, 'active');
});
test('P16.4 closed stores are blocked in campaign management and discovery', async () => {
  await owner.query(
    "insert into store_service(mall_id,store_id,closed_until) select mall_id,store_id,now()+interval '1 hour' from catalog_item where id=$1",
    [secondOffer10],
  );
  try {
    const campaign = (await manager.request(queue10)).campaigns.find(
      (x: { offerId: string }) => x.offerId === secondOffer10,
    );
    const r = await (await guest7()).send('ارخص عروض زعفران');
    assert.ok(!r.cards.some((x: { itemId: string }) => x.itemId === secondOffer10));
    assert.equal(campaign.blocker, 'closed');
    assert.equal(campaign.status, 'blocked');
  } finally {
    await owner.query(
      'delete from store_service where mall_id=$1 and store_id=(select store_id from catalog_item where id=$2)',
      [a, secondOffer10],
    );
  }
});
test('P10 one sponsored result, fair across concurrent sessions, no counts for refresh/replay or explicit sort', async () => {
  const guests = await Promise.all(Array.from({ length: 6 }, () => guest7()));
  const keys = guests.map(() => ({ 'idempotency-key': randomUUID() }));
  const bodies = guests.map(() => ask6('عروض زعفران'));
  const request = (i: number) => guests[i].c.request(guest(a) + '/agent', bodies[i], 200, keys[i]);
  const replies = await Promise.all(guests.map((_, i) => request(i)));
  for (const r of replies) {
    assert.equal(r.cards.length, 2);
    assert.equal(r.cards[0].sponsored, true);
    assert.ok(!r.cards[1].sponsored);
  }
  const g = guests[0];
  assert.deepEqual((await g.memory()).result.cards, replies[0].cards);
  assert.deepEqual((await request(0)).cards, replies[0].cards);
  const cheapest = await g.send('ارخص عروض زعفران');
  assert.equal(cheapest.cards[0].itemId, secondOffer10);
  assert.ok(!cheapest.cards[0].sponsored);
  for (const q of ['اقرب عروض زعفران', 'عروض لابتوب', 'دليل المحلات', 'خطة زيارة زعفران وقهوة']) {
    const r = await g.send(q);
    assert.ok(!r.cards.some((c: { sponsored?: boolean }) => c.sponsored), q);
  }
  const { campaigns } = await manager.request(queue10);
  assert.equal(campaigns.length, 2);
  for (const c of campaigns) {
    assert.equal(c.today, 3);
    assert.equal(c.total, 3);
  }
});
test('P16.3 follow-up numbers refer to the visible list across reload and focus changes', async () => {
  const { send, memory } = await guest7();
  let r = await send('ارخص عروض زعفران');
  assert.equal(r.cards.length, 2);
  const [one, two] = r.cards;
  r = await send('وين التاني؟', r.memory.active);
  assert.equal(r.cards[0].storeId, two.storeId);
  r = await send('والأول؟', (await memory()).memory.active);
  assert.equal(r.cards[0].storeId, one.storeId);
  r = await send('شو سعر الخيار رقم ٢؟', r.memory.active);
  assert.equal(r.cards[0].storeId, two.storeId);
  assert.ok(!r.cards[0].sponsored);
  r = await send('وين الثالث؟', r.memory.active);
  assert.equal(r.action, 'clarify');
  assert.equal(r.memory.active.current.query, 'زعفران');
});
test('P10 daily rotation takes precedence over lifetime, then lifetime breaks a tie', async () => {
  // Move one original exposure across the reporting boundary and add older history.
  await owner.query(
    `update campaign_hit set local_day=local_day-1 where turn_id=(
 select turn_id from campaign_hit where campaign_id=$1 order by at limit 1)`,
    [first10],
  );
  await owner.query(
    `insert into campaign_hit(mall_id,turn_id,campaign_id,local_day)
 select id,gen_random_uuid(),$2,(now() at time zone timezone)::date-1 from mall where id=$1`,
    [a, first10],
  );
  // The store shown last waits, so say which one that was.
  await owner.query(`update campaign_tally set last_at=last_at-interval '1 day' where campaign_id=$1`, [
    first10,
  ]);
  const g = await guest7();
  const one = await g.send('عروض زعفران');
  assert.equal(one.cards[0].itemId, firstOffer10);
  assert.equal(one.cards[0].sponsored, true);
  const two = await g.send('عروض زعفران');
  assert.equal(two.cards[0].itemId, secondOffer10);
  assert.equal(two.cards[0].sponsored, true);
});
test('P10 separate mall, cashier and platform cannot operate on a local campaign or read its audit feed', async () => {
  const moderator = client(),
    cashier = client();
  await account('p10mod', 'moderator', b);
  await moderator.login('p10mod');
  await cashier.login('register');
  const other = await moderator.request(queue10);
  assert.deepEqual(other.activity, []);
  assert.deepEqual(other.campaigns, []);
  await moderator.request(admin + 'campaignPause', { id: first10, paused: true }, 404, match(2));
  await cashier.request(queue10, undefined, 403);
  await root.request(admin + 'campaignPause', { id: first10, paused: true }, 403, match(2));
  await assert.rejects(pool.query('select * from campaign_hit'), { code: '42501' });
  await assert.rejects(pool.query('select * from qualified_inventory()'), { code: '42501' });
  assert.equal((await pool.query('select * from campaign')).rowCount, 0);
  assert.equal((await pool.query('select * from campaign_history()')).rowCount, 0);
});

test('P10 pause, visibility, subscription, stock, budgets, approved changes and gate revalidated live', async () => {
  const g = await guest7();
  const ask = () => g.send('عروض زعفران');
  const pause = (paused: boolean, n: number, status = 200) =>
    manager.request(admin + 'campaignPause', { id: second10, paused }, status, match(n));
  await pause(true, 1);
  await pause(false, 1, 409);
  assert.equal((await ask()).cards[0].itemId, firstOffer10);
  const cheap = await g.send('عروض زعفران تحت ١٠ شيكل');
  assert.equal(cheap.cards.length, 1);
  assert.ok(!cheap.cards[0].sponsored);
  const hide = { storeId: store, hidden: true, reason: 'صيانة' };
  await manager.request(admin + 'visibility', { ...hide, reason: '' }, 422);
  await manager.request(admin + 'visibility', hide);
  assert.equal((await ask()).cards.length, 1);
  const name = (await owner.query("select name->>'en' as name from listing where store_id=$1", [store]))
    .rows[0].name;
  assert.equal((await g.send(name)).cards[0].storeId, store);
  await manager.request(admin + 'visibility', { ...hide, hidden: false }, 200, match(1));
  await owner.query("update catalog_grant set state='suspended' where id=$1", [termId]);
  assert.equal((await ask()).cards.length, 1);
  await owner.query("update catalog_grant set state='active' where id=$1", [termId]);
  await owner.query("update catalog_item set stock='out' where id=$1", [firstOffer10]);
  assert.equal((await ask()).cards.length, 1);
  await owner.query(
    "update catalog_item set stock='in',candidate=approved||jsonb_build_object('terms','changed'::text),approved=approved||'{\"terms\":\"changed\"}'::jsonb where id=$1",
    [firstOffer10],
  );
  assert.ok(!(await ask()).cards[0].sponsored);
  assert.equal((await shop.request(queue10)).campaigns[0].blocker, 'changed');
  await pause(false, 2);
  assert.equal((await ask()).cards[0].sponsored, true);
  await root.request(platform + 'placement', { mallId: a, enabled: false }, 200, match(1));
  assert.ok(!(await g.memory()).result.cards[0].sponsored);
  await root.request(platform + 'placement', { mallId: a, enabled: true }, 200, match(2));
});
test('P10 rejection requires a reason, shop withdrawal, scheduled and expired windows, operations audit', async () => {
  const draft = { ...fixed10, start: Date.now() + 15000, offerId: await deal9() };
  const { id } = await shop.request(request10, draft);
  await manager.request(
    admin + 'campaignReview',
    { id, ok: false, reason: 'لا يتناسب', slot: false },
    200,
    match(1),
  );
  assert.equal((await shop.request(queue10)).campaigns[0].reason, 'لا يتناسب');
  assert.deepEqual((await shop.request(queue10)).activity, []);
  assert.deepEqual((await root.request(queue10 + '?mallId=' + a)).activity, []);
  const history = (await manager.request(queue10)).activity;
  assert.equal(history[0].event, 'reject');
  assert.equal(history[0].target, id);
  assert.deepEqual(Object.keys(history[0]).sort(), ['at', 'event', 'id', 'target']);
  await shop.request(commands + 'shop/dropCampaign', { id }, 200, match(2));
  const row = await manager.request(admin + 'campaign', { ...draft, slot: false });
  assert.equal((await shop.request(queue10)).campaigns[0].status, 'scheduled');
  await manager.request(
    admin + 'campaign',
    { ...draft, id: row.id, slot: false, start: Date.now(), end: Date.now() + 500 },
    200,
    match(1),
  );
  await owner.query('select pg_sleep(0.55)');
  assert.equal((await shop.request(queue10)).campaigns[0].status, 'expired');
  assert.ok(
    (await owner.query("select from access_log where mall_id=$1 and action='admin/campaignReview'", [a]))
      .rowCount,
  );
});

const cases11 = '/v1/views/support',
  box11 = '/v1/views/inbox',
  audit11 = '/v1/views/audit';
const open11 = commands + 'shop/request',
  reply11 = admin + 'reply',
  read11 = commands + 'system/read';
const sample11 = { subject: 'مشكلة الكاشير', body: 'وصف خاص 0599100000 للنظر فيه' };
const detail11 = (id: string) => cases11 + '?id=' + id;
const response11 = (id: string, done = false) => ({ id, text: 'تمت المتابعة', done });
test('P11 cashier may request help, with scoped responses and separate platform escalation', async () => {
  const desk = client(),
    peer = client();
  await account('supportDesk11', 'cashier', a, store);
  await desk.login('supportDesk11');
  await peer.login('secondRegister');
  const request = { ...sample11, kind: 'support' },
    key = { 'idempotency-key': randomUUID() };
  await desk.request(open11, { ...request, storeId: one }, 422);
  await desk.request(open11, { ...request, kind: 'renewal' }, 403);
  const ticket = await desk.request(open11, request, 200, key);
  const { id } = ticket;
  assert.equal((await desk.request(open11, request, 200, key)).id, id);
  await desk.request(open11, { ...request, subject: 'other' }, 409, key);
  for (const c of [otherShop, peer, root]) await c.request(detail11(id), undefined, 404);
  for (const c of [finance5, reviewer, shop]) await c.request(cases11, undefined, 403);
  const other = client();
  await account('secondMallAdmin11', 'admin', b);
  await other.login('secondMallAdmin11');
  const setup = await other.request('enrollMfa', { password: pw });
  await other.request('verifyMfa', {
    code: await createOTP(base32.decode(new URL(setup.totpURI).searchParams.get('secret')!)).totp(),
  });
  await other.request(detail11(id), undefined, 404);
  await other.request(reply11, response11(id), 404, match(1));
  await desk.request(reply11, response11(id), 403, match(1));
  await root.request(reply11, response11(id), 404, match(1));
  const escalated = { subject: 'مشكلة في الجهاز', body: 'يرجى فحص إعدادات التشغيل', parent: id };
  const task = await manager.request(admin + 'askPlatform', escalated);
  await manager.request(admin + 'askPlatform', escalated, 409);
  const visible = await root.request(detail11(task.id));
  assert.equal(visible.items[0].body, escalated.body);
  assert.ok(!JSON.stringify(visible).includes(id));
  assert.ok(!JSON.stringify(visible).includes('0599100000'));
  await desk.request(detail11(task.id), undefined, 404);
  await manager.request(reply11, response11(task.id), 403, match(1));
  await root.request(reply11, response11(task.id, true), 200, match(1));
  assert.equal((await manager.request(detail11(task.id))).items[0].replies[0].origin, 'platform');
  assert.equal((await manager.request(detail11(id))).items[0].escalation, task.id);
  const replies = await Promise.allSettled([
    manager.request(reply11, response11(id), 200, match(1)),
    manager.request(reply11, response11(id), 200, match(1)),
  ]);
  assert.equal(replies.filter((x) => x.status === 'fulfilled').length, 1);
  assert.match(
    String((replies.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason),
    /409 stale/,
  );
  await desk.request(commands + 'shop/followUp', response11(id), 200, match(2));
  await manager.request(reply11, response11(id, true), 200, match(3));
  await desk.request(commands + 'shop/followUp', response11(id), 409, match(4));
  await manager.request(reply11, response11(id), 200, match(4));
  const detail = (await desk.request(detail11(id))).items[0];
  assert.equal(detail.done, false);
  assert.equal(detail.replies.length, 4);
  assert.equal(detail.escalation, null);
});
test('P11 billing requests serialize by store and kind, no subscription mutation', async () => {
  const request = { ...sample11, kind: 'upgrade' };
  const { id } = await merchant5.request(open11, request);
  await merchant5.request(open11, request, 409);
  const rev = (await owner.query('select revision from catalog_grant where id=$1', [termId])).rows[0]
    .revision;
  await manager.request(reply11, response11(id, true), 200, match(1));
  await merchant5.request(open11, request);
  await merchant5.request(open11, { ...request, kind: 'renewal' });
  assert.equal(
    (await owner.query('select revision from catalog_grant where id=$1', [termId])).rows[0].revision,
    rev,
  );
});
test('P11 visitor complaints are session scoped, nonce safe and throttled. Replies reach the right device only', async () => {
  const { c } = await guest7(),
    other = await guest7();
  const url = guest(a),
    key = { 'idempotency-key': randomUUID() };
  const create = url + '/complaint';
  await client().request(create, sample11, 401);
  const { id } = await c.request(create, sample11, 200, key);
  assert.equal((await c.request(create, sample11, 200, key)).id, id);
  await c.request(create, { ...sample11, body: 'changed' }, 409, key);
  await c.request(create, { ...sample11, visitor: randomUUID() }, 422);
  await other.c.request(url + '/support?id=' + id, undefined, 404);
  await manager.request(reply11, response11(id, true), 200, match(1));
  const ticket = (await c.request(url + '/support?id=' + id)).items[0];
  assert.equal(ticket.done, true);
  assert.equal(ticket.replies[0].text, response11(id).text);
  const inbox = await c.request(url + '/inbox');
  assert.equal(inbox.unread, 1);
  assert.equal(inbox.items[0].ticket, id);
  const read = { ids: [inbox.items[0].id] };
  await other.c.request(url + '/read', read, 404);
  await c.request(url + '/read', read);
  assert.equal((await c.request(url + '/inbox')).unread, 0);
  for (let i = 1; i < 5; i++) await c.request(create, sample11);
  await c.request(create, sample11, 429);
  await c.request(create, sample11, 200, key);
});
test('P11 inbox respects individual delivery preferences and current grants. Batch read is all or nothing', async () => {
  const u = client();
  await account('support11', 'owner', a, store);
  await u.login('support11');
  const request = { ...sample11, kind: 'support' };
  const prefs = async (enabled: boolean) => {
    const p = await u.request('/v1/profile');
    await u.request(
      'profile',
      { name: 'Support', email: 'owner@example.org', notify: { support: enabled } },
      200,
      match(p.revision),
    );
  };
  await prefs(false);
  const { id } = await u.request(open11, request);
  await manager.request(reply11, response11(id), 200, match(1));
  assert.equal((await u.request(box11)).unread, 0);
  await prefs(true);
  await manager.request(reply11, response11(id), 200, match(2));
  const [n] = (await u.request(box11)).items;
  assert.equal(n.ticket, id);
  const foreign = (await manager.request(box11)).items[0];
  await u.request(read11, { ids: [n.id, foreign.id] }, 404);
  assert.equal((await u.request(box11 + '?count=1')).unread, 1);
  await u.request(read11, { ids: [n.id] });
  await u.request(read11, { ids: [n.id] });
  assert.equal((await u.request(box11 + '?unread=1')).items.length, 0);
  assert.equal((await manager.request(box11)).items[0].read, false);
  await owner.query("update membership set permissions=ARRAY['m.billing'] where id=$1", [member.support11]);
  await u.request('/v1/session');
  await u.request(detail11(id), undefined, 404);
  assert.equal((await u.request(box11)).items.length, 0);
});
test('P11 append-only redacted audit, pagination, separate platform, no browsing in preview', async () => {
  const records = await manager.request(audit11);
  assert.equal(records.items.length, 25);
  const next = await manager.request(audit11 + '?after=' + records.after);
  assert.ok(next.items.length);
  assert.ok(
    !next.items.some((r: { id: string }) => records.items.some((x: { id: string }) => x.id === r.id)),
  );
  const support = await manager.request(audit11 + '?action=support');
  assert.ok(support.items.length > 0);
  assert.ok(!JSON.stringify(support).includes('0599100000'));
  assert.equal((await manager.request(audit11 + '?until=1')).items.length, 0);
  assert.equal((await manager.request(audit11 + '?action=placement.platform')).items.length, 0);
  assert.ok((await root.request(audit11 + '?action=placement.platform')).items.length > 0);
  assert.ok(
    (await merchant5.request(box11)).items.some((r: { event: string }) => r.event === 'coupon.redeem'),
  );
  for (const c of [finance5, merchant5, reviewer]) await c.request(audit11, undefined, 403);
  await root.request('preview', { mallId: a });
  for (const view of [cases11, box11, audit11]) await root.request(view, undefined, 403);
  await root.request('endPreview', {});
  for (const table of ['notification', 'help_reply', 'help_ticket', 'operation_event']) {
    assert.equal((await pool.query('select * from ' + table)).rowCount, 0);
    await assert.rejects(pool.query('delete from ' + table), { code: '42501' });
  }
  await assert.rejects(pool.query("update operation_event set action='tamper'"), { code: '42501' });
});

const reports12 = '/v1/views/reports';
test('P12 scoped reports enforce the selected role, permission, preview and active analytics grant', async () => {
  for (const c of [reviewer, shop, finance5, root]) await c.request(reports12, undefined, 403);
  await manager.request(reports12 + '?mallId=' + b, undefined, 403);
  for (const q of [
    'from=2025-04-31&to=2025-05-01',
    'from=2020-01-01&to=2021-01-01',
    'from=2024-01-02&to=2024-01-01',
    'days=0',
    'storeId=' + store,
  ])
    await manager.request(reports12 + '?' + q, undefined, 422);
  const url = reports12 + '?mallId=' + a;
  await root.request('preview', { mallId: a });
  await root.request(url, undefined, 403);
  await root.request('endPreview', {});
  const data = await root.request(url);
  assert.equal(data.demand, undefined);
  assert.ok(data.usage.recent.length > 0);
  assert.equal(data.usage.daily.length, 7);
  assert.ok(!/visitor_id|session_id|turn_id|digest|conversationId|message|nonce/.test(JSON.stringify(data)));
  assert.equal((await foreign5.request(reports12)).demand.totals.shown, 0);
  await owner.query("update catalog_grant set features=array_remove(features,'analytics') where id=$1", [
    termId,
  ]);
  assert.deepEqual(await merchant5.request(reports12), { locked: true });
  await owner.query("update catalog_grant set features=array_append(features,'analytics') where id=$1", [
    termId,
  ]);
  const own = await merchant5.request(reports12);
  assert.ok(own.demand.totals.shown > 0);
  assert.equal(own.demand.stores.length, 0);
  assert.equal(own.usage, undefined);
  assert.equal(own.demand.searches, undefined);
  assert.ok(own.demand.categories.length <= 1);
  await owner.query("update catalog_grant set state='suspended' where id=$1", [termId]);
  assert.deepEqual(await merchant5.request(reports12), { locked: true });
  await owner.query("update catalog_grant set state='active' where id=$1", [termId]);
  for (const query of [
    'select * from report_event',
    'delete from report_event',
    'select usage_summary(null,now(),now(),null,true)',
    'select demand_summary(null,null,now(),now())',
  ])
    await assert.rejects(pool.query(query), { code: '42501' });
});
test('P12 distinct visitor across local midnight, separate questions, rate snapshots and unresolved reservations', async () => {
  const url = reports12 + '?from=2020-01-01&to=2020-01-02';
  const blank = await manager.request(url);
  assert.equal(blank.usage.perVisitor, null);
  assert.equal(blank.usage.perAttempt, null);
  const session = (await owner.query('select id from guest_session where mall_id=$1 limit 1', [a])).rows[0]
    .id;
  const convo = randomUUID();
  for (const [idx, stamp] of ['2020-01-01 23:59', '2020-01-02 00:00', '2020-01-02 00:05'].entries()) {
    const turn = (
      await owner.query(
        `insert into agent_turn(mall_id,session_id,nonce,digest,conversation,decision,created_at)
 select id,$2,gen_random_uuid()::text,'test',$3,'{}',$4::timestamp at time zone timezone from mall where id=$1 returning id`,
        [a, session, idx === 2 ? randomUUID() : convo, stamp],
      )
    ).rows[0].id;
    if (idx === 0)
      await owner.query(
        `insert into agent_attempt(mall_id,session_id,turn_id,attempt,model,input_rate,output_rate,input_max,output_max,reserved,buckets,caps,started_at,completed_at,input_tokens,output_tokens,cost)
 select mall_id,session_id,id,i,'same-model',100*i,200*i,500,500,500000,'{}','{}',created_at,created_at,10,5,2000*i from agent_turn cross join generate_series(1,2)i where id=$1`,
        [turn],
      );
  }
  const { usage: u } = await manager.request(url);
  assert.deepEqual([u.visitors, u.conversations, u.questions, u.attempts, u.fallbacks], [1, 2, 3, 2, 1]);
  assert.deepEqual([u.input, u.output, u.inputCost, u.outputCost, u.cost], [20, 10, 3000, 3000, 6000]);
  assert.deepEqual([u.perVisitor, u.perConversation, u.perQuestion, u.perAttempt], [6000, 3000, 2000, 3000]);
  assert.equal(u.models.length, 2);
  assert.deepEqual(
    u.daily.map((d: { questions: number }) => d.questions),
    [1, 2],
  );
  assert.equal(u.recent.length, 0);
  await owner.query(
    "update agent_attempt set started_at=started_at+interval '1 day' where model='same-model' and attempt=2",
  );
  const crossed = (await manager.request(reports12 + '?from=2020-01-02&to=2020-01-02')).usage;
  assert.deepEqual(
    [crossed.cost, crossed.questions, crossed.perVisitor, crossed.perQuestion],
    [4000, 2, 4000, 2000],
  );
  await owner.query(
    `update agent_attempt set cost=null,input_tokens=null,output_tokens=null,completed_at=null where model='same-model' and attempt=2`,
  );
  const p = (await manager.request(url)).usage;
  assert.deepEqual(
    [p.pending, p.held, p.cost, p.perVisitor, Math.round(p.perQuestion), p.perAttempt],
    [1, 500000, 2000, 2000, 667, 2000],
  );
});
test('P12 recommendation analytics exclude directory and retries, count no matches, catalog impressions once per item/session', async () => {
  const { c, send } = await guest7();
  const query = async () => (await manager.request(reports12)).demand;
  const prev = await query();
  const body = ask6('عروض زعفران'),
    key = { 'idempotency-key': randomUUID() };
  const answer = await c.request(guest(a) + '/agent', body, 200, key);
  assert.equal(answer.cards.length, 2);
  await c.request(guest(a) + '/agent', body, 200, key);
  await send('دليل المحلات');
  await send('عروض لابتوب');
  const post = guest(a) + '/impressions';
  await c.request(post, { items: [firstOffer10], storeId: store }, 422);
  for (let i = 0; i < 2; i++)
    assert.equal(
      (await c.request(post, { items: [firstOffer10, firstOffer10, randomUUID()] })).recorded,
      true,
    );
  const now = await query();
  assert.equal(now.searches - prev.searches, 2);
  assert.equal(now.misses - prev.misses, 1);
  for (const k of ['eligible', 'shown']) assert.equal(now.totals[k] - prev.totals[k], 2);
  assert.equal(now.totals.views - prev.totals.views, 1);
  const raw = (
    await owner.query(
      'select count(*)::int issued,count(redeemed_at)::int redeemed from coupon where mall_id=$1',
      [a],
    )
  ).rows[0];
  assert.equal(now.totals.issued, raw.issued);
  assert.equal(now.totals.redeemed, raw.redeemed);
  assert.ok(now.totals.sponsored > 0);
});
test('P12 an unmet category request is demand, never a fabricated impression or a competitor metric', async () => {
  const { send } = await guest7();
  const cat = { ar: 'بوصلة', en: 'Compass' };
  const {
    rows: [category],
  } = await owner.query('insert into directory_category(mall_id,name) values($1,$2) returning id', [a, cat]);
  // The row was added behind the server, which keeps the directory for five seconds.
  await owner.query('select pg_sleep(5.2)');
  const noResults = await send('عروض بوصلة');
  assert.equal(noResults.cards.length, 0);
  const all = await manager.request(reports12);
  const find = (data: typeof all) =>
    data.demand.categories.find((x: { name: typeof cat }) => x.name.ar === cat.ar);
  assert.deepEqual(find(all), { name: cat, demand: 1, misses: 1 });
  assert.equal(find(await merchant5.request(reports12)), undefined);
  assert.equal(find(await foreign5.request(reports12)), undefined);
  assert.equal(
    (await owner.query("select * from report_event where ref=$1 and kind='category'", [category.id]))
      .rowCount,
    1,
  );
  const config = await manager.request(controls6);
  const month = (await manager.request(reports12 + '?from=' + all.to.slice(0, 8) + '01&to=' + all.to)).usage;
  assert.deepEqual(config.counts, {
    questions: month.questions,
    visitors: month.visitors,
    conversations: month.conversations,
  });
  assert.deepEqual(config.averages, {
    questions: month.perQuestion,
    visitors: month.perVisitor,
    conversations: month.perConversation,
  });
});
test('P12 only confirmed visits count and reordering or finishing never duplicates a store', async () => {
  const { call, draft } = await p8();
  const totals = async () => (await manager.request(reports12)).demand.totals;
  const before = await totals();
  const { proof } = await call(draft);
  assert.deepEqual(await totals(), before);
  const { plan } = await call({ op: 'confirm', proof });
  const edited = await call({
    op: 'reorder',
    revision: plan.revision,
    stopIds: plan.stops.map((x: { id: string }) => x.id).reverse(),
  });
  const arrived = await call({
    op: 'arrive',
    revision: edited.plan.revision,
    stopId: edited.plan.stops[0].id,
  });
  await call({ op: 'finish', revision: arrived.plan.revision });
  const after = await totals();
  assert.equal(after.planned - before.planned, 3);
  assert.equal(after.done - before.done, 1);
});

test('P13 live readiness and startup agree after a change to RLS, grants or migration history', async () => {
  const ready = async (status: number) => {
    const response = await app.inject({ url: '/health/ready' });
    assert.equal(response.statusCode, status);
    assert.equal(response.headers['cache-control'], 'no-store');
    if (status === 503) {
      assert.deepEqual(Object.keys(response.json()).sort(), ['code', 'ok', 'requestId']);
      assert.equal((await app.inject({ url: '/health/live' })).statusCode, 200);
      await assert.rejects(checkRuntime(pool));
    }
  };
  await ready(200);
  const changes = [
    [
      'grant references(id) on public.help_ticket to ' + name,
      'revoke references(id) on public.help_ticket from ' + name,
    ],
    [
      'alter table public.guest_session no force row level security',
      'alter table public.guest_session force row level security',
    ],
    [
      'grant truncate on public.billing_posting to ' + name,
      'revoke truncate on public.billing_posting from ' + name,
    ],
    [
      'grant update(cost) on public.agent_attempt to ' + name,
      'revoke update(cost) on public.agent_attempt from ' + name,
    ],
    [
      'revoke execute on function scoped_report(date,date,int,boolean) from ' + name,
      'grant execute on function scoped_report(date,date,int,boolean) to ' + name,
    ],
    ['grant pg_read_all_data to ' + name, 'revoke pg_read_all_data from ' + name],
    [
      "insert into icon_migrations(name,digest) values('999_extra.sql','invalid')",
      "delete from icon_migrations where name='999_extra.sql'",
    ],
  ];
  for (const [change, undo] of changes) {
    await owner.query(change);
    try {
      await ready(503);
    } finally {
      await owner.query(undo);
    }
    await ready(200);
  }
});
test('P13 a membership permission change rotates the context even without a revision bump', async () => {
  const c = client();
  await account('restricted13', 'owner', a, store);
  await c.login('restricted13');
  await owner.query("update membership set permissions=array['m.settings'] where id=$1", [
    member.restricted13,
  ]);
  await c.request('/v1/scope', undefined, 409);
  assert.deepEqual((await c.request('/v1/session')).permissions, ['m.settings']);
  for (const view of [reports12, queue10, catalog, controls6, audit11, '/v1/staff'])
    await c.request(view, undefined, 403);
});
test('P13 existing shop sessions lose all data grants when an admin role requires MFA', async () => {
  const c = client();
  await account('dual13', 'owner', a, store);
  await c.login('dual13');
  const sid = (await owner.query('select id from "session" where "userId"=$1', [ids.dual13])).rows[0].id;
  await provision(owner, {
    kind: 'membership',
    accountId: ids.dual13,
    role: 'admin',
    mallId: b,
    storeId: null,
  });
  assert.equal((await c.request('/v1/session')).step, 'enroll-mfa');
  await c.request(reports12, undefined, 403);
  const db = await pool.connect();
  try {
    await db.query('begin');
    await db.query(
      "select set_config('icon.actor',$1,true),set_config('icon.sid',$2,true),set_config('icon.mall',$3,true),set_config('icon.store',$4,true)",
      [ids.dual13, sid, a, store],
    );
    for (const table of [
      'identity_choices()',
      'catalog_item',
      'billing_invoice',
      'help_ticket',
      'store',
      'mall',
    ])
      assert.equal((await db.query('select * from ' + table)).rowCount, 0, table);
  } finally {
    await db.query('rollback');
    db.release();
  }
});
test('P13 100 malls share three pooled connections with independent visitor sessions', async () => {
  const malls = (
    await owner.query(
      `insert into mall(name,saas_end) select 'Isolated '||i,now()+interval '1 day' from generate_series(1,100)i returning id,name`,
    )
  ).rows;
  const guests = malls.map(() => client());
  const visitors = new Set<string>();
  for (let start = 0; start < malls.length; start += 50)
    await Promise.all(
      malls.slice(start, start + 50).map(async (m, i) => {
        const c = guests[start + i],
          url = guest(m.id) + '/session';
        const visit = await c.request(url, {});
        assert.equal(visit.mallName, m.name);
        const same = await c.request(url);
        assert.equal(same.visitorId, visit.visitorId);
        visitors.add(visit.visitorId);
        const other = malls[(start + i + 1) % malls.length].id;
        await c.request(guest(other) + '/session', undefined, 401);
      }),
    );
  assert.equal(visitors.size, 100);
  for (const table of [
    'mall',
    'guest',
    'guest_session',
    'journey',
    'catalog_item',
    'notification',
    'agent_turn',
    'coupon',
    'billing_invoice',
  ])
    assert.equal((await pool.query('select * from ' + table)).rowCount, 0, table);
});
test('P13 all staff data views remain closed in preview, even against a different selected mall', async () => {
  await root.request('preview', { mallId: a });
  try {
    for (const path of [
      reports12 + '?mallId=' + b,
      queue10 + '?mallId=' + b,
      controls6 + '?mallId=' + b,
      '/v1/platform/malls',
      '/v1/profile',
      audit11,
      box11,
      cases11,
      catalog,
      '/v1/views/dashboard',
      '/v1/staff',
    ])
      await root.request(path, undefined, 403);
    await root.request(platform + 'placement', { mallId: b, enabled: true }, 403, match(1));
  } finally {
    await root.request('endPreview', {});
  }
});

test('P13 logout and expiry clear floor anchors, maintenance preserves active visits and counters', async () => {
  const first = client(),
    second = client(),
    third = client(),
    url = guest(a) + '/session';
  const scan = { zone: 'floor-0-gate-a' };
  const x = await first.request(url, scan),
    y = await second.request(url, scan),
    z = await third.request(url, scan);
  const state = async (s: string) =>
    (await owner.query('select qr_id,arrived_node,entry_keys from guest_session where id=$1', [s])).rows[0];
  assert.ok((await state(x.sessionId)).qr_id);
  await first.request(url, undefined, 200, {}, 'DELETE');
  assert.equal((await state(x.sessionId)).qr_id, null);
  assert.deepEqual((await state(x.sessionId)).entry_keys, {});
  await owner.query("update guest_session set expires_at=now()-interval '1 minute' where id=$1", [
    y.sessionId,
  ]);
  await owner.query(
    "insert into login_limit values('old13',1,now()-interval '1 second'),('new13',1,now()+interval '1 day')",
  );
  await pool.query('select purge_expired_access()');
  assert.equal((await state(y.sessionId)).qr_id, null);
  assert.deepEqual((await state(y.sessionId)).entry_keys, {});
  assert.equal(Object.keys((await state(z.sessionId)).entry_keys).length, 1);
  assert.ok((await state(z.sessionId)).qr_id);
  assert.deepEqual(
    (await owner.query("select bucket from login_limit where bucket in ('old13','new13')")).rows,
    [{ bucket: 'new13' }],
  );
  await second.request(url, undefined, 401);
  assert.equal((await third.request(url)).sessionId, z.sessionId);
});
test('P13 sensitive API responses are same-origin, no-store and carry only safe errors', async () => {
  for (const url of ['/v1/session', '/v1/identity/options', '/v1/not-found']) {
    const r = await app.inject({ url });
    assert.equal(r.headers['cross-origin-resource-policy'], 'same-origin');
    assert.equal(r.headers['referrer-policy'], 'no-referrer');
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.ok(r.headers['x-request-id']);
  }
  const r = await app.inject({ url: '/v1/session', headers: { 'sec-fetch-site': 'cross-site' } });
  assert.equal(r.statusCode, 403);
  assert.deepEqual(r.json(), { ok: false, code: 'forbidden', requestId: r.headers['x-request-id'] });
});

test('P13 support retries honor the current ticket grant even with retained billing rights', async () => {
  const c = client();
  await account('follow13', 'owner', a, store);
  await c.login('follow13');
  const { id } = await c.request(open11, { ...sample11, kind: 'support' });
  const headers = { ...match(1), 'idempotency-key': randomUUID() };
  const action = commands + 'shop/followUp';
  const reply = await c.request(action, response11(id), 200, headers);
  assert.deepEqual(await c.request(action, response11(id), 200, headers), reply);
  await owner.query("update membership set permissions=array['m.billing'],revision=revision+1 where id=$1", [
    member.follow13,
  ]);
  await c.request('/v1/session');
  await c.request(action, response11(id), 404, headers);
  assert.equal((await owner.query('select * from help_reply where ticket_id=$1', [id])).rowCount, 1);
});

const manage16 = '/v1/commands/manage',
  view16 = '/v1/views/manage';
test('P16.2 scoped onboarding creates real owners, never duplicates or grants a caller-selected role', async () => {
  const data = {
    op: 'store',
    name: 'New outlet',
    account: 'Outlet owner',
    phone: '0598876777',
    password: pw,
  };
  const h = { 'idempotency-key': randomUUID() };
  await shop.request(manage16, data, 403);
  await manager.request(manage16, { ...data, role: 'super' }, 422);
  const result = await manager.request(manage16, data, 200, h);
  assert.deepEqual(await manager.request(manage16, data, 200, h), result);
  await manager.request(manage16, data, 409);
  assert.equal((await owner.query("select id from store where name='New outlet'")).rowCount, 1);
  phones.created16 = data.phone;
  const user = client();
  const s = await user.login('created16');
  assert.equal(s.role, 'owner');
  assert.equal(s.storeId, result.id);
  assert.equal(s.mallId, a);
  await user.request(view16 + '?mallId=' + b, undefined, 403);
  await manager.request(manage16, { ...data, op: 'mall' }, 403);
  const created = await root.request(manage16, {
    ...data,
    op: 'mall',
    phone: '0598876778',
    name: 'New mall',
  });
  assert.ok((await root.request('/v1/platform/malls')).some((r: { id: string }) => r.id === created.id));
  await importIcon(owner, created.id);
  assert.equal((await owner.query('select id from mall_floor where mall_id=$1', [created.id])).rowCount, 6);
  await assert.rejects(importIcon(owner, created.id));
  phones.admin16 = '0598876778';
  assert.equal((await client().login('admin16')).step, 'enroll-mfa');
  await root.request('preview', { mallId: a });
  try {
    await root.request(manage16, data, 403);
  } finally {
    await root.request('endPreview', {});
  }
});
test('P16.2 entrance linked to a map point, QR deactivation and visitor isolation', async () => {
  const map = await manager.request(structureUrl);
  const anchor = map.places[0];
  const body = {
    kind: 'place',
    type: 'entrance',
    anchor: anchor.id,
    floorId: anchor.floorId,
    name: { ar: 'مدخل المكتبة', en: 'Library gate' },
  };
  const run = (b: object, r: number, status = 200) =>
    manager.request(commands + 'admin/structure', b, status, match(r));
  await run({ ...body, floorId: randomUUID() }, map.map.revision, 404);
  const placed = await run(body, map.map.revision);
  const qr = await run({ kind: 'qr', nodeId: placed.id, slug: 'gate-library' }, placed.revision);
  const v = client(),
    url = guest(a) + '/session',
    scan = { zone: 'gate-library' };
  assert.equal((await v.request(url, scan)).location.nodeId, placed.id);
  const change = await run({ kind: 'placeEdit', id: placed.id, name: body.name, active: false }, qr.revision);
  await v.request(url, scan, 404);
  await run({ kind: 'toggle', id: qr.id, enabled: true }, change.revision, 404);
});
test('P16.2 favorite stores follow this device, hidden across malls, with explicit privacy reset', async () => {
  const v = client(),
    other = client(),
    path = guest(a) + '/personal';
  await v.request(guest(a) + '/session', {});
  await other.request(guest(a) + '/session', {});
  const entry = (await v.request(guest(a) + '/directory')).directory[0];
  const body = { op: 'favorite', storeId: entry.id, save: true };
  await v.request(path, { ...body, storeId: randomUUID() }, 404);
  await v.request(path, body);
  await v.request(path, body);
  assert.deepEqual(
    (await v.request(path)).favorites.map((s: { id: string }) => s.id),
    [entry.id],
  );
  assert.deepEqual((await other.request(path)).favorites, []);
  await v.request(guest(a) + '/session', undefined, 200, {}, 'DELETE');
  await v.request(guest(a) + '/session', {});
  assert.equal((await v.request(path)).favorites.length, 1);
  await v.request(guest(b) + '/session', {});
  assert.deepEqual((await v.request(guest(b) + '/personal')).favorites, []);
  await v.request(path, { op: 'clear' }, 422);
  await v.request(path, { op: 'clear', confirmed: true, revision: (await v.request(path)).revision });
  assert.deepEqual((await v.request(path)).favorites, []);
});
test('P16.2 owner hours and relocation requests are scoped and require admin review', async () => {
  const user = client();
  await account('moving16', 'owner', a, store);
  await user.login('moving16');
  const info = await user.request(view16);
  const hours = { opens: 0, closes: 1440, days: [0, 1, 2, 3, 4, 5, 6] };
  const data = { op: 'schedule', hours, minutes: 30, revision: info.revision };
  await user.request(manage16, { ...data, storeId: two }, 422);
  await user.request(manage16, data);
  await user.request(manage16, data, 409);
  let saved = await user.request(view16);
  assert.ok(saved.closedUntil > Date.now());
  const v = client();
  await v.request(guest(a) + '/session', {});
  const offerId = await deal9();
  await v.request(guest(a) + '/coupons', { op: 'claim', offerId }, 409);
  await user.request(manage16, { ...data, minutes: 0, revision: saved.revision });
  await v.request(guest(a) + '/coupons', { op: 'claim', offerId });
  const structure = await manager.request(structureUrl);
  const floorId = structure.floors[0].id;
  const unit = await manager.request(
    commands + 'admin/structure',
    { kind: 'unit', floorId, number: 9856 },
    200,
    match(structure.map.revision),
  );
  saved = await user.request(view16);
  assert.ok(saved.units.some((u: { id: string }) => u.id === unit.id));
  await user.request(manage16, { op: 'move', unit: unit.id, note: 'move', revision: saved.revision });
  const item = (await manager.request(view16)).requests.find((r: { storeId: string }) => r.storeId === store);
  const decision = { op: 'decision', storeId: store, revision: item.revision, approve: true, reason: '' };
  await user.request(manage16, decision, 403);
  await manager.request(manage16, decision);
  await manager.request(manage16, decision, 409);
  assert.equal((await user.request(view16)).status, 'approved');
  assert.equal(
    (await owner.query('select unit_id from occupancy where store_id=$1 and ended_at is null', [store]))
      .rows[0].unit_id,
    unit.id,
  );
});
test('P16.2 verified platform-only provider probe and one-time reconciliation against frozen rates', async () => {
  await manager.request(manage16, { op: 'probe' }, 403);
  const probe = await root.request(manage16, { op: 'probe' });
  assert.ok(probe.models.length && probe.models.every((m: { ok: boolean }) => m.ok));
  const {
    rows: [r],
  } = await owner.query(
    'select * from agent_attempt where mall_id=$1 and completed_at is null and cardinality(buckets)=4 limit 1',
    [a],
  );
  assert.ok(r);
  await owner.query("update agent_attempt set started_at=now()-interval '1 hour' where id=$1", [r.id]);
  const d = await root.request(view16 + '?mallId=' + a);
  assert.ok(d.pending.some((m: { id: string }) => m.id === r.id));
  const body = {
    op: 'settle',
    mallId: a,
    id: r.id,
    input: 10,
    output: 5,
    reference: 'Provider receipt 0012',
  };
  await manager.request(manage16, body, 403);
  await root.request(manage16, { ...body, mallId: b }, 409);
  await root.request(manage16, { ...body, input: 99999 }, 409);
  const h = { 'idempotency-key': randomUUID() };
  await root.request(manage16, body, 200, h);
  await root.request(manage16, body, 200, h);
  await root.request(manage16, body, 409);
  assert.equal(
    Number((await owner.query('select cost from agent_attempt where id=$1', [r.id])).rows[0].cost),
    10 * Number(r.input_rate) + 5 * Number(r.output_rate),
  );
});
test('migration runner refuses changed history or a privileged runtime login', async () => {
  await assert.rejects(migrate(owner, adminUrl.username));
  await owner.query("update icon_migrations set digest='changed' where name='002_scope.sql'");
  await assert.rejects(migrate(owner, name), /Migration history mismatch/);
});
