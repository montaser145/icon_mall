// The first GET contract fixture. No transport and no whole DB in the response.
import type { DB, Store } from '../src/domain/types';
import { listedStores } from '../src/domain/selectors';
import { searchStores } from '../src/domain/assistant';
import { entitled, isOpen, mallLive } from '../src/domain/rules';
import type { ReadPort } from './views';
import type { DirectoryEntry } from './agent';
import { slots } from '../src/ui/tour/tenants';

const entry = ({ id, name, floorId, unit, way }: Store): DirectoryEntry => ({ id, name, floorId, unit, way });
export function directoryFixture(db: DB, mallId: string, asOf: number): ReadPort['v-stores'] {
  const scoped = <T extends { mallId: string }>(rows: T[]) => rows.filter(x => x.mallId === mallId);
  return async ({ q, open, categoryId, floorId, cursor, limit = 30 }, signal) => {
    if (signal?.aborted) throw signal.reason;
    const mall = db.malls.find(m => m.id === mallId);
    if (!mall || mall.saasStart > asOf || !mallLive(mall, asOf)) return { ok: false, code: 'missing' };
    const floors = scoped(db.floors), categories = scoped(db.categories).filter(x => x.active);
    const levels = new Map(floors.map(f => [f.id, f.level]));
    if ((floorId && !levels.has(floorId)) || (categoryId && !categories.some(c => c.id === categoryId)) ||
      !Number.isInteger(limit) || limit < 1 || limit > 100) return { ok: false, code: 'invalid' };
    const candidates = listedStores(db, mallId).filter(s => levels.has(s.floorId));
    const matched = q ? new Set(searchStores(db, mallId, q, asOf).map(s => s.id)) : null;
    const rows = candidates.filter(s => (!matched || matched.has(s.id)) && (!floorId || s.floorId === floorId) &&
      (!categoryId || s.catId === categoryId || categories.some(c => c.id === s.catId && c.parentId === categoryId)) &&
      (!open || (entitled(db, s.id, 'profile', asOf) && isOpen(s, asOf))))
      .sort((a, b) => levels.get(a.floorId)! - levels.get(b.floorId)! || a.unit - b.unit || a.id.localeCompare(b.id));
    const start = cursor ? rows.findIndex(s => s.id === cursor) + 1 : 0;
    if (cursor && !start) return { ok: false, code: 'stale' };
    const directory = rows.slice(start, start + limit).map(entry);
    const version = 'demo-' + db.v;
    // Shape belongs to the physical slot. A relocation changes occupancy only.
    const units = mallId === 'm1' ? slots.flatMap(slot => {
      const floor = floors.find(f => f.level === slot.level);
      if (!floor) return [];
      return [{
        id: floor.id + '-' + slot.number, floorId: floor.id, number: slot.number, mapVersion: version,
        shapeId: slot.level + ':' + slot.unit, accuracy: 'approximate' as const
      }];
    }) : [];
    const occupancy = candidates.flatMap(s => {
      const unit = units.find(u => u.floorId === s.floorId && u.number === s.unit);
      return unit ? [{ storeId: s.id, unitId: unit.id }] : [];
    });
    const map = {
      version, units, occupancy, floors, zones: scoped(db.zones), entrances: scoped(db.entrances),
      facilities: scoped(db.facilities).filter(f => f.active)
    };
    return {
      ok: true, requestId: 'fixture', data: structuredClone({
        asOf, revision: String(db.seq),
        nextCursor: start + limit < rows.length ? directory.at(-1)?.id : undefined, data: { directory, floors, categories, map }
      })
    };
  };
}
