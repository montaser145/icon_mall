// Release rehearsal: local TEST_ADMIN_URL, pg_dump, pg_restore, caddy and CHROME_PATH.
// The two databases, users, certificate store and archive are disposable.
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { webkit } from 'playwright-core';
import { launch } from './lib.mjs';
import { connect, checkRuntime } from '../server/src/db.ts';
import { migrate } from '../server/src/migrate.ts';
import { provision } from '../server/src/provision.ts';
import { importIcon } from '../server/src/importIcon.ts';

const require = createRequire(new URL('../server/package.json', import.meta.url));
const { createOTP } = require('@better-auth/utils/otp'),
  { base32 } = require('@better-auth/utils/base32');
const url = new URL(process.env.TEST_ADMIN_URL ?? '');
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && !url.search);
const pgEnv = {
  PATH: process.env.PATH,
  PGHOST: url.hostname,
  PGPORT: url.port || '5432',
  PGUSER: decodeURIComponent(url.username),
  PGPASSWORD: decodeURIComponent(url.password),
};
const admin = connect(url.href),
  db = 'pilot' + randomBytes(8).toString('hex'),
  mgr = 'op' + db,
  role = 'srv' + db;
const temp = await mkdtemp(join(tmpdir(), 'icon-pilot-'));
const archive = join(temp, 'pilot.dump');
const roles = [],
  databases = [],
  pools = [],
  processes = [],
  errors = [];
