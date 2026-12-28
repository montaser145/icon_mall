import assert from 'node:assert/strict';
import { launch, serve, URL0 } from './lib.mjs';
import { readFileSync } from 'node:fs';
const server = await serve(),
  b = await launch();
try {
  const p = await b.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    reducedMotion: 'reduce',
  });
  p.setDefaultTimeout(17000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.route(/fonts\.(googleapis|gstatic)/, (r) => r.abort());
  await p.addInitScript(() => {
    if (!sessionStorage.getItem('icon-ai.session'))
      sessionStorage.setItem(
        'icon-ai.session',
        JSON.stringify({ visitorId: 'touch', lang: 'ar', mallId: 'm1', demo: false }),
      );
  });
  const at = (s) => p.locator(s),
    tap = (s) => at(s).tap();
  await p.goto(URL0 + '#go-m1-floor-3-lift');
  await p
    .getByRole('button', { name: /مصعد الثالث/ })
    .first()
    .waitFor();
  await p.goto(URL0 + '#v-chat');
  await at('#cq').fill('وين كنتاكي؟');
  await at('#cq').press('Enter');
  await p.getByRole('button', { name: 'شاهد الموقع على المجسّم' }).tap();
  const canvas = at('canvas[data-rendered=model]');
  await canvas.waitFor();
  assert.equal(await at('.tour-choices select').inputValue(), 'KFC');
  await tap('.map-toggle');
  await at('.tour-map').waitFor();
  await tap('.map-toggle');
  await canvas.waitFor();
  assert.equal(await at('.tour-choices select').inputValue(), 'KFC');
  await tap('.route-action');
  await at('canvas[data-route]').waitFor();
  await tap('.map-toggle');
  await at('.map-form').waitFor();
  assert.match(await at('.map-form p').innerText(), /نقطة الانتقال/);
  const select = at('.map-form select');
  assert.equal(await select.first().inputValue(), 'here');
  assert.match(await at('.map-title').innerText(), /الثالث/);
  await select.last().selectOption('stairs');
  assert.ok((await at('.tour-walk').getAttribute('points')).split(' ').length > 1);
  assert.match(await at('.map-title').innerText(), /الدرج/);
  await tap('.route-step');
  assert.match(await at('.map-title').innerText(), /KFC/);
  await select.first().selectOption('5:Pizza');
  assert.equal(await select.count(), 1);
  await p.evaluate(readFileSync('node_modules/axe-core/axe.min.js', 'utf8'));
  const axe = async () =>
    assert.deepEqual(
      await p.evaluate(async () =>
        (
          await window.axe.run(document.querySelector('.mall-tour'), {
            runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
          })
        ).violations.map((v) => v.id),
      ),
      [],
    );
  await axe();
  await tap('.map-toggle');
  await tap('.route-action');
  await tap('.floor-all');
  await tap('.tour-full');
  await at('.tour-sheet').waitFor({state:'hidden'});
  assert.equal(await at('.vn').isVisible(), false);
  const c = await p.context().newCDPSession(p);
  const touch = (type, coords) =>
    c.send('Input.dispatchTouchEvent', { type, touchPoints: coords.map(([x, y], id) => ({ x, y, id })) });
  const pause = () => p.waitForTimeout(320);
  const snap = async () => {
    await pause();
    return canvas.screenshot();
  };
  let previous = await snap();
  async function changed(label) {
    const next = await snap();
    assert.ok(!next.equals(previous), label);
    previous = next;
  }
  await touch('touchStart', [
    [130, 320],
    [240, 320],
  ]);
  await touch('touchMove', [
    [85, 320],
    [290, 320],
  ]);
  await touch('touchEnd', []);
  await changed('pinch');
  await touch('touchStart', [
    [100, 320],
    [210, 320],
  ]);
  await touch('touchMove', [
    [155, 350],
    [265, 350],
  ]);
  await touch('touchEnd', []);
  await changed('pan');
  for (let i = 0; i < 2; i++) {
    await touch('touchStart', [[190, 390]]);
    await touch('touchEnd', []);
  }
  await changed('double tap');
  assert.equal(await at('.tour-choices select').count(), 0);
  await tap('.tour-full');
  await tap('.tour-options');
  previous = await snap();
  await tap('[data-action=top]');
  await changed('top');
  await tap('[data-action=reset]');
  await changed('reset');
  assert.equal(await at('.vn').isVisible(), false);
  assert.equal(await at('.tour-sheet').isVisible(), true);
  await p.setViewportSize({ width: 320, height: 568 });
  previous = await snap();
  await touch('touchStart', [[140, 330]]);
  for (let k = 1; k <= 5; k++) await touch('touchMove', [[140, 330 - 24 * k]]);
  await touch('touchEnd', []);
  await pause();
  await changed('vertical tilt');
  assert.equal(await p.evaluate(() => window.scrollY), 0, 'immersive map stays put');
  await p.goto(URL0 + '#v-tour-s11');
  await at('.tour-card').waitFor();
  assert.equal(await at('.tour-profile').count(), 0);
  await p.goto(URL0 + '#v-tour-s22');
  await at('.tour-profile').waitFor();
  assert.match(await at('.tour-profile').innerText(), /صفحة المحل/);
  await p.getByRole('button', { name: 'شارك الموقع', exact: true }).tap();
  await p.locator('input[readonly]').first().waitFor();
  assert.ok((await p.locator('input[readonly]').first().inputValue()).endsWith('#v-tour-s22'));
  await p.keyboard.press('Escape');
  await tap('.tour-profile button:last-child');
  await p.waitForURL(/#v-store-s22/);
  await p.goBack();
  await at('.tour-profile').waitFor();
  await p.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type === 'webgl2' ? null : get.call(this, type, ...args);
    };
  });
  await p.reload();
  await p.evaluate(readFileSync('node_modules/axe-core/axe.min.js', 'utf8'));
  await at('.tour-error').waitFor();
  await at('.tour-map').waitFor();
  assert.equal(await at('.tour-choices select').inputValue(), '@s22');
  await axe();
  assert.deepEqual(errors, []);
  console.log(
    'Assistant, QR, 2D/3D, transfers, touch gestures, scroll, access, shop links, entitlement and no WebGL passed',
  );
} finally {
  await b.close();
  server.close();
}
