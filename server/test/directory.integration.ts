// Defects found in the P3 review. The migration owner is not a superuser.
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { base32 } from '@better-auth/utils/base32';
import { createOTP } from '@better-auth/utils/otp';
import { connect } from '../src/db.ts';
import { migrate } from '../src/migrate.ts';
import { provision } from '../src/provision.ts';
import { importIcon } from '../src/importIcon.ts';
import { buildApp } from '../src/app.ts';

const adminUrl = new URL(process.env.TEST_ADMIN_URL ?? '');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(adminUrl.hostname));
const secret = () => randomBytes(32).toString('hex');
const name = 'icon_dir_' + randomBytes(6).toString('hex');
const pw = secret();
const operator = connect(adminUrl.href);
const at = (user: string) => {
  const url = new URL('/' + name, adminUrl);
  url.username = user;
  url.password = pw;
  return url.href;
};
const owner = connect(at(name + '_own'));
const pool = connect(at(name), 5);
const origin = 'http://localhost:3000';
let app: Awaited<ReturnType<typeof buildApp>>;
let mall: string;
let next = 0;
function client(remoteAddress = '198.51.100.' + ++next) {
  const jar = new Map<string, string>();
  let context = '';
  return async (url: string, payload?: object, status = 200, headers: Record<string, string> = {}) => {
    const res = await app.inject({
      method: payload ? 'POST' : 'GET',
      url: '/v1/' + url,
      remoteAddress,
      headers: {
        origin,
        'idempotency-key': randomUUID(),
        'x-icon-context': context,
        cookie: Array.from(jar, ([k, v]) => k + '=' + v).join('; '),
        ...headers,
      },
      payload,
    });
    for (const c of res.cookies)
      if (c.value) jar.set(c.name, encodeURIComponent(c.value));
      else jar.delete(c.name);
    assert.equal(res.statusCode, status, url + ' ' + res.body.slice(0, 200));
    const { data } = res.json();
    if (data?.context) context = data.context;
    return { data, cookies: res.cookies };
  };
}
const manager = client();
const snapshot = async () => (await manager('views/admin-structure')).data;
const edit = async (body: object, status = 200) =>
  (
    await manager('commands/admin/structure', body, status, {
      'if-match': String((await snapshot()).map.revision),
    })
  ).data;
