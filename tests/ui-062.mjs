import { serve, launch, URL0 } from './lib.mjs';
import assert from 'node:assert/strict';
const server = await serve(),
  browser = await launch(),
  errors = [];
try {
  for (const lang of ['ar', 'en']) {
    const p = await browser.newPage({
      viewport: { width: 375, height: 667 },
      isMobile: true,
      hasTouch: true,
      reducedMotion: 'reduce',
      deviceScaleFactor: 2,
    });
    p.on('pageerror', (e) => errors.push(e.message));
    await p.route(/fonts\.(googleapis|gstatic)/, (r) => r.abort());
    await p.addInitScript(
      (l) =>
        sessionStorage.setItem(
          'icon-ai.session',
          JSON.stringify({ visitorId: 'visitor', lang: l, mallId: 'm1', demo: false }),
        ),
      lang,
    );
    p.setDefaultTimeout(12000);
    await p.goto(URL0);
    const at = (sel) => p.locator(sel);
    const check = (ok, msg) => {
      if (!ok) errors.push(lang + ' ' + msg);
    };
    await at('.hero .m svg').tap();
    await p.waitForTimeout(220);
    check(p.url().includes('#v-tour'), 'home tap');
    if (!p.url().includes('#v-tour')) await p.goto(URL0 + '#v-tour');
    const canvas = at('canvas[data-rendered=model]');
    await canvas.waitFor();
    for (const [width, height] of [
      [320, 568],
      [360, 640],
      [375, 667],
      [390, 844],
      [430, 932],
      [568, 320],
      [667, 375],
      [844, 390],
    ]) {
      await p.setViewportSize({ width, height });
      await p.waitForTimeout(160);
      check(
        await p.evaluate(() => {
          const n = document.querySelector('.vn'),
            bottom = n.offsetHeight ? n.getBoundingClientRect().top : innerHeight;
          return (
            document.documentElement.scrollWidth <= innerWidth &&
            [...document.querySelectorAll('.tour-head button,.tour-levels button,.tour-find')].every(
              (el) => el.scrollWidth <= el.clientWidth + 1,
            ) &&
            ['.tour-find', '.tour-tools', '.tour-levels', '.tour-options'].every((sel) => {
              const b = document.querySelector(sel)?.getBoundingClientRect();
              return b?.width && b.y >= 0 && b.bottom <= bottom;
            })
          );
        }),
        'controls ' + width,
      );
    }
    await p.setViewportSize({ width: 390, height: 844 });
    await at('.tour-find').tap();
    const input = at('.tour-search input');
    for (const word of ['البيتزا', 'مطاعم', 'كنتاكي', 'K.F.C', 'restaurants']) {
      await input.fill(word);
      check((await at('.tour-search section button').count()) > 0, 'missing ' + word);
    }
    await input.fill('مطاعم');
    await at('.show-matches').tap();
    assert.ok((await at('.tour-map [data-match]').count()) >= 6);
    await at('.tour-find').tap();
    await input.fill('KFC');
    await at('.tour-search section button').tap();
    await at('.tour-map').waitFor();
    await at('.map-toggle').tap();
    check(await at('.tour-find').isVisible(), 'persistent search');
    await at('.tour-options').tap();
    await at('.tour-hint').waitFor();
    await at('.tour-modes button').nth(1).tap();
    await at('.tour-options').tap();
    await at('.tour-hint').waitFor();
    await at('.tour-modes button').first().tap();
    check(await at('.tour-pin').isVisible(), 'preserve selection');
    if (!(await at('.tour-pin').isVisible())) await at('.tour-levels button').last().tap();
    else await at('.tour-pin').tap();
    check(
      await at('.tour-labels button:visible')
        .first()
        .evaluate((n) => n.offsetHeight >= 44),
      'label size',
    );
    await at('.tour-choices select').selectOption('KFC');
    await p.goBack();
    await p.waitForTimeout(180);
    check((await at('.tour-choices select').isVisible()) && !(await at('.tour-pin').isVisible()), 'back to floor');
    await p.goto(URL0 + '#v-tour');
    await canvas.waitFor();
    await canvas.dispatchEvent('webglcontextlost');
    await at('.tour-error').waitFor();
    check(await at('.tour-map').isVisible(), 'fallback plan');
    await p.close();
  }
  assert.deepEqual(errors, []);
  console.log('Touch, viewport, languages, search, history and WebGL fallback passed');
} finally {
  await browser.close();
  server.close();
}