let browser;
function start(program, args, env) {
  const proc = spawn(program, args, { env, stdio: ['ignore', 'pipe', 'inherit'] });
  processes.push(proc);
  return proc;
}
try {
  const credentials = new Map();
  for (const r of [mgr, role]) {
    const password = randomBytes(32).toString('hex');
    credentials.set(r, password);
    await admin.query('create role ' + r + " login password '" + password + "'");
    roles.push(r);
  }
  for (const d of [db, db + 'r']) {
    await admin.query('create database ' + d + ' owner ' + mgr);
    databases.push(d);
  }
  function address(user, database) {
    const u = new URL(url);
    u.pathname = '/' + database;
    u.username = user;
    u.password = credentials.get(user);
    return u.href;
  }
  const owner = connect(address(mgr, db)),
    restored = connect(address(mgr, db + 'r')),
    pool = connect(address(role, db + 'r'));
  pools.push(owner, restored, pool);
  await migrate(owner, role);
  const id = await provision(owner, { kind: 'mall', name: 'Pilot 15' });
  await importIcon(owner, id, false);
  await owner.query("update mall set saas_end=now()+interval '1 month'");
  const pw = randomBytes(32).toString('hex');
  const members = {};
  for (const [i, r] of ['admin', 'owner', 'cashier'].entries())
    members[r] = await provision(owner, { kind: 'account', name: r, phone: '059888880' + i, password: pw });
  await provision(owner, {
    kind: 'membership',
    role: 'admin',
    mallId: id,
    storeId: null,
    accountId: members.admin,
  });
  const units = (await owner.query('select id from mall_unit limit 5')).rows;
  for (const [i, u] of units.entries()) {
    const name = 'Sample ' + i;
    const storeId = await provision(owner, { kind: 'store', name, mallId: id });
    await owner.query(
      'insert into listing(mall_id,store_id,category_id,name,way) select $1,$2,id,$3,$4 from directory_category limit 1',
      [id, storeId, { en: name, ar: name }, { en: 'Entry', ar: 'مدخل' }],
    );
    await owner.query('insert into occupancy(mall_id,store_id,unit_id) values($1,$2,$3)', [
      id,
      storeId,
      u.id,
    ]);
    for (const r of ['owner', 'cashier'])
      await provision(owner, { kind: 'membership', role: r, mallId: id, storeId, accountId: members[r] });
  }
  await owner.query('insert into agent_fund values($1,1000000000,1)', [id]);
  await owner.query('insert into agent_policy values($1,true,1000000000,1000000000,1000000000,$2,1)', [
    id,
    {
      hours: { opens: 0, closes: 1440, days: [0, 1, 2, 3, 4, 5, 6] },
      exceptions: [],
      events: [],
      faq: [],
      keepDays: 1,
    },
  ]);
  await owner.query(`insert into catalog_grant(mall_id,store_id,features,starts_at,ends_at)
select mall_id,store_id,array['ai','product','offer','coupons'],now()-interval '1 minute',now()+interval '1 day' from listing`);
  await owner.query(
    `insert into catalog_item(mall_id,store_id,kind,state,candidate,approved)
select mall_id,store_id,'offer','approved',$1,$1 from catalog_grant`,
    [
      {
        name: { ar: 'عرض بيتزا', en: 'Pizza' },
        start: Date.now() - 30000,
        end: Date.now() + 600000,
        priceMinor: 600,
        beforeMinor: 1000,
        type: 'price',
        value: 600,
        qty: 10,
        perVisitor: 4,
        terms: 'one',
      },
    ],
  );

  const product = { name: { ar: 'بيتزا', en: 'Pizza' }, priceMinor: 1000, serves: 1 };
  await owner.query(
    `with linked as (insert into catalog_item(mall_id,store_id,kind,state,candidate,approved,units)
  select mall_id,store_id,'product','approved',$1,$1,6 from catalog_grant returning id,store_id)
  update catalog_item i set candidate=candidate||jsonb_build_object('productId',l.id),approved=approved||jsonb_build_object('productId',l.id)
  from linked l where i.store_id=l.store_id and i.kind='offer'`,
    [product],
  );
  execFileSync('pg_dump', ['-Fc', '-f', archive, db], { env: pgEnv });
  const startTime = performance.now();
  execFileSync('pg_restore', ['--exit-on-error', '-d', db + 'r', archive], { env: pgEnv });
  await checkRuntime(pool);
  await assert.rejects(checkRuntime(restored));
  assert.equal(await migrate(restored, role), 0);
  console.log('PG restore and role checks (ms)', Math.ceil(performance.now() - startTime));
  const env = {
    PATH: process.env.PATH,
    APP_ORIGIN: 'https://localhost:4443',
    BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
    DATABASE_URL: address(role, db + 'r'),
    ICON_PROXY: 'loopback-caddy',
  };
  const api = start(process.execPath, ['server/src/main.ts'], env);
  const started = once(api.stdout, 'data');
  await Promise.race([
    started,
    once(api, 'exit').then(() => {
      throw Error('API exited before listening');
    }),
    new Promise((_, reject) => setTimeout(() => reject(Error('API timeout')), 10000).unref()),
  ]);
  const config = join(temp, 'Caddyfile');
  const source = await readFile('Caddyfile', 'utf8');
  assert.ok(source.includes('{$PILOT_HOST} {') && source.includes('admin off'));
  await writeFile(
    config,
    source
      .replace('admin off', 'admin off\n auto_https disable_redirects')
      .replace('{$PILOT_HOST} {', '{$PILOT_HOST} {\n bind 127.0.0.1'),
  );
  const proxy = start('caddy', ['run', '--config', config], {
    PATH: process.env.PATH,
    HOME: temp,
    XDG_DATA_HOME: temp,
    XDG_CONFIG_HOME: temp,
    PILOT_ROOT: process.cwd() + '/dist',
    PILOT_HOST: 'localhost:4443',
  });
  await once(proxy, 'spawn');
  browser = process.env.WEBKIT_PATH
    ? await webkit.launch({ executablePath: process.env.WEBKIT_PATH })
    : await launch();
  console.log('Mobile rehearsal', browser.browserType().name(), browser.version());
  assert.equal(proxy.exitCode, null);
  const page = async () => {
    const p = await browser.newPage({
      viewport: { width: 360, height: 760 },
      ignoreHTTPSErrors: true,
      hasTouch: true,
      isMobile: true,
    });
    await p.route('**/*', (r) =>
      new URL(r.request().url()).origin === env.APP_ORIGIN ? r.continue() : r.abort(),
    );
    p.setDefaultTimeout(8000);
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => {
      if (m.text().includes('Content Security')) errors.push(m.text().slice(0, 160));
    });
    return p;
  };
  const entry = env.APP_ORIGIN + '/?mall=' + id + '&zone=floor-1-gate-a#v-agent';
  const offline = await page();
  await offline.route('**/assets/Agent-*.js', (r) => r.abort('internetdisconnected'));
  await offline.goto(entry);
  await offline.locator('[data-retry-module]').waitFor();
  await offline.unroute('**/assets/Agent-*.js');
  await offline.locator('[data-retry-module]').tap();
  await offline.locator('.ag-welcome').waitFor();
  // The restored task shortcuts must work against the HTTPS API, including after a chunk retry.
  await offline.locator('[data-task=gift]').tap();
  assert.match(await offline.locator('.agent-live input.inp').inputValue(), /هدية/);
  await offline.locator('[data-task=save]').tap();
  await offline.locator('.cat-panel .cp-claim').first().waitFor();
  await offline.locator('nav a[href="#v-home"]').tap();
  await offline.locator('.live-deals [data-item]').first().waitFor();
  let turns = 0;
  offline.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/agent')) turns++;
  });
  await offline.fill('#hq', 'عروض بيتزا');
  await offline.locator('.hero .say button').tap();
  await offline.locator('.ag-result .cp-claim').first().waitFor();
  await offline.getByRole('button', { name: 'EN', exact: true }).tap();
  await offline.locator('.agent-live input.inp:enabled').waitFor();
  await offline.reload();
  await offline.locator('.agent-live input.inp:enabled').waitFor();
  assert.equal(turns, 1);
  await offline.close();
  const p = await page();
  await p.addInitScript(() => {
    const original = Date.now;
    Date.now = () => original() + 3600000;
  });
  for (const path of ['live', 'ready']) {
    const health = await p.request.get(env.APP_ORIGIN + '/health/' + path, { timeout: 5000 });
    assert.equal(health.status(), 200);
  }
  const res = await p.goto(entry);
  assert.ok(res.headers()['content-security-policy']);
  await p.locator('.ag-welcome').waitFor();
  const cookies = (await p.context().cookies()).filter((x) => x.name.startsWith('icon_'));
  assert.ok(cookies.length >= 3 && cookies.every((x) => x.secure && x.httpOnly));
  const activity = p.waitForResponse(
    (r) => r.url().endsWith('/session') && r.request().postData()?.includes('activity'),
  );
  await p.locator('.agent-live input.inp').fill('عروض بيتزا');
  await p.locator('.agent-live form button').tap();
  await p.locator('.ag-result').waitFor();
  assert.match(await p.locator('.ag-result').innerText(), /6\.00 ILS/);
  const follow = async (q) => {
    await p.locator('.agent-live input.inp').fill(q);
    await p.locator('.agent-live form button').tap();
    await p.locator('.ag-question').filter({ hasText: q }).waitFor();
    await p.locator('.ag-result').waitFor();
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
  };
  const matches16 = p.locator('.ag-result article');
  assert.equal(await matches16.count(), 3);
  assert.equal((await activity).status(), 200);
  await follow('بدي لابتوب بأي طابق');
  assert.equal(await matches16.count(), 0);
  await p.locator('.ag-result a[href="#v-stores"]').waitFor();
  await follow('عروض بيتزا بين ٥ و٨ شيكل');
  assert.equal(await matches16.count(), 3);
  await follow('عروض بيتزا');
  const initial16 = await matches16
    .locator('.cp-claim')
    .evaluateAll((links) => links.map((a) => a.getAttribute('href')));
  await follow('قديش حقها؟');
  await p.locator('[data-choose] button').nth(1).tap();
  await p.locator('.ag-option').filter({ hasText: 'الخيار 2' }).waitFor();
  assert.equal(await matches16.locator('.cp-claim').getAttribute('href'), initial16[1]);
  await p.reload();
  await p.locator('.ag-option').filter({ hasText: 'الخيار 2' }).waitFor();
  await follow('والأول؟');
  assert.equal(await matches16.locator('.cp-claim').getAttribute('href'), initial16[0]);
  await follow('طيب خليها بخمسة شيكل');
  assert.equal(await matches16.count(), 0);
  await p.locator('[data-undo]').tap();
  await p.locator('.ag-option').filter({ hasText: 'الخيار 1' }).waitFor();
  assert.equal(await matches16.locator('.cp-claim').getAttribute('href'), initial16[0]);
  await follow('ورجيني عروض عالبيتزا معي عشرين شيكل');
  await p.locator('[data-cheapest]').tap();
  await p.locator('.ag-result h2').filter({ hasText: 'السعر الإجمالي' }).waitFor();
  await follow('ما بدي الأول');
  assert.ok(
    !(
      await matches16.locator('.cp-claim').evaluateAll((links) => links.map((a) => a.getAttribute('href')))
    ).includes(initial16[0]),
  );
  await p.locator('[data-include]').tap();
  await p.locator('[data-include]').waitFor({ state: 'detached' });
  await matches16.nth(2).waitFor();
  await p.locator('.agent-live input.inp').fill('احنا اتنين');
  await p.locator('.agent-live form button').tap();
  await p.locator('.ag-result').getByText('12.00 ILS', { exact: true }).first().waitFor();
  await p.locator('.cp-claim').first().tap();
  await p.locator('.cp-details').getByText('12.00 ILS', { exact: true }).waitFor();
  await p.locator('.cp-details').getByText('2 × 6.00 ILS', { exact: true }).waitFor();
  await p.locator('.cp-confirm').tap();
  const qr = await p.locator('.cp-qr').screenshot();
  const {
    rows: [coupon],
  } = await restored.query('select store_id from coupon');
  const accountId = await provision(restored, {
    kind: 'account',
    name: 'Register',
    phone: '0598888803',
    password: pw,
  });
  await provision(restored, {
    kind: 'membership',
    accountId,
    role: 'cashier',
    mallId: id,
    storeId: coupon.store_id,
  });
  const till = await page();
  await till.goto(env.APP_ORIGIN);
  await till.locator('#lp').fill('0598888803');
  await till.locator('#lw').fill(pw);
  await till.locator('form button[type=submit]').first().click();
  const scan = () =>
    till.locator('input[type=file]').setInputFiles({ name: 'wallet.png', mimeType: 'image/png', buffer: qr });
  await scan();
  await till.locator('.cp-details').getByText('12.00 ILS', { exact: true }).waitFor();
  await till.locator('.cp-details').getByText('2 × 6.00 ILS', { exact: true }).waitFor();
  assert.match(await till.locator('[data-inventory]').innerText(), /محجوز · 2/);
  await till.locator('.cp-redeem').tap();
  await till.locator('[data-result=valid]').waitFor();
  assert.match(await till.locator('[data-inventory]').innerText(), /محجوز · 0/);
  await till.locator('.cp-reset').tap();
  await scan();
  await till.locator('[data-result=used]').waitFor();
  assert.equal(await till.locator('.cp-redeem').count(), 0);
  assert.equal(
    (
      await restored.query("select units from catalog_item where kind='product' and store_id=$1", [
        coupon.store_id,
      ])
    ).rows[0].units,
    4,
  );
  await p.reload();
  await p.locator('[data-state=used]').waitFor();
  assert.equal(await p.locator('.cp-qr').count(), 0);
  await p.locator('nav a[href="#v-stores"]').tap();
  await p.locator('[data-favorite]').first().tap();
  await p.locator('[data-favorite][aria-pressed=true]').waitFor();
  await p.locator('nav a[href="#v-home"]').tap();
  await p.reload();
  await p.locator('[data-visitor-home] [data-favorite]').waitFor();
  await p.evaluate(() => window.dispatchEvent(new Event('offline')));
  await p.locator('[data-offline]').waitFor();
  await p.evaluate(() => window.dispatchEvent(new Event('online')));
  await p.locator('[data-offline]').waitFor({ state: 'detached' });
  await p.locator('[data-visitor-home] a[href="#v-privacy"]').tap();
  await p.locator('[data-clear]').tap();
  await p.locator('[data-confirm-clear]').tap();
  await p.locator('[data-privacy] [role=status]').waitFor();
  await p.locator('nav a[href="#v-home"]').tap();
  await p.getByText(/اضغط على القلب/).waitFor();
  await p.locator('a[href="#v-coupons"]').tap();
  await p.locator('[data-state=used]').waitFor();
  const a = await page();
  await a.goto(env.APP_ORIGIN);
  const submit = async () => a.locator('form button[type=submit]').first().click();
  await a.locator('#lp').fill('0598888800');
  await a.locator('#lw').fill(pw);
  await submit();
  await a.locator('input[name=password]').fill(pw);
  await submit();
  const key = await a.locator('.setup code').textContent();
  await a.locator('.setup input').check();
  await a.locator('#lc').fill(await createOTP(base32.decode(key)).totp());
  await submit();
  await a.locator('[data-stat=pending]').waitFor();
  assert.equal(await a.locator('[data-stat=pending] b').innerText(), '0');
  await a.locator('[data-key=pilot]').tap();
  await a.locator('.pilot-stores li').first().waitFor();
  assert.equal(await a.locator('[name=pilotZone] option').count(), 6);
  assert.equal(await a.locator('.pilot-stores [data-pass=true]').count(), 5);
  await a.locator('[data-live-count]').filter({ hasText: '5 / 5' }).waitFor();
  await restored.query(`insert into store_service(mall_id,store_id,closed_until)
    select distinct mall_id,store_id,now()+interval '1 hour' from catalog_item where kind='offer'`);
  await a.locator('.pilot-head button').tap();
  await a.locator('[data-live-count]').filter({ hasText: '0 / 5' }).waitFor();
  assert.equal(await a.locator('.pilot-stores [data-open=false]').count(), 5);
  assert.equal(await a.locator('.pilot-stores [data-pass=true]').count(), 5);
  await restored.query('update store_service set closed_until=null');
  await a.locator('.pilot-head button').tap();
  await a.locator('[data-live-count]').filter({ hasText: '5 / 5' }).waitFor();
  await a.locator('.pilot input[type=checkbox]').check();
  assert.equal(await a.locator('.pilot-stores li').count(), 0);
  await restored.query("update catalog_item set stock='out', units=case when kind='product' then 0 end");
  await a.locator('.pilot-head button').tap();
  await a.locator('.pilot-stores p').first().waitFor();
  assert.equal(await a.locator('.pilot-stores p').count(), 5);
  for (const screen of [a, p, till])
    assert.ok(await screen.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  for (const proc of processes.reverse()) {
    if (proc.exitCode === null && proc.signalCode === null && proc.pid) {
      const done = once(proc, 'exit');
      proc.kill('SIGTERM');
      await done;
    }
  }
  await Promise.all(pools.map((pool) => pool.end()));
  await rm(temp, { recursive: true, force: true });
  try {
    for (const d of databases) await admin.query('drop database ' + d);
    for (const r of roles) await admin.query('drop role ' + r);
  } finally {
    await admin.end();
  }
}
console.log(
  'Pilot passed: restored database, HTTPS mobile QR, local agent, admin MFA, 5 stores and stock refresh',
);
