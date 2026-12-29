import assert from 'node:assert/strict';
import { launch, open, serve } from './lib.mjs';

const server = await serve(), browser = await launch();
async function check(user, path, lang, run) {
  const p = await open(browser, { user, path: '#' + path, lang, w: 390, h: 844 });
  p.setDefaultTimeout(4000);
  try {
    await p.locator('main h1').first().waitFor();
    await run(p);
    assert.deepEqual(p.errs, []);
    console.log('ok', user, path, lang);
  } finally { await p.context().close(); }
}
try {
  for (const lang of ['ar', 'en']) {
    await check('u-s22', 'shop-home', lang, async p => {
      const period = p.locator('.period-switch button'), chart = p.locator('.offer-performance .days i');
      assert.equal(await chart.count(), 7);
      const initial = Number((await p.locator('.views-total').innerText()).replaceAll(',', ''));
      await period.last().click();
      assert.equal(await chart.count(), 30);
      const monthly = Number((await p.locator('.views-total').innerText()).replaceAll(',', ''));
      const sum = await chart.evaluateAll(bars => bars.reduce((n, bar) => n + Number(bar.title.split(': ').at(-1)), 0));
      assert.equal(monthly, sum);
      assert.ok(monthly >= initial);
      const lead = p.locator('.lead-offer');
      const title = (await lead.locator('b').innerText()).replace('↗','').trim();
      await lead.click();
      await p.waitForURL(/#shop-offer-/);
      await p.getByText(title,{exact:false}).first().waitFor();
      await p.goBack();
      await lead.waitFor();
      await p.locator('.live-offers button.li').first().click();
      await p.waitForURL(/#shop-offer-/);
      await p.goBack();
      await p.locator('.offer-performance').waitFor();
      assert.equal(await chart.count(), 30);
      await p.locator('.staff-dock [data-key=products]').click();
      await p.waitForURL(/#shop-products/);
      await p.locator('.menu').click();
      await p.locator('.drawer [aria-current=page]').waitFor();
      await p.keyboard.press('Escape');
      await p.locator('.drawer').waitFor({ state: 'hidden' });
      await p.locator('.menu').click();
      await p.locator('.drawer .close-menu').click();
      assert.equal(await p.locator('.drawer').count(), 0);
    });
    await check('u-emp', 'shop-home', lang, async p => {
      assert.equal(await p.locator('.offer-performance').count(), 0);
      assert.equal(await p.locator('.store-snapshot .stat').count(), 2);
      assert.doesNotMatch(await p.locator('.store-snapshot').innerText(), /اشتراك|plan/i);
      await p.locator('.staff-dock [data-key=redeem]').click();
      await p.locator('#rc').waitFor();
      await p.locator('.menu').click();
      await p.locator('.drawer [aria-current=page]').waitFor();
      await p.setViewportSize({ width: 1280, height: 800 });
      await p.locator('.drawer').waitFor({ state: 'detached' });
      await p.locator('.side [aria-current=page]').waitFor();
      assert.equal(await p.locator('.workspace').getAttribute('inert'), null);
      await p.locator('.side button.nav').first().click();
      await p.waitForURL(/#shop-home/);
    });
    await check('u-cash', 'shop-redeem', lang, async p => {
      const input = p.locator('#rc'), check = p.locator('button[type=submit]');
      await input.fill('123');
      await input.press('Enter');
      assert.equal(await input.isVisible(), true);
      await input.fill('a١٢٣٤٥');
      assert.equal(await input.inputValue(), 'A12345');
      assert.equal(await p.locator('.code-steps .filled').count(), 6);
      await input.fill('A00000');
      await check.click();
      await p.locator('[data-result=invalid]').waitFor();
      await p.locator('.result-actions button').last().click();
      assert.equal(await input.inputValue(), '');
      assert.equal(await p.locator('.code-steps .filled').count(), 0);
      assert.equal(await p.locator('.staff-dock [data-key=offers]').count(), 0);
    });
    await check('u-admin', 'admin-home', lang, async p => {
      const item = p.locator('.queue-item h3'), first = await item.innerText();
      await p.locator('.next-review').click();
      const next = await item.innerText();
      assert.notEqual(next, first);
      await p.locator('.prev-review').click();
      assert.equal(await item.innerText(), first);
      await p.locator('.next-review').click();
      await p.locator('.queue-item .btn.main').click();
      const dialog = p.getByRole('dialog');
      await dialog.waitFor();
      assert.ok((await dialog.innerText()).includes(next));
      await p.keyboard.press('Escape');
      await p.locator('.staff-dock [data-key=stores]').click();
      await p.waitForURL(/#admin-stores/);
    });
    await check('u-fin', 'admin-home', lang, async p => {
      assert.equal(await p.locator('.next-review,.staff-dock [data-key=moderation]').count(), 0);
      await p.locator('.staff-dock [data-key=finance]').click();
      await p.waitForURL(/#admin-finance/);
    });
    await check('u-super', 'platform-home', lang, async p => {
      const budget = p.locator('.platform-budget');
      const [spent, cap, remaining] = await budget.locator('bdi').allInnerTexts();
      const number = s => Number(s.replace(/[^0-9.]/g, ''));
      assert.ok(Math.abs(number(spent) + number(remaining) - number(cap)) < 0.011);
      assert.ok(await budget.locator('.spend-outlook[data-warning]').isVisible());
      await budget.locator('button').click();
      await p.waitForURL(/#platform-usage/);
      await p.goBack();
      await p.locator('.mall-costs button').first().click();
      await p.waitForURL(/#platform-mall-/);
    });
  }
} finally { await browser.close(); server.close(); }
