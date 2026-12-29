import { storageKey } from './source';
import type { DB } from '../domain/types';
import { DB_VERSION, upperFloors } from './seed';

export interface Repository {
  load(): DB | null;
  fresher(): DB | null;
  save(db: DB): boolean;
  clear(): void;
  subscribe(cb: (db: DB) => void): () => void;
}
const KEY = storageKey('db'), REV = storageKey('rev');

export class LocalRepository implements Repository {
  private rev = '';
  recovery: string | null = null;

  load() {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(KEY);
      this.rev = localStorage.getItem(REV) ?? '';
      if (raw === null) return null;
      const db = JSON.parse(raw) as DB | null;
      if (db?.v === DB_VERSION) {
        // Preserve edited floors and all visitor data in existing four-floor demos.
        if (db.malls?.some(m => m.id === 'm1') && Array.isArray(db.floors)) {
          for (const f of upperFloors) {
            if (!db.floors.some(x => x.id === f.id || (x.mallId === f.mallId && x.level === f.level))) db.floors.push(f);
          }
        }
        // Annotate only unchanged sample meals from older demos.
        const meals = new Set(['p1:بيتزا كبيرة ومشروبان','p5:وجبتا برجر','p8:مقلوبة دجاج لشخصين']);
        for (const p of db.products ?? []) {
          if(p.mallId==='m1' && meals.has(p.id+':'+p.name.ar)) p.serves ??= 2;
        }
        return db;
      }
    } catch { /* Keep the original bytes available even when JSON parsing failed. */ }
    this.recovery = raw;
    return null;
  }

  fresher() {
    try { return (localStorage.getItem(REV) ?? '') === this.rev ? null : this.load(); }
    catch { return null; }
  }

  save(db: DB) {
    if (this.recovery !== null) return false;
    try {
      localStorage.setItem(KEY, JSON.stringify(db));
      this.rev = Date.now() + '-' + Math.random();
      localStorage.setItem(REV, this.rev);
      return true;
    } catch { return false; }
  }

  clear() {
    if (this.recovery !== null) return;
    try { localStorage.removeItem(KEY); } catch { /* storage disabled */ }
  }

  confirmReset(original: string) {
    // Another tab may have saved newer data since the warning appeared.
    if (original !== this.recovery || localStorage.getItem(KEY) !== original) return false;
    localStorage.removeItem(KEY);
    localStorage.removeItem(REV);
    localStorage.removeItem(storageKey('device'));
    sessionStorage.removeItem(storageKey('session'));
    sessionStorage.removeItem(storageKey('nav'));
    return true;
  }

  subscribe(cb: (db: DB) => void) {
    const on = (e: StorageEvent) => {
      if (e.key !== REV) return;
      const db = this.fresher();
      if (this.recovery !== null) location.reload();
      else if (db) cb(db);
    };
    addEventListener('storage', on);
    return () => removeEventListener('storage', on);
  }
}
