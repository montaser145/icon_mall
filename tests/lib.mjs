import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
export const PORT = Number(process.env.PORT ?? 4199), URL0 = `http://127.0.0.1:${PORT}/`;
const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };
export const serve = () => new Promise((ok) => { const s = createServer(async (q, r) => { const p = q.url.split(/[?#]/)[0]; try { const f = p === '/' ? 'index.html' : p.slice(1); r.setHeader('content-type', mime[f.split('.').pop()] ?? 'text/plain'); r.end(await readFile(new URL(`../dist-demo/${f}`, import.meta.url))); } catch { r.statusCode = 404; r.end(); } }); s.listen(PORT, () => ok(s)); });
// Start browser fixtures in trading hours. Keep real elapsed time and
// Playwright clock controls available for expiry and closing-time tests.
const hour=new Date().getUTCHours();
const offset=Math.min(14,16-hour);
const zone='Etc/GMT'+(offset>0?'-':'+')+Math.abs(offset);
export const launch = () => chromium.launch({ env:{...process.env,TZ:zone}, executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
export async function open(b, { user = null, lang = 'ar', w = 1440, h = 900, extra = {}, path = '' } = {}) {
  const c = await b.newContext({ viewport: { width: w, height: h }, acceptDownloads: true }), p = await c.newPage(); p.errs = [];
  await c.route(/fonts\.(googleapis|gstatic)/, (r) => r.abort());
  p.on('pageerror', (e) => p.errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED|404/.test(m.text())) p.errs.push(m.text().slice(0, 300)); });
  await p.addInitScript(([u, l, x]) => { if (!sessionStorage.getItem('icon-ai.session')) sessionStorage.setItem('icon-ai.session', JSON.stringify({ userId: u, visitorId: 'vtest', mallId: 'm1', lang: l, demo: true, ...x })); }, [user, lang, extra]);
  await p.goto(URL0 + path); return p;
}
export const nav = async (p, h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(60); await p.waitForFunction(() => !document.documentElement.dataset.nav); await p.locator('[data-loading-route]').waitFor({ state: 'hidden' }); };
export const ROUTES = {
  null: ['v-home', 'v-offers', 'v-offer-o1', 'v-offer-zzz', 'v-chat', 'v-stores', 'v-stores-cat-food', 'v-store-s22', 'v-store-s21', 'v-product-p1', 'v-product-p3', 'v-product-zzz', 'v-way-s22', 'v-way-s05', 'v-event-ev1', 'v-history', 'v-coupons', 'v-saved', 'v-info', 'v-settings', 'login'],
  'u-s22': ['home', 'redeem', 'offers', 'offer-o1', 'offer-o9', 'products', 'product-p1', 'product-p4', 'campaigns', 'coupons', 'reports', 'store', 'billing', 'staff', 'support', 'inbox', 'account'].map((x) => `shop-${x}`),
  'u-admin': ['home', 'moderation', 'campaigns', 'stores', 'store-s22', 'categories', 'content', 'subs', 'finance', 'ai', 'knowledge', 'convs', 'structure', 'structure-qrs', 'reports', 'support', 'staff', 'audit', 'settings', 'inbox', 'account'].map((x) => `admin-${x}`),
  'u-super': ['home', 'malls', 'mall-m1', 'mall-m2', 'billing', 'ai', 'usage', 'users', 'health', 'support', 'audit', 'inbox', 'account'].map((x) => `platform-${x}`),
};
