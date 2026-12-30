import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { ROLE_PERMS, effectivePermissions } from '../../src/domain/permissions.ts';
import type { Role, Perm } from '../../src/domain/permissions.ts';
import type pg from 'pg';
import { bind, database, type Tx } from './db.ts';

export class Fault extends Error {
  status: number;
  constructor(status: number) {
    super('Request denied');
    this.status = status;
  }
}
export function requireAccess(allowed: unknown, status = 403): asserts allowed {
  if (!allowed) throw new Fault(status);
}
interface Member extends Record<string, unknown> {
  id: string;
  role: Exclude<Role, 'super' | 'visitor'>;
  permissions: Perm[] | null;
  mall_id: string;
  store_id: string | null;
  active: boolean;
  user_id: string;
  revision: number;
}
export interface Actor {
  id: string;
  name: string;
  session: string;
  role: Role;
  permissions: Perm[];
  mallId: string | null;
  storeId: string | null;
  readOnly: boolean;
  scope: string;
  preview: boolean;
}
export type Session = { session: { id: string }; user: { id: string } };
// Lock the session row only for writes. Locking reads let one busy session hold every pooled connection.
export async function loadContext(tx: Tx, session: Session, write = true) {
  const user = session.user.id;
  await bind(tx, 'actor', user);
  await bind(tx, 'sid', session.session.id);
  const {
    rows: [row],
  } = await tx.execute<{
    name: string;
    epoch: string;
    platform_owner: boolean;
    mfa: boolean;
    admin: boolean;
    assured: boolean;
    selection: string | null;
    preview: string | null;
  }>(sql`select u.name,c.epoch,p.platform_owner,u."twoFactorEnabled" as mfa,c.assured,c.selection,
    admin_step_required() as admin,
    case when c.preview_until>now() then c.preview_mall end as preview
    from principal p join "user" u on u.id=p.id join "session" s on s."userId"=p.id
    join auth_context c on c.session_id=s.id
    where p.id=${user} and p.active and s.id=${session.session.id} and s."expiresAt">now()
    ${write ? sql`for update of c` : sql``}`);
  requireAccess(row, 401);
  const { rows: members } = await tx.execute<
    Pick<Member, 'id' | 'role' | 'permissions' | 'mall_id' | 'store_id' | 'revision'> & {
      mall_name: string;
      store_name: string | null;
      writable: boolean;
    }
  >(sql`select * from identity_choices()`);
  requireAccess(row.platform_owner || row.admin || members.length || (row.mfa && !row.assured));
  const needsMfa = row.platform_owner || row.mfa || row.admin;
  return {
    ...row,
    user,
    sid: session.session.id,
    members,
    step: needsMfa && (!row.mfa || !row.assured) ? (row.mfa ? 'verify-mfa' : 'enroll-mfa') : null,
  };
}
export type Context = Awaited<ReturnType<typeof loadContext>>;
export async function resolve(tx: Tx, c: Context): Promise<Actor> {
  requireAccess(!c.step);
  const base = { id: c.user, name: c.name, session: c.sid };
  if (c.platform_owner) {
    await bind(tx, 'mall', c.preview);
    return {
      ...base,
      role: 'super',
      permissions: c.preview ? [] : ['platform'],
      mallId: c.preview,
      storeId: null,
      scope: c.user,
      readOnly: !!c.preview,
      preview: !!c.preview,
    };
  }
  const m = c.members.find((m) => m.id === c.selection);
  requireAccess(m, 409);
  await bind(tx, 'mall', m.mall_id);
  await bind(tx, 'store', m.store_id);
  const {
    rows: [mall],
  } = await tx.execute(sql`select active from mall where id=${m.mall_id}`);
  requireAccess(mall);
  if (m.store_id) {
    const store = await tx.execute(
      sql`select id from store where active and id=${m.store_id} and mall_id=${m.mall_id}`,
    );
    requireAccess(store.rowCount);
  }
  const permissions = effectivePermissions(m.role, m.permissions);
  if (permissions.includes('staff') || permissions.includes('m.staff')) await bind(tx, 'staff', 'on');
  return {
    ...base,
    role: m.role,
    permissions,
    mallId: m.mall_id,
    storeId: m.store_id,
    readOnly: !mall.active || !m.writable,
    scope: m.id,
    preview: false,
  };
}
// A version marker, never an authentication credential. It also changes on permission revocation.
export function contextVersion(c: Context) {
  const m = c.members.find((m) => m.id === c.selection);
  return createHash('sha256')
    .update(
      JSON.stringify([
        c.epoch,
        c.selection,
        c.preview,
        c.step,
        c.platform_owner,
        m?.mall_id,
        m?.store_id,
        m?.role,
        m?.permissions,
        m?.revision,
        m?.writable,
      ]),
    )
    .digest('hex');
}
export async function view(tx: Tx, c: Context) {
  const context = contextVersion(c);
  if (c.step) return { step: c.step, context };
  const memberships = c.members.map((m) => ({
    id: m.id,
    role: m.role,
    mallId: m.mall_id,
    storeId: m.store_id,
    mallName: m.mall_name,
    storeName: m.store_name,
    readOnly: !m.writable,
  }));
  if (!c.platform_owner && !c.members.some((m) => m.id === c.selection))
    return { step: 'select', memberships, context };
  const a = await resolve(tx, c);
  return {
    context,
    selection: c.selection,
    name: a.name,
    role: a.role,
    permissions: a.permissions,
    mallId: a.mallId,
    storeId: a.storeId,
    readOnly: a.readOnly,
    preview: a.preview,
    memberships,
  };
}
export async function audit(
  tx: Tx,
  actor: string,
  mall: string | null,
  action: string,
  target: string | null,
  details: object = {},
) {
  await tx.execute(sql`insert into access_log(actor,mall_id,action,target,details)
    values(${actor},${mall},${action},${target},${JSON.stringify(details)}::jsonb)`);
}
// Password changed or reset: drop every other pending ticket and record it.
export async function credentialsChanged(pool: pg.Pool, user: string, action: string) {
  await database(pool).transaction(async (tx) => {
    await bind(tx, 'actor', user);
    await tx.execute(sql`delete from verification where value=${user}`);
    await audit(tx, user, null, action, user);
  });
}
// Safe to log: error class and driver code. Messages can hold personal data or credentials.
export function reason(error: unknown) {
  const parts: string[] = [];
  for (let e = error, i = 0; e instanceof Error && i < 3; e = e.cause, i++)
    parts.push(e.name + ('code' in e && typeof e.code === 'string' ? ':' + e.code : ''));
  return parts.join(' < ') || 'Error';
}
export function requireStaff(a: Actor) {
  requireAccess(!a.preview && a.permissions.includes(a.storeId ? 'm.staff' : 'staff'));
}
export async function staff(tx: Tx, a: Actor, after?: string) {
  requireStaff(a);
  if (after)
    requireAccess(
      (
        await tx.execute(
          sql`select id from membership where id=${after} and mall_id=${a.mallId} and store_id is not distinct from ${a.storeId}::uuid`,
        )
      ).rowCount,
      404,
    );
  return (
    await tx.execute(sql`select m.id,u.name,m.role,m.active,m.permissions,m.revision from membership m
    join "user" u on u.id=m.user_id where m.mall_id=${a.mallId}
    and m.store_id is not distinct from ${a.storeId}::uuid
    ${after ? sql`and m.id > ${after}` : sql``} order by m.id limit 31`)
  ).rows;
}
// Check current authority first, then serialize equal keys inside the same transaction as the write.
export async function once(
  tx: Tx,
  a: Actor,
  key: string,
  operation:
    | 'profile'
    | 'access'
    | 'structure'
    | 'catalog'
    | 'billing'
    | 'agent'
    | 'campaign'
    | 'operations'
    | 'manage',
  input: unknown,
  write: () => Promise<Record<string, unknown>>,
) {
  await bind(tx, 'scope', a.scope);
  const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  await tx.execute(sql`insert into command_result(actor,scope,operation,nonce,digest)
    values(${a.id},${a.scope},${operation},${key},${digest}) on conflict do nothing`);
  const {
    rows: [prior],
  } =
    await tx.execute(sql`select digest,result,at>now()-interval '24 hours' as current from command_result where actor=${a.id}
    and scope=${a.scope} and operation=${operation} and nonce=${key} for update`);
  requireAccess(prior.digest === digest && prior.current, 409);
  if (prior.result) return prior.result;
  const result = await write();
  await tx.execute(sql`update command_result set result=${JSON.stringify(result)}::jsonb
    where actor=${a.id} and scope=${a.scope} and operation=${operation} and nonce=${key}`);
  return result;
}
export async function changeAccess(
  tx: Tx,
  a: Actor,
  key: string,
  revision: string,
  input: {
    id: string;
    active: boolean;
    permissions: string[] | null;
  },
) {
  requireStaff(a);
  requireAccess(!a.readOnly);
  const {
    rows: [target],
  } = await tx.execute<Member>(sql`select * from membership where id=${input.id}
    and mall_id=${a.mallId} and store_id is not distinct from ${a.storeId}::uuid`);
  requireAccess(target, 404);
  requireAccess(
    target.user_id !== a.id && ['employee', 'cashier', 'moderator', 'finance'].includes(target.role),
  );
  const ceiling = ROLE_PERMS[target.role];
  const grants = input.permissions ?? ceiling;
  requireAccess(grants.every((p) => ceiling.includes(p as Perm) && a.permissions.includes(p as Perm)));
  requireAccess(
    effectivePermissions(target.role, target.permissions).every((p) => a.permissions.includes(p)),
  );
  return once(tx, a, key, 'access', [revision, input], async () => {
    const result = await tx.execute(sql`update membership set active=${input.active},
    permissions=${input.permissions === null ? sql`null` : sql`array(select jsonb_array_elements_text(${JSON.stringify(grants)}::jsonb))`},
    revision=revision+1 where id=${input.id} and revision::text=${revision} returning revision::text`);
    requireAccess(result.rowCount, 409);
    await audit(tx, a.id, a.mallId, 'access', input.id, {
      active: input.active,
      permissions: grants,
      before: { active: target.active, permissions: effectivePermissions(target.role, target.permissions) },
      revision,
    });
    return result.rows[0];
  });
}
