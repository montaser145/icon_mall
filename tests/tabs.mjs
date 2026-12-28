/* كل التبويبات داخل الصفحات، بلغتين وثلاثة مقاسات: أخطاء، تمرير أفقي، وعربي باقٍ في الإنجليزية */
import { launch, nav, open, ROUTES, serve } from './lib.mjs';
const s = await serve(), b = await launch(), bad = new Set(); let n = 0;
for (const lang of ['ar', 'en']) for (const [u, rs] of Object.entries(ROUTES)) {
  const p = await open(b, { user: u === 'null' ? null : u, lang }); p.setDefaultTimeout(3000);
  const look = async (k) => { for (const w of [390, 820, 1440]) { await p.setViewportSize({ width: w, height: 900 }); n++; if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) bad.add(`${lang} ${k} ${w}: overflow`); }
    if (lang === 'en') { const ar = await p.evaluate(() => { const o = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (w.nextNode()) { const e = w.currentNode.parentElement; if (/[\u0621-\u064A]{2,}/.test(w.currentNode.data) && !e.closest('script,style,textarea,[data-user]') && w.currentNode.data.trim() !== 'العربية') o.push(w.currentNode.data.trim().slice(0, 50)); } for (const e of document.querySelectorAll('[aria-label],[placeholder],[title]')) for (const a of ['aria-label', 'placeholder', 'title']) { const v = e.getAttribute(a); if (v && /[\u0621-\u064A]{2,}/.test(v) && v !== 'العربية') o.push(`@${v.slice(0, 50)}`); } return o; }); ar.forEach((x) => bad.add(`en ${k.split('/')[0]} عربي: ${x}`)); } };
  for (const r of rs) { await nav(p, r); await look(r); const c = await p.locator('main [role=tab], .vw [role=tab]').count(); for (let i = 1; i < c; i++) { const t = p.locator('main [role=tab], .vw [role=tab]').nth(i); if (!(await t.count())) break; await t.click(); await look(`${r}/${i}`); } }
  if (p.errs.length) bad.add(`${lang} ${u} errors: ${[...new Set(p.errs)].join(' | ')}`); await p.context().close();
}
console.log(`checked ${n}`); console.log([...bad].slice(0, 90).join('\n') || 'clean'); await b.close(); s.close(); process.exit(bad.size ? 1 : 0);
