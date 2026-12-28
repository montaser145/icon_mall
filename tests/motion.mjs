/* UI-05: الانتقالات والتذكرة والختم والمقارنة، ومع إيقاف الحركة أيضًا */
import assert from 'node:assert/strict';
import { launch, nav, open, serve } from './lib.mjs';
const s = await serve(), b = await launch(); let n = 0;
const ok = async (name, f) => { await f(); n++; console.log(`ok ${n} ${name}`); };
const btn = (p, x) => p.getByRole('button', { name: x, exact: true });
/** يسجّل نوع كل انتقال، وهل طارت صورة العرض، وأي انتقال أُلغي */
const spy = (p) => p.evaluate(() => { window.moves = []; const f = document.startViewTransition.bind(document); document.startViewTransition = (u) => { const kind = document.documentElement.dataset.nav, v = f(u), m = { kind, hero: false, ok: null }; window.moves.push(m); v.ready.then(() => { m.ok = true; m.hero = document.getAnimations().some((a) => a.effect?.pseudoElement === '::view-transition-group(hero)'); }, () => { m.ok = false; }); return v; }; });
const moves = async (p) => { await p.waitForTimeout(450); return p.evaluate(() => window.moves.splice(0)); };
try {
  const p = await open(b, { w: 390, h: 844 }); await spy(p);
  await ok('من القائمة إلى العرض: الصورة تكبر، والرجوع يعيدها لنفس المكان', async () => {
    await nav(p, 'v-offers'); await moves(p); await p.evaluate(() => scrollTo(0, 300)); const y = await p.evaluate(() => scrollY), id = await p.locator('[data-pic]').nth(2).getAttribute('data-pic');
    await p.locator(`[data-pic=${id}]`).first().evaluate((e) => e.closest('button').click()); assert.deepEqual(await moves(p), [{ kind: 'fwd', hero: true, ok: true }]); assert.ok(p.url().endsWith(`#v-${id}`));
    await btn(p, 'كل العروض').click(); assert.deepEqual(await moves(p), [{ kind: 'back', hero: true, ok: true }]); assert.ok(Math.abs(await p.evaluate(() => scrollY) - y) < 4);
    assert.equal(await p.evaluate(() => document.documentElement.dataset.nav ?? ''), '');
  });
  await ok('بين الأقسام تلاشٍ خفيف، والتنقل السريع لا يضيّع الصفحة الأخيرة', async () => {
    await nav(p, 'v-home'); assert.equal((await moves(p))[0].kind, 'fade'); await p.evaluate(() => { location.hash = 'v-offers'; }); await p.evaluate(() => { location.hash = 'v-stores'; }); await p.evaluate(() => { location.hash = 'v-chat'; }); await p.locator('#cq').waitFor(); await p.waitForTimeout(400); assert.ok(await p.locator('#cq').isVisible());
  });
  await ok('بطاقات الجواب الجديد فقط تتحرك', async () => {
    await p.locator('#cq').fill('بدي قهوة'); await p.keyboard.press('Enter'); await p.locator('.bot.fresh .rail > *').first().waitFor(); await p.waitForTimeout(2300); await nav(p, 'v-home'); await nav(p, 'v-chat'); await p.locator('.bot .rail > *').first().waitFor(); assert.equal(await p.locator('.bot.fresh').count(), 0);
  });
  await ok('التذكرة تُقصّ عند أخذ الكوبون، ولا تُعاد عند فتحه لاحقًا', async () => {
    await nav(p, 'v-offer-o1'); await btn(p, 'خذ الكوبون').click(); await p.locator('.cut .ticket').first().waitFor(); const r = p.url().split('#')[1]; await p.waitForTimeout(2700); await nav(p, 'v-coupons'); await nav(p, r); await p.locator('.ticket').first().waitFor(); assert.equal(await p.locator('.cut').count(), 0); assert.equal(await p.locator('.stamp').count(), 0);
  });
  await ok('الكاشير يختم، والختم يظهر عند الزائر وهو ينظر إلى تذكرته', async () => {
    const code = (await p.locator('.ticket .d.ltr').innerText()).trim(), k = await p.context().newPage(); await k.addInitScript(() => sessionStorage.setItem('icon-ai.session', JSON.stringify({ userId: 'u-cash', mallId: 'm1', lang: 'ar', demo: true }))); await k.goto(p.url().split('#')[0] + '#shop-redeem');
    await k.locator('#rc').fill(code); await btn(k, 'تحقق').click(); assert.equal(await k.locator('.stamp').count(), 0); await btn(k, 'أكّد الاستخدام').click(); await k.locator('.result-message .stamp.hit').waitFor(); await p.locator('.stamp.hit').waitFor(); await k.close(); assert.deepEqual(p.errs, []);
  });
  await p.context().close();

  const a = await open(b, { user: 'u-admin' }); await spy(a);
  await ok('الموافقة تُخرج الطلب من القائمة، والباقي ينزلق', async () => {
    await nav(a, 'admin-moderation'); assert.deepEqual(await moves(a), [], 'لوحات العمل بلا انتقال بين الصفحات'); const c = await a.locator('tbody tr').count(); await btn(a, 'راجع').first().click(); await btn(a, 'وافق وانشر').click(); await a.getByText('تمت الموافقة، ووصل التاجر إشعار').waitFor(); assert.deepEqual(await moves(a), [{ kind: 'list', hero: false, ok: true }]); assert.equal(await a.locator('tbody tr').count(), c - 1); assert.equal(await a.getByRole('dialog').count(), 0); assert.deepEqual(a.errs, []);
  });
  await a.context().close();

  for (const lang of ['ar', 'en']) {
    const m = await open(b, { user: 'u-s22', lang });
    await ok(`المقارنة تساوي البيانات، والرسم يُقرأ من جهته الصحيحة (${lang})`, async () => {
      await nav(m, 'shop-home'); const x = await m.evaluate(() => { const d = JSON.parse(localStorage['icon-ai.db']), ids = d.offers.filter((o) => o.storeId === 's22').map((o) => o.id), day = (k) => { const z = new Date(Date.now() - k * 864e5); return `${z.getFullYear()}-${String(z.getMonth() + 1).padStart(2, '0')}-${String(z.getDate()).padStart(2, '0')}`; }, sum = (a, b) => d.stats.filter((s) => s.type === 'view' && ids.includes(s.ref) && s.d >= day(a) && s.d <= day(b)).reduce((q, s) => q + s.n, 0), days = [6, 5, 4, 3, 2, 1, 0].map((k) => sum(k, k)); return { now: sum(6, 0), was: sum(13, 7), days }; });
      const t = await m.locator('.offer-performance .panel .trend').innerText(), pc = Math.round((Math.abs(x.now - x.was) / x.was) * 100); assert.ok(t.includes(`${pc}%`), `${t} مقابل ${JSON.stringify(x)}`); assert.match(t, x.now > x.was ? /أكثر|more/ : /أقل|less/);
      const chart = m.locator('.offer-performance .days'), box = await chart.boundingBox(), old = lang === 'ar' ? box.x + box.width - 4 : box.x + 4; await m.mouse.move(old, box.y + 30); assert.match(await m.locator('.days-foot b').first().innerText(), new RegExp(`\\b${x.days[0]}\\b`)); await m.mouse.move(lang === 'ar' ? box.x + 4 : box.x + box.width - 4, box.y + 30); assert.match(await m.locator('.days-foot b').first().innerText(), new RegExp(`\\b${x.days[6]}\\b`));
      await m.mouse.move(5, 5); await chart.focus(); await m.keyboard.press('ArrowLeft'); assert.notEqual((await m.locator('.days-foot b').first().innerText()).trim(), '');
      const f = await m.locator('.days-foot').first().evaluate((e) => { const [i, j] = [e.firstElementChild, e.lastElementChild].map((q) => q.getBoundingClientRect().x); return i > j; }); assert.equal(f, lang === 'ar'); assert.deepEqual(m.errs, []);
    });
    await m.context().close();
  }

  await ok('من أوقف الحركة: كل شيء يعمل بلا أي حركة', async () => {
    const q = await open(b, { w: 390, h: 844 }); await q.emulateMedia({ reducedMotion: 'reduce' }); await spy(q); await nav(q, 'v-offers'); await q.locator('[data-pic]').first().evaluate((e) => e.closest('button').click()); await btn(q, 'خذ الكوبون').click(); await q.locator('.ticket').first().waitFor(); assert.deepEqual(await moves(q), []); assert.equal(await q.evaluate(() => document.getAnimations().length), 0); assert.deepEqual(q.errs, []); await q.context().close();
  });
  console.log(`${n}/${n}`);
} finally { await b.close(); s.close(); }
