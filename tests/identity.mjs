// Exercise the production identity bundle against real HTTP and an isolated PostgreSQL database.
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { launch } from './lib.mjs';
import { buildApp } from '../server/src/app.ts';
import { connect } from '../server/src/db.ts';
import { provision } from '../server/src/provision.ts';
import { migrate } from '../server/src/migrate.ts';
const require = createRequire(new URL('../server/package.json', import.meta.url));
const { createOTP } = require('@better-auth/utils/otp');
const { base32 } = require('@better-auth/utils/base32');
const adminUrl = new URL(process.env.TEST_ADMIN_URL ?? '');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(adminUrl.hostname));
const dbName = 'identity_' + randomBytes(9).toString('hex');
const admin = connect(adminUrl.href);
const url = new URL('/' + dbName, adminUrl);
const owner = connect(url.href);
const secret = () => randomBytes(32).toString('hex');
url.username = dbName;
url.password = secret();
const pool = connect(url.href, 3);
const pw = secret();
const port = Number(process.env.IDENTITY_PORT ?? 4543);
const host = '127.0.0.1',
  origin = 'http://' + host + ':' + port;
const sms = new Map();
const errors = [];
let browser, server, app, current;
let checks = 0;
const phone = (i) => '05998765' + String(i).padStart(2, '0');
async function page(width) {
  const c = await browser.newContext({
    viewport: { width, height: 800 },
    isMobile: width < 600,
    hasTouch: width < 600,
  });
  await c.route(/fonts\./, (r) => r.abort());
  const p = await c.newPage();
  current = p;
  p.setDefaultTimeout(6500);
  p.on('pageerror', (e) => errors.push(e.message));
  return p;
}
async function check(p, title) {
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, title);
  assert.equal(
    await p.evaluate(() => Object.keys(localStorage).length + Object.keys(sessionStorage).length),
    0,
  );
  assert.deepEqual(errors, []);
  if (process.env.IDENTITY_SNAPSHOTS)
    await p.screenshot({ path: process.env.IDENTITY_SNAPSHOTS + '/' + (checks + 1) + '.png' });
  if (!(await p.evaluate(() => !!window.axe)))
    await p.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' });
  const failures = await p.evaluate(async () =>
    (
      await window.axe.run({ runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })
    ).violations.map((x) => [x.id, x.nodes.map((n) => n.target)]),
  );
  assert.deepEqual(failures, [], title);
  console.log('ok', ++checks, title);
}
const submit = async (p) => p.locator('form button[type=submit]').first().click();
async function login(p, i) {
  await p.locator('#lp').fill(phone(i));
  await p.locator('#lw').fill(pw);
  await submit(p);
}
async function enroll(p) {
  await p.locator('input[name=password]').waitFor();
  await p.locator('input[name=password]').fill(pw);
  await submit(p);
  await p.locator('.setup').waitFor();
  const key = await p.locator('.setup code').textContent();
  await p.locator('.setup input').check();
  await p.locator('#lc').fill(await createOTP(base32.decode(key)).totp());
  await submit(p);
}
try {
  await admin.query('CREATE DATABASE ' + dbName);
  await admin.query('CREATE ROLE ' + dbName + " LOGIN PASSWORD '" + url.password + "'");
  await migrate(owner, dbName);
  const mallId = await provision(owner, { kind: 'mall', name: 'أيقون مول' });
  const other = await provision(owner, { kind: 'mall', name: 'Mall B' });
  const storeId = await provision(owner, { kind: 'store', name: 'متجر الورد', mallId });
  const roles = ['owner', 'cashier', 'employee', 'admin', 'super', 'finance', 'moderator'];
  for (const [i, role] of roles.entries()) {
    const accountId = await provision(owner, {
      kind: 'account',
      name: 'Staff ' + i,
      phone: phone(i),
      password: pw,
      platformOwner: role === 'super',
    });
    if (role !== 'super')
      await provision(owner, {
        kind: 'membership',
        accountId,
        role,
        mallId,
        storeId: i < 3 ? storeId : null,
      });
    if (role === 'finance')
      await provision(owner, {
        kind: 'membership',
        accountId,
        mallId: other,
        storeId: null,
        role: 'moderator',
      });
  }
  app = await buildApp(pool, { origin, secret: secret() }, async (m) => sms.set(m.phoneNumber, m.code));
  const address = await app.listen({ host, port: 0 });
  server = await preview({
    mode: 'identity',
    logLevel: 'silent',
    preview: { host, port, strictPort: true, proxy: { '/v1': address } },
  });
  browser = await launch();
  const p = await page(360);
  await p.goto(origin + '/#shop-account');
  await p.locator('#lp').waitFor();
  await check(p, '360 Arabic login');
  await login(p, 0);
  await p.locator('input[name=name]').waitFor();
  await check(p, 'owner deep link to profile');
  await p.fill('input[name=name]', 'ورد');
  await p.fill('input[name=email]', 'owner@example.org');
  await submit(p);
  await p.getByText('حُفظت بياناتك.').waitFor();
  await p.reload();
  await p.locator('input[name=name]').waitFor();
  assert.equal(await p.inputValue('input[name=name]'), 'ورد');
  await check(p, 'profile persisted across reload');
  await p.fill('input[name=name]', 'تعديل لم يُحفظ');
  await p.route('**/v1/session', (r) => r.abort());
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  await p.locator('[role=alert]').first().waitFor();
  assert.equal(await p.inputValue('input[name=name]'), 'تعديل لم يُحفظ');
  await p.unroute('**/v1/session');
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  await p.locator('[role=alert]').first().waitFor({ state: 'detached' });
  assert.equal(await p.inputValue('input[name=name]'), 'تعديل لم يُحفظ');
  await check(p, 'a dropped connection keeps unsaved edits');
  await p.click('[data-key=staff]');
  await p.locator('summary').filter({ hasText: 'Staff 2' }).click();
  const edit = p.locator('.person[open]');
  await edit.locator('[value="m.offers"]').uncheck();
  await edit.locator('button').click();
  await edit.getByText('تم تحديث الصلاحيات').waitFor();
  await check(p, 'narrow a real employee grant');
  const e = await page(320);
  await e.goto(origin);
  await login(e, 2);
  await e.locator('[data-page=home]').waitFor();
  assert.ok(!(await e.locator('main .badge').allTextContents()).includes('العروض'));
  await check(e, 'employee sees effective grant');
  await e.goto(origin + '/#admin-staff');
  await e.getByText('لا تملك صلاحية فتح هذه الصفحة').waitFor();
  await check(e, 'foreign portal blocked');
  await e.goto(origin + '/#shop-account');
  await e.locator('[name=name]').waitFor();
  const active = edit.locator('[name=active]');
  await active.uncheck();
  await edit.locator('button').click();
  await edit.getByText('تم تحديث الصلاحيات').waitFor();
  await e.evaluate(() => window.dispatchEvent(new Event('focus')));
  await e.locator('#lp').waitFor();
  await check(e, 'revoked employee loses access without a reload');
  await active.check();
  await edit.locator('button').click();
  await edit.getByText('تم تحديث الصلاحيات').waitFor();
  await edit.locator('[value="m.offers"]').check();
  await edit.locator('button').click();
  await edit.getByText('تم تحديث الصلاحيات').waitFor();
  const { rows: restored } = await owner.query(
    `select m.permissions from membership m join "user" u on u.id=m.user_id where u.name='Staff 2'`,
  );
  assert.deepEqual(restored, [{ permissions: null }], 'full access follows the role default');
  await owner.query(
    `with people as (
    insert into "user"(name,email,"phoneNumber")
    select 'Team '||n,n||'@example.org','0595678'||lpad(n::text,3,'0') from generate_series(1,101) n returning id
  ), accounts as (insert into principal(id) select id from people returning id)
  insert into membership(user_id,mall_id,store_id,role) select id,$1,$2,'employee' from accounts`,
    [mallId, storeId],
  );
  await p.reload();
  const more = p.getByText('عرض المزيد');
  for (const count of [30, 60, 90]) {
    await p
      .locator('main .card b')
      .nth(count - 1)
      .waitFor();
    assert.equal(await p.locator('main .card b').count(), count);
    await more.click();
  }
  await more.waitFor({ state: 'hidden' });
  const names = await p.locator('main .card b').allTextContents();
  assert.equal(names.length, 104);
  assert.equal(new Set(names).size, 104);
  await check(p, 'team pagination beyond 100 with no duplicates');
  const tab = await p.context().newPage();
  tab.setDefaultTimeout(6000);
  await tab.goto(origin + '/#shop-account');
  await tab.locator('[name=name]').waitFor();
  await p.getByRole('button', { name: 'تسجيل الخروج' }).click();
  await tab.locator('#lp').waitFor();
  assert.equal(await tab.locator('input[name=name]').count(), 0);
  await check(tab, 'logout clears other open tabs');
  const cashier = await page(390);
  await cashier.goto(origin);
  await cashier.getByText('الدخول برمز').click();
  await cashier.fill('#lp', phone(1));
  await submit(cashier);
  await cashier.locator('#lc').waitFor();
  await cashier.fill('#lc', sms.get(phone(1)));
  await submit(cashier);
  await cashier.locator('[data-page=redeem]').waitFor();
  assert.equal(await cashier.locator('[data-key=staff]').count(), 0);
  await check(cashier, 'cashier via simulated SMS');
  await cashier.locator('.top .ib').filter({ hasText: 'EN' }).click();
  await cashier.getByRole('button', { name: 'Sign out' }).click();
  await cashier.locator('#lp').waitFor();
  await check(cashier, 'English sign out');
  await cashier.getByText('Forgot password?').click();
  await cashier.fill('#lp', phone(1));
  await submit(cashier);
  await cashier.locator('[name=ticket]').waitFor();
  await cashier.fill('[name=ticket]', sms.get(phone(1)));
  const replacement = secret();
  await cashier.fill('#lw', replacement);
  await submit(cashier);
  await cashier.getByText('Password changed. Sign in again.').waitFor();
  await cashier.fill('#lp', phone(1));
  await cashier.fill('#lw', replacement);
  await submit(cashier);
  await cashier.locator('[data-page=redeem]').waitFor();
  await check(cashier, 'recovery via simulated delivery and login with new password');
  await cashier.click('[data-key=account]');
  await cashier.fill('[name=old]', replacement);
  await cashier.fill('[name=next]', pw);
  await cashier.fill('[name=confirm]', pw);
  await cashier.getByRole('button', { name: 'Change password' }).click();
  await cashier.locator('#lp').waitFor();
  await login(cashier, 1);
  await cashier.locator('[data-page=redeem]').waitFor();
  await check(cashier, 'password change forces fresh login');
  const m = await page(390);
  await m.goto(origin);
  await login(m, 5);
  await m.locator('.choice').filter({ hasText: 'Mall B' }).click();
  await m.locator('[data-page=home]').waitFor();
  await m.locator('.sub').filter({ hasText: 'Mall B' }).waitFor();
  await m.click('[data-key=switch]');
  await m.locator('.choice').filter({ hasText: 'أيقون' }).click();
  await m.locator('.sub').filter({ hasText: 'أيقون' }).waitFor();
  await check(m, 'explicit membership switching');
  const a = await page(390);
  await a.goto(origin);
  await login(a, 3);
  await a.getByText('ربط التطبيق', { exact: true }).waitFor();
  await enroll(a);
  await a.locator('[data-portal=admin]').waitFor();
  await a.click('[data-key=staff]');
  await a.locator('summary').first().waitFor();
  assert.ok(!(await a.locator('main').innerText()).includes('Staff 1'));
  await check(a, 'admin authenticator enrollment and scoped staff');
  const staff = a.locator('summary').filter({ hasText: 'Staff 6' });
  await staff.click();
  await a.locator('.person[open] [value=convs]').uncheck();
  await a.locator('.person[open] button').click();
  await a.getByText('تم تحديث الصلاحيات').waitFor();
  await check(a, 'admin narrows moderator permissions');
  const s = await page(1280);
  await s.goto(origin);
  await login(s, 4);
  await s.getByText('ربط التطبيق', { exact: true }).waitFor();
  await enroll(s);
  await s.locator('.side .nav').filter({ hasText: 'المولات' }).click();
  await s.getByRole('button', { name: 'معاينة', exact: true }).first().click();
  await s.getByText('معاينة للقراءة فقط').waitFor();
  await s.getByText('ارجع إلى منصتك').click();
  await s.locator('[data-portal=platform]').waitFor();
  await check(s, 'platform preview and return');
  const g = await page(375);
  await g.goto(origin + '/?mall=' + mallId + '#v-home');
  await g.getByText('ابدأ الزيارة').click();
  await g.getByText('جلستك كزائر فعّالة.').waitFor();
  await g.reload();
  await g.getByText('إنهاء الزيارة').click();
  await g.getByText('انتهت زيارتك.').waitFor();
  await check(g, 'guest start, resume and end');
  await owner.query('update mall set active=false where id=$1', [mallId]);
  const paused = await page(390);
  await paused.goto(origin + '/#shop-account');
  await login(paused, 2);
  await paused.locator('[name=old]').waitFor();
  assert.ok(await paused.getByRole('button', { name: 'احفظ التغييرات' }).isDisabled());
  await paused.fill('[name=old]', pw);
  await paused.fill('[name=next]', secret());
  await paused.fill('[name=confirm]', await paused.inputValue('[name=next]'));
  await paused.getByRole('button', { name: 'غيّر كلمة السر' }).click();
  await paused.locator('#lp').waitFor();
  await check(paused, 'password can be replaced while the mall is suspended');
  await owner.query('update mall set active=true where id=$1', [mallId]);
  const offline = await page(375);
  await offline.route('**/v1/**', (r) => r.abort());
  await offline.goto(origin + '/?demo=1#platform-home');
  await offline.getByRole('button', { name: 'أعد المحاولة' }).waitFor();
  assert.equal(await offline.locator('.shell,#lp').count(), 0);
  await check(offline, 'no fallback to local credentials');
} catch (e) {
  if (current)
    console.log(
      'route',
      new URL(current.url()).hash,
      'alert',
      await current
        .locator('[role=alert]')
        .allTextContents()
        .catch(() => []),
    );
  throw e;
} finally {
  await browser?.close();
  if (server) await new Promise((r) => server.httpServer.close(r));
  await app?.close();
  await Promise.all([pool.end(), owner.end()]);
  await admin.query('drop database if exists ' + dbName);
  await admin.query('drop role if exists ' + dbName);
  await admin.end();
}
