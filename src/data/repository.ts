/** حدّ التبديل: عند بناء الخادم تُكتب نسخة ثانية من هذه الواجهة، ولا تتغير الشاشات. */
import type { DB } from '../domain/types';
import { DB_VERSION } from './seed';

export interface Repository { load(): DB | null; /** أحدث نسخة إذا حفظ تبويب آخر بعدنا، وإلا null */ fresher(): DB | null; save(db: DB): boolean; clear(): void; subscribe(cb: (db: DB) => void): () => void }
const KEY = 'icon-ai.db', REV = 'icon-ai.rev';

export class LocalRepository implements Repository {
  private rev = '';
  load() { try { const db = JSON.parse(localStorage.getItem(KEY) ?? 'null') as DB | null; this.rev = localStorage.getItem(REV) ?? ''; return db?.v === DB_VERSION ? db : null; } catch { return null; } }
  fresher() { try { return (localStorage.getItem(REV) ?? '') === this.rev ? null : this.load(); } catch { return null; } }
  save(db: DB) {
    try { localStorage.setItem(KEY, JSON.stringify(db)); this.rev = `${Date.now()}-${Math.random()}`; localStorage.setItem(REV, this.rev); return true; } catch { return false; /* ممتلئ أو ممنوع: تبقى البيانات في الذاكرة */ }
  }
  clear() { try { localStorage.removeItem(KEY); } catch { /* لا يلزم */ } }
  subscribe(cb: (db: DB) => void) {
    const on = (e: StorageEvent) => { if (e.key === REV) { const db = this.fresher(); if (db) cb(db); } };
    addEventListener('storage', on);
    return () => removeEventListener('storage', on);
  }
}
