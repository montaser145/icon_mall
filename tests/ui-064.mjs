import assert from 'node:assert/strict';
import { serve, launch, URL0 } from './lib.mjs';
import { readFileSync } from 'node:fs';
const server = await serve(),
  browser = await launch();
const errors = [];
try {
  for (const lang of ['ar', 'en']) {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      reducedMotion: lang === 'ar' ? 'no-preference' : 'reduce',
    });
    const at = (s) => page.locator(s),
      pause = (ms = 180) => page.waitForTimeout(ms),
      tap = async (s) => {
        await at(s).first().tap();
        await pause();
      };
    page.setDefaultTimeout(18000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(/fonts\.(googleapis|gstatic)/, (r) => r.abort());
    await page.addInitScript(
      (lang) =>
        sessionStorage.setItem('icon-ai.session', JSON.stringify({ visitorId: 'nav64', mallId: 'm1', lang, demo: false })),
      lang,
    );
    const check = (ok, m) => {
      if (!ok) {
        errors.push(lang + ' ' + m);
        console.error('FAIL', m);
      }
    };
    const shot = async (name) => {
      if (process.env.SHOTS) await page.screenshot({ path: '/tmp/nav64-' + lang + name + '.png', scale: 'css' });
    };
    const reachable = async (s) =>
      at(s)
        .first()
        .evaluate((n) => {
          const r = n.getBoundingClientRect();
          return (
            r.top >= 0 &&
            r.bottom <= innerHeight &&
            n.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
          );
        });
    await page.goto(URL0 + '#v-stores');
    await at('#dq').fill('KFC');
    await pause();
    check((await at('.vw').innerText()).includes('KFC'), 'KFC missing in directory');
    check((await at('.vw').innerText()).includes(lang === 'ar' ? 'الطابق الخامس' : 'Fifth floor'), 'missing floors');
    await page.goto(URL0 + '#v-tour');
    await at('[data-rendered=model]').waitFor();
    await tap('.tour-find');
    for (const query of ['وين بلاقي بيتزا؟', 'حمام', 'درج', 'مواقف', 'where can I find pizza?']) {
      await at('.tour-search input').fill(query);
      await pause(60);
      check((await at('.tour-search section button').count()) > 0, query);
    }
    await at('.tour-search input').fill('KFC');
    await tap('.tour-search section button');
    await pause(500);
    await tap('.route-action');
    await at('.map-form').waitFor();
    for (const [width, height] of [
      [390, 844],
      [320, 568],
      [375, 667],
      [430, 932],
      [568, 320],
      [844, 390],
      [1366, 900],
    ]) {
      await page.setViewportSize({ width, height });
      await pause(250);
      check(await reachable('.route-step'), 'hidden next step ' + width);
      check(await reachable('.route-action'), 'hidden end route ' + width);
      check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow ' + width);
      await shot('route' + width);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await pause(320);
    check(
      (await at('.floor-row [aria-pressed=true]').count()) === 0 ||
        (await at('.floor-row [aria-pressed=true]').innerText()) === 'G',
      'wrong departure floor',
    );
    check(
      await at('.map-title')
        .innerText()
        .then((t) => t.includes(lang === 'ar' ? 'الأرضي' : 'Ground')),
      'departure heading',
    );
    await tap('.map-toggle');
    check(await at('.map-form').isVisible(), 'route lost on switch');
    await at('.tour-map').waitFor();
    await tap('.map-toggle');
    await at('canvas[data-route]').waitFor();
    check(await at('.map-form').isVisible(), 'lost on return');
    if (errors.length) assert.fail(errors.join(' / '));
    await page.evaluate(readFileSync('node_modules/axe-core/axe.min.js', 'utf8'));
    const audit = async () =>
      assert.deepEqual(
        await page.evaluate(async () =>
          (
            await window.axe.run(document.querySelector('.mall-tour'), {
              runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
            })
          ).violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
        ),
        [],
      );
    await audit();
    await tap('.route-step');
    await pause(300);
    await shot('arrive');
    assert.match(await at('.map-title').innerText(), /KFC/);
    await tap('.follow-route');
    assert.equal(await at('.follow-route').getAttribute('aria-pressed'), 'true');
    await pause(500);
    await shot('follow');
    await tap('.replay-route');
    assert.match(await at('.map-title').innerText(), /المصعد|Elevator/);
    await tap('.locate-start');
    await at('.map-form select').last().selectOption('stairs');
    const length = Number(await at('canvas').getAttribute('data-route'));
    assert.ok(length > 1);
    await tap('.map-toggle');
    await at('.tour-walk').waitFor();
    assert.equal((await at('.tour-walk').getAttribute('points')).split(' ').length, length);
    assert.equal(await at('.map-form select').last().inputValue(), 'stairs');
    await shot('plan');
    const b = await at('.plan-viewport').boundingBox(),
      session = await page.context().newCDPSession(page);
    const touch = (type, d) =>
      session.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: d ? [-1, 1].map((k, i) => ({ x: b.x + b.width / 2 + k * d, y: b.y + b.height / 2, id: i + 1 })) : [],
      });
    await touch('touchStart', 40);
    for (let d = 55; d < 145; d += 15) await touch('touchMove', d);
    await touch('touchEnd');
    await pause(340);
    assert.ok(Number(await at('.plan-viewport').getAttribute('data-scale')) > 2);
    assert.equal(await page.evaluate(() => window.visualViewport.scale), 1);
    await tap('.plan-tools button:last-child');
    assert.equal(await at('.plan-viewport').getAttribute('data-scale'), '1.00');
    await tap('.route-step');
    await tap('.map-toggle');
    assert.match(await at('.map-title').innerText(), /KFC/);
    await tap('.route-action');
    await tap('.floor-all');
    await shot('main');
    for (const [width, height] of [
      [320, 568],
      [375, 667],
      [568, 320],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height });
      await pause(150);
      const sizes = await at('.floor-row button').evaluateAll((buttons) =>
        buttons.map((b) => {
          const r = b.getBoundingClientRect();
          return [r.width, r.height];
        }),
      );
      check(
        sizes.every(([w, h]) => w >= 44 && h >= 44),
        'floor targets ' + width + ' ' + JSON.stringify(sizes),
      );
    }
    await tap('.deck-toggle');
    await pause(680);
    await shot('exploded');
    assert.equal(await at('.deck-tag').count(), 6);
    for (let i = 0; i < 6; i++) check(await reachable('[data-deck="' + i + '"]'), 'floor ' + i + ' not tappable');
    await tap('[data-deck="5"]');
    await pause(450);
    await shot('five');
    assert.ok((await at('.tour-labels button:visible').count()) > 5);
    assert.ok((await at('.tour-labels button:visible:not(.mini-label)').count()) >= 4);
    await at('.tour-choices select').selectOption('Pizza');
    await pause(550);
    await shot('pizza');
    await tap('.sheet-grip');
    assert.equal(await at('.sheet-grip').getAttribute('aria-expanded'), 'true');
    assert.ok(await reachable('.route-action'));
    await tap('.sheet-grip');
    await tap('.set-here');
    await at('.tour-choices select').selectOption('KFC');
    await tap('.route-action');
    assert.equal(await at('.map-form select').first().inputValue(), '5:Pizza');
    assert.equal(await at('.route-step').count(), 0);
    await tap('.route-action');
    await tap('.tour-find');
    await shot('find');
    await tap('[data-filter="@services"]');
    await pause(380);
    await shot('services');
    assert.ok((await at('.tour-labels [data-key^="!"]:visible').count()) > 0);
    await tap('.clear-map-filter');
    await tap('.tour-find');
    await tap('[data-filter="restaurants"]');
    await shot('restaurants');
    await tap('.map-toggle');
    assert.ok((await at('[data-match]').count()) > 6);
    await tap('.tour-find');
    await at('.tour-search input').fill('KFC');
    await tap('.tour-search section button');
    await at('.tour-map').waitFor();
    assert.equal(await at('.tour-choices select').inputValue(), 'KFC');
    await page.goto(URL0 + '#v-tour-s22');
    await at('.tour-card .ib').waitFor();
    await tap('.tour-card .ib');
    assert.equal(await at('.tour-card .ib').getAttribute('aria-pressed'), 'true');
    await shot('pro');
    await audit();
    await page.goto(URL0 + '#v-tour-s11');
    await at('.tour-card')
      .filter({ hasText: /رؤيا|Roya/ })
      .waitFor();
    assert.equal(await at('.tour-card .ib').count(), 0);
    await page.goto(URL0 + '#v-chat');
    await at('#cq').fill('وين مطعم KFC؟ وكيف بوصل له من مكاني؟');
    await at('#cq').press('Enter');
    await page
      .getByRole('button', { name: lang === 'ar' ? 'خذني إليه' : 'Take me there' })
      .first()
      .tap();
    await at('canvas[data-route]').waitFor();
    await tap('.route-step');
    await at('canvas').dispatchEvent('webglcontextlost');
    await at('.tour-map').waitFor();
    assert.match(await at('.map-title').innerText(), /KFC/);
    await tap('.tour-error button');
    await at('canvas[data-route]').waitFor();
    assert.match(await at('.map-title').innerText(), /KFC/);
    console.log(
      lang,
      'directory, services, route visibility, pinch, transfer, 3D, floors, focus, filters, favourite, chat, fallback and accessibility passed',
    );
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
