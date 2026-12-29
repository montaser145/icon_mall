import { serve, launch, URL0 } from './lib.mjs';
import assert from 'node:assert/strict';
const server = await serve(), browser = await launch(), failed = [];
let count = 0;
try {
  // Simulate a first visit without the pre-seeded ID used by the other scenarios.
  const guest = await browser.newPage({
    viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce',
  });
  try {
    guest.setDefaultTimeout(5500);
    await guest.route(/fonts\.(googleapis|gstatic)/, r => r.abort());
    await guest.goto(URL0 + '#v-chat');
    const field = guest.locator('#cq');
    await field.fill('عروض بيتزا بحدود ٨٠ شيكل');
    await field.press('Enter');
    const memory = guest.locator('.agent-memory');
    await memory.waitFor();
    await guest.reload();
    await memory.waitFor();
    assert.match(await memory.innerText(), /80/);
    await field.fill('ميزانيتي ٥٠');
    await field.press('Enter');
    assert.match(await guest.locator('.agent-minimum').innerText(), /69/);
    assert.match(await memory.innerText(), /50/);
    count++;
    console.log('ok new guest retains context after reload');
  } finally {
    await guest.context().close();
  }
  for (const lang of ['ar', 'en']) {
    const ar = lang === 'ar', t = (a, b) => ar ? a : b;
    async function check(name, run, path = 'v-chat', userId = null) {
      const p = await browser.newPage({ viewport: { width: 375, height: 667 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
      p.setDefaultTimeout(2800);
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await p.route(/fonts\.(googleapis|gstatic)/, r => r.abort());
      await p.addInitScript(s => { if (!sessionStorage.getItem('icon-ai.session'))
        sessionStorage.setItem('icon-ai.session', JSON.stringify(s)); }, { visitorId: 'test72', mallId: 'm1', demo: false, lang, userId });
      const el = s => p.locator(s), tap = async (s) => el(s).first().tap();
      const ask = async (q) => { const n = await el('.bot').count(); await el('#cq').fill(q); await el('#cq').press('Enter'); await el('.bot').nth(n).waitFor(); return el('.bot').nth(n); };
      try {
        await p.goto(URL0 + '#' + path);
        await el('main').waitFor();
        await run({ p, el, tap, ask });
        assert.deepEqual(errors, []);
        count++;
        console.log('ok', lang, name);
      }
      catch (e) {
        failed.push([lang, name]);
        console.log('FAIL', lang, name, e.message.slice(0, 200));
      }
      finally {
        await p.context().close();
      }
    }
    for (const floor of [false, true])
      await check(floor ? 'floor origin' : 'parking origin', async ({ el, tap }) => {
        await tap('.agent-location');
        if (floor)
          await el('[role=dialog] [role=tab]').nth(1).tap();
        const name = floor ? t('الطابق الثالث', 'Third floor') : t('مدخل المواقف', 'Parking entrance');
        await el('[role=dialog] button').filter({ hasText: name }).first().tap();
        await el('[role=dialog]').waitFor({ state: 'hidden' });
        await tap('[data-task=way]');
        assert.ok((await el('.agent-start').innerText()).includes(name));
        await el('.agent-panel input').fill('KFC');
        await tap('.agent-rows button');
        await el('.route-fields select').first().waitFor({ timeout: 15000 });
        assert.ok((await el('.route-fields select').first().evaluate(s => s.selectedOptions[0].textContent)).includes(name));
        assert.match(await el('.map-title strong').innerText(), floor ? /الثالث|Third/ : /الأرضي|Ground/);
      });
    await check('six floors including older demo', async ({ el, tap, p }) => {
      await el('#cq').waitFor();
      await p.evaluate(() => { const db = JSON.parse(localStorage['icon-ai.db']); db.floors = db.floors.filter(f => f.mallId !== 'm1' || f.level < 4); db.malls[0].phone = 'keep'; localStorage.setItem('icon-ai.db', JSON.stringify(db)); });
      await p.reload();
      await tap('.agent-location');
      await el('[role=dialog] [role=tab]').nth(1).tap();
      const rows = el('[role=dialog] button').filter({ hasText: /عند المصعد|By the elevator/ });
      assert.equal(await rows.count(), 6);
      await rows.last().tap();
      await el('[role=dialog]').waitFor({ state: 'hidden' });
      assert.match(await el('.agent-location').innerText(), /الخامس|Fifth/);
      assert.equal(await p.evaluate(() => JSON.parse(localStorage['icon-ai.db']).malls[0].phone), 'keep');
    });
    await check('plan across tabs and reload', async ({ el, tap, p }) => {
      await tap('[data-task=plan]');
      await tap('[data-stop=coffee]');
      await tap('[data-stop=shoes]');
      await tap('.agent-run');
      await p.keyboard.press('Escape');
      await el('.vn button').nth(1).tap();
      await el('#offer-search').waitFor();
      await el('.vn button').nth(2).tap();
      await el('#cq').waitFor();
      await p.reload();
      await tap('[data-task=plan]');
      await el('.agent-rows [data-stop]').first().waitFor();
      assert.deepEqual(await el('.agent-rows button').evaluateAll(ns => ns.map(n => n.dataset.stop)), ['coffee', 'shoes']);
    });
    await check('draft moves with new chat only', async ({ p, el, tap }) => {
      const q = 'my draft';
      await el('#cq').fill(q);
      await tap('[data-task=food]');
      await tap('[data-choice=pizza]');
      await tap('.agent-run');
      await el('.bot').waitFor();
      assert.equal(await el('#cq').inputValue(), q);
      await tap('.agent-new');
      await el('.chat-intro').waitFor();
      assert.equal(await el('#cq').inputValue(), '');
      await tap('.agent-history');
      await p.getByRole('button', { name: /^(كمّل|Resume).*(:|بيتزا|pizza)/i }).first().tap();
      await el('.bot').waitFor();
      assert.equal(await el('#cq').inputValue(), q);
    });
    await check('natural budget', async ({ ask }) => {
      const reply = await ask(t('عروض بيتزا بحدود ٨٠ شيكل', 'Pizza offers around 80 ILS'));
      assert.match(await reply.innerText(), /69/);
      assert.equal(await reply.locator('.tile').count(), 1);
    });
    await check('above-budget opt-in', async ({ ask, el, tap }) => {
      const reply = await ask(t('بيتزا لحد 50 شيكل', 'Pizza under 50 ILS'));
      assert.equal(await reply.locator('.tile').count(), 0);
      assert.match(await el('.agent-minimum').innerText(), /69/);
      await tap('.agent-minimum');
      await el('.bot').nth(1).locator('.tile').waitFor();
      assert.match(await el('.bot').nth(1).innerText(), /بيتزا|pizza/i);
    });
    await check('comparable options', async ({ el, p }) => {
      await p.getByRole('button', { name: t('قارن عرضين', 'Compare offers') }).first().tap();
      const fields = el('.compare-pair select');
      await fields.first().waitFor();
      const db = await p.evaluate(() => JSON.parse(localStorage['icon-ai.db'])), cat = id => db.stores.find(s => s.id === db.offers.find(o => o.id === id).storeId).catId;
      const a = await fields.first().inputValue(), b = await fields.last().inputValue();
      assert.notEqual(a, b);
      assert.equal(cat(a), cat(b));
      for (const id of await fields.last().locator('option').evaluateAll(ns => ns.map(n => n.value)))
        assert.equal(cat(id), cat(a));
    }, 'v-offers');
    for (const actor of ['u-cash', 'u-s22'])
      await check('cashier keypad visible ' + actor, async ({ p, el }) => {
        await el('#rc').waitFor();
        for (const [width, height] of [[320, 568], [375, 667], [390, 844]]) {
          await p.setViewportSize({ width, height });
          await p.waitForTimeout(100);
          const hidden = () => el('.pad button,.register-actions button').evaluateAll(ns => ns.filter(n => { const r = n.getBoundingClientRect(); return r.bottom > innerHeight || !n.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }).map(n => n.textContent));
          assert.deepEqual(await hidden(), []);
          await el('.pad button').last().tap();
          await el('.pad:not(.abc)').waitFor();
          assert.deepEqual(await hidden(), []);
          await el('.pad button').last().tap();
          assert.equal(await el('#rc').inputValue(), 'Z0');
          await p.reload();
          await el('#rc').waitFor();
        }
      }, 'shop-redeem', actor);
    await check('simulation label', async ({ p }) => {
      await p.getByRole('button', { name: t('اختبر الاتصال', 'Test connection') }).first().tap();
      await p.getByText(/محاكاة.*الاتصال سليم|simulation.*connection is good/i).first().waitFor();
    }, 'platform-ai', 'u-super');
    await check('follow-up memory and reset', async ({ p, el, ask, tap }) => {
      await ask(t('عروض بيتزا لحد 80 شيكل', 'Pizza offers under 80 ILS'));
      await p.reload();
      await el('.bot').waitFor();
      assert.match(await (await ask(t('ميزانيتي ٥٠', 'My budget is 50'))).innerText(), /69/);
      await tap('.agent-memory');
      const amount = el('[role=dialog] input[inputmode=decimal]').first();
      assert.equal(await amount.inputValue(), '50');
      await amount.fill(t('٨٠', '80'));
      await tap('[role=dialog] .agent-run');
      await el('.bot').nth(2).locator('.tile').waitFor();
      await tap('.agent-memory');
      await tap('.agent-forget');
      await el('.agent-memory').waitFor({ state: 'hidden' });
      const reply = await ask(t('ميزانيتي 80', 'My budget is 80'));
      assert.equal(await reply.locator('.tile').count(), 0);
    });
  }
}
finally {
  await browser.close();
  server.close();
}
console.log({ count, failed });
if (failed.length)
  process.exitCode = 1;
