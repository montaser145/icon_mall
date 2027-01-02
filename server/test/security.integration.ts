// Defects found in the P13 review. The migration owner is not a superuser.
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
const name = 'icon_security_' + randomBytes(6).toString('hex');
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
// Bulk loading needs more than the owner of the tables may do.
const bulk = new URL('/' + name, adminUrl);
const operator2 = connect(bulk.href);
const origin = 'http://localhost:3000';
let app: Awaited<ReturnType<typeof buildApp>>;
let mall: string;
let next = 0;
function client(remoteAddress = '198.51.100.' + ++next) {
  const jar = new Map<string, string>();
  let context = '';
  const call = async (url: string, payload?: object, status = 200, headers: Record<string, string> = {}) => {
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
    return { data, cookies: res.cookies, headers: res.headers };
  };
  // Any answer, without expecting one.
  const raw = (method: string, url: string, payload?: object, headers: Record<string, string> = {}) =>
    app.inject({
      method: method as 'GET',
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
  return Object.assign(call, { raw });
}
const manager = client(),
  boss = client(),
  partner = client(),
  keeper = client();
let stores: string[];
const people: Record<string, string> = {};
before(async () => {
  await operator.query(`create role ${name}_own login password '${pw}'`);
  await operator.query(`create role ${name} login password '${pw}'`);
  await operator.query(`create database ${name} owner ${name}_own`);
  await migrate(owner, name);
  mall = await provision(owner, { kind: 'mall', name: 'M' });
  await importIcon(owner, mall, true);
  // A restaurant for the food, three ordinary shops for the rest.
  const picked = await owner.query(
    `select store_id, c.name->>'en' as kind from listing l join directory_category c on c.id=l.category_id
    order by l.name->>'en'`,
  );
  const of = (kind: string) => picked.rows.filter((r) => r.kind === kind).map((r) => r.store_id);
  stores = [of('Food')[0], ...of('Shopping').slice(0, 3)];
  await owner.query(`update mall set saas_end=now()+interval '2 months'`);
  for (const [i, [who, role, mallId, storeId]] of (
    [
      ['manager', 'admin', mall, null],
      ['boss', '', '', null],
      ['partner', 'owner', mall, stores[1]],
      ['keeper', 'owner', mall, stores[1]],
    ] as const
  ).entries()) {
    people[who] = await provision(owner, {
      kind: 'account',
      name: who,
      phone: '059000000' + i,
      password: pw,
      platformOwner: !role,
    });
    if (role)
      await provision(owner, {
        kind: 'membership',
        accountId: people[who],
        mallId,
        storeId,
        role,
      });
  }
  app = await buildApp(pool, { origin, secret: secret() });
  for (const [i, who] of [manager, boss, partner, keeper].entries()) {
    const { data } = await who('commands/auth/password', {
      phone: '059000000' + i,
      password: pw,
    });
    if (data.step !== 'enroll-mfa') continue;
    const setup = (await who('commands/auth/enrollMfa', { password: pw })).data;
    const totp = createOTP(base32.decode(new URL(setup.totpURI).searchParams.get('secret')!));
    await who('commands/auth/verifyMfa', { code: await totp.totp() });
  }
});
after(async () => {
  await app?.close();
  await Promise.all([pool.end(), owner.end(), operator2.end()]);
  await operator.query(`drop database if exists ${name} with (force)`);
  await operator.query(`drop role if exists ${name}`);
  await operator.query(`drop role if exists ${name}_own`);
  await operator.end();
});
const visitor = async (ip?: string) => {
  const who = client(ip);
  await who(`visitor/${mall}/session`, {});
  return who;
};
const match = (n: number) => ({ 'if-match': String(n) });
test('every privileged database function is closed to the public and fixes its search path', async () => {
  const { rows } = await owner.query(
    `select p.oid::regprocedure::text as name from pg_proc p where p.pronamespace='public'::regnamespace
    and p.prokind='f' and not exists(select from pg_depend d where d.objid=p.oid and d.deptype='e')
    and p.prosecdef and (not coalesce(p.proconfig::text like '%search_path=%',false)
      or exists(select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0))`,
  );
  assert.deepEqual(rows, []);
});
test('a new table without isolation takes the server out of service', async () => {
  const ready = async () => (await app.inject({ url: '/health/ready' })).statusCode;
  assert.equal(await ready(), 200);
  await owner.query('create table forgotten(mall_id uuid,secret text)');
  assert.equal(await ready(), 503);
  await owner.query('drop table forgotten');
  assert.equal(await ready(), 200);
});
test('a long tail of ended visits is cleared in parts, within the time of a request', async () => {
  const who = await visitor();
  await who(`visitor/${mall}/session`);
  const { rows } = await owner.query(`select id from mall_qr where mall_id=$1 limit 1`, [mall]);
  // Seed all 240,000 sessions in smaller statements so slow CI disks do
  // not hit the runtime statement timeout before the timed purge starts.
  const batch = 10000;
  for (let inserted = 0; inserted < 240000; inserted += batch) {
    const result = await operator2.query(
      `with g as (insert into guest(mall_id,subject) select $1,gen_random_uuid()::text from generate_series(1,$3::int) returning mall_id,id)
      insert into guest_session(mall_id,visitor_id,token_digest,expires_at,qr_id)
      select mall_id,id,gen_random_uuid()::text,now()-interval '1 day',$2 from g`,
      [mall, rows[0].id, batch],
    );
    assert.equal(result.rowCount, batch);
  }
  const start = performance.now();
  await pool.query('select purge_expired_access()');
  const spent = Math.round(performance.now() - start);
  console.log('purge', spent, 'ms');
  assert.ok(spent < 3000, String(spent));
});
test('odd input is refused on every address, and never breaks the server', async () => {
  const errors: string[] = [];
  // Rebuild the full paths from the tree that Fastify prints.
  const paths: [string, string][] = [];
  const stack: string[] = [];
  for (const line of app.printRoutes({ commonPrefix: false }).split('\n')) {
    const m = line.match(/^([│\s]*)(?:├──|└──)\s(\S+)(?:\s\(([^)]*)\))?/);
    if (!m) continue;
    const depth = m[1].length / 4;
    stack.length = depth;
    stack[depth] = m[2];
    if (m[3]) for (const method of m[3].split(', ')) paths.push([method, stack.join('')]);
  }
  assert.ok(paths.length > 60, String(paths.length));
  const long = 'x'.repeat(9000),
    uuid = randomUUID();
  const values = [
    null,
    '',
    0,
    -1,
    1e308,
    true,
    [],
    {},
    [null],
    '\u0000',
    "' or 1=1 --",
    long,
    uuid,
    '٣',
    '2026-02-31',
  ];
  const names =
    'id ids mallId storeId revision op offerId itemId text body subject message conversation code zone from to until days after action status kind phone password items proof plan name permissions active enabled reason add stopIds'.split(
      ' ',
    );
  let n = 0;
  const callers = { manager, keeper, boss, guest: await visitor() };
  for (const [method, path] of paths) {
    if (
      !['GET', 'POST', 'DELETE'].includes(method) ||
      /signOut|auth\/|endPreview|session|preview$/.test(path)
    )
      continue;
    for (const [who, person] of Object.entries(callers)) {
      if (path.includes('/visitor/') !== (who === 'guest')) continue;
      for (let i = 0; i < 10; i++) {
        const pick = () => values[(n = (n * 1103515245 + 12345) & 0x7fffffff) % values.length];
        const body = Object.fromEntries(
          names.filter((_, k) => (k * 7 + i * 3) % 5 < 2).map((k) => [k, pick()]),
        );
        const url = path
          .replace(':mallId', mall)
          .replace(/:[a-zA-Z]+/g, () => encodeURIComponent(String(pick() ?? 'null')).slice(0, 80))
          .replace(/^\/v1\//, '');
        const query =
          method === 'GET'
            ? '?' +
              new URLSearchParams({
                [names[i]]: String(pick()).slice(0, 200),
                [names[i + 11]]: String(pick()).slice(0, 200),
              })
            : '';
        const response = await person.raw(
          method,
          url + query,
          method === 'POST' ? body : undefined,
          match(1),
        );
        if (response.statusCode >= 500)
          errors.push(
            `${method} ${path} ${who} ${response.statusCode} ${query} ${JSON.stringify(body).slice(0, 160)}`,
          );
      }
    }
  }
  assert.deepEqual([...new Set(errors)].slice(0, 12), []);
});
test('a backup by the owner of the tables is complete, and an incomplete one is refused', async (t) => {
  const { backup, restore } = await import('../src/backup.ts');
  const { checkRuntime } = await import('../src/db.ts');
  const major = Number((await owner.query('show server_version_num')).rows[0].server_version_num.slice(0, 2));
  let tool = 0;
  try {
    tool = Number(
      execFileSync('pg_dump', ['--version'])
        .toString()
        .match(/(\d+)\./)?.[1],
    );
  } catch {
    // Not installed.
  }
  if (tool < major) return t.skip('pg_dump is older than the server');
  const who = await visitor();
  await who(`visitor/${mall}/complaint`, { subject: 'سؤال', body: 'تفاصيل' });
  const dir = await mkdtemp(join(tmpdir(), 'icon-'));
  const copy = name + '_copy';
  const other = (user: string) => at(user).replace(/\/[^/]*$/, '/' + copy);
  try {
    const counts = await backup(at(name + '_own'), join(dir, 'icon.dump'));
    for (const table of ['guest', 'guest_session', 'access_log', 'help_ticket', 'membership'])
      assert.ok(counts[table] > 0, table);
    await operator.query(`create database ${copy} owner ${name}_own`);
    assert.deepEqual(await restore(other(name + '_own'), join(dir, 'icon.dump')), counts);
    await assert.rejects(restore(other(name + '_own'), join(dir, 'icon.dump')), /empty database/);
    // The application starts on the copy: grants, isolation and migration history came along.
    const runtime = connect(other(name));
    await checkRuntime(runtime);
    assert.equal((await runtime.query('select * from guest')).rowCount, 0);
    await runtime.end();
    // A table whose rows the owner cannot see would be missing without a word.
    await owner.query('alter policy backup_read on guest rename to something_else');
    await assert.rejects(backup(at(name + '_own'), join(dir, 'b.dump')), /cannot read all of: guest/);
    await owner.query('alter policy something_else on guest rename to backup_read');
  } finally {
    await operator.query(`drop database if exists ${copy} with (force)`);
    await rm(dir, { recursive: true });
  }
});
test('a failing clean-up job neither stops the server from starting nor takes it out of service', async () => {
  await owner.query(
    `create or replace function purge_journeys() returns void language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$ begin raise exception 'broken'; end $$`,
  );
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ['src/main.ts'], {
    env: {
      PATH: process.env.PATH,
      DATABASE_URL: at(name),
      APP_ORIGIN: origin,
      BETTER_AUTH_SECRET: secret(),
      PORT: String(port),
    },
    stdio: 'ignore',
  });
  try {
    let status = 0;
    for (let i = 0; i < 40 && status !== 200; i++) {
      await new Promise((r) => setTimeout(r, 150));
      status = await fetch(`http://127.0.0.1:${port}/health/ready`)
        .then((r) => r.status)
        .catch(() => 0);
    }
    assert.equal(status, 200);
  } finally {
    child.kill();
  }
});
