import { storageKey } from './source';
import { useSyncExternalStore } from 'react';
import { setLangValue, type Lang } from '../i18n';
import type { DB, ID, User } from '../domain/types';
import { LocalRepository } from './repository';
import { seed } from './seed';

export interface Session { userId: ID | null; visitorId: ID; mallId: ID; lang: Lang; offline: boolean; slow: boolean; expired: boolean; next: string; /** أدوات المحاكاة ظاهرة */ demo: boolean; /** معاينة للقراءة فقط: إلى من نرجع وأين */ ro: { back: ID; route: string } | null }
const subs = new Set<() => void>();
const inBrowser = typeof window !== 'undefined';
export const repository = inBrowser ? new LocalRepository() : null;
const saved = repository?.load() ?? null;
let db: DB = saved ?? seed();
if (!saved && repository?.recovery == null) repository?.save(db);
const read = (k: string, s: Storage) => { try { return JSON.parse(s.getItem(k) ?? '{}') as Partial<Session>; } catch { return {}; } };
const initialSession = inBrowser
  ? { ...read(storageKey('device'), localStorage), ...read(storageKey('session'), sessionStorage) }
  : {};
let session: Session = {
  userId: null, visitorId: `v${Math.random().toString(36).slice(2, 8)}`, mallId: 'm1', lang: 'ar', offline: false, slow: false, expired: false, next: '', demo: false, ro: null,
  ...initialSession,
};
setLangValue(session.lang);
let version = 0;
const emit = () => { version++; subs.forEach((f) => f()); };
repository?.subscribe((next) => { db = next; emit(); });

export const getDB = () => db;
/** قبل كل عملية: خذ آخر ما حفظه أي تبويب، حتى لا يمسح تبويب عمل الآخر */
export const latest = () => { const n = repository?.fresher(); if (n) db = n; return db; };
export const getSession = () => session;
export const now = () => Date.now() + db.offset;
export const me = (): User | null => db.users.find((u) => u.id === session.userId && u.active) ?? null;
export const setSession = (p: Partial<Session>) => {
  session = { ...session, ...p };
  setLangValue(session.lang);
  try {
    sessionStorage.setItem(storageKey('session'), JSON.stringify(session));
    localStorage.setItem(storageKey('device'), JSON.stringify({ visitorId: session.visitorId, lang: session.lang, mallId: session.mallId, demo: session.demo }));
  } catch { /* لا يلزم */ }
  emit();
};
// First-time visitors can start chatting without ever changing a setting.
// Save the anonymous ID before their first reload, using the existing device allowlist.
if (inBrowser && !initialSession.visitorId) setSession({});

export const commit = (next: DB) => { db = next; repository?.save(db); emit(); };
export const resetDB = () => { repository?.clear(); commit(seed()); setSession({ expired: false, offline: false, slow: false }); };
export const useApp = () => {
  useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => version);
  return { db, session, me: me(), now: now() };
};

// One timer for the next visibility boundary. Never write on a clock-only refresh.
export function watchAvailability(snapshot: DB) {
  let timer: number;
  const refresh = () => {
    window.clearTimeout(timer);
    emit();
    schedule();
  };
  function schedule() {
    const at = now();
    let delay = 2_147_483_647;
    const consider = (time: number) => { if (time > at) delay = Math.min(delay, time - at); };
    for (const rows of [snapshot.offers, snapshot.subs, snapshot.campaigns, snapshot.events]) {
      for (const row of rows) { consider(row.start); consider(row.end); }
    }
    const midnight=new Date(at);
    midnight.setHours(24,0,0,0);
    consider(midnight.getTime());
    const friday=new Date(at).getDay()===5;
    for(const store of snapshot.stores){
      if(store.closedUntil)consider(store.closedUntil);
      const h=store.hours;
      for(const time of friday?[h.friOpen,h.friClose]:[h.open,h.close]){
        const [hh,mm]=time.split(':').map(Number);
        consider(new Date(at).setHours(hh,mm,0,0));
      }
    }
    for (const mall of snapshot.malls) consider(mall.saasEnd);
    for (const coupon of snapshot.coupons) consider(coupon.expiresAt);
    timer = window.setTimeout(refresh, delay);
  }
  schedule();
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('pageshow', refresh);
  return () => {
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', refresh);
    window.removeEventListener('pageshow', refresh);
  };
}
