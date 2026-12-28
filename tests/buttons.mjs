/* يضغط كل زر وتبويب وقائمة مختلفة في كل صفحة، ويسجّل ما لا يغيّر شيئًا، وكل نافذة تُفتح تُضغط أزرارها أيضًا */
import { launch, nav, open, ROUTES, serve } from './lib.mjs';
const only = process.argv[2], s = await serve(), b = await launch(); let n = 0, skip = false; const dead = [], errs = [];
ROUTES['u-fin'] = ['admin-home', 'admin-subs', 'admin-finance', 'admin-reports']; ROUTES['u-mod'] = ['admin-home', 'admin-moderation', 'admin-content', 'admin-knowledge', 'admin-convs']; ROUTES['u-emp'] = ['shop-home', 'shop-offers']; ROUTES['u-cash'] = ['shop-redeem', 'shop-support'];
const LIST = (root) => `[...document.querySelectorAll('${root} button:not(:disabled), ${root} [role=tab]')].filter((e) => e.offsetParent && !e.closest('[inert]') && !(${skip} && e.closest('.side,header,nav')))`;
const keyOf = "(e) => (e.getAttribute('aria-label') || e.textContent).trim().replace(/\\d+/g, '#').slice(0, 40) + '|' + e.className";
const snap = () => { const d = document.documentElement.cloneNode(true); d.querySelectorAll('.typing').forEach((x) => x.remove()); return location.hash + [...document.querySelectorAll('input,textarea,select')].map((x) => x.value + x.checked).join('|') + d.outerHTML.length + '#' + d.querySelectorAll('[aria-pressed=true],[aria-selected=true],[aria-current]').length + document.body.innerText + [...document.querySelectorAll('[aria-pressed],[aria-selected]')].map((x) => x.getAttribute('aria-pressed') ?? x.getAttribute('aria-selected')).join(); };
for (const [u, rs] of Object.entries(ROUTES)) { if (only && !only.split(',').includes(u)) continue;
  for (const r of rs) { skip = r !== rs[0]; let p = await open(b, { user: u === 'null' ? null : u }); await nav(p, r);
    const fresh = async () => { await p.context().close(); p = await open(b, { user: u === 'null' ? null : u }); await nav(p, r); };
    const click = async (root, k) => p.evaluate(([l, kf, k]) => { const f = eval(kf), e = eval(l).find((x) => f(x) === k); if (!e) return false; window.__scroll = 0; const o = window.scrollTo; window.scrollTo = (...a) => { window.__scroll = 1; o(...a); }; const c = navigator.clipboard; if (c) c.writeText = async () => {}; e.click(); return true; }, [LIST(root), keyOf, k]);
    const keys = await p.evaluate(([l, kf]) => { const f = eval(kf); return [...new Set(eval(l).map(f))]; }, [LIST('#root'), keyOf]);
    for (const k of keys) { const before = await p.evaluate(snap); if (!(await click('#root', k))) { await fresh(); if (!(await click('#root', k))) continue; } n++; let changed = false; for (let i = 0; i < 12 && !changed; i++) { await p.waitForTimeout(25); changed = (await p.evaluate(snap)) !== before || (await p.evaluate('window.__scroll')) === 1; }
      if (!changed) dead.push(`${u} ${r}: ${k}`);
      if (p.errs.length) { errs.push(`${u} ${r} [${k}]: ${p.errs[0].slice(0, 160)}`); p.errs.length = 0; }
      const inD = await p.evaluate(([l, kf]) => { const f = eval(kf); return document.querySelector('[role=dialog]') ? [...new Set(eval(l).map(f))] : []; }, [LIST('[role=dialog]'), keyOf]);
      if (inD.length) for (const j of inD.slice(0, 14)) { await fresh(); await click('#root', k); await p.waitForTimeout(50); const a = await p.evaluate(snap); if (!(await click('[role=dialog]', j))) continue; n++; let ch = false; for (let i = 0; i < 12 && !ch; i++) { await p.waitForTimeout(25); ch = (await p.evaluate(snap)) !== a; } if (!ch) dead.push(`${u} ${r} [${k}] > ${j}`); if (p.errs.length) { errs.push(`${u} ${r} [${k}] > ${j}: ${p.errs[0].slice(0, 160)}`); p.errs.length = 0; } }
      await fresh(); }
    await p.context().close(); }
  console.log(u, n); }
console.log(`clicked ${n}\nDEAD ${dead.length}\n${dead.join('\n')}\nERR ${errs.length}\n${[...new Set(errs)].join('\n')}`); await b.close(); s.close();
