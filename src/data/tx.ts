import type { DB, ID, Perm, StatType, Txt, User } from '../domain/types';
import { can, dayKey, mallLive } from '../domain/rules';
import { getLang } from '../i18n';
import { commit, getSession, latest, me, now } from './store';

export class AppError extends Error { constructor(public ar: string, public en: string) { super(ar); } get msg() { return getLang() === 'en' ? this.en : this.ar; } }
export const fail = (ar: string, en: string): never => { throw new AppError(ar, en); };
type Rows = { [K in keyof DB as DB[K] extends { id: ID }[] ? K : never]: DB[K] extends (infer R)[] ? R : never };

/** معاملة: كل تغيير يمر من هنا، وإذا رُمي خطأ لا يُحفظ شيء */
export class Tx {
  db: DB = { ...latest() };
  at = now();
  user = me();
  id(p: string) { this.db.seq++; return `${p}${this.db.seq}`; }
  add<K extends keyof Rows>(k: K, row: Rows[K]) { (this.db as unknown as Record<string, unknown>)[k] = [row, ...(this.db[k] as unknown[])]; return row; }
  get<K extends keyof Rows>(k: K, id: ID): Rows[K] { return ((this.db[k] as unknown as (Rows[K] & { id: ID })[]).find((x) => x.id === id) ?? fail('هذا العنصر لم يعد موجودًا', 'This item no longer exists')) as Rows[K]; }
  set<K extends keyof Rows>(k: K, id: ID, p: Partial<Rows[K]>) { (this.db as unknown as Record<string, unknown>)[k] = (this.db[k] as unknown as { id: ID }[]).map((x) => (x.id === id ? { ...x, ...p } : x)); }
  del<K extends keyof Rows>(k: K, id: ID) { (this.db as unknown as Record<string, unknown>)[k] = (this.db[k] as unknown as { id: ID }[]).filter((x) => x.id !== id); }
  stat(mallId: ID, type: StatType, ref: ID, c = 1) {
    const d = dayKey(this.at), i = this.db.stats.findIndex((s) => s.d === d && s.mallId === mallId && s.type === type && s.ref === ref);
    this.db.stats = i < 0 ? [...this.db.stats, { d, mallId, type, ref, n: c }] : this.db.stats.map((s, k) => (k === i ? { ...s, n: s.n + c } : s));
  }
  audit(action: string, entity: string, entityId: ID, before: unknown = '', after: unknown = '', reason = '', mallId: ID | null = this.user?.mallId ?? null) {
    const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : JSON.stringify(v) ?? '').slice(0, 300);
    this.add('audit', { id: this.id('au'), mallId, by: this.user?.name ?? 'زائر', role: this.user?.role ?? 'visitor', action, entity, entityId, before: str(before), after: str(after), reason, at: this.at });
  }
  notify(to: ID | 'admin' | 'platform', mallId: ID | null, type: string, text: Txt, link: string, id = this.id('nt')) {
    if (this.db.notices.some((x) => x.id === id)) return;
    this.add('notices', { id, mallId, to, type, text, at: this.at, read: false, link });
  }
  /** حارس الصلاحية والعزل بين المولات والمحلات */
  need(p: Perm, scope: { mallId?: ID | null; storeId?: ID | null } = {}): User {
    const u = this.user;
    if (!u) return fail('سجّل الدخول أولًا', 'Sign in first');
    if (!can(u, p)) return fail('حسابك لا يملك هذه الصلاحية', 'Your account does not have this permission');
    if (scope.mallId !== undefined && u.role !== 'super' && scope.mallId !== u.mallId) return fail('هذا العنصر يخص مولًا آخر', 'This item belongs to another mall');
    if (scope.storeId !== undefined && u.storeId && scope.storeId !== u.storeId) return fail('هذا العنصر يخص محلًا آخر', 'This item belongs to another store');
    if (u.mallId && !mallLive(this.db.malls.find((m) => m.id === u.mallId), this.at)) return fail('اشتراك المول متوقف. القراءة فقط حتى يتجدد.', 'The mall subscription is inactive. Read only until it is renewed.');
    return u;
  }
}
export function tx<T>(fn: (t: Tx) => T): T {
  if (getSession().ro) fail('هذه معاينة للقراءة فقط. لا يُحفظ أي تغيير.', 'This is a read-only preview. Nothing is saved.');
  const t = new Tx(); const r = fn(t); commit(t.db); return r; }
export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** يحاكي رحلة الشبكة: بطيئة أو مقطوعة حسب أداة التجربة */
export async function call<T>(fn: () => T): Promise<T> {
  const s = getSession();
  if (s.slow) await wait(900);
  if (getSession().offline) fail('لا يوجد إنترنت. لم يُحفظ شيء، حاول مرة ثانية.', 'You are offline. Nothing was saved, please retry.');
  return fn();
}