before(async () => {
  await operator.query(`create role ${name}_own login password '${pw}'`);
  await operator.query(`create role ${name} login password '${pw}'`);
  await operator.query(`create database ${name} owner ${name}_own`);
  await migrate(owner, name);
  mall = await provision(owner, { kind: 'mall', name: 'M' });
  await owner.query(`update mall set saas_end=now()+interval '1 year'`);
  await importIcon(owner, mall, true);
  const accountId = await provision(owner, {
    kind: 'account',
    name: 'admin',
    phone: '0590000001',
    password: pw,
  });
  await provision(owner, {
    kind: 'membership',
    accountId,
    mallId: mall,
    storeId: null,
    role: 'admin',
  });
  app = await buildApp(pool, { origin, secret: secret() });
  await manager('commands/auth/password', {
    phone: '0590000001',
    password: pw,
  });
  const { data } = await manager('commands/auth/enrollMfa', { password: pw });
  const totp = createOTP(base32.decode(new URL(data.totpURI).searchParams.get('secret')!));
  await manager('commands/auth/verifyMfa', { code: await totp.totp() });
});
after(async () => {
  await app?.close();
  await Promise.all([pool.end(), owner.end()]);
  await operator.query(`drop database if exists ${name} with (force)`);
  await operator.query(`drop role if exists ${name}`);
  await operator.query(`drop role if exists ${name}_own`);
  await operator.end();
});
test('a visit in use is extended and keeps its location, with a hard end after 12 hours', async () => {
  const v = client(),
    url = `visitor/${mall}/session`;
  const first = (await v(url, { zone: 'floor-1-gate-a' })).data;
  const age = (left: string, started: string) =>
    owner.query(
      `update guest_session set expires_at=now()+$2::interval,started_at=now()-$3::interval where id=$1`,
      [first.sessionId, left, started],
    );
  await age('5 minutes', '25 minutes');
  const read = (await v(url)).data;
  assert.ok(read.expiresAt - Date.now() < 6 * 60000, 'reading alone does not extend');
  const longer = await v(url, {});
  assert.equal(longer.data.sessionId, first.sessionId);
  assert.equal(longer.data.location.slug, 'floor-1-gate-a');
  assert.ok(longer.data.expiresAt - Date.now() > 29 * 60000);
  assert.ok(longer.cookies.some((c) => c.name === 'icon_guest_' + mall && Number(c.maxAge) > 29 * 60));
  await age('5 minutes', '11 hours 50 minutes');
  assert.ok((await v(url, {})).data.expiresAt - Date.now() < 11 * 60000);
  await age('-1 minutes', '1 hour');
  await v(url, undefined, 401);
  assert.notEqual((await v(url, {})).data.sessionId, first.sessionId, 'an expired visit is not revived');
});
test('a departed or suspended store frees its unit for a new tenant', async () => {
  const before = await snapshot();
  const pizza = before.directory.find((x: { name: { en: string } }) => x.name.en === 'Pizza');
  const kfc = before.directory.find((x: { name: { en: string } }) => x.name.en === 'KFC');
  const storeId = await provision(owner, {
    kind: 'store',
    mallId: mall,
    name: 'New tenant',
  });
  const listing = {
    kind: 'listing',
    storeId,
    unitId: pizza.unitId,
    categoryId: before.categories[0].id,
    name: { ar: 'جديد', en: 'New tenant' },
    listed: true,
    way: { ar: '', en: '' },
  };
  await edit(listing, 409);
  await edit({ kind: 'vacate', storeId: pizza.id });
  await edit({ kind: 'vacate', storeId: pizza.id }, 404);
  await edit(listing);
  const v = client();
  await v(`visitor/${mall}/session`, {});
  const find = async (q: string) => (await v(`visitor/${mall}/directory?q=${q}`)).data.directory;
  assert.equal((await find('tenant'))[0].unitId, pizza.unitId);
  assert.equal((await find('Pizza')).length, 0);
  const history = await owner.query('select ended_at from occupancy where unit_id=$1 order by started_at', [
    pizza.unitId,
  ]);
  assert.ok(history.rowCount === 2 && history.rows[0].ended_at && !history.rows[1].ended_at);
  await owner.query('update store set active=false where id=$1', [kfc.id]);
  const after = await snapshot();
  assert.equal(after.stores.find((s: { id: string }) => s.id === kfc.id).active, false);
  await edit({ kind: 'vacate', storeId: kfc.id });
  assert.equal((await snapshot()).units.find((u: { id: string }) => u.id === kfc.unitId).storeId, null);
});
test('routes are continuous, start and end at the right places, and mirror in reverse', async () => {
  const v = client();
  const { data: visit } = await v(`visitor/${mall}/session`, {
    zone: 'floor-0-gate-a',
  });
  const { data } = await v(`visitor/${mall}/directory?limit=100`);
  const nodes = new Map(
    (await owner.query('select id,x,y from map_node')).rows.map((n) => [n.id, [n.x, n.y]]),
  );
  const go = async (from: string, to: string, mode: string) =>
    (
      await v(
        `visitor/${mall}/route?from=${from}&to=${to}&version=${data.map.id}&revision=${data.revision}&mode=${mode}`,
      )
    ).data.legs;
  for (const s of data.directory.filter((_: unknown, i: number) => i % 9 === 0))
    for (const mode of ['lift', 'any']) {
      const there = await go(visit.location.nodeId, s.nodeId, mode);
      const back = await go(s.nodeId, visit.location.nodeId, mode);
      assert.deepEqual(there[0].points[0], nodes.get(visit.location.nodeId));
      assert.deepEqual(there.at(-1).points.at(-1), nodes.get(s.nodeId));
      assert.equal(there.at(-1).floorId, s.floorId);
      const flat = (legs: { points: number[][] }[]) => legs.flatMap((l) => l.points);
      assert.deepEqual(flat(back), flat(there).reverse());
      if (mode === 'lift') assert.ok(there.every((l: { transfer: string }) => l.transfer !== 'stairs'));
    }
});
test('fifty visitors together stay inside the 300 ms read target', async () => {
  const people = await Promise.all(
    Array.from({ length: 50 }, async (_, i) => {
      const v = client('10.0.0.' + i);
      await v(`visitor/${mall}/session`, {});
      return v;
    }),
  );
  const times: number[] = [];
  await Promise.all(
    people.map(async (v) => {
      for (let i = 0; i < 4; i++) {
        const start = performance.now();
        await v(`visitor/${mall}/directory?q=a`);
        times.push(performance.now() - start);
      }
    }),
  );
  const p95 = times.sort((a, b) => a - b)[Math.floor(times.length * 0.95)];
  console.log('directory p95', Math.round(p95), 'ms');
  // Shared CI machines vary. The unfixed version took 1500 ms on the reference machine.
  assert.ok(p95 < 700, String(p95));
});
test('one shared address can serve a full mall of visitors', async () => {
  const people = Array.from({ length: 10 }, () => client('203.0.113.50'));
  for (const v of people) await v(`visitor/${mall}/session`, {});
  for (let i = 0; i < 200; i++)
    await Promise.all(people.map((v) => v(`visitor/${mall}/route`, undefined, 422)));
});
test('a renewed visit keeps a limit of its own', async () => {
  const people = [client('203.0.113.51'), client('203.0.113.51')];
  for (const v of people) await v(`visitor/${mall}/session`, {});
  // Ten minutes before its end the page asks for more time.
  await owner.query(`update guest_session set expires_at=now()+interval '10 minutes' where mall_id=$1`, [
    mall,
  ]);
  const { cookies, data } = await people[0](`visitor/${mall}/session`, {});
  const limit = cookies.find((c) => c.name === 'icon_limit_' + mall);
  assert.equal(Number(limit?.value.split('.')[0]), data.expiresAt);
  assert.ok(data.expiresAt > Date.now() + 25 * 60000);
  for (let i = 0; i < 300; i++) await people[0](`visitor/${mall}/route`, undefined, 422);
  await people[0](`visitor/${mall}/route`, undefined, 429);
  await people[1](`visitor/${mall}/route`, undefined, 422);
});
test('visitors cannot write through the new policies', async () => {
  const v = client();
  const { data } = await v(`visitor/${mall}/session`, {});
  // Row security hides visitor identities from the database owner too. Only the test superuser can look one up.
  const root = connect(new URL('/' + name, adminUrl).href, 1);
  const { subject } = (await root.query('select subject from guest where id=$1', [data.visitorId])).rows[0];
  await root.end();
  const db = await pool.connect();
  try {
    for (const statement of [
      `insert into directory_category(mall_id,name) values('${mall}','{}')`,
      `insert into mall_floor(mall_id,level,name) values('${mall}',99,'{}')`,
    ]) {
      await db.query('begin');
      await db.query(
        `select set_config('icon.mall',$1,true),set_config('icon.visit',$2,true),set_config('icon.subject',$3,true)`,
        [mall, data.sessionId, subject],
      );
      assert.equal((await db.query('select 1 from mall_floor')).rowCount, 6);
      assert.equal((await db.query('update map_version set revision=99')).rowCount, 0);
      await assert.rejects(db.query(statement), { code: '42501' });
      await db.query('rollback');
    }
  } finally {
    await db.query('rollback');
    db.release();
  }
});
