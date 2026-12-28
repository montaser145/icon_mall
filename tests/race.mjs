/* تبويبان يحفظان بالتناوب السريع، كل 40 جزءًا من الألف، 61 مرة لكل منهما: لا يضيع شيء */
import { launch, serve, URL0 } from './lib.mjs';
const s = await serve(), b = await launch(), c = await b.newContext(); await c.route(/fonts\./, (r) => r.abort());
const tab = async (v) => { const p = await c.newPage(); await p.addInitScript((x) => sessionStorage.setItem('icon-ai.session', JSON.stringify({ userId: null, visitorId: x, mallId: 'm1', lang: 'ar' })), v); await p.goto(`${URL0}#v-store-s22`); await p.waitForTimeout(1800); return p; };
const A = await tab('a'), B = await tab('b'); for (let i = 0; i < 61; i++) for (const p of [A, B]) { await p.evaluate(() => document.querySelector('[aria-pressed][aria-label*=المفضلة]').click()); await p.waitForTimeout(40); }
await A.waitForTimeout(200); const r = await A.evaluate(() => JSON.parse(localStorage['icon-ai.db']).visitors.filter((v) => ['a.m1', 'b.m1'].includes(v.id)).map((v) => v.favStores.length)); console.log(r.join() === '1,1' ? 'race ok' : `race FAIL ${JSON.stringify(r)}`); await b.close(); s.close();
