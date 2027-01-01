import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { launch, nav, open, serve, URL0 } from './lib.mjs';

const server = await serve(), browser = await launch();
const scripts = p => p.evaluate(() => performance.getEntriesByType('resource')
  .map(r => new URL(r.name)).filter(u => u.origin === location.origin && u.pathname.endsWith('.js'))
  .map(u => u.pathname.split('/').pop()));
const portals = files => files.map(f => f.split('-')[0]).filter(k => ['Merchant', 'MallAdmin', 'PlatformPortal'].includes(k));

async function check(options, run) {
  const p = await open(browser, options);
  p.setDefaultTimeout(5000);
  try {
    await run(p);
    assert.deepEqual(p.errs, []);
  } finally { await p.context().close(); }
}

try {
  // Count all actual local JavaScript resources including modulepreload requests.
  for (const path of ['', '#go-m1-floor-3-lift']) {
    await check({ path, w: 390, h: 844 }, async p => {
      await p.locator('#hq').waitFor();
      if (path) await p.getByRole('button', { name: /مصعد الثالث/ }).first().waitFor();
      const files = await scripts(p);
      assert.ok(files.length);
      let bytes = 0;
      for (const file of files) {
        assert.match(file, /^index-[\w-]+\.js$/);
        bytes += gzipSync(await readFile(new URL('../dist-demo/assets/' + file, import.meta.url))).length;
      }
      assert.ok(bytes <= 150000, 'Initial JS over budget: ' + bytes);
      console.log(path || 'Home', bytes, 'gzip bytes');
      await nav(p, 'v-chat');
      await p.locator('#cq').waitFor();
      assert.deepEqual(await scripts(p), files, 'Chat should be ready without another download');
      await nav(p, 'v-stores');
      await p.locator('#dq').waitFor();
      const directory = await scripts(p);
      assert.ok(directory.some(f => f.startsWith('visitorPages-')));
      assert.deepEqual(portals(directory), []);
      await nav(p, 'v-home');
      await nav(p, 'v-stores');
      await p.locator('#dq').waitFor();
      assert.deepEqual(await scripts(p), directory, 'Repeated navigation must reuse the loaded module');
    });
  }

  for (const [user, path, name] of [
    ['u-s22', '#shop-home', 'Merchant'], ['u-cash', '#shop-redeem', 'Merchant'],
    ['u-admin', '#admin-home', 'MallAdmin'], ['u-super', '#platform-home', 'PlatformPortal'],
  ]) {
    await check({ user, path }, async p => {
      await p.locator('.shell main').waitFor();
      assert.deepEqual(portals(await scripts(p)), [name]);
      assert.equal(await p.evaluate(() => document.activeElement.id), user === 'u-cash' ? 'rc' : 'main');
    });
  }
  await check({ path: '#admin-home' }, async p => {
    await p.locator('main.login').waitFor();
    assert.deepEqual(portals(await scripts(p)), []);
  });
  await check({ user: 'u-s22', path: '#admin-home', lang: 'en' }, async p => {
    await p.getByText('No access', { exact: true }).waitFor();
    assert.deepEqual(portals(await scripts(p)), []);
  });
  console.log('Portal isolation and sign-in guards passed');

  // Delay a real chunk request, then fail it once. Reload must recover the same route.
  const p = await open(browser, { lang: 'en' });
  try {
    p.setDefaultTimeout(5000);
    await p.locator('#hq').waitFor();
    let release;
    const blocked = new Promise(resolve => { release = resolve; });
    await p.route('**/visitorPages-*.js', async route => {
      await blocked;
      await route.abort();
    }, { times: 1 });
    await p.evaluate(() => { location.hash = 'v-stores'; });
    await p.locator('[data-loading-route][role=status]').waitFor();
    release();
    await p.getByRole('button', { name: 'Reload page' }).click();
    await p.locator('#dq').waitFor();
    assert.equal(p.url(), URL0 + '#v-stores');
    console.log('Loading, error and recovery passed');
  } finally { await p.context().close(); }
} finally { await browser.close(); server.close(); }
