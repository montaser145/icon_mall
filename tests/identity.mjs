import { readFile } from 'node:fs/promises';
import { engine } from '../server/src/agentProvider.ts';
import { importIcon } from '../server/src/importIcon.ts';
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
const operatorName = dbName + '_operator';
const operatorPassword = randomBytes(32).toString('hex');
url.username = operatorName;
url.password = operatorPassword;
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
async function page(width, touch = width < 600) {
  const c = await browser.newContext({
    viewport: { width, height: 800 },
    isMobile: width < 600,
    hasTouch: touch,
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
    await p.screenshot({
      path: process.env.IDENTITY_SNAPSHOTS + '/' + (checks + 1) + '.png',
    });
  if (!(await p.evaluate(() => !!window.axe)))
    await p.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' });
  const failures = await p.evaluate(async () =>
    (
      await window.axe.run({
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
      })
    ).violations.map((x) => [x.id, x.nodes.map((n) => [n.target, n.html, n.any[0]?.message])]),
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
  await admin.query('CREATE ROLE ' + operatorName + " LOGIN PASSWORD '" + operatorPassword + "'");
  await admin.query('CREATE DATABASE ' + dbName + ' OWNER ' + operatorName);
  await admin.query('CREATE ROLE ' + dbName + " LOGIN PASSWORD '" + url.password + "'");
  await migrate(owner, dbName);
  const mallId = await provision(owner, { kind: 'mall', name: 'أيقون مول' });
  await importIcon(owner, mallId, true);
  const other = await provision(owner, { kind: 'mall', name: 'Mall B' });
  const storeId = await provision(owner, {
    kind: 'store',
    name: 'متجر الورد',
    mallId,
  });
  await owner.query("update mall set saas_end=now()+interval '1 month'");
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
  let modelCalls = 0,
    modelDelay = 0;
  const provider = engine(
    {
      OPENAI_API_KEY: 'test-only',
      ICON_AI_CEILING_NANO: '1000000000',
      ICON_AI_MODELS: JSON.stringify([{ model: 'fixture-model', input: 100, output: 300 }]),
    },
    async (url) => {
      if (String(url).endsWith('/models/fixture-model')) return Response.json({ id: 'fixture-model' });
      assert.ok(String(url).endsWith('/v1/responses'));
      modelCalls++;
      if (modelDelay) await new Promise((r) => setTimeout(r, modelDelay));
      return Response.json({
        status: 'completed',
        usage: { input_tokens: 100, output_tokens: 50 },
        output: [
          {
            type: 'function_call',
            name: 'search_mall',
            arguments: JSON.stringify({
              tool: 'recommend',
              query: 'ورد',
              limit: 1,
              floor: null,
              anchor: '',
              maxMinor: null,
              people: null,
              offersOnly: false,
              near: false,
              exclude: [],
            }),
          },
        ],
      });
    },
  );
  app = await buildApp(
    pool,
    { origin, secret: secret() },
    async (m) => sms.set(m.phoneNumber, m.code),
    provider,
  );
  const address = await app.listen({ host, port: 0 });
  server = await preview({
    mode: 'production',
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
  const s = await page(1280, true);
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
  await g.locator('[data-visitor-home]').waitFor();
  await g.locator('.hero .tour-cover').waitFor();
  await g.locator('[data-mall-info]').waitFor();
  await g.locator('.catalog h2').waitFor();
  await check(g, 'Visitor home');
  const catLink = g.locator('[data-mall-info] button').first();
  const categoryLabel = await catLink.innerText();
  await catLink.tap();
  await g.locator('.geo-list').waitFor();
  assert.equal(
    await g.locator('.geo-filters select').last().locator('option:checked').innerText(),
    categoryLabel,
  );
  await g.locator('nav a[href="#v-home"]').tap();
  await g.locator('[data-visitor-home]').waitFor();
  await g.context().setOffline(true);
  await g.locator('[data-offline]').waitFor();
  await g.context().setOffline(false);
  await g.locator('[data-offline]').waitFor({ state: 'hidden' });
  await g.locator('a[href="#v-privacy"]').tap();
  await g.locator('[data-privacy]').waitFor();
  await check(g, 'Offline recovery and privacy');
  await g.reload();
  await g.getByText('إنهاء الزيارة').click();
  await g.getByText('انتهت زيارتك.').waitFor();
  await check(g, 'guest start, resume and end');
  const scan = origin + '/?mall=' + mallId + '&zone=floor-0-gate-a#v-stores';
  const interrupted = await page(320);
  await interrupted.addInitScript(() => {
    Object.defineProperty(AbortSignal, 'any', { value: undefined });
    Object.defineProperty(AbortSignal, 'timeout', { value: undefined });
    Object.defineProperty(window, 'TextDecoderStream', { value: undefined });
  });
  const sessionPattern = '**/v1/visitor/*/session';
  const scans = [];
  interrupted.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/session')) scans.push(r.headers()['idempotency-key']);
  });
  await interrupted.route(sessionPattern, (r) => r.abort('internetdisconnected'));
  await interrupted.goto(scan);
  await interrupted.getByRole('alert').waitFor();
  await interrupted.unroute(sessionPattern);
  await interrupted.locator('[data-retry-entry]').tap();
  await interrupted.locator('.geo-here').filter({ hasText: 'الأرضي' }).waitFor();
  assert.equal(scans.length, 2);
  assert.ok(scans[0] && scans[0] === scans[1]);
  assert.ok(!new URL(interrupted.url()).searchParams.has('zone'));
  await interrupted.locator('nav a[href="#v-agent"]').tap();
  await interrupted.locator('.ag-welcome').waitFor();
  const draft = interrupted.locator('.agent-live input.inp');
  await draft.fill('وين بيتزا؟');
  let sends = 0;
  const agentPattern = '**/v1/visitor/*/agent';
  await interrupted.route(agentPattern, (r) => {
    sends++;
    return r.abort('internetdisconnected');
  });
  await interrupted.locator('.agent-live form button').tap();
  const again = interrupted.locator('.agent-live [role=alert] button');
  await again.waitFor();
  assert.equal(await draft.inputValue(), 'وين بيتزا؟');
  assert.equal(sends, 1);
  await interrupted.unroute(agentPattern);
  // One tap sends the same question again, and then the box is free for the next one.
  await again.tap();
  await interrupted.locator('.ag-result').waitFor();
  assert.equal(await draft.inputValue(), '');
  await check(interrupted, 'P15 retry retains QR and assistant streams without newer browser APIs');
  await interrupted.context().close();
  const live = await page(360);
  live.setDefaultTimeout(18000);
  await live.goto(scan);
  await live.locator('.geo-here').waitFor();
  assert.equal(new URL(live.url()).searchParams.has('zone'), false);
  await check(live, 'QR entry on a 360px phone');
  await live.getByRole('searchbox').fill('بيتزا');
  await live.locator('article').filter({ hasText: 'بيتزا' }).waitFor();
  assert.equal(await live.locator('article').count(), 1);
  await live.locator('article a').tap();
  await live.locator('canvas[data-rendered=model]').waitFor();
  await check(live, 'WebGL model from published occupancy');
  assert.ok(await live.locator('select[name=origin]').inputValue());
  await live.getByText('اعرض الطريق').tap();
  await live.locator('canvas[data-route]').waitFor();
  await live.locator('.geo-leg').filter({ hasText: 'المصعد' }).waitFor();
  await check(live, 'route from QR through the lift');
  await live.route('**/directory?**', (r) => r.abort());
  await live.evaluate(() => window.dispatchEvent(new Event('focus')));
  await live.getByRole('alert').waitFor();
  assert.ok(await live.locator('.geo-leg').isVisible());
  await live.unroute('**/directory?**');
  await live.evaluate(() => window.dispatchEvent(new Event('focus')));
  await live.getByRole('alert').waitFor({ state: 'detached' });
  await check(live, 'a dropped connection keeps the active route');
  await a.click('[data-key=structure]');
  await a.getByText('إضافة فئة', { exact: true }).click();
  const category = a.locator('details[open] form');
  await category.locator('[name=ar]').fill('كتب');
  await category.locator('[name=en]').fill('Books');
  await category.locator('button').click();
  await a.locator('.structure [role=status]').waitFor();
  const reread = live.waitForResponse((r) => r.url().includes('/directory?') && r.ok());
  await live.evaluate(() => window.dispatchEvent(new Event('focus')));
  await reread;
  await live.waitForTimeout(400);
  assert.ok(await live.locator('.geo-leg').isVisible());
  await check(live, 'management edits elsewhere keep the active route');
  await live.getByText('التالي', { exact: true }).tap();
  await live.locator('.geo-leg').filter({ hasText: 'الوجهة' }).waitFor();
  await live.getByRole('button', { name: '2D' }).tap();
  await live.locator('polyline').waitFor();
  await check(live, 'same route on the flat plan');
  await live.getByText('إنهاء المسار').tap();
  await live.locator('header button').tap();
  await live.locator('h2').filter({ hasText: 'Pizza' }).waitFor();
  await live.setViewportSize({ width: 320, height: 640 });
  await check(live, 'English plan on a 320px phone');
  await live.goto(origin + '/?mall=' + mallId + '&zone=unknown#v-stores');
  await live.getByRole('alert').waitFor();
  await live.getByText('متابعة دون الرمز').click();
  await live.locator('.geo-here').filter({ hasText: 'الأرضي' }).waitFor();
  await check(live, 'invalid QR retains the previous location');
  await live.locator('nav a[href="#v-map"]').tap();
  await live.locator('canvas[data-exploded=true]').waitFor();
  await live.locator('.geo-levels button').filter({ hasText: 'الثاني' }).tap();
  await live.locator('canvas[data-exploded=false]').waitFor();
  await check(live, 'touch selection from exploded mall view');
  await live.evaluate(() => document.querySelector('canvas').dispatchEvent(new Event('webglcontextlost')));
  await live.locator('.geo-stage[data-mode=plan]').waitFor();
  await check(live, 'WebGL loss automatically opens a flat plan');
  await a.click('[data-key=pilot]');
  await a.locator('.pilot .print-qr svg').waitFor();
  const viewport = a.viewportSize();
  await a.setViewportSize({ ...viewport, width: 320 });
  await check(a, 'P15 pilot readiness on a narrow phone');
  await a.selectOption('[name=pilotZone]', { index: 1 });
  const entry = await a.locator('.pilot a[href*="zone="]').getAttribute('href');
  assert.equal(entry, origin + '/?mall=' + mallId + '&zone=floor-1-gate-a#v-agent');
  const [file] = await Promise.all([
    a.waitForEvent('download'),
    a.getByText('تنزيل الرمز', { exact: true }).click(),
  ]);
  await a.addScriptTag({ path: 'node_modules/jsqr/dist/jsQR.js' });
  assert.equal(
    await a.evaluate(
      async (data) => {
        const img = new Image();
        img.src = 'data:image/svg+xml;base64,' + data;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 512;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, 512, 512);
        return window.jsQR(ctx.getImageData(0, 0, 512, 512).data, 512, 512)?.data;
      },
      await readFile(await file.path(), 'base64'),
    ),
    entry,
  );
  await a.emulateMedia({ media: 'print' });
  assert.ok(await a.locator('.pilot .print-qr svg').isVisible());
  const pdf = await a.pdf({ format: 'A4' });
  assert.ok(pdf.length > 1000);
  assert.equal(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length, 1);
  await a.emulateMedia({ media: 'screen' });
  await a.setViewportSize(viewport);
  const opened = await page(375);
  await opened.goto(entry);
  await opened.locator('.ag-welcome').waitFor();
  await check(opened, 'P15 downloaded QR leads to assistant');
  await opened.context().close();
  await a.click('[data-key=structure]');
  await a.locator('.print-qr svg').waitFor();
  await check(a, 'QR management for a mall admin');
  const slug = 'lobby-east';
  await a.getByText('إضافة رمز', { exact: true }).click();
  await a.fill('[name=slug]', slug);
  await a.locator('.structure form').first().locator('button').click();
  await a.locator('.structure a[href*="zone=lobby-east"]').waitFor();
  await a.getByText('إيقاف الرمز').click();
  await a.getByText('الرمز موقوف', { exact: true }).waitFor();
  const denied = await page(390);
  await denied.goto(origin + '/?mall=' + mallId + '&zone=' + slug);
  await denied.getByRole('alert').waitFor();
  assert.ok(!(await denied.context().cookies()).some((cookie) => cookie.name.startsWith('icon_guest')));
  await a.getByText('تفعيل الرمز').click();
  await a.locator('.structure a[href*="zone=lobby-east"]').waitFor();
  await denied.reload();
  await denied.locator('.geo-here').waitFor();
  await check(denied, 'enable a new code and open the corresponding location');
  await a.selectOption('.structure [name=store]', storeId);
  await a.getByText('إضافة إلى الدليل', { exact: true }).click();
  const listing = a.locator('form:has([name=unit])');
  await listing.locator('[name=ar]').fill('متجر الورد');
  await listing.locator('[name=en]').fill('Flowers');
  const free = listing.locator('select[name=unit] option:not([disabled])').nth(1);
  await listing.locator('select[name=unit]').selectOption(await free.getAttribute('value'));
  await listing.locator('button').click();
  await a.getByText('تعديل بيانات الدليل', { exact: true }).waitFor();
  await denied.getByRole('searchbox').fill('Flowers');
  await denied.locator('article').filter({ hasText: 'متجر الورد' }).waitFor();
  await check(denied, 'publish a provisioned store into a vacant unit');
  const link = await denied
    .locator('article')
    .filter({ hasText: 'متجر الورد' })
    .locator('a[href^="#v-map/"]')
    .getAttribute('href');
  assert.equal(link, '#v-map/' + storeId);
  const vacant = await a
    .locator('select[name=move] option')
    .evaluateAll(
      (options) => options.find((o) => !o.disabled && o.value && !o.textContent.includes('—')).value,
    );
  const newUnit = (await a.locator('select[name=move] option[value="' + vacant + '"]').innerText())
    .split('·')[1]
    .trim();
  await a.selectOption('[name=move]', vacant);
  await a.getByText('تأكيد النقل').click();
  await a.locator('.structure [role=status]').waitFor();
  await denied.goto(origin + '/?mall=' + mallId + link);
  await denied.locator('canvas[data-rendered=model]').waitFor({ timeout: 18000 });
  await denied
    .locator('.geo-heading h2')
    .filter({ hasText: 'وحدة ' + newUnit })
    .waitFor();
  await check(denied, 'store link follows the new occupancy after a move');
  await a.getByText('تعديل بيانات الدليل', { exact: true }).click();
  await a.locator('[name=listed]').uncheck();
  await a.locator('form:has([name=listed]) button').click();
  await a.getByText(/مخفي/).first().waitFor();
  await denied.evaluate(() => window.dispatchEvent(new Event('focus')));
  await denied.getByText('هذا المحل غير متاح على الخريطة.').waitFor();
  await denied.reload();
  await denied.getByText('هذا المحل غير متاح على الخريطة.').waitFor();
  await check(denied, 'hidden shop disappears from deep links');
  await a.getByText('المحل غادر المول؟').click();
  await a.getByText('إخلاء الوحدة').click();
  await a.getByText('إضافة إلى الدليل', { exact: true }).waitFor();
  await check(a, 'free the unit of a departed store');
  await owner.query("update guest_session set expires_at=now()+interval '8 minutes'");
  await denied.goto(origin + '/?mall=' + mallId + '#v-stores');
  await denied.reload();
  await denied.locator('article').first().waitFor();
  const renewed = denied.waitForResponse(
    (r) => r.url().endsWith('/session') && r.request().method() === 'POST',
  );
  await denied.mouse.wheel(0, 40);
  assert.ok((await (await renewed).json()).data.expiresAt - Date.now() > 29 * 60000);
  await check(denied, 'a visit in use is extended');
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
  await Promise.all([p, e, cashier, m, live, denied, g].map((screen) => screen.context().close()));
  // P5. Restore the hidden listing. The subscribed features now come from the real billing UI.
  await owner.query('update listing set listed=true where mall_id=$1 and store_id=$2', [mallId, storeId]);
  await owner.query(
    `insert into occupancy(mall_id,store_id,unit_id) select mall_id,store_id,unit_id from occupancy
    where store_id=$1 order by started_at desc limit 1`,
    [storeId],
  );
  const tap = async (screen, name) => screen.getByRole('button', { name, exact: true }).tap();
  const exact = (screen, name) => screen.getByText(name, { exact: true });
  current = a;
  // Start from a page that knows the mall is running, whatever its last periodic check saw.
  await a.evaluate(() => window.dispatchEvent(new Event('focus')));
  await a.getByText('المول موقوف. القراءة فقط.').waitFor({ state: 'detached' });
  await a.waitForTimeout(500);
  // The open page learned that the mall was stopped. It is running again before the next session check.
  await owner.query('update mall set active=false where id=$1', [mallId]);
  // An earlier check may still be on its way. Wait for the one that saw the stop.
  const told = a.waitForResponse(
    async (r) => r.url().endsWith('/v1/session') && (await r.json()).data?.readOnly === true,
  );
  const redrawn = a.waitForResponse((r) => r.url().endsWith('/views/admin-structure'));
  await a.evaluate(() => window.dispatchEvent(new Event('focus')));
  await told;
  await a.getByText('المول موقوف. القراءة فقط.').waitFor();
  assert.ok((await redrawn).ok());
  await owner.query('update mall set active=true where id=$1', [mallId]);
  await a.locator('[data-key=billing]').tap();
  await a.locator('[name=billingStore]').waitFor({ timeout: 1500 });
  await check(a, 'a page recovers by itself when the mall comes back');
  await a.selectOption('[name=billingStore]', storeId);
  await exact(a, 'إنشاء باقة').tap();
  await a.fill('.billing [name=ar]', 'الباقة الشهرية');
  await a.fill('.billing [name=price]', '١٢٥٫٥٠');
  await check(a, '390 mobile plan, price and feature settings');
  await a.check('[name=features][value=ai]');
  await a.check('[name=features][value=coupons]');
  await tap(a, 'حفظ الباقة');
  await a.selectOption('[name=plan]', { index: 1 });
  await tap(a, 'تفعيل وإصدار فاتورة');
  await exact(a, 'فعّال').waitFor();
  await check(a, 'explicit activation creates a term and an invoice');
  await tap(a, 'الفواتير والسندات');
  await exact(a, 'غير مدفوعة').waitFor();
  await exact(a, 'تسجيل دفعة').tap();
  await a.fill('.bill-pay [name=amount]', '150');
  assert.ok(await a.getByRole('button', { name: 'تأكيد القبض وإصدار سند' }).isDisabled());
  await a.fill('.bill-pay [name=amount]', '50');
  await a.selectOption('.bill-pay [name=method]', 'bank');
  await a.fill('.bill-pay [name=ref]', 'IB-501');
  await check(a, 'partial bank payment and overpayment protection');
  await tap(a, 'تأكيد القبض وإصدار سند');
  await exact(a, 'مدفوعة جزئيًا').waitFor();
  await exact(a, '75.50 ILS').waitFor();
  await check(a, 'invoice balance and numbered receipt');
  const merchant = await page(320);
  await merchant.goto(origin + '/#shop-billing');
  await login(merchant, 0);
  await exact(merchant, 'فعّال').waitFor();
  await tap(merchant, 'الفواتير والسندات');
  await merchant.locator('.bill-slip').waitFor();
  assert.equal(await merchant.locator('.bill-pay').count(), 0);
  assert.equal(await exact(merchant, 'عكس الدفعة').count(), 0);
  await check(merchant, '320 merchant reads receipt without finance actions');
  await merchant.emulateMedia({ media: 'print' });
  await merchant.evaluate(() => {
    window.print = () => {
      const target = document.querySelector('[data-print]');
      document.body.dataset.printed = target?.className + '|' + document.body.innerText;
    };
  });
  await tap(merchant, 'طباعة السند');
  const printed = await merchant.locator('body').getAttribute('data-printed');
  assert.match(printed, /bill-slip.*[|]/);
  assert.match(printed, /IB-501/);
  assert.ok(!printed.includes('تحديث البيانات'));
  assert.equal(await merchant.locator('[data-print]').count(), 0);
  await merchant.emulateMedia({ media: 'screen' });
  await tap(merchant, 'EN');
  await exact(merchant, 'Partly paid').waitFor();
  await check(merchant, '320 English receipt');
  await tap(merchant, 'ع');
  current = a;
  await exact(a, 'عكس الدفعة').tap();
  await a.fill('.bill-slip [name=reason]', 'تصحيح الحوالة');
  await tap(a, 'تأكيد العكس');
  await exact(a, 'تم عكسه').waitFor();
  await exact(a, '-50.00 ILS').waitFor();
  await check(a, 'separate negative reversal and unchanged original receipt');
  await exact(a, 'تسجيل دفعة').tap();
  // The payment is saved but its answer is lost. Pressing again must not take the money twice.
  const before = (await owner.query('select count(*)::int as n from billing_posting')).rows[0].n;
  await a.route(
    '**/commands/admin/pay',
    async (r) => {
      await r.fetch();
      await r.abort();
    },
    { times: 1 },
  );
  const lost = a.waitForEvent('requestfailed');
  await tap(a, 'تأكيد القبض وإصدار سند');
  await lost;
  await a.waitForTimeout(800);
  await tap(a, 'تأكيد القبض وإصدار سند');
  await exact(a, 'مدفوعة').waitFor();
  assert.equal((await owner.query('select count(*)::int as n from billing_posting')).rows[0].n, before + 1);
  await check(a, 'full cash settlement, once, although the first answer was lost');
  await merchant.locator('[data-key=home]').tap();
  await merchant.locator('[data-stat=products]').waitFor();
  await check(merchant, 'Merchant dashboard on a 320px phone');
  await merchant.locator('[data-create]').getByText('إضافة منتج').tap();
  await merchant.locator('[name=price]').waitFor();
  await check(merchant, 'Subscription-enabled dashboard opens product editor directly');
  await tap(merchant, 'إلغاء');
  await merchant.locator('[data-key=home]').tap();
  await merchant.locator('[data-stat=products]').tap();
  assert.equal(await merchant.locator('.cat-fields select').first().inputValue(), 'product');
  await merchant.locator('[data-key=catalog]').tap();
  await tap(merchant, 'إضافة منتج');
  await merchant.fill('[name=ar]', 'باقة ورد');
  await merchant.fill('[name=en]', 'Roses');
  await merchant.fill('[name=price]', '١٢٫٥٠');
  const pixels = await merchant.screenshot();
  const pick16 = { name: 'product.png', mimeType: 'image/png', buffer: pixels };
  await merchant.locator('[data-photo=camera]').setInputFiles(pick16);
  await merchant.locator('img[src^="data:image/jpeg"]').waitFor();
  await merchant.getByText('إزالة الصورة', { exact: true }).click();
  await merchant.locator('[data-photo=gallery]').setInputFiles(pick16);
  await merchant.locator('img[src^="data:image/jpeg"]').waitFor();
  await check(merchant, '320 touch product editor and Arabic price');
  await tap(merchant, 'أرسل للموافقة');
  const product = merchant.locator('article[data-kind=product]');
  await product.getByText('بانتظار الموافقة').waitFor();
  await check(merchant, 'merchant sees pending product');
  const visitor = await page(360);
  await visitor.goto(origin + '/?mall=' + mallId + '&zone=' + slug + '#v-catalog/' + storeId);
  await visitor.getByText('لا توجد نتائج متاحة حاليًا.').waitFor();
  await check(visitor, 'unapproved product hidden from visitor');
  await a.locator('[data-key=catalog]').tap();
  await a.locator('article').getByText('باقة ورد').waitFor();
  assert.ok(await a.getByRole('button', { name: 'رفض', exact: true }).isDisabled());
  await a.locator('article input:not([type=checkbox])').fill('راجع الاسم');
  await check(a, '390 mobile review with mandatory reason');
  await tap(a, 'رفض');
  await a.getByText('لا توجد عناصر بهذه الحالة.').waitFor();
  await tap(merchant, 'تحديث القائمة');
  await product.getByText('راجع الاسم', { exact: true }).first().waitFor();
  await tap(merchant, 'تصحيح وإعادة إرسال');
  await merchant.fill('[name=ar]', 'ورد أحمر');
  await tap(merchant, 'أرسل للموافقة');
  await product.getByText('بانتظار الموافقة').waitFor();
  await tap(a, 'تحديث القائمة');
  await a.locator('article').getByText('ورد أحمر').waitFor();
  await tap(a, 'موافقة');
  await a.getByText('لا توجد عناصر بهذه الحالة.').waitFor();
  await visitor.reload();
  await visitor.getByText('12.50 ₪').waitFor();
  const picture = visitor.locator('article img');
  assert.match(await picture.getAttribute('src'), /^\/v1\/media\//);
  await picture.scrollIntoViewIfNeeded();
  await visitor.waitForFunction(() => document.querySelector('article img')?.naturalWidth > 0);
  await check(visitor, 'approved price persisted after reload');
  await visitor.route('**/catalog?**', (r) => r.abort());
  await visitor.evaluate(() => window.dispatchEvent(new Event('focus')));
  await visitor.getByRole('alert').waitFor();
  assert.ok(await visitor.getByText('12.50 ₪').isVisible());
  await visitor.unroute('**/catalog?**');
  await visitor.getByRole('button', { name: 'إعادة المحاولة' }).tap();
  await visitor.getByRole('alert').waitFor({ state: 'detached' });
  await check(visitor, 'a dropped connection keeps the products on screen');
  await tap(merchant, 'تحديث القائمة');
  await product.getByText('معتمد').waitFor();
  await tap(merchant, 'إنشاء عرض');
  await merchant.fill('[name=ar]', 'عرض الورد');
  await merchant.fill('[name=en]', 'Rose deal');
  await merchant.selectOption('[name=product]', { index: 1 });
  assert.equal(await merchant.inputValue('[name=before]'), '12.50');
  await merchant.fill('[name=value]', '20');
  await check(merchant, 'linked discount editor uses the approved price');
  await tap(merchant, 'أرسل للموافقة');
  await merchant.locator('article[data-kind=offer]').getByText('بانتظار الموافقة').waitFor();
  await tap(a, 'تحديث القائمة');
  await a.getByText('10.00 ₪').waitFor();
  await tap(a, 'موافقة');
  await a.getByText('لا توجد عناصر بهذه الحالة.').waitFor();
  const refocus = async () => visitor.evaluate(() => window.dispatchEvent(new Event('focus')));
  await refocus();
  await visitor.getByText('10.00 ₪').waitFor();
  await check(visitor, '20 percent discount and regular price on mobile');
  await merchant.locator('[data-key=home]').tap();
  await merchant.locator('[data-stat=offers]').waitFor();
  assert.equal(await merchant.locator('[data-stat=offers] b').innerText(), '1');
  await merchant.locator('[data-key=catalog]').tap();
  await visitor.locator('nav a[href="#v-home"]').tap();
  const featured = visitor.locator('.live-deals [data-item]');
  await featured.getByText('10.00 ₪').waitFor();
  await check(visitor, 'Live home shows approved offer from this mall');
  const featuredId = await featured.getAttribute('data-item');
  await featured.locator('a[href^="#v-offer/"]').tap();
  // The home card has a claim link too. Wait for the destination's share action.
  const detail = visitor.locator(`.cat-panel[data-item="${featuredId}"]:has([data-share])`);
  await detail.locator('.cp-claim').waitFor();
  assert.equal(await visitor.locator('.cat-panel').count(), 1);
  await visitor.reload();
  await visitor.locator('.cat-panel').getByText('10.00 ₪').waitFor();
  await check(visitor, 'Shared offer reopens with the server price');
  await visitor.evaluate(() => {
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });
  await visitor.locator('[data-share]').tap();
  const sharedLink = new URL(await visitor.locator('input[readonly]').inputValue());
  assert.equal(sharedLink.search, '?mall=' + mallId);
  assert.equal(sharedLink.hash, new URL(visitor.url()).hash);
  await visitor.locator('a[href="#v-store/' + storeId + '"]').tap();
  await visitor.locator('.cp-claim').waitFor();
  await check(visitor, 'Share fallback omits QR context and storefront opens on touch');
  await visitor.locator('.catalog input[type=search]').fill('missing-test-123');
  await visitor.locator('.catalog form button').tap();
  await visitor.locator('.catalog a[href="#v-stores"]').waitFor();
  await tap(visitor,'مسح الفلاتر');
  await visitor.locator('.cp-claim').waitFor();
  await visitor.goto(origin + '/?mall=' + mallId + '#v-catalog/' + storeId);
  await visitor.locator('.cp-claim').waitFor();
  // P9: separate touch devices, two staff identities, one actual QR captured from the wallet.
  for (const i of [8, 9]) {
    const account9 = await provision(owner, {
      kind: 'account',
      name: 'Cashier ' + i,
      phone: phone(i),
      password: pw,
    });
    await provision(owner, { kind: 'membership', accountId: account9, role: 'cashier', mallId, storeId });
  }
  const wallet9 = await page(320);
  await wallet9.goto(origin + '/?mall=' + mallId + '&zone=floor-0-gate-a#v-catalog');
  await wallet9.locator('.cp-claim').tap();
  await wallet9.locator('.cp-confirm').waitFor();
  await check(wallet9, '320 coupon terms and exact price before issue');
  await wallet9.locator('.cp-confirm').tap();
  await wallet9.locator('.cp-code').waitFor();
  const getCode = async () => (await wallet9.locator('.cp-code').innerText()).replaceAll(' ', '');
  const cancelled = await getCode();
  await wallet9.locator('[href^="#v-cancel/"]').tap();
  await wallet9.locator('.cp-confirm').tap();
  await wallet9.locator('[data-state=cancelled]').waitFor();
  await check(wallet9, '320 cancel releases the visitor quota');
  await wallet9.locator('nav a[href="#v-catalog"]').tap();
  await wallet9.locator('.cp-claim').tap();
  await wallet9.locator('.cp-confirm').tap();
  await wallet9.locator('.cp-code').waitFor();
  const liveCode = await getCode();
  assert.notEqual(cancelled, liveCode);
  await wallet9.reload();
  await wallet9.locator('.cp-code').waitFor();
  assert.equal(await getCode(), liveCode);
  const qr = await wallet9.locator('.cp-qr').screenshot();
  await check(wallet9, '320 private wallet restores the same scannable code after reload');
  // At the till without a network.
  await wallet9.route('**/coupons', (r) => r.abort());
  await wallet9.evaluate(() => window.dispatchEvent(new Event('focus')));
  await wallet9.locator('.cp-shell [role=alert]').waitFor();
  assert.equal(await getCode(), liveCode);
  assert.equal(await wallet9.locator('.cp-qr').count(), 1);
  await wallet9.unroute('**/coupons');
  await wallet9.evaluate(() => window.dispatchEvent(new Event('online')));
  await wallet9.locator('.cp-shell [role=alert]').waitFor({ state: 'detached' });
  await check(wallet9, '320 the code stays readable at the till without a network');
  const till = await page(320),
    tillB = await page(390);
  await Promise.all(
    [till, tillB].map(async (screen, i) => {
      await screen.goto(origin);
      // Use separate OTP logins for the registers on the shared test IP.
      await screen.getByText('الدخول برمز').tap();
      await screen.fill('#lp', phone(i + 8));
      await submit(screen);
      await screen.locator('#lc').waitFor();
      await screen.fill('#lc', sms.get(phone(i + 8)));
      await submit(screen);
      await screen.locator('#cp-input').waitFor();
    }),
  );
  current = till;
  await till.locator('#cp-input').fill(cancelled);
  await till.locator('.cp-check').tap();
  await till.locator('[data-result=cancelled]').waitFor();
  assert.equal(await till.locator('.cp-redeem').count(), 0);
  await check(till, '320 cancelled code has no redemption control');
  await till.locator('.cp-reset').tap();
  await till
    .locator('input[type=file]')
    .setInputFiles({ name: 'wallet.png', mimeType: 'image/png', buffer: qr });
  await till.locator('.cp-redeem').waitFor();
  assert.equal(await till.locator('.cp-code').innerText(), liveCode);
  await check(till, '320 real QR pixels decoded locally with price before redemption');
  current = tillB;
  await tillB.locator('#cp-input').fill(liveCode.toLowerCase());
  await tillB.locator('.cp-check').tap();
  await tillB.locator('.cp-redeem').waitFor();
  await check(tillB, '390 manual verification of the same coupon does not consume it');
  const countRedeemed = async () =>
    (
      await owner.query('select count(*)::int n from coupon where store_id=$1 and redeemed_at is not null', [
        storeId,
      ])
    ).rows[0].n;
  assert.equal(await countRedeemed(), 0);
  const outcomes = await Promise.all(
    [till, tillB].map(async (screen) => {
      await screen.locator('.cp-redeem').tap();
      const done = screen.locator('[data-result=valid],[data-result=used]');
      await done.waitFor();
      return done.getAttribute('data-result');
    }),
  );
  assert.deepEqual(outcomes.sort(), ['used', 'valid']);
  assert.equal(await countRedeemed(), 1);
  await check(till, '320 parallel cashier response');
  await check(tillB, '390 exactly one redemption and one rejection');
  current = wallet9;
  await wallet9.evaluate(() => window.dispatchEvent(new Event('focus')));
  await wallet9.locator('[data-state=used]').waitFor();
  assert.equal(await wallet9.locator('.cp-qr,.cp-code').count(), 0);
  await check(wallet9, '320 used coupon QR removed on resume');
  // Feed another wallet QR to the actual scanner via a synthetic video stream.
  const retryWallet = await page(375);
  await retryWallet.goto(origin + '/?mall=' + mallId + '&zone=floor-0-gate-a#v-catalog');
  await retryWallet.locator('.cp-claim').tap();
  await retryWallet.locator('.cp-confirm').tap();
  const videoQR = await retryWallet.locator('.cp-qr').screenshot();
  current = till;
  await till.locator('.cp-reset').tap();
  await till.evaluate(
    async (data) => {
      const image = new Image();
      image.src = data;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d');
      const stream = canvas.captureStream(10);
      const paint = setInterval(() => {
        if (stream.active) ctx.drawImage(image, 0, 0);
        else clearInterval(paint);
      }, 75);
      window.registerStream = stream;
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        value: async () => stream,
        configurable: true,
      });
    },
    'data:image/png;base64,' + videoQR.toString('base64'),
  );
  await till.locator('.cp-scan').tap();
  await till.locator('.cp-redeem').waitFor();
  await till.waitForFunction(() => !window.registerStream.active);
  assert.equal(await countRedeemed(), 1);
  await check(till, '320 QR video check releases camera before confirmation');
  const keys = [];
  await till.route('**/v1/commands/shop/redeem', async (route) => {
    keys.push(route.request().headers()['idempotency-key']);
    if (keys.length === 2) return route.fulfill({ status: 429, json: { ok: false, code: 'limit' } });
    if (keys.length === 1) {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      await route.abort('failed');
    } else await route.continue();
  });
  await till.locator('.cp-redeem').tap();
  await till.getByText('تحقّق من نتيجة الصرف').waitFor();
  assert.equal(await countRedeemed(), 2);
  // A refusal to answer is not an answer. The cashier must still be asked to reconcile.
  await till.locator('.cp-redeem').tap();
  await till.waitForTimeout(500);
  await till.getByText('تحقّق من نتيجة الصرف').waitFor();
  assert.equal(await till.locator('.cp-reset').count(), 0);
  await till.locator('.cp-redeem').tap();
  await till.getByText('تم تأكيد الصرف السابق').waitFor();
  assert.equal(keys.length, 3);
  assert.ok(keys[0] && new Set(keys).size === 1);
  assert.equal(await countRedeemed(), 2);
  await check(till, '320 lost response recovery with the original key, no duplicate redemption');
  // The phone restarted in the middle of a sale. The code itself tells whose sale it was.
  const sold = (await retryWallet.locator('.cp-code').count())
    ? (await retryWallet.locator('.cp-code').innerText()).replaceAll(' ', '')
    : liveCode;
  await till.unroute('**/v1/commands/shop/redeem');
  await till.reload();
  await till.locator('#cp-input').fill(sold);
  await till.locator('.cp-check').tap();
  await till.locator('[data-result=used]').waitFor();
  await till.locator('.cp-used').waitFor();
  await check(till, '320 after a restart the register says when and by whom it was used');
  await retryWallet.context().close();
  await Promise.all([till, tillB, wallet9].map((p) => p.context().close()));

  current = merchant;
  await product.locator('[name=units]').fill('7');
  await tap(merchant, 'حفظ الكمية');
  await product.getByText('القطع · 7').waitFor();
  await check(merchant, 'physical inventory recorded in PostgreSQL');
  await tap(merchant, 'تسجيل النفاد');
  await product.getByText('نفد المخزون', { exact: true }).waitFor();
  await refocus();
  await visitor.getByText('لا توجد نتائج متاحة حاليًا.').waitFor();
  await check(visitor, 'stock change hides product and offer');
  await tap(merchant, 'إعادة للمخزون');
  await product.getByText('متوفر', { exact: true }).waitFor();
  await refocus();
  await visitor.getByText('10.00 ₪').waitFor();
  await tap(visitor, 'EN');
  await visitor.getByText('Rose deal').waitFor();
  await check(visitor, 'English catalog and store link');
  // Move the database boundary close, then leave the rendered page untouched.
  const expiresAt = Date.now() + 2800;
  await owner.query(
    "update catalog_item set approved=approved||jsonb_build_object('end',$2::bigint),candidate=candidate||jsonb_build_object('end',$2::bigint) where store_id=$1 and kind='offer'",
    [storeId, expiresAt],
  );
  // A conservative timer may remove a card while the next page is still in transit.
  // Verify the first committed post-expiry response and its rendered prices.
  const expiredPage = visitor.waitForResponse(async (r) => {
    if (!r.url().includes('/catalog?') || !r.ok()) return false;
    const data = await r.json().catch(() => null);
    return data?.data?.asOf >= expiresAt;
  });
  const refreshed = visitor.waitForResponse((r) => r.url().includes('/catalog?'));
  await refocus();
  await refreshed;
  await visitor.getByText('Rose deal').waitFor();
  const liveItems = (await (await expiredPage).json()).data.items;
  assert.ok(liveItems.some((i) => i.data.name.en === 'Roses'));
  assert.ok(!liveItems.some((i) => i.id === featuredId));
  await visitor.getByText('Rose deal').waitFor({ state: 'detached' });
  await visitor.getByText('Roses', { exact: true }).waitFor();
  assert.equal(await visitor.getByText('10.00 ₪').count(), 0);
  await check(visitor, 'open page removes expired offer automatically');
  await visitor.getByRole('link', { name: 'Store location' }).first().tap();
  await visitor.locator('.geo-stage').waitFor();
  assert.ok(visitor.url().endsWith('#v-map/' + storeId));
  await check(visitor, 'catalog links to mapped store');

  current = a;
  await a.locator('[data-key=billing]').tap();
  await a.selectOption('[name=billingStore]', storeId);
  await tap(a, 'إيقاف مؤقت');
  await a.fill('.bill-term [name=reason]', 'مراجعة');
  await tap(a, 'تأكيد إيقاف مؤقت');
  await exact(a, 'موقوف').waitFor();
  await visitor.goto(origin + '/?mall=' + mallId + '#v-catalog/' + storeId);
  await visitor.getByText(/Nothing available|لا توجد نتائج/).waitFor();
  await check(visitor, 'suspension removes paid cards');
  current = visitor;
  await visitor.locator('.catalog a[href="#v-stores"]').tap();
  const freeResult = visitor.waitForResponse(
    (r) => r.url().includes('/directory?') && r.url().includes('Flowers') && r.ok(),
  );
  await visitor.locator('.geo-filters input').fill('Flowers');
  const found = (await (await freeResult).json()).data.directory;
  assert.equal(found.find((row) => row.id === storeId)?.hasCatalog, false);
  const freeListing = visitor
    .locator('.geo-list article')
    .filter({ has: visitor.locator('a[href="#v-map/' + storeId + '"]') });
  await freeListing.waitFor();
  assert.match(await freeListing.innerText(), /Flowers|متجر الورد/);
  assert.equal(await freeListing.locator('a[href^="#v-catalog"]').count(), 0);
  await check(visitor, 'free listing keeps store name and location');
  await tap(a, 'استئناف');
  await tap(a, 'تأكيد استئناف');
  await exact(a, 'فعّال').waitFor();
  await visitor.reload();
  await visitor.locator('.geo-filters input').fill('Flowers');
  await freeListing.locator('a[href^="#v-catalog"]').tap();
  await visitor.getByText('12.50 ₪').waitFor();
  await check(visitor, 'resuming restores the previously approved catalog');
  current = s;
  await s.setViewportSize({ width: 375, height: 812 });
  await s.locator('[data-key=ai]').click();
  await s.locator('[name=agentMall] option[value="' + mallId + '"]').waitFor({ state: 'attached' });
  await s.selectOption('[name=agentMall]', mallId);
  await s.fill('[name=allocation]', '0.25');
  await s.getByRole('button', { name: 'حفظ الإعدادات' }).click();
  await s.getByText('تم حفظ إعدادات المساعد.').waitFor();
  await s.getByText(/مخصص المول الشهري.*0.25/).waitFor();
  await check(s, '375 platform allocates a monthly model budget');
  current = a;
  await a.locator('[data-key=ai]').tap();
  await a.check('[name=enabled]');
  await a.fill('[name=monthly]', '1');
  await a.fill('[name=daily]', '0.10');
  await a.fill('[name=perSession]', '0.01');
  await a.locator('input[type=time]').first().fill('00:00');
  await a.locator('input[type=time]').last().fill('00:00');
  for (const day of await a.locator('[name=day]').all()) await day.check();
  await tap(a, 'حفظ الإعدادات');
  await a.getByText('تم حفظ إعدادات المساعد.').waitFor();
  await a.locator('[name=daily]').waitFor();
  await check(a, '390 admin configures opening hours, daily and session limits');
  const manual = await page(360);
  await manual.goto(origin + '/?mall=' + mallId + '#v-agent');
  await manual.getByText('ابدأ الزيارة', { exact: true }).tap();
  await manual.locator('.agent-live input.inp').fill('وين أقرب ورد؟');
  await manual.locator('.agent-live form button').tap();
  await manual.locator('.agent-live a[href="#v-map?return=agent"]').tap();
  const from = manual.locator('select[name=origin]');
  await from.waitFor({ timeout: 18000 });
  await from.selectOption({ index: 1 });
  await manual.waitForURL('**#v-agent', { timeout: 18000 });
  await manual.getByText('12.50 ILS').first().waitFor({ timeout: 18000 });
  await manual.reload();
  await manual.getByText('12.50 ILS').first().waitFor();
  await check(manual, 'P16.4.4 360 manual location resolves the nearest request, including after reload');
  await manual.context().close();
  const ai = await page(320);
  await ai.goto(origin + '/?mall=' + mallId + '&zone=' + slug + '#v-agent');
  const field = ai.locator('.agent-live input.inp');
  await field.waitFor();
  await check(ai, '320 guest opens agent directly from QR');
  const ask6 = async (text) => {
    await field.fill(text);
    await ai.locator('.agent-live form button').tap();
  };
  await ai.locator('nav a[href="#v-home"]').tap();
  let homeSends = 0;
  ai.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/agent')) homeSends++;
  });
  await ai.fill('#hq', 'شو في عروض على لابتوب؟');
  await ai.locator('.hero form button').tap();
  await ai.locator('.ag-result').waitFor();
  assert.equal(homeSends, 1);
  assert.ok(ai.url().endsWith('#v-agent'));
  await ai.locator('.ag-result a[href="#v-stores"]').waitFor();
  assert.equal(await ai.locator('.ag-result article').count(), 0);
  await check(ai, 'no irrelevant replacements and a neutral directory action');
  await ask6('بدي ورد');
  await ai.getByText('12.50 ILS').waitFor();
  assert.equal(modelCalls, 0);
  await check(ai, '320 eligible product read from PostgreSQL without consent to remote inference');
  const panel = ai.locator('.ag-memory');
  const openMemory = async () => {
    const details = panel.locator(':scope > details');
    if (!(await details.evaluate((d) => d.open))) await details.locator(':scope > summary').tap();
  };
  const memoryButton = async (name) => panel.getByRole('button', { name, exact: true }).first().tap();
  await ask6('بأقل من ١٠');
  await ai.locator('.ag-result a[href="#v-stores"]').waitFor();
  await ai.locator('.ag-current').getByText(/9.99/).waitFor();
  await ask6('لا، قصدي ٢٠');
  await ai.getByText('12.50 ILS').waitFor();
  await ai.locator('.ag-current').getByText(/20.00/).waitFor();
  await check(ai, '320 Arabic correction restores stock-qualified roses');
  await openMemory();
  await memoryButton('حفظ التفضيلات');
  await panel.getByText('حفظ هذه التفضيلات؟').waitFor();
  await check(ai, '320 visitor sees exact filters before saving');
  await memoryButton('تأكيد');
  await openMemory();
  await panel.getByText('تفضيلاتي').waitFor();
  await memoryButton('تثبيت');
  await panel.getByText('إلغاء التثبيت').waitFor();
  await ai.reload();
  await ai.locator('.ag-current').getByText(/20.00/).waitFor();
  await ai.getByText('12.50 ILS').waitFor();
  await ai.getByRole('button', { name: 'محادثة جديدة', exact: true }).tap();
  await ai.locator('.ag-welcome').waitFor();
  await ask6('بدي ورد');
  await ai.getByText('12.50 ILS').waitFor();
  assert.doesNotMatch(await ai.locator('.ag-current').innerText(), /20.00/);
  await openMemory();
  await memoryButton('طبّق على البحث');
  await ai.locator('.ag-current').getByText(/20.00/).waitFor();
  await check(ai, '320 pinned history survives reload, preferences need explicit reuse');
  await memoryButton('انسَ السياق');
  await memoryButton('تأكيد');
  await ai.locator('.ag-welcome').waitFor();
  await openMemory();
  await memoryButton('متابعة');
  await ai.locator('.ag-current').getByText(/20.00/).waitFor();
  await memoryButton('مسح التفضيلات');
  await memoryButton('تأكيد');
  await openMemory();
  await panel.getByText(/ما في تفضيلات/).waitFor();
  await check(ai, '320 forget and resume isolated threads, revoke preference consent');
  await panel.locator(':scope > details > summary').tap();
  await ai.check('.agent-live input[type=checkbox]');
  await ask6('بدي هدية راقية');
  await ai.getByText('12.50 ILS').waitFor();
  await ai.getByText('ورد أحمر', { exact: true }).waitFor();
  assert.equal(modelCalls, 1);
  await check(ai, 'consented model tool streamed to mobile with verified pricing');
  const peek = async () => {
    await ai.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  };
  await ai.route('**/memory?*', (r) => r.abort());
  await peek();
  await ai.locator('.agent-live [role=alert]').waitFor();
  await ai.getByText('12.50 ILS').waitFor({ timeout: 1000 });
  await ai.unroute('**/memory?*');
  await peek();
  await ai.locator('.agent-live [role=alert]').waitFor({ state: 'detached' });
  assert.equal(modelCalls, 1);
  await check(ai, 'an answer survives a dropped connection and is not paid again');
  modelDelay = 900;
  await ask6('بدي هدية فخمة');
  await ai.locator('.agent-live p[role=status]').waitFor();
  await ai.waitForTimeout(200);
  await peek();
  await ai.getByText('12.50 ILS').waitFor();
  assert.equal(await ai.locator('.agent-live [role=alert]').count(), 0);
  modelDelay = 0;
  assert.equal(modelCalls, 2);
  await check(ai, 'leaving the page for a moment does not lose the question');
  // The answer is paid for and lost on the way. The question stays on screen, and asking again costs nothing.
  await ai.route(
    '**/agent',
    async (r) => {
      await r.fetch();
      await r.abort();
    },
    { times: 1 },
  );
  await ask6('بدي هدية مميزة');
  await ai.locator('.agent-live [role=alert]').waitFor();
  await ai.getByText('بدي هدية مميزة').waitFor();
  await tap(ai, 'إعادة المحاولة');
  await ai.getByText('12.50 ILS').waitFor();
  assert.equal(modelCalls, 3);
  await ask6('وين المصعد؟');
  await ai.locator('.ag-result a[href*="place="]').first().waitFor();
  await ask6('خليها ٢٠ شيكل');
  await ai.getByText('12.50 ILS').waitFor();
  await ai.locator('.ag-current').getByText(/20.00/).waitFor();
  await check(ai, 'a lost answer is retried without paying twice, and a side question keeps the task');
  await ai.locator('.ag-result a[href^="#v-map"]').tap();
  // The wrapper mounts before the lazy Three.js module. Wait for a drawn map
  // before testing the return tap, as on the other WebGL screens.
  await ai.locator('.geo-stage canvas[data-rendered=model], .geo-stage[data-mode=plan] svg[role=img]').first().waitFor({ timeout: 18000 });
  assert.ok(ai.url().includes(storeId));
  await check(ai, 'agent route uses a valid mapped store');
  await ai.locator('a[href="#v-agent"]').tap();
  await tap(ai, 'EN');
  await ask6('Roses');
  await ai.getByText('12.50 ILS').waitFor();
  await ai.locator('.ag-current').getByText('Roses', { exact: true }).waitFor();
  await check(ai, 'English assistant with touch controls at 320');
  await ai.setViewportSize({ width: 390, height: 844 });
  await ask6('under 10');
  await ai.locator('.ag-current').getByText(/9.99/).waitFor();
  await ask6('actually 25');
  await ai.getByText('12.50 ILS').waitFor();
  await openMemory();
  await panel.getByText('Search history', { exact: true }).tap();
  await panel.getByRole('button', { name: 'Restore search' }).last().tap();
  await ai.locator('.ag-current').getByText(/9.99/).waitFor();
  await ai.locator('.ag-result a[href="#v-stores"]').waitFor();
  await check(ai, '390 restore an earlier search and recheck its price limit');
  await memoryButton('Delete');
  await memoryButton('Confirm');
  await ai.locator('.ag-welcome').waitFor();
  await ai.reload();
  await ai.locator('.ag-welcome').waitFor();
  await openMemory();
  assert.equal(await panel.locator('.ag-past').count(), 0);
  await check(ai, '390 deletion survives reload, empty thread list');
  await tap(ai, 'EN');
  await ai.getByText('How can I help?', { exact: true }).waitFor();
  await ai.setViewportSize({ width: 320, height: 800 });
  await a.locator('[data-key=ai]').tap();
  await tap(a, 'تحديث الاستهلاك');
  await a.getByText('fixture-model', { exact: true }).waitFor();
  await check(a, 'staff sees settled usage and token counts');
  await a.fill('[name=perSession]', '0');
  await tap(a, 'حفظ الإعدادات');
  await a.getByText('تم حفظ إعدادات المساعد.').waitFor();
  await ai.check('.agent-live input[type=checkbox]');
  await ask6('Roses under 20');
  await ai.getByText('12.50 ILS').first().waitFor();
  assert.equal(modelCalls, 3);
  await check(ai, 'P16.4 specific product stays local with consent and zero budget');
  await ask6('something warm');
  await ai.locator('.ag-result a[href="#v-stores"]').waitFor();
  await ai.getByText(/The budget cannot/).waitFor();
  assert.equal(modelCalls, 3);
  await check(ai, 'zero cap skips both provider endpoints and keeps directory available');
  current = ai;
  ai.setDefaultTimeout(16000);
  await ai.goto(origin + '/?mall=' + mallId + '&zone=floor-0-gate-a#v-agent');
  await ai.locator('.agent-live input.inp').waitFor();
  await ask6('رتبلي زيارة ورد وبيتزا بميزانية ٤٠ شيكل');
  await ai.getByText('خطة زيارة مقترحة').waitFor();
  await ai.getByText(/لم تتوفر ضمن الشروط/).waitFor();
  await check(ai, '320 assistant flags missing stops and estimates only eligible products');
  await ai.locator('.ag-result .journey-add').tap();
  const confirm8 = async () => {
    await ai.locator('.visit-confirm').tap();
    await ai.locator('.journey h1').filter({ hasText: 'زيارتي النشطة' }).waitFor();
  };
  await ai.locator('.visit-confirm').waitFor();
  assert.match(await ai.locator('.visit-total').innerText(), /40.00/);
  await check(ai, '320 review exact price and budget before starting');
  // The confirmation is saved and its answer is lost. The reviewed plan stays, and confirming again is safe.
  await ai.route(
    '**/journey',
    async (r) => {
      if (r.request().method() !== 'POST') return r.abort();
      await r.fetch();
      await r.abort();
    },
    { times: 2 },
  );
  await ai.locator('.visit-confirm').tap();
  await ai.locator('.journey [role=alert]').waitFor();
  await ai.evaluate(() => window.dispatchEvent(new Event('online')));
  await ai.locator('.journey h1').filter({ hasText: 'زيارتي النشطة' }).waitFor();
  assert.equal((await owner.query('select 1 from journey')).rowCount, 1);
  await check(ai, '320 a lost confirmation is recovered without a second plan');
  await ai.reload();
  await ai.locator('.visit-route').waitFor();
  const suspended8 = await owner.query(
    "update catalog_grant set state='suspended' where store_id=$1 and state='active' returning id",
    [storeId],
  );
  assert.equal(suspended8.rowCount, 1);
  await ai.evaluate(() => window.dispatchEvent(new Event('focus')));
  await ai.getByText('محطة غير متاحة', { exact: false }).first().waitFor();
  assert.equal(await ai.locator('.visit-route,.visit-arrive').count(), 0);
  assert.doesNotMatch(await ai.locator('.journey').innerText(), /12\.50/);
  await check(ai, '320 subscription suspension hides the quote and stops navigation on return');
  await owner.query("update catalog_grant set state='active' where id=$1", [suspended8.rows[0].id]);
  await ai.evaluate(() => window.dispatchEvent(new Event('focus')));
  await ai.locator('.visit-route').waitFor();
  await ai.locator('nav a[href="#v-stores"]').tap();
  await ai.locator('.geo-filters input').fill('بيتزا');
  await ai.locator('.geo-list article').filter({ hasText: 'بيتزا' }).locator('.journey-add').tap();
  await confirm8();
  assert.equal(await ai.locator('.visit-stop').count(), 2);
  await tap(ai, 'قدّم المحطة');
  await ai.locator('.visit-stop').first().filter({ hasText: 'بيتزا' }).waitFor();
  await check(ai, '320 merge a neutral directory stop, reorder and preserve the original visit');
  await ai.locator('.visit-route').tap();
  await ai.locator('canvas[data-route]').waitFor();
  await ai.locator('.geo-leg').filter({ hasText: 'المصعد' }).waitFor();
  await check(ai, '320 automatic 3D route from a verified QR to the first stop');
  // Walking through a mall means losing the network. The route must stay on screen.
  await ai.route('**/v1/**', (r) => r.abort());
  await ai.evaluate(() => window.dispatchEvent(new Event('focus')));
  await ai.waitForTimeout(700);
  assert.equal(await ai.locator('canvas[data-route]').count(), 1);
  await ai.unroute('**/v1/**');
  // Someone in the mall office edits another store meanwhile.
  await owner.query('update map_version set revision=revision+1 where mall_id=$1', [mallId]);
  await ai.evaluate(() => window.dispatchEvent(new Event('focus')));
  await ai.waitForTimeout(900);
  assert.equal(await ai.locator('canvas[data-route]').count(), 1);
  await check(ai, '320 the 3D route survives a lost connection and an edit elsewhere on the map');
  await tap(ai, 'التالي');
  await tap(ai, '2D');
  await ai.locator('polyline').waitFor();
  await check(ai, '320 switch to the flat route without losing the active leg');
  const staleMap = ai.url();
  await ai.locator('.visit-arrive').tap();
  await ai.locator('.visit-undo').tap();
  await ai.locator('.visit-route').waitFor();
  await ai.locator('.visit-stop').first().locator('.visit-arrive').tap();
  await ai.locator('.visit-stop .visit-money input').fill('١١٫٧٥');
  await tap(ai, 'تأكيد المصروف');
  await ai.locator('.visit-total').getByText(/28.25/).waitFor();
  await check(ai, '320 explicit arrival and Arabic expense update the remaining budget');
  await ai.goto(staleMap);
  await ai.getByText(/تغيّرت المحطة/).waitFor();
  assert.equal(await ai.locator('.visit-arrive').count(), 0);
  await ai.locator('.visit-link').tap();
  await ai.setViewportSize({ width: 390, height: 844 });
  await ai.locator('.visit-route').tap();
  await ai.locator('canvas[data-route]').waitFor();
  await check(ai, '390 route from explicit arrival to the second stop, stale route cannot re-arrive');
  await ai.locator('.visit-link').tap();
  await tap(ai, 'تخطّي');
  await ai.getByText('تم التخطي', { exact: true }).waitFor();
  await ai.locator('header button').tap();
  await check(ai, '390 English progress and skipped stop');
  await tap(ai, 'Finish plan');
  await tap(ai, 'Confirm finish');
  await ai.getByText('Where would you like to go?').waitFor();
  await ai.reload();
  await ai.getByText('شو حاب تزور اليوم؟').waitFor();
  await check(ai, '390 finish survives reload');
  await ai.locator('nav a[href="#v-catalog"]').tap();
  await ai.locator('.cat-panel .journey-add').first().tap();
  await ai.locator('.visit-confirm').waitFor();
  await tap(ai, 'إلغاء');
  await ai.getByText('شو حاب تزور اليوم؟').waitFor();
  await check(ai, '390 catalog proposal cancellation leaves no active plan');
  await ai.context().close();
  // P10: independent platform, merchant, mall and guest sessions on mobile.
  const discount = {
    name: { ar: 'خصم الزعفران', en: 'Saffron special' },
    start: Date.now() - 30000,
    end: Date.now() + 600000,
    priceMinor: 600,
    beforeMinor: 1000,
    type: 'price',
    value: 600,
    qty: 10,
    perVisitor: 1,
    terms: 'one',
  };
  const {
    rows: [promoItem],
  } = await owner.query(
    `insert into catalog_item(mall_id,store_id,kind,state,candidate,approved)
    values($1,$2,'offer','approved',$3,$3) returning id`,
    [mallId, storeId, discount],
  );
  current = s;
  await s.setViewportSize({ width: 375, height: 812 });
  await s.locator('[data-key=campaigns]').tap();
  await s.selectOption('[name=campaignMall]', mallId);
  await tap(s, 'السماح بالتمويل');
  await exact(s, 'تعطيل التمويل').waitFor();
  await check(s, 'P10 375 platform allows sponsorship only for selected mall');
  current = merchant;
  await merchant.locator('[data-key=campaigns]').tap();
  await tap(merchant, 'طلب حملة');
  await merchant.selectOption('[name=promotionOffer]', promoItem.id);
  await merchant.fill('.promotions [name=note]', 'تجربة الحملة');
  assert.ok(
    await merchant
      .locator('.staff-dock button')
      .evaluateAll((nodes) => nodes.every((n) => n.offsetWidth >= 44 && n.offsetHeight >= 44)),
  );
  await check(merchant, 'P10 320 merchant edits dates and selected approved offer');
  await tap(merchant, 'إرسال الطلب');
  await exact(merchant, 'بانتظار الموافقة').waitFor();
  await check(merchant, 'P10 320 merchant sees pending request');
  current = a;
  await a.locator('[data-key=campaigns]').tap();
  await tap(a, 'الموافقة');
  await exact(a, 'خانة المول متوقفة').waitFor();
  await tap(a, 'تشغيل الخانة');
  await exact(a, 'مؤهلة للظهور').waitFor();
  await tap(a, 'الدور');
  await exact(a, '1 · مؤهلة للظهور').waitFor();
  await check(a, 'P10 390 approval separate from slot activation, rotation order');
  const guest10 = await page(320);
  current = guest10;
  await guest10.goto(origin + '/?mall=' + mallId + '&zone=floor-0-gate-a#v-agent');
  await guest10.locator('.agent-live input.inp').fill('عروض زعفران');
  await guest10.locator('.agent-live form button').tap();
  const sponsored = guest10.locator('.ag-result .ag-sponsored');
  await sponsored.waitFor();
  assert.equal(await sponsored.count(), 1);
  await check(guest10, 'P10 320 exactly one Arabic sponsored badge');
  await tap(guest10, 'EN');
  await exact(guest10, 'Sponsored').waitFor();
  await check(guest10, 'P10 English disclosure and layout');
  current = a;
  await tap(a, 'تحديث');
  await a.getByText(/إجمالي الظهور 1/).waitFor();
  await tap(a, 'الكل');
  await tap(a, 'إيقاف مؤقت');
  await exact(a, 'متوقفة مؤقتاً').waitFor();
  await check(a, 'P10 refresh counted once, paused campaign');
  current = guest10;
  await guest10.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await sponsored.waitFor({ state: 'detached', timeout: 20000 });
  await guest10.getByText('Saffron special').waitFor();
  await check(guest10, 'P10 paused label removed, organic offer remains');
  await guest10.context().close();
  current = a;
  await tap(a, 'استئناف');
  await exact(a, 'مؤهلة للظهور').waitFor();
  await exact(a, 'سجل العمليات').tap();
  await a.locator('.promo-history').getByText('استئناف الحملة').waitFor();
  await check(a, 'P10 390 recent operations after resume');
  await exact(a, 'ظهور المحلات في التوصيات').tap();
  await a.selectOption('[name=visibilityStore]', storeId);
  await a.fill('details [name=reason]', 'تعديل الدوام');
  await tap(a, 'استبعاد من التوصيات');
  await exact(a, 'إعادة للتوصيات').waitFor();
  await check(a, 'P10 390 reasoned exclusion blocks recommendations');
  current = merchant;
  await tap(merchant, 'تحديث');
  await merchant.getByText('استبعدت إدارة المول محلك من التوصيات').waitFor();
  await merchant.getByText('تعديل الدوام').waitFor();
  await check(merchant, 'P10 320 the merchant is told about the exclusion and its reason');
  current = a;
  await tap(a, 'إعادة للتوصيات');
  await exact(a, 'استبعاد من التوصيات').waitFor();
  current = merchant;
  await tap(merchant, 'تحديث');
  await tap(merchant, 'إنهاء الحملة');
  await exact(merchant, 'تأكيد إنهاء الحملة').waitFor();
  await check(merchant, 'P10 320 ending an approved campaign asks once more');
  await tap(merchant, 'تأكيد إنهاء الحملة');
  await exact(merchant, 'مسحوبة').waitFor();
  // End P10
  // P12: same report server, independent permissions and mobile layouts.
  current = merchant;
  await owner.query(
    "update catalog_grant set features=array_remove(features,'analytics') where store_id=$1",
    [storeId],
  );
  await merchant.locator('[data-key=reports]').tap();
  await exact(merchant, 'التقارير تحتاج اشتراكًا فعّالًا يشمل التحليلات.').waitFor();
  await check(merchant, 'P12 320 subscription required');
  await owner.query(
    "update catalog_grant set features=array_append(features,'analytics') where store_id=$1",
    [storeId],
  );
  await tap(merchant, 'تحديث');
  await exact(merchant, 'الطلب والظهور').waitFor();
  assert.equal(await merchant.locator('.rp-cost').count(), 0);
  const metric12 = async (screen, label) =>
    Number(
      (
        await screen
          .locator('.rp-figures div')
          .filter({ has: exact(screen, label) })
          .first()
          .locator('dd')
          .innerText()
      ).replaceAll(',', ''),
    );
  assert.ok((await metric12(merchant, 'مشاهدات الكتالوج')) > 0);
  assert.ok((await metric12(merchant, 'ظهور في التوصيات')) > 0);
  assert.ok((await metric12(merchant, 'كوبونات مصروفة')) > 0);
  await check(merchant, 'P12 320 scoped demand');
  await tap(merchant, 'EN');
  await exact(merchant, 'Demand and visibility').waitFor();
  await tap(merchant, 'Date range');
  await merchant.fill('.rp [name=from]', '2020-01-08');
  await merchant.fill('.rp [name=to]', '2020-01-01');
  await tap(merchant, 'Apply dates');
  await exact(merchant, 'Select a valid range of up to 366 days.').waitFor();
  await merchant.fill('.rp [name=from]', '2020-01-01');
  await tap(merchant, 'Apply dates');
  await merchant.locator('[data-report-period]').filter({ hasText: '2020-01-01' }).waitFor();
  await check(merchant, 'P12 320 English custom dates and empty period');
  await tap(merchant, 'ع');
  current = a;
  await a.locator('[data-key=reports]').tap();
  await exact(a, 'الطلب والظهور').waitFor();
  await tap(a, '30 يومًا');
  await exact(a, 'الطلب حسب الفئة').waitFor();
  await check(a, 'P12 390 Arabic mall demand');
  await owner.query("insert into report_word(mall_id,event_id,word) values($1,gen_random_uuid(),'لابتوب')", [
    mallId,
  ]);
  await tap(a, 'تحديث');
  await a.locator('[data-wanted]').getByText('لابتوب').waitFor();
  await check(a, 'P12 390 the mall sees which product is missing');
  // The figures stay when the connection drops.
  await a.route('**/views/reports**', (r) => r.abort());
  await tap(a, 'تحديث');
  await a.locator('.rp [role=alert]').waitFor();
  await exact(a, 'الطلب حسب الفئة').waitFor();
  await a.unroute('**/views/reports**');
  await tap(a, 'تحديث');
  await a.locator('.rp [role=alert]').waitFor({ state: 'detached' });
  await tap(a, 'استهلاك المساعد');
  await a.locator('.rp-cost').waitFor();
  assert.equal(await a.locator('.rp-chart>div').count(), 30);
  const visitors12 = await metric12(a, 'زوّار فريدون');
  assert.ok(visitors12 > 0);
  const counts12 = (
    await owner.query('select count(*)::int as total from agent_turn where mall_id=$1', [mallId])
  ).rows[0];
  assert.equal(await metric12(a, 'أسئلة'), counts12.total);
  // Earlier checks paid for more than one answer, so compare with the ledger itself.
  const paid12 = (
    await owner.query(
      `select sum(input_tokens)::int as input,sum(output_tokens)::int as output,sum(cost)::float8 as cost
      from agent_attempt where mall_id=$1`,
      [mallId],
    )
  ).rows[0];
  const bill12 = '$' + String(paid12.cost / 1e9);
  assert.equal(await metric12(a, 'توكنز الإدخال'), paid12.input);
  assert.equal(await metric12(a, 'توكنز الإخراج'), paid12.output);
  assert.equal(await a.locator('.rp-cost strong').innerText(), bill12);
  await check(a, 'P12 390 tokens and daily totals');
  current = s;
  await s.locator('[data-key=usage]').tap();
  await s.selectOption('[name=reportMall]', other);
  await exact(s, 'لا توجد أسئلة في هذه الفترة.').waitFor();
  assert.equal(await s.locator('.rp-cost strong').innerText(), '$0');
  await s.selectOption('[name=reportMall]', mallId);
  await s.locator('.rp-cost').waitFor();
  await tap(s, 'EN');
  await exact(s, 'Token breakdown').waitFor();
  assert.equal(await metric12(s, 'Unique visitors'), visitors12);
  assert.equal(await s.locator('.rp-cost strong').innerText(), bill12);
  await s.locator('.rp summary').filter({ hasText: 'fixture-model' }).first().tap();
  await exact(s, 'Per 1M input').waitFor();
  await check(s, 'P12 375 English platform, no cross-mall results');
  await tap(s, 'ع');
  // End P12
  // P11: four separate browser contexts. Only the summary typed by the mall is escalated.
  const submitCase = async (p, title, body) => {
    await p.fill('.ops [name=subject]', title);
    await p.fill('.ops [name=body]', body);
    await tap(p, 'إرسال الطلب');
    await exact(p, title).waitFor();
  };
  const answerTicket = async (p, text) => {
    await p.fill('.ops [name=text]', text);
    await p.check('.ops [name=done]');
    await tap(p, 'إرسال الرد');
    await exact(p, text).waitFor();
  };
  current = merchant;
  await merchant.locator('[data-key=support]').tap();
  await tap(merchant, 'طلب جديد');
  await check(merchant, 'P11 320 new support ticket and subscription choices');
  await submitCase(merchant, 'دعم نقطة البيع', 'نص خاص بموظف المحل');
  await check(merchant, 'P11 320 merchant thread');
  current = a;
  await a.locator('[data-key=inbox]').tap();
  const newCase = a.locator('.ops article').filter({ hasText: 'طلب دعم جديد' }).first();
  await newCase.getByText('فتح', { exact: true }).tap();
  await exact(a, 'نص خاص بموظف المحل').waitFor();
  // A dropped connection must not wipe the reply being written.
  await a.fill('.ops [name=text]', 'رد طويل قيد الكتابة');
  await a.route('**/views/support**', (r) => r.abort());
  await tap(a, 'تحديث');
  await a.locator('.ops [role=alert]').waitFor();
  assert.equal(await a.locator('.ops [name=text]').inputValue(), 'رد طويل قيد الكتابة');
  await a.unroute('**/views/support**');
  await tap(a, 'تحديث');
  await a.locator('.ops [role=alert]').waitFor({ state: 'detached' });
  assert.equal(await a.locator('.ops [name=text]').inputValue(), 'رد طويل قيد الكتابة');
  await a.fill('.ops [name=text]', '');
  await tap(a, 'تصعيد للمنصة');
  await check(a, 'P11 390 scoped inbox link, separate escalation');
  await submitCase(a, 'مراجعة نظام التشغيل', 'رسالة مخصصة للمنصة');
  current = s;
  await s.locator('[data-key=support]').tap();
  await exact(s, 'مراجعة نظام التشغيل').tap();
  await exact(s, 'رسالة مخصصة للمنصة').waitFor();
  assert.equal(await s.getByText('نص خاص بموظف المحل').count(), 0);
  await answerTicket(s, 'تم فحص النظام');
  await check(s, 'P11 375 platform sees only explicit summary, closes with reply');
  current = a;
  await tap(a, 'تحديث');
  await exact(a, 'تم فحص النظام').waitFor();
  await a.locator('.ops a').filter({ hasText: 'رجوع للتذاكر' }).tap();
  await exact(a, 'دعم نقطة البيع').tap();
  await answerTicket(a, 'استأنف تشغيل الجهاز');
  current = merchant;
  await merchant.locator('[data-key=inbox]').tap();
  const closed = merchant.locator('.ops article').filter({ hasText: 'إغلاق التذكرة' }).first();
  await closed.getByText('تحديد كمقروء', { exact: true }).tap();
  await closed.getByText('تحديد كمقروء', { exact: true }).waitFor({ state: 'detached' });
  await check(merchant, 'P11 320 individual read state and contextual notification');
  await closed.getByText('فتح', { exact: true }).tap();
  await exact(merchant, 'استأنف تشغيل الجهاز').waitFor();
  await merchant.reload();
  await exact(merchant, 'استأنف تشغيل الجهاز').waitFor();
  assert.equal(await merchant.locator('.ops textarea').count(), 0);
  await tap(merchant, 'EN');
  await exact(merchant, 'Closed').waitFor();
  await check(merchant, 'P11 320 English closed support deep link survives reload');
  await tap(merchant, 'ع');
  const visitor11 = await page(320);
  current = visitor11;
  await visitor11.goto(origin + '/?mall=' + mallId + '&zone=floor-0-gate-a#v-agent');
  await visitor11.locator('.geo-help').tap();
  await tap(visitor11, 'تقديم شكوى');
  await submitCase(visitor11, 'صيانة المصعد', 'المصعد بجانب المدخل الرئيسي');
  assert.ok(
    await visitor11.locator('.ops a.btn').evaluateAll(
      (links) =>
        links.length > 1 &&
        links.every((link) => {
          const style = getComputedStyle(link);
          return style.color !== style.backgroundColor && link.offsetHeight >= 44;
        }),
    ),
  );
  await check(visitor11, 'P11 320 anonymous guest complaint without local storage');
  await visitor11.fill('.ops [name=text]', 'الباب لا يفتح');
  await tap(visitor11, 'إرسال الرد');
  await exact(visitor11, 'الباب لا يفتح').waitFor();
  assert.equal(await visitor11.locator('.ops [name=text]').inputValue(), '');
  // Let the button finish fading back from its disabled colour.
  await visitor11.locator('.ops form button.main:enabled').waitFor();
  await visitor11.waitForTimeout(400);
  await check(visitor11, 'P11 320 the visitor adds to an open complaint');
  current = a;
  await a.locator('[data-key=support]').tap();
  await exact(a, 'صيانة المصعد').tap();
  await answerTicket(a, 'تم إبلاغ فريق الصيانة');
  await a.locator('[data-key=audit]').tap();
  await a.selectOption('.ops select', 'support.');
  await a.locator('.ops code').filter({ hasText: 'support.close' }).first().waitFor();
  assert.ok(!(await a.locator('.ops').innerText()).includes('صيانة المصعد'));
  await check(a, 'P11 390 audit filter excludes private text');
  current = visitor11;
  await visitor11.locator('a[href="#v-inbox"]').first().tap();
  await tap(visitor11, 'تحديد الصفحة كمقروءة');
  await exact(visitor11, 'غير المقروء · 0').waitFor();
  await visitor11.locator('.ops article a').first().tap();
  await exact(visitor11, 'تم إبلاغ فريق الصيانة').waitFor();
  await check(visitor11, 'P11 320 complaint reply returns to the same device');
  await visitor11.context().close();
  // End P11

  current = visitor;
  // The test edits the database behind the server, so let its 5 second memory of the next change lapse.
  await owner.query("update catalog_grant set ends_at=now()+interval '12 seconds' where store_id=$1", [
    storeId,
  ]);
  await visitor.waitForTimeout(5200);
  await visitor.locator('a[href="#v-stores"]').tap();
  await visitor.locator('.geo-filters input').fill('Flowers');
  const promo = freeListing.locator('a[href^="#v-catalog"]');
  await promo.waitFor();
  await promo.waitFor({ state: 'detached', timeout: 9000 });
  await freeListing.waitFor();
  assert.equal(await promo.count(), 0);
  await check(visitor, 'subscription expiry removes directory promotion without a reload');
  await s.setViewportSize({ width: 375, height: 812 });
  await s.locator('[data-key=billing]').click();
  await s.selectOption('[name=billingStore]', mallId);
  await s.fill('[name=annual]', '1500');
  await s.check('[name=trial]');
  await s.getByRole('button', { name: 'حفظ إعدادات العقد' }).click();
  await exact(s, 'تجديد سنوي').click();
  await s.getByRole('button', { name: /تأكيد سنة/ }).click();
  await s.getByText('حُفظت العملية وصدرت الفاتورة.').waitFor();
  await s.getByRole('button', { name: 'الفواتير والسندات' }).click();
  await s.getByText('1500.00 USD').first().waitFor();
  assert.equal(await s.locator('.bill-invoice').count(), 1);
  await check(s, 'platform annual USD invoice isolated from store payments');
  // P16.2 mobile workspaces. Keep activation, catalog publishing and invitations separate.
  const enter16 = async (screen) => {
    current = screen;
    await screen.setViewportSize({ width: 320, height: 800 });
    await screen.locator('[data-key=manage]').click();
    await screen.locator('.mg-grid').waitFor();
  };
  const create16 = async (screen, name, number) => {
    const form = screen.locator('[data-create]');
    await form.locator('[name=name]').fill(name);
    await form.locator('[name=account]').fill('Member 16');
    await form.locator('[name=phone]').fill(number);
    await form.locator('[name=password]').fill(pw);
    await form.locator('button[type=submit]').click();
    await screen.locator('.mg [role=status]').filter({ hasText: 'تم الحفظ' }).waitFor();
    await screen.locator('.mg-grid').waitFor();
  };
  // Simulate a disconnected provider with four outstanding budget holds.
  const creator16 = await owner.connect();
  let pending16;
  try {
    await creator16.query('begin');
    await creator16.query(
      "select set_config('icon.mall',$1,true),set_config('icon.subject','test-pending16',true)",
      [mallId],
    );
    await creator16.query("insert into guest(mall_id,subject) values($1,'test-pending16')", [mallId]);
    pending16 = await creator16.query(
      `with session as (insert into guest_session(mall_id,visitor_id,token_digest,expires_at)
      select $1,id,'pending16',now()+interval '1 hour' from guest where subject='test-pending16' returning id),
    turn as (insert into agent_turn(mall_id,session_id,nonce,digest,conversation)
      select $1,id,'pending16','pending16',gen_random_uuid() from session returning id,session_id),
    holds as (insert into agent_meter(bucket,mall_id,held)
      select 'pending16:'||n,case when n>1 then $1::uuid end,40000 from generate_series(1,4) n returning bucket)
    insert into agent_attempt(mall_id,session_id,turn_id,attempt,model,input_rate,output_rate,input_max,output_max,reserved,buckets,caps,started_at)
      select $1,session_id,id,1,'mobile-pending',100,300,100,100,40000,array(select bucket from holds),array_fill(100000,array[4]),now()-interval '1 hour' from turn returning id`,
      [mallId],
    );
    await creator16.query('commit');
  } catch (e) {
    await creator16.query('rollback');
    throw e;
  } finally {
    creator16.release();
  }
  await enter16(s);
  await s.locator('[data-probe]').click();
  await s.locator('[data-model=true]').waitFor();
  await check(s, 'P16.2 320 platform model access without generation');
  const selector16 = s.locator('.mg-grid select');
  if ((await selector16.inputValue()) !== mallId) await selector16.selectOption(mallId);
  const settlement16 = s.locator('details').filter({ hasText: 'mobile-pending' });
  await settlement16.locator('summary').tap();
  await settlement16.locator('[name=input]').fill('30');
  await settlement16.locator('[name=output]').fill('10');
  await settlement16.locator('[name=reference]').fill('test-statement-16');
  await settlement16.locator('input[type=checkbox]').check();
  await check(s, 'P16.2 320 platform settlement with provider reference');
  await settlement16.locator('button').tap();
  await s.locator('.mg [role=status]').filter({ hasText: 'تم الحفظ' }).waitFor();
  await s.locator('.mg-grid').waitFor();
  assert.equal(await settlement16.count(), 0);
  assert.equal(
    (await owner.query('select cost::int from agent_attempt where id=$1', [pending16.rows[0].id])).rows[0]
      .cost,
    6000,
  );
  assert.equal(
    (await owner.query("select from agent_meter where bucket like 'pending16:%' and held=0 and spent=6000"))
      .rowCount,
    4,
  );
  await create16(s, 'Mobile mall 16', phone(81));
  assert.equal((await owner.query("select from mall where name='Mobile mall 16'")).rowCount, 1);
  await enter16(a);
  await create16(a, 'Mobile store 16', phone(82));
  assert.equal(
    (await owner.query("select from store where name='Mobile store 16' and mall_id=$1", [mallId])).rowCount,
    1,
  );
  await check(a, 'P16.2 320 mall administrator registers store and owner');
  await a.locator('[data-key=structure]').click();
  const form16 = a.locator('[data-place]');
  await form16.locator('select[name=type]').selectOption('facility');
  await form16.locator('[name=ar]').fill('مكتب المعلومات');
  await form16.locator('[name=en]').fill('Info desk');
  await form16.locator('button[type=submit]').click();
  await a
    .locator('[name=landmark] option')
    .filter({ hasText: 'مكتب المعلومات' })
    .waitFor({ state: 'attached' });
  await check(a, 'P16.2 320 facility on a published floor');
  await enter16(merchant);
  const schedule = merchant.locator('[data-schedule]');
  await schedule.locator('[name=custom]').check();
  await schedule.locator('[name=minutes]').selectOption('30');
  await check(merchant, 'P16.2 320 merchant working days and closure');
  await schedule.locator('button').last().click();
  await schedule
    .locator('[name=minutes] option')
    .filter({ hasText: 'إلغاء الإغلاق' })
    .waitFor({ state: 'attached' });
  await schedule.locator('[name=minutes]').selectOption('0');
  await schedule.locator('button').last().click();
  await schedule
    .locator('[name=minutes] option')
    .filter({ hasText: 'حسب الدوام' })
    .waitFor({ state: 'attached' });
  const request16 = merchant.locator('[data-relocate]');
  await request16.locator('textarea').fill('Mobile request 16');
  await request16.locator('button').click();
  await merchant.getByText('بانتظار الإدارة', { exact: true }).waitFor();
  await enter16(a);
  const decision = a.locator('[data-decision]').filter({ hasText: 'Mobile request 16' });
  await decision.locator('input').fill('No available space');
  await decision.locator('[value=reject]').click();
  await a.locator('.mg [role=status]').filter({ hasText: 'تم الحفظ' }).waitFor();
  await merchant.locator('.mg .row button').first().click();
  await merchant.getByText(/No available space/).waitFor();
  await check(merchant, 'P16.2 relocation decision reaches merchant');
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
  await admin.query('drop role if exists ' + dbName + ',' + operatorName);
  await admin.end();
}
