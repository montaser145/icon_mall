import { serve, launch, URL0 } from './lib.mjs';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const server = await serve(),
  browser = await launch(),
  errors = [];
try {
  for (const lang of ['ar', 'en']) {
    const ar = lang === 'ar';
    const p = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
      reducedMotion: ar ? 'no-preference' : 'reduce',
    });
    const el = (s) => p.locator(s),
      tap = async (s) => {
        await el(s).first().tap();
        await p.waitForTimeout(125);
      };
    const shot = async (n) => {
      if (process.env.SHOTS) await p.screenshot({ path: '/tmp/agent-' + lang + n + '.png', scale: 'css' });
    };
    const visible = async (s) =>
      assert.ok(
        await el(s).evaluate((b) => {
          const r = b.getBoundingClientRect();
          return (
            r.top >= 0 &&
            r.bottom <= innerHeight + 1 &&
            b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
          );
        }),
        s + ' not reachable at ' + JSON.stringify(p.viewportSize()),
      );
    p.on('pageerror', (e) => errors.push(e.message));
    p.setDefaultTimeout(5000);
    await p.route(/fonts\.(googleapis|gstatic)/, (r) => r.abort());
    await p.addInitScript(
      (lang) =>
        !sessionStorage.getItem('icon-ai.session') &&
        sessionStorage.setItem('icon-ai.session', JSON.stringify({ visitorId: 'test71', mallId: 'm1', demo: false, lang })),
      lang,
    );
    await p.goto(URL0 + '#v-chat');
    await el('#cq').waitFor();
    assert.equal(await el('[data-task]').count(), 6);
    assert.equal(await el('textarea#cq').count(), 1);
    await p.waitForFunction(() =>
      [...document.querySelectorAll('.agent-guide use,.agent-tasks use')].every((el) => el.getBBox().width > 0),
    );
    await p.evaluate(readFileSync('node_modules/axe-core/axe.min.js', 'utf8'));
    const audit = async () =>
      assert.deepEqual(
        await p.evaluate(async () =>
          (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] })).violations.map((v) => [
            v.id,
            v.nodes.map((n) => n.target),
          ]),
        ),
        [],
      );
    await audit();
    const sizes = [
      [320, 568],
      [360, 740],
      [375, 667],
      [390, 844],
      [430, 932],
      [844, 390],
      [1366, 900],
    ];
    for (const [width, height] of sizes) {
      await p.setViewportSize({ width, height });
      await p.waitForTimeout(130);
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth && document.querySelectorAll('[data-task]').length === 6,
        ),
      );
      await visible('#cq');
      await visible('.agent-mic');
      await visible('[data-task=plan]');
      await shot('home' + width);
    }
    await p.setViewportSize({ width: 390, height: 844 });
    for (const task of ['food', 'shop', 'gift', 'way', 'save', 'plan']) {
      await tap('[data-task=' + task + ']');
      await el('.agent-panel').waitFor();
      await shot(task);
      await audit();
      await p.keyboard.press('Escape');
      await el('.agent-panel').waitFor({ state: 'hidden' });
    }
    await tap('[data-task=way]');
    await el('.agent-panel input').fill('KFC');
    assert.equal(await el('.agent-rows button').count(), 1);
    await tap('.agent-rows button');
    await el('canvas[data-route],.tour-map').first().waitFor({ timeout: 15000 });
    assert.match(await el('.map-title').innerText(), /KFC/);
    await p.goBack();
    await el('#cq').waitFor();
    await tap('[data-task=plan]');
    for (const stop of ['shoes', 'coffee', 'deal']) await tap('[data-stop=' + stop + ']');
    assert.ok(await el('[data-stop=kids]').isDisabled());
    await tap('.agent-run');
    assert.equal(await el('.agent-rows button').count(), 3);
    await tap('[data-stop=shoes]');
    await el('.bot').first().waitFor();
    assert.match(await el('.bot').innerText(), /حذاء|shoe/i);
    await tap('.agent-actions');
    await audit();
    await tap('[data-task=plan]');
    assert.equal(await el('.agent-rows button').count(), 3);
    await tap('[data-stop=coffee]');
    await el('.bot').nth(1).waitFor();
    assert.match(await el('.bot').nth(1).innerText(), /لاتيه|قهوة|coffee|latte/i);
    await tap('.agent-new');
    await el('.chat-intro').waitFor();
    for (const [task, choice, match] of [
      ['shop', 'coat', /معطف|coat/i],
      ['gift', 'dessert', /كنافة|knafeh/i],
      ['save', 'pizza', /بيتزا|pizza/i],
    ]) {
      await tap('[data-task=' + task + ']');
      await tap('[data-choice=' + choice + ']');
      await tap('.agent-run');
      await el('.bot').waitFor();
      assert.match(await el('.bot').innerText(), match);
      await tap('.agent-new');
      await el('.chat-intro').waitFor();
    }
    await el('#cq').focus();
    await p.setViewportSize({ width: 390, height: 365 });
    await el('.agent.compact').waitFor();
    await visible('#cq');
    assert.equal(await el('.vn').isVisible(), false);
    await p.setViewportSize({ width: 390, height: 844 });
    await el('#cq').fill('بيتزا');
    await el('#cq').press('Shift+Enter');
    await el('#cq').pressSequentially('test');
    assert.match(await el('#cq').inputValue(), /\ntest/);
    await el('#cq').fill('');
    await tap('.agent-mic');
    await tap('.agent-voice');
    await tap('.agent-voice');
    assert.match(await el('#cq').inputValue(), /بيتزا|pizza/i);
    await el('#cq').fill('');
    await tap('.agent-mic');
    await tap('.agent-sample');
    assert.ok(await el('#cq').inputValue());
    assert.equal(await el('.me').count(), 0);
    await el('#cq').fill('');
    await tap('.agent-photo');
    await el('.agent-panel input[type=file]').setInputFiles({
      name: 'sample.png',
      mimeType: 'image/png',
      buffer: await p.screenshot(),
    });
    await el('.agent-panel img').waitFor();
    await tap('.agent-subject');
    assert.ok(await el('#cq').inputValue());
    assert.equal(await el('.me').count(), 0);
    await el('#cq').fill('');
    await tap('[data-task=food]');
    await tap('[data-choice=pizza]');
    await el('.agent-limit').fill('0');
    assert.ok(await el('.agent-run').isDisabled());
    await el('.agent-limit').fill(ar ? '٨٠' : '80');
    await tap('.agent-run');
    await el('.bot .tile').first().waitFor();
    assert.match(await el('.me').innerText(), /80/);
    for (const [width, height] of sizes) {
      await p.setViewportSize({ width, height });
      await p.waitForTimeout(160);
      await visible('#cq');
      if (height >= 568) {
        await visible('.agent-claim .btn');
      }
      await shot('offer' + width);
    }
    await p.setViewportSize({ width: 375, height: 667 });
    await audit();
    await tap('.agent-route');
    await el('canvas[data-route],.tour-map').first().waitFor({ timeout: 15000 });
    assert.match(p.url(), /v-tour-s22/);
    await tap('.route-action');
    await el('#cq').waitFor();
    await tap('.agent-claim .btn');
    await el('.ticket').first().waitFor();
    assert.match(await el('main').innerText(), /بيتزا|pizza/i);
    await p.goBack();
    await el('#cq').waitFor();
    await tap('.agent-new');
    await el('.chat-intro').waitFor();
    await p.evaluate(() => {
      const s = JSON.parse(sessionStorage['icon-ai.session']);
      sessionStorage.setItem('icon-ai.session', JSON.stringify({ ...s, slow: true }));
    });
    await p.reload();
    await el('#cq').fill('pizza');
    await el('#cq').press('Enter');
    await tap('.agent-stop');
    await p.waitForTimeout(1400);
    assert.equal(await el('.bot').count(), 0);
    await el('.agent-cancelled').waitFor();
    await tap('.agent-cancelled button');
    await el('.bot .tile').waitFor();
    assert.equal(await el('.me').count(), 1);
    await p.close();
    console.log(lang, 'seven sizes, shortcuts, accessible sheets, mock input, coupon, stop and retry passed');
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
