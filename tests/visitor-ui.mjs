import assert from 'node:assert/strict';
import { launch, nav, open, serve } from './lib.mjs';

const server = await serve(), browser = await launch();
try {
  for (const lang of ['ar', 'en']) {
    const p = await open(browser, { lang, w: 390, h: 844 });
    p.setDefaultTimeout(3500);
    try {
      const first = p.locator('.rail .tile').first();
      await first.waitFor();
      const area = await first.boundingBox(), bar = await p.locator('.vn').boundingBox();
      assert.ok(area.y + 106 < bar.y, 'Show the first offer image above the mobile navigation');
      const heart = p.locator('.rail [aria-pressed]').first();
      const title = await first.locator('h3').innerText();
      await heart.click();
      await p.locator('.rail [aria-pressed=true]').first().waitFor();
      assert.equal(await p.locator('#hq').isVisible(), true);
      await p.reload();
      await p.locator('.rail [aria-pressed=true]').first().waitFor();
      await nav(p, 'v-saved');
      await p.getByText(title, { exact: true }).first().waitFor();
      await nav(p, 'v-offers');
      const q = p.locator('#offer-search'), cards = p.locator('.tiles .tile');
      await q.waitFor();
      const all = await cards.count();
      const store = await cards.first().locator('.mute').innerText();
      await q.fill(store);
      assert.ok(await cards.count() > 0);
      assert.ok((await cards.locator('.mute').allInnerTexts()).every(name => name === store));
      await p.locator('.offer-search button').click();
      assert.ok(await q.evaluate(input => input === document.activeElement));
      assert.equal(await cards.count(), all);
      await q.fill(lang === 'ar' ? 'بيتزا' : 'pizza');
      assert.ok(await cards.count() > 0 && await cards.count() < all);
      assert.match(await cards.first().innerText(), /بيتزا|pizza/i);
      await p.locator('.open-filters').click();await p.locator('#op').selectOption('30');await p.locator('.sheet-actions .main').click();
      await p.locator('.offers-empty').waitFor();
      assert.equal(await cards.count(), 0);
      await p.locator('.reset-offers').click();
      assert.equal(await q.inputValue(), '');
      assert.equal(await cards.count(), all);
      await q.fill(title);
      await p.locator('.tiles [aria-pressed=true]').first().click();
      await p.locator('.tiles [aria-pressed=false]').first().waitFor();
      await cards.first().click();
      await p.waitForURL(/#v-offer-/);
      await p.goBack();
      await q.waitFor();
      assert.equal(await q.inputValue(), title);
      await nav(p, 'v-saved');
      assert.equal(await p.getByText(title, { exact: true }).count(), 0);
      await nav(p, 'v-chat');
      const suggested = p.locator('.chat-intro .sugg button').first();
      const prompt = await suggested.innerText();
      await suggested.click();
      await p.locator('.me').first().waitFor();
      await p.locator('.bot').first().waitFor();
      assert.equal(await p.locator('.me').first().innerText(), prompt);
      assert.equal(await p.locator('.chat-intro').count(), 0);
      await p.locator('#cq').fill('test');
      assert.notEqual(await p.locator('#cq').evaluate(el => getComputedStyle(el).color), await p.locator('.ask form').evaluate(el => getComputedStyle(el).backgroundColor));
      assert.deepEqual(p.errs, []);
      console.log(lang, 'mobile discovery, favourites, filtering and return navigation passed');
    } finally { await p.context().close(); }
  }
} finally { await browser.close(); server.close(); }
