/* فحص آلي للوصول بـaxe على كل الشاشات، عربي وإنجليزي */
import { readFileSync } from 'node:fs';
import { launch, nav, open, ROUTES, serve } from './lib.mjs';
const src = readFileSync(new URL('../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8'), s = await serve(), b = await launch(), bad = {}; let n = 0;
for (const [u, l, w] of [['null', 'ar', 390], ['null', 'en', 1280], ['u-s22', 'ar', 1280], ['u-admin', 'ar', 1280], ['u-admin', 'en', 390], ['u-super', 'ar', 1280]]) {
  const p = await open(b, { user: u === 'null' ? null : u, lang: l, w }); await p.evaluate(src);
  for (const r of ROUTES[u]) { await nav(p, r); n++; const v = await p.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] })).violations.map((x) => [x.id, x.impact, x.nodes.length, x.nodes[0].html.slice(0, 160), x.nodes[0].failureSummary?.slice(0, 200)])); for (const x of v) (bad[x[0]] ??= []).push([r, l, ...x.slice(1)]); }
  await p.close();
}
console.log('screens', n); for (const [k, v] of Object.entries(bad)) console.log(k, v.length, JSON.stringify(v[0]), [...new Set(v.map((x) => x[0]))].slice(0, 8).join(' '));
if (!Object.keys(bad).length) console.log('clean'); await b.close(); s.close(); process.exit(Object.keys(bad).length ? 1 : 0);
