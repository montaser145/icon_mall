import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch, open, serve } from './lib.mjs';

const axe = readFileSync(new URL('../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8');
const server = await serve(),
  browser = await launch();
try {
  for (const [lang, w, h] of [
    ['ar', 375, 812],
    ['en', 1366, 900],
  ]) {
    const p = await open(browser, { lang, w, h, path: '#v-stores', extra: { demo: false } });
    p.setDefaultTimeout(17000);
    await p.emulateMedia({ reducedMotion: 'reduce' });
    const button = p.getByRole('button', { name: lang === 'ar' ? 'جولة ثلاثية الأبعاد' : '3D tour' });
    await button.waitFor();
    assert.equal(
      await p.evaluate(() => performance.getEntriesByType('resource').some((r) => /three-core|MallTour/.test(r.name))),
      false,
    );
    await button.click();
    const canvas = p.locator('.tour-stage canvas');
    await p.locator('[data-rendered=model]').waitFor();
    const original = await canvas.screenshot();
    await p.locator('.tour-options').click();
    await p.locator('.tour-modes button').nth(1).click();
    await p.locator('[data-rendered=exterior]').waitFor();
    assert.ok(!original.equals(await canvas.screenshot()), 'exterior is a separate view');
    await p.locator('.tour-options').click();
    await p.locator('.tour-modes button').first().click();
    await p.locator('[data-rendered=model]').waitFor();
    await p.locator('.tour-find').click();
    const search = p.locator('.tour-search input');
    await search.fill('zzzz');
    assert.equal(await p.locator('.tour-search section button').count(), 0);
    await search.fill(lang === 'ar' ? 'هايبر' : 'hyper');
    assert.equal(await p.locator('.tour-search section button').count(), 2);
    await search.fill(lang === 'ar' ? 'كنتاكي' : 'kfc');
    await p.locator('.tour-search section button').click();
    assert.equal(await p.locator('.tour-choices select').inputValue(), 'KFC');
    assert.equal(await p.locator('.tour-levels button').last().getAttribute('aria-pressed'), 'true');
    await p.locator('.floor-all').first().click();
    const box = await canvas.boundingBox();
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2 - 26;
    await p.mouse.move(x, y);
    await p.mouse.down();
    await p.mouse.move(x + 62, y + 23, { steps: 4 });
    await p.mouse.up();
    assert.ok(!original.equals(await canvas.screenshot()), 'drag rotates the model');
    const tools = p.locator('.tour-tools button');
    await tools.nth(2).click();
    await p.locator('[data-action=in]').click();
    assert.ok(!original.equals(await canvas.screenshot()), 'zoom changes the model');
    await tools.nth(2).click();
    await p.mouse.click(x, y);
    const levels = p.locator('.tour-levels button');
    await p.locator('.tour-levels button[aria-pressed=true]').waitFor();
    await p.locator('.floor-all').first().click();
    let count = 0;
    for (let i = 0; i < 6; i++) {
      await levels.nth(i).click();
      const choices = p.locator('.tour-choices select');
      await choices.waitFor();
      const names = await choices.locator('option').allTextContents();
      count += names.length - 1;
      assert.ok(names.length > 1);
      const labels = p.locator('.tour-labels button:visible');
      await labels.first().waitFor();
      const name = await labels.first().getAttribute('data-key');
      const title=await labels.first().getAttribute('aria-label');
      await labels.first().click();
      assert.equal(await choices.locator('option:checked').textContent(),title);
      assert.equal(await choices.inputValue(), name);
      await p.locator('.tour-pin').click();
      assert.equal(await choices.inputValue(), '');
      await choices.selectOption(names.at(-1));
      assert.ok((await p.locator('.tour-pin').innerText()).includes(names.at(-1)));
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await p.locator('.tour-choices select').selectOption('KFC');
    assert.ok((await p.locator('.tour-pin').innerText()).includes('KFC'));
    await p.evaluate(axe);
    const check = async () =>
      assert.deepEqual(
        await p.evaluate(async () =>
          (
            await window.axe.run(document.querySelector('.mall-tour'), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] })
          ).violations.map((v) => v.id),
        ),
        [],
      );
    await check();
    await p.locator('.tour-options').click();
    await p.locator('.tour-modes button').last().click();
    await p.locator('[data-rendered=hall]').waitFor();
    let last = await canvas.screenshot();
    for (let i = 0; i < 6; i++) {
      await levels.nth(i).click();
      const shot = await canvas.screenshot();
      assert.ok(!shot.equals(last), 'floor ' + i + ' must change atrium viewpoint');
      last = shot;
    }
    await check();
    await canvas.dispatchEvent('webglcontextlost');
    await p.locator('.tour-error').waitFor();
    await p.locator('.tour-choices select').selectOption('Pizza');
    await p.locator('.tour-error button').click();
    await p.locator('[data-rendered=hall]').waitFor();
    await p.locator('.tour-foot button').click();
    await button.waitFor();
    assert.equal(await canvas.count(), 0);
    assert.deepEqual(p.errs, []);
    console.log(lang, w, 'six floors,', count, 'locations, picking, camera, accessibility, WebGL recovery and navigation passed');
    await p.context().close();
  }
} finally {
  await browser.close();
  server.close();
}
