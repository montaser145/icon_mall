import assert from 'node:assert/strict';
import { serve, launch, URL0 } from './lib.mjs';
const server = await serve(),
  browser = await launch();
try {
  for (const lang of ['ar', 'en']) {
    const p = await browser.newPage({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      reducedMotion: 'reduce',
    });
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.setDefaultTimeout(13000);
    await p.route(/fonts\.(googleapis|gstatic)/, (r) => r.abort());
    await p.addInitScript(
      (lang) =>
        sessionStorage.setItem('icon-ai.session', JSON.stringify({ visitorId: 'vtest', lang, mallId: 'm1', demo: false })),
      lang,
    );
    await p.goto(URL0 + '#v-tour');
    const at = (s) => p.locator(s),
      tap = (s) => at(s).tap();
    await at('[data-rendered=model]').waitFor();
    assert.equal(await at('.vn').isVisible(), false, 'map owns viewport');
    assert.equal(await at('.tour-sheet').count(), 1);
    assert.deepEqual(await at('.floor-row button').allTextContents(), [
      lang === 'ar' ? 'الكل' : 'All',
      'G',
      '1',
      '2',
      '3',
      '4',
      '5',
    ]);
    for (const [width, height] of [
      [320, 568],
      [375, 667],
      [390, 844],
      [430, 932],
      [568, 320],
      [844, 390],
      [1366, 900],
    ]) {
      await p.setViewportSize({ width, height });
      await p.waitForTimeout(300);
      const failures = await p.evaluate(() => {
        const problems = [];
        for (const node of document.querySelectorAll(
          '.floor-row button,.tour-full,.tour-tools button,.tour-head button,.tour-find,.tour-foot button,.tour-switch button',
        )) {
          const b = node.getBoundingClientRect();
          if (
            !b.width ||
            b.left < -0.5 ||
            b.right > innerWidth + 0.5 ||
            b.top < 0 ||
            b.bottom > innerHeight + 0.5 ||
            !node.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2))
          )
            problems.push(node.outerHTML.slice(0, 60));
        }
        const title = document.querySelector('.tour-head h1');
        if (title.offsetHeight > parseFloat(getComputedStyle(title).lineHeight) + 1) problems.push('wrapped title');
        const canvas = document.querySelector('canvas'),
          box = canvas.getBoundingClientRect();
        if (box.height < 170 || canvas.clientWidth < 220) problems.push('map too small');
        if (document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight + 1)
          problems.push('overflow');
        return problems;
      });
      assert.deepEqual(failures, [], lang + ' ' + width + ' ' + failures);
      if (process.env.SHOTS) await p.screenshot({ path: '/tmp/m63-' + lang + width + '.png', scale: 'css' });
    }
    await p.setViewportSize({ width: 390, height: 844 });
    const c = await p.context().newCDPSession(p);
    async function swipe(dy) {
      const b = await at('.sheet-grip').boundingBox();
      const send = (type, k) =>
        c.send('Input.dispatchTouchEvent', {
          type,
          touchPoints: k === null ? [] : [{ x: b.x + b.width / 2, y: b.y + b.height / 2 + dy * k, id: 1 }],
        });
      await send('touchStart', 0);
      for (let i = 1; i <= 5; i++) await send('touchMove', i / 5);
      await send('touchEnd', null);
      await p.waitForTimeout(250);
    }
    await swipe(-100);
    assert.ok(await at('.sheet-list').isVisible());
    await swipe(90);
    assert.equal(await at('.sheet-list').isVisible(), false);
    await tap('.tour-full');
    await at('.tour-sheet').waitFor({ state: 'hidden' });
    await tap('.tour-full');
    await at('.floor-row button').last().tap();
    await at('.tour-choices select').selectOption('KFC');
    await at('.tour-card').waitFor();
    assert.match(await at('.tour-card').innerText(), /KFC/);
    if (process.env.SHOTS) await p.screenshot({ path: '/tmp/m63-' + lang + 'store.png', scale: 'css' });
    await tap('.tour-options');
    await tap('.map-language');
    await at('.tour-head h1')
      .filter({ hasText: lang === 'ar' ? 'Mall map' : 'خريطة المول' })
      .waitFor();
    assert.equal(await at('.tour-choices select').inputValue(), 'KFC');
    await tap('.tour-options');
    await tap('.map-language');
    await at('.tour-head h1')
      .filter({ hasText: lang === 'en' ? 'Mall map' : 'خريطة المول' })
      .waitFor();
    await tap('.tour-back');
    await at('.tour-card').waitFor({ state: 'hidden' });
    await tap('.tour-back');
    await at('.floor-all[aria-pressed=true]').waitFor();
    assert.equal(await p.evaluate(() => history.state?.depth || 0), 0, 'map back restores the initial history entry');
    await tap('.tour-foot button');
    await at('#dq').waitFor();
    assert.deepEqual(errors, []);
    console.log(lang, 'responsive map, controls, sheet drag, focus, back, directory passed');
    await p.close();
  }
} finally {
  await browser.close();
  server.close();
}
