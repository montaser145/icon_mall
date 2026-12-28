import { expect, it } from 'vitest';
import { maps, walk } from '../src/ui/tour/paths';
import { directory, tourLink, matches } from '../src/ui/tour/search';
import { slots, slotFor } from '../src/ui/tour/tenants';
import { getDB, resetDB } from '../src/data/store';
import { answer } from '../src/domain/assistant';
import { entitled } from '../src/domain/rules';
it('routes to each landmark using the main aisle on its own plan', () => {
  expect(directory).toHaveLength(105);
  expect(new Set(directory.map((d) => tourLink(d.level, d.place))).size).toBe(105);
  for (const [level, floor] of maps.entries()) {
    for (const { key } of floor.units.filter((u) => u.key)) {
      for (const via of ['lift', 'stairs']) {
        const path = walk(level, via, key);
        expect(path.length).toBeGreaterThan(0);
        expect(path.every(([x, y]) => Number.isFinite(x + y))).toBe(true);
        expect(
          path.every(([x, y], i) => i === 0 || Math.hypot(x - path[i - 1][0], y - path[i - 1][1]) < floor.w / 175),
        ).toBe(true);
      }
    }
  }
});
it('links demo profiles to unlabelled units only, rejecting moves and other malls', () => {
  resetDB();
  for (const s of slots) {
    const store = getDB().stores.find((x) => x.id === s.id)!;
    expect(slotFor(store)).toBe(s);
    expect(maps[s.level].units[s.unit].name).toBe('');
    expect(slotFor({ ...store, unit: store.unit + 1 })).toBeUndefined();
    expect(slotFor({ ...store, mallId: 'm2' })).toBeUndefined();
  }
  expect(entitled(getDB(), 's11', 'profile', Date.now())).toBe(false);
});
it('uses neutral plan links for named destinations only', () => {
  resetDB();
  const ask = (q: string, mallId = 'm1') => answer(getDB(), { q, mallId, lang: 'ar', loc: null }, Date.now());
  for (const q of ['وين بلاقي كنتاكي؟', 'وين كنتاكي؟', 'Where is K.F.C?']) {
    const a = ask(q);
    expect(a.source).toBe(tourLink(5, 'KFC'));
    expect(a.cards).toHaveLength(0);
  }
  for (const q of ['وين بلاقي نظارات؟', 'عروض بيتزا', 'اقترح مطعم', 'كنتاكي ولا هارديز', 'عروض كنتاكي'])
    expect(ask(q).source).not.toMatch(/^v-tour/);
  expect(ask('KFC', 'm2').source).not.toMatch(/^v-tour/);
  expect(directory.filter((d) => matches(d, 'البيتزا')).map((d) => d.place)).toEqual(['Pizza']);
  expect(directory.filter((d) => matches(d, 'المطاعم')).every((d) => d.level === 5)).toBe(true);
});
