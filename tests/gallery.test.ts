import { expect, it } from 'vitest';
import { outlines } from '../src/ui/tour/outlines';
import { places } from '../src/ui/tour/plan';
import { bannerX, labels } from '../src/ui/tour/textures';
it('matches every searchable location to one outlined unit on the right floor', () => {
  expect(outlines).toHaveLength(6);
  for (const [i, floor] of outlines.entries()) {
    const names = floor.units.map((u) => u.name).filter(Boolean);
    expect(names.sort()).toEqual([...places[i]].sort());
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(labels).toContain(name);
    for (const points of [floor.base, ...floor.units.map((u) => u.p)]) {
      expect(points.length).toBeGreaterThanOrEqual(6);
      expect(points.length % 2).toBe(0);
      expect(points.every(Number.isFinite)).toBe(true);
    }
  }
  // No storefront can overlap the banner in the last atlas row.
  for (let i = 100; i < labels.length; i++) expect((i - 99) * 408).toBeLessThanOrEqual(bannerX);
  expect(bannerX + 516).toBeLessThanOrEqual(4096);
});
