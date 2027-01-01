import type { Perm, Role } from '../domain/permissions';
import { t } from '../i18n';

type StaffRole = Exclude<Role, 'visitor'>;
export type Choice = {
  id: string;
  mallName: string;
  storeName: string | null;
  role: StaffRole;
  readOnly: boolean;
};
export type Active = {
  context: string;
  step?: never;
  name: string;
  role: StaffRole;
  selection: string | null;
  mallId: string | null;
  storeId: string | null;
  permissions: Perm[];
  memberships: Choice[];
  preview: boolean;
  readOnly: boolean;
};
export type Identity =
  | Active
  | { step: 'select'; memberships: Choice[]; context: string }
  | { step: 'verify-mfa' | 'enroll-mfa'; context?: string };
export type Profile = {
  name: string;
  email: string | null;
  notify: Record<string, boolean>;
  revision: string;
};
export type Member = {
  id: string;
  name: string;
  role: StaffRole;
  permissions: Perm[] | null;
  active: boolean;
  revision: number;
};
export type Mall = { id: string; name: string; active: boolean };
export type Guest = {
  sessionId: string;
  visitorId: string;
  mallId: string;
  mallName: string;
  asOf: number;
  expiresAt: number;
};
export class ApiFault extends Error {
  status: number;
  constructor(status: number) {
    super(String(status));
    this.status = status;
  }
}
export function errorText(err: unknown) {
  const status = err instanceof ApiFault ? err.status : 0;
  switch (status) {
    case 401:
      return t(
        'تحقّق من بيانات الدخول أو الرمز وحاول مجددًا.',
        'Check your credentials or code and try again.',
      );
    case 403:
      return t('هذا الإجراء غير متاح لحسابك.', 'Your account cannot perform this action.');
    case 404:
      return t('تعذّر العثور على هذا السجل.', 'Record unavailable.');
    case 409:
      return t(
        'تغيّرت الجلسة أو البيانات. حدّث الصفحة وراجع التعديل.',
        'Session or details changed. Refresh and review.',
      );
    case 410:
      return t('انتهت الصلاحية. راجع التواريخ.', 'Expired. Check the dates.');
    case 422:
      return t('تحقّق من الحقول المطلوبة.', 'Check the required fields.');
    case 429:
      return t('محاولات كثيرة. انتظر قليلًا قبل المحاولة مجددًا.', 'Too many attempts. Wait and try again.');
    default:
      return t(
        'تعذّر الاتصال بالخادم. تحقّق من الاتصال ثم أعد المحاولة.',
        'Server unavailable. Check your connection and retry.',
      );
  }
}
// Keep cancellation and the deadline active through body consumption, even
// on mobile browsers without AbortSignal.any / timeout.
export async function withDeadline<T>(
  parent: AbortSignal | undefined,
  ms: number,
  run: (signal: AbortSignal) => Promise<T>,
) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (parent?.aborted) abort();
  else parent?.addEventListener('abort', abort, { once: true });
  const timer = window.setTimeout(abort, ms);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', abort);
  }
}
export async function api<T>(
  path: string,
  opts: {
    body?: object;
    nonce?: string;
    context?: string;
    revision?: string;
    remove?: boolean;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const url = path.startsWith('/') ? path : '/commands/auth/' + path;
  const headers = new Headers({ accept: 'application/json' });
  if (opts.body) {
    headers.set('Content-Type', 'application/json');
    headers.set('Idempotency-Key', opts.nonce ?? uuid());
  }
  if (opts.context) headers.set('X-Icon-Context', opts.context);
  if (opts.revision) headers.set('If-Match', opts.revision);
  return withDeadline(opts.signal, 15000, async (signal) => {
    const res = await fetch('/v1' + url, {
      method: opts.remove ? 'DELETE' : opts.body ? 'POST' : 'GET',
      headers,
      body: JSON.stringify(opts.body),
      signal,
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
    });
    if (!res.ok) {
      // A read refused for an outdated session asks for the current one now, not at the next 30 second check.
      if (res.status === 409 && opts.context && !opts.body) window.dispatchEvent(new Event('icon:stale'));
      throw new ApiFault(res.status);
    }
    const payload = await res.json();
    if (!payload?.ok || !payload.data) throw new ApiFault(503);
    return payload.data;
  });
}
// Browsers offer crypto.randomUUID only on HTTPS and localhost. A phone on the local network opens plain HTTP.
export function uuid() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}
export const digits = (input: string) => input.replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) & 15));
