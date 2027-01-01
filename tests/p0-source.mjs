// Keep both builds on one test origin. A namespace leak must be observable even after reload.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, preview } from 'vite';
import { launch } from './lib.mjs';

const outDir = await mkdtemp(join(tmpdir(), 'icon-p0-'));
let server, browser;
try {
  const live = await build({ logLevel: 'silent', build: { write: false } });
  const modules = live.output.flatMap(file => Object.keys(file.modules ?? {}));
  assert.ok(modules.some(m => m.endsWith('/src/identity/api.ts')));
  assert.deepEqual(modules.filter(m => /\/src\/(demo\.tsx|data\/store\.ts|App\.tsx)$/.test(m)), []);
  const options = { mode: 'demo', logLevel: 'silent', build: { outDir } };
  process.env.VITE_DATA_SOURCE = 'remote';
  await assert.rejects(build(options), /Unavailable data source: remote/);
  process.env.VITE_DATA_SOURCE = 'isolated';
  await build(options);
  server = await preview({ ...options, preview: { host: '127.0.0.1', port: 4277 } });
  browser = await launch();
  const p = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  await p.route(/fonts\./, r => r.abort());
  await p.addInitScript(() => {
    if (localStorage.getItem('icon-ai.db')) return;
    for (const key of ['device', 'rev', 'db']) localStorage.setItem('icon-ai.' + key, 'original');
    for (const key of ['session', 'nav']) sessionStorage.setItem('icon-ai.' + key, 'original');
  });
  await p.goto(server.resolvedUrls.local[0] + '#v-chat');
  await p.locator('#cq').fill('عروض بيتزا');
  await p.locator('#cq').press('Enter');
  await p.locator('.bot').last().waitFor();
  await p.reload();
  await p.locator('#cq').waitFor();
  assert.equal(await p.evaluate(() => JSON.parse(localStorage['icon-ai.isolated.db']).convs.some(
    c => c.msgs.some(m => m.me && m.text === 'عروض بيتزا'))), true);
  assert.deepEqual(await p.evaluate(() => [localStorage, sessionStorage].flatMap(s =>
    Object.keys(s).filter(k => k.startsWith('icon-ai.') && !k.includes('.isolated.')).map(k => s[k]))), Array(5).fill('original'));
  assert.deepEqual(errors, []);
  console.log('Isolated mobile chat survives reload. All five original keys preserved. Remote build refused.');
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.httpServer.close(resolve));
  await rm(outDir, { recursive: true, force: true });
}
