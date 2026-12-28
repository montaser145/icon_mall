import assert from 'node:assert/strict';
import { launch, nav, open, serve } from './lib.mjs';

const server = await serve(), browser = await launch();
const errors = [];
async function check(name, run, user = null) {
  const p = await open(browser, { user, w: 390, h: 844 });
  p.setDefaultTimeout(3000);
  try {
    await run(p);
    assert.deepEqual(p.errs, []);
    console.log('ok', name);
  } catch (err) {
    console.error(name, err.message);
    errors.push(name);
  } finally { await p.context().close(); }
}
try {
  for (const page of ['offer', 'offers', 'chat']) {
    await check('expiry on ' + page, async p => {
      const end = await p.evaluate(() => JSON.parse(localStorage['icon-ai.db']).offers.find(o => o.id === 'o1').end);
      await p.clock.install({ time: new Date(end - 30000) });
      await p.reload();
      if (page === 'chat') {
        await p.locator('#hq').fill('عروض بيتزا');
        await p.keyboard.press('Enter');
      } else await nav(p, page === 'offer' ? 'v-offer-o1' : 'v-offers');
      const title = p.locator(page === 'chat' ? 'main .bot' : 'main').getByText('بيتزا كبيرة ومشروبان', { exact: true }).first();
      await title.waitFor();
      await p.clock.fastForward(31000);
      await title.waitFor({ state: 'hidden', timeout: 1000 });
      assert.equal(await p.getByRole('button', { name: 'خذ الكوبون', exact: true }).count(), 0);
      if (page === 'offer') await p.getByText('خلص العرض').waitFor();
      await p.reload();
      if (page === 'chat') await p.getByText('لم يعد متاحًا', { exact: true }).waitFor();
    });
  }
  await check('directory requires an explicit click', async p => {
    await p.locator('#hq').fill('وين بلاقي نظارات؟');
    await p.keyboard.press('Enter');
    const reply = p.locator('.bot').last();
    const browse = reply.getByRole('button', { name: 'تصفّح الدليل' });
    await browse.waitFor();
    assert.equal(await reply.locator('.tile').count(), 0);
    await browse.click();
    await p.locator('#dq').waitFor();
    await p.getByText('نظارات رؤيا', { exact: true }).first().waitFor();
  });
  await check('invalid QR does not switch the current mall', async p => {
    await nav(p, 'go-m1-floor-3-lift');
    await p.getByText('عرفنا مكانك').first().waitFor();
    await nav(p, 'go-m2-unknown');
    await p.getByText('هذا الرمز لا يخص هذا المول').first().waitFor();
    assert.equal(await p.evaluate(() => JSON.parse(sessionStorage['icon-ai.session']).mallId), 'm1');
    await p.getByRole('button', { name: /مصعد الثالث/ }).first().waitFor();
  });
  await check('platform shows per-question, per-chat and per-visitor costs', async p => {
    await p.evaluate(() => {
      const db = JSON.parse(localStorage['icon-ai.db']);
      db.usage = ['first', 'first', 'second'].map((conversationId, i) => ({
        id: 'unit-' + i, mallId: 'm1', at: Date.now(), model: 'fast-a', visitorId: 'one',
        conversationId, n: 1, inTok: 1000, outTok: 1000, cost: 0.006, blocked: 0, visitors: 1, convs: 1,
      }));
      localStorage['icon-ai.db'] = JSON.stringify(db);
    });
    await nav(p, 'platform-usage');
    await p.reload();
    const costs = p.locator('main dl.kv dd');
    await costs.first().waitFor();
    assert.deepEqual((await costs.allTextContents()).slice(0,4).map(x => parseFloat(x)), [0.006, 0.009, 0.018, 1.5]);
  }, 'u-super');
  await check('old local data survives until explicit reset', async p => {
    const data = await p.evaluate(() => {
      const old = JSON.stringify({ v: 6, coupons: [{ code: 'KEEP' }] });
      localStorage['icon-ai.db'] = old;
      return old;
    });
    await p.reload();
    assert.ok(await p.evaluate(raw => localStorage['icon-ai.db'] === raw, data));
    assert.ok(await p.getByRole('button', { name: 'ابدأ ببيانات جديدة' }).isDisabled());
    const download = p.waitForEvent('download');
    await p.locator('a[download]').click();
    const file = await download;
    const { readFile } = await import('node:fs/promises');
    assert.equal(await readFile(await file.path(), 'utf8'), data);
    await p.getByRole('checkbox').check();
    await p.getByRole('button', { name: 'ابدأ ببيانات جديدة' }).click();
    await p.locator('#hq').waitFor();
    assert.ok(await p.evaluate(() => JSON.parse(localStorage['icon-ai.db']).v > 6));
  });
} finally { await browser.close(); server.close(); }
if (errors.length) throw Error(errors.join(', '));
