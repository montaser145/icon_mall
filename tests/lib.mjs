import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
export const PORT = Number(process.env.PORT ?? 4199), URL0 = `http://127.0.0.1:${PORT}/`;
const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css' };
export const serve = () => new Promise((ok) => { const s = createServer(async (q, r) => { const p = q.url.split(/[?#]/)[0]; try { const f = p === '/' ? 'index.html' : p.slice(1); r.setHeader('content-type', mime[f.split('.').pop()] ?? 'text/plain'); r.end(await readFile(new URL(`../dist/${f}`, import.meta.url))); } catch { r.statusCode = 404; r.end(); } }); s.listen(PORT, () => ok(s)); });
export const launch = () => chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
export async function open(b, { user = null, lang = 'ar', w = 1440, h = 900, extra = {} } = {}) {
  const c = await b.newContext({ viewport: { width: w, height: h }, acceptDownloads: true }), p = await c.newPage(); p.errs = [];
  await c.route(/fonts\.(googleapis|gstatic)/, (r) => r.abort());
  p.on('pageerror', (e) => p.errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED|404/.test(m.text())) p.errs.push(m.text().slice(0, 300)); });
  await p.addInitScript(([u, l, x]) => { if (!sessionStorage.getItem('icon-ai.session')) sessionStorage.setItem('icon-ai.session', JSON.stringify({ userId: u, visitorId: 'vtest', mallId: 'm1', lang: l, ...x })); }, [user, lang, extra]);
  await p.goto(URL0); return p;
}
export const nav = async (p, h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(60); };
export const ROUTES = {
  null: ['v-home', 'v-offers', 'v-offer-o1', 'v-offer-zzz', 'v-chat', 'v-stores', 'v-stores-cat-food', 'v-store-s22', 'v-store-s21', 'v-coupons', 'v-saved', 'v-info', 'v-settings', 'login'],
  'u-s22': ['home', 'redeem', 'offers', 'products', 'coupons', 'reports', 'store', 'billing', 'staff', 'support', 'inbox', 'account'].map((x) => `shop-${x}`),
  'u-admin': ['home', 'moderation', 'stores', 'store-s22', 'categories', 'content', 'subs', 'finance', 'ai', 'knowledge', 'convs', 'structure', 'structure-qrs', 'reports', 'support', 'staff', 'audit', 'settings', 'inbox', 'account'].map((x) => `admin-${x}`),
  'u-super': ['home', 'malls', 'mall-m1', 'billing', 'ai', 'usage', 'users', 'health', 'support', 'audit', 'inbox', 'account'].map((x) => `platform-${x}`),
};
