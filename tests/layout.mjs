/* كل صفحة × كل عرض × لغتين: أخطاء، وتمرير أفقي، ونص مقطوع، وعربي بقي في الإنجليزية */
import { launch, nav, open, ROUTES, serve } from './lib.mjs';
const s = await serve(), b = await launch(), W = [360, 375, 390, 430, 768, 1024, 1280, 1440, 1920]; let n = 0; const bad = new Set();
for (const lang of ['ar', 'en']) for (const [u, rs] of Object.entries(ROUTES)) {
  const p = await open(b, { user: u === 'null' ? null : u, lang });
  for (const r of rs) { await nav(p, r); for (const w of W) { await p.setViewportSize({ width: w, height: 900 }); n++;
    const x = await p.evaluate(() => { const W = innerWidth, o = []; if (document.documentElement.scrollWidth > W + 1) o.push('overflow'); const inScroll = (e) => { for (let x = e.parentElement; x; x = x.parentElement) if (['auto', 'scroll', 'hidden'].includes(getComputedStyle(x).overflowX) && x !== document.body) return true; return false; }; for (const e of document.querySelectorAll('main *')) { const q = e.getBoundingClientRect(); if (!q.width || e.closest('svg') || e.classList.contains('vh') || e.classList.contains('skip')) continue; if ((q.right > W + 2 || q.left < -2) && !inScroll(e) && !e.classList.contains('me')) { o.push('out:' + e.tagName + '.' + e.className + ':' + (e.textContent || '').slice(0, 24)); break; } if (e.scrollWidth > e.clientWidth + 2 && e.children.length === 0 && getComputedStyle(e).display !== 'inline' && getComputedStyle(e).overflowX === 'visible' && e.clientWidth) { o.push('clip:' + e.tagName + ':' + (e.textContent || '').slice(0, 24)); break; } } return o; });
    x.forEach((y) => bad.add(`${lang} ${r} ${w}: ${y}`)); } await p.setViewportSize({ width: 1440, height: 900 }); }
  if (p.errs.length) bad.add(`${lang} ${u} errors: ${[...new Set(p.errs)].join(' | ')}`); await p.context().close();
}
console.log(`checked ${n}`); console.log([...bad].slice(0, 60).join('\n') || 'clean'); await b.close(); s.close();
