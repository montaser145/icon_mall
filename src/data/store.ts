import { useSyncExternalStore } from 'react';
import { setLangValue, type Lang } from '../i18n';
import type { DB, ID, User } from '../domain/types';
import { LocalRepository, type Repository } from './repository';
import { seed } from './seed';

export interface Session { userId: ID | null; visitorId: ID; mallId: ID; lang: Lang; offline: boolean; slow: boolean; expired: boolean; next: string; /** أدوات المحاكاة ظاهرة */ demo: boolean; /** معاينة للقراءة فقط: إلى من نرجع وأين */ ro: { back: ID; route: string } | null }
const subs = new Set<() => void>();
const inBrowser = typeof window !== 'undefined';
const repo: Repository | null = inBrowser ? new LocalRepository() : null;
const saved = repo?.load() ?? null;
let db: DB = saved ?? seed();
if (!saved) repo?.save(db);
const read = (k: string, s: Storage) => { try { return JSON.parse(s.getItem(k) ?? '{}') as Partial<Session>; } catch { return {}; } };
let session: Session = {
  userId: null, visitorId: `v${Math.random().toString(36).slice(2, 8)}`, mallId: 'm1', lang: 'ar', offline: false, slow: false, expired: false, next: '', demo: false, ro: null,
  ...(inBrowser ? { ...read('icon-ai.device', localStorage), ...read('icon-ai.session', sessionStorage) } : {}),
};
setLangValue(session.lang);
let version = 0;
const emit = () => { version++; subs.forEach((f) => f()); };
repo?.subscribe((next) => { db = next; emit(); });

export const getDB = () => db;
/** قبل كل عملية: خذ آخر ما حفظه أي تبويب، حتى لا يمسح تبويب عمل الآخر */
export const latest = () => { const n = repo?.fresher(); if (n) db = n; return db; };
export const getSession = () => session;
export const now = () => Date.now() + db.offset;
export const me = (): User | null => db.users.find((u) => u.id === session.userId && u.active) ?? null;
export const setSession = (p: Partial<Session>) => {
  session = { ...session, ...p };
  setLangValue(session.lang);
  try {
    sessionStorage.setItem('icon-ai.session', JSON.stringify(session));
    localStorage.setItem('icon-ai.device', JSON.stringify({ visitorId: session.visitorId, lang: session.lang, mallId: session.mallId, demo: session.demo }));
  } catch { /* لا يلزم */ }
  emit();
};
export const commit = (next: DB) => { db = next; repo?.save(db); emit(); };
export const resetDB = () => { repo?.clear(); commit(seed()); setSession({ expired: false, offline: false, slow: false }); };
export const useApp = () => {
  useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => version);
  return { db, session, me: me(), now: now() };
};
