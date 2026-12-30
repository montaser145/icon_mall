import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from './db.ts';
import { requireAccess, type Actor } from './access.ts';

const id = z.uuid();
const command = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('claim'),
    offerId: id,
    quantity: z.int().positive().max(1000000).default(1),
  }),
  z.strictObject({ op: z.literal('cancel'), id }),
  z.strictObject({ op: z.literal('confirm'), proof: id }),
]);
const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const mac = (secret: string, value: string) => createHmac('sha256', secret).update(value).digest();
const digest = (secret: string, mall: string, code: string) =>
  mac(secret, 'coupon/lookup/' + mall + '/' + code).toString('hex');
// Only the issuing wallet can recover a code. The register only needs a scoped lookup digest.
function issue(secret: string, mall: string, visitor: string) {
  const code = Array.from(randomBytes(12), (v) => alphabet[v & 31]).join('');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', mac(secret, 'coupon/wallet/' + mall + '/' + visitor), iv);
  const value = Buffer.concat([iv, cipher.update(code), cipher.final(), cipher.getAuthTag()]);
  return { hash: digest(secret, mall, code), sealed: value.toString('base64') };
}
function recover(secret: string, mall: string, visitor: string, sealed: string) {
  const b = Buffer.from(sealed, 'base64');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    mac(secret, 'coupon/wallet/' + mall + '/' + visitor),
    b.subarray(0, 12),
  );
  decipher.setAuthTag(b.subarray(-16));
  return Buffer.concat([decipher.update(b.subarray(12, -16)), decipher.final()]).toString();
}
type Reply = Record<string, unknown> & { error?: number; id?: string };
function checked(value: Reply) {
  requireAccess(value, 403);
  requireAccess(!value.error, value.error ?? 409);
  return value;
}
export async function wallet(
  tx: Tx,
  secret: string,
  mall: string,
  visitor: string,
  body?: unknown,
  key?: string,
) {
  let action: Reply = {};
  if (body !== undefined) {
    const cmd = command.parse(body);
    const target = cmd.op === 'claim' ? cmd.offerId : cmd.op === 'cancel' ? cmd.id : cmd.proof;
    const ticket = cmd.op === 'confirm' ? issue(secret, mall, visitor) : null;
    const {
      rows: [row],
    } = await tx.execute<{ r: Reply }>(
      sql`select coupon_action(${cmd.op},${target},${key},${ticket?.hash ?? null},${ticket?.sealed ?? null},${cmd.op === 'claim' ? cmd.quantity : 1}) r`,
    );
    action = checked(row.r);
  }
  const {
    rows: [{ now }],
  } = await tx.execute<{ now: number }>(
    sql`select floor(extract(epoch from clock_timestamp())*1000)::float8 as now`,
  );
  const { rows } = await tx.execute<{
    id: string;
    sealed: string;
    promise: object;
    issuedAt: number;
    redeemedAt: number | null;
    state: string;
  }>(sql`
 select id,sealed_code as sealed,promise,floor(extract(epoch from issued_at)*1000)::float8 as "issuedAt",
 floor(extract(epoch from redeemed_at)*1000)::float8 as "redeemedAt",
 case when redeemed_at is not null then 'used' when cancelled_at is not null then 'cancelled'
 when expires_at<=to_timestamp(${now}::float8/1000) then 'expired' else 'ready' end state
 from coupon where mall_id=${mall} and visitor_id=${visitor} order by issued_at desc,id`);
  return {
    ...action,
    asOf: now,
    coupons: rows.map(({ sealed, promise, ...row }) => ({
      ...row,
      ...promise,
      code: row.state === 'ready' ? recover(secret, mall, visitor, sealed) : undefined,
    })),
  };
}

export async function register(
  tx: Tx,
  a: Actor,
  op: 'check' | 'redeem',
  input: unknown,
  key: string,
  secret: string,
) {
  requireAccess(a.storeId && a.mallId && !a.readOnly && a.permissions.includes('m.redeem'));
  const { code } = z
    .strictObject({
      code: z
        .string()
        .trim()
        .max(40)
        .transform((x) => x.toUpperCase().replace(/[ -]/g, ''))
        .pipe(z.string().regex(/^[A-Z0-9]{12}$/)),
    })
    .parse(input);
  const hash = digest(secret, a.mallId, code);
  const mark = mac(secret, 'coupon/attempt/' + a.scope + '/' + key + '/' + hash).toString('hex');
  const {
    rows: [row],
  } = await tx.execute<{ r: Reply }>(sql`select coupon_register(${op},${hash},${key},${mark}) r`);
  const result = checked(row.r);
  if (result.result === 'valid' && result.attemptId) {
    const [row] = (await tx.execute(sql`select stock_snapshot(null,${result.attemptId}) as inventory`)).rows;
    if (row.inventory) result.inventory = row.inventory;
  }
  return result;
}
export async function activity(tx: Tx, a: Actor) {
  requireAccess(a.storeId && a.permissions.includes('m.coupons'));
  const {
    rows: [row],
  } = await tx.execute<{ r: Reply }>(sql`select coupon_summary() r`);
  return checked(row.r);
}
