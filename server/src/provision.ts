// Operator-only bootstrap. Accept secrets on stdin and never print credentials.
import { randomUUID } from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';
import { z } from 'zod';
import type pg from 'pg';
import { connect } from './db.ts';
import { password, phone } from './identity.ts';

const name = z.string().trim().min(1).max(120);
const spec = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('catalog'),
    mallId: z.uuid(),
    storeId: z.uuid(),
    features: z.array(z.enum(['product', 'offer', 'profile'])),
    start: z.int().positive(),
    end: z.int().positive(),
  }),
  z.strictObject({ kind: z.literal('mall'), name }),
  z.strictObject({ kind: z.literal('store'), mallId: z.uuid(), name }),
  z.strictObject({
    kind: z.literal('account'),
    name,
    phone,
    password,
    platformOwner: z.boolean().default(false),
  }),
  z.strictObject({
    kind: z.literal('membership'),
    accountId: z.uuid(),
    mallId: z.uuid(),
    storeId: z.uuid().nullable(),
    role: z.enum(['admin', 'moderator', 'finance', 'owner', 'employee', 'cashier']),
  }),
  // Lost authenticator and no recovery codes left. Verify the person before running this.
  z.strictObject({ kind: z.literal('resetMfa'), accountId: z.uuid() }),
]);
export async function provision(pool: pg.Pool, input: unknown): Promise<string> {
  const item = spec.parse(input);
  const id = randomUUID();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    switch (item.kind) {
      case 'catalog':
        await client.query(
          'insert into catalog_grant(id,mall_id,store_id,features,starts_at,ends_at) values($1,$2,$3,$4,to_timestamp($5/1000.0),to_timestamp($6/1000.0)) on conflict(mall_id,store_id) do update set id=excluded.id,features=excluded.features,starts_at=excluded.starts_at,ends_at=excluded.ends_at',
          [id, item.mallId, item.storeId, item.features, item.start, item.end],
        );
        break;
      case 'mall':
        await client.query('insert into mall(id,name) values($1,$2)', [id, item.name]);
        break;
      case 'store':
        await client.query('insert into store(id,mall_id,name) values($1,$2,$3)', [
          id,
          item.mallId,
          item.name,
        ]);
        break;
      case 'account':
        await client.query('insert into "user"(id,name,email,"phoneNumber") values($1,$2,$3,$4)', [
          id,
          item.name,
          id + '@staff.invalid',
          item.phone,
        ]);
        await client.query(
          `insert into account(id,"userId","accountId","providerId",password)
          values(gen_random_uuid(),$1,$2,'credential',$3)`,
          [id, id, await hashPassword(item.password)],
        );
        await client.query('insert into principal(id,platform_owner) values($1,$2)', [
          id,
          item.platformOwner,
        ]);
        break;
      case 'membership':
        await client
          .query(
            `insert into membership(id,user_id,mall_id,store_id,role)
          select $1,id,$3,$4,$5 from principal where id=$2 and not platform_owner returning id`,
            [id, item.accountId, item.mallId, item.storeId, item.role],
          )
          .then((r) => {
            if (!r.rowCount) throw new Error('Invalid principal');
          });
        break;
      case 'resetMfa': {
        const user = await client.query(
          'update "user" set "twoFactorEnabled"=false,"updatedAt"=now() where id=$1',
          [item.accountId],
        );
        if (!user.rowCount) throw new Error('Unknown account');
        await client.query('delete from "twoFactor" where "userId"=$1', [item.accountId]);
        await client.query('delete from "session" where "userId"=$1', [item.accountId]);
        await client.query('delete from verification where value=$1', [item.accountId]);
        await client.query(
          `insert into access_log(id,actor,action,target,details) values($1,$2,'reset-mfa',$2,'{"by":"operator"}')`,
          [id, item.accountId],
        );
      }
    }
    await client.query('COMMIT');
    return id;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
if (import.meta.main) {
  const pool = connect(process.env.MIGRATION_DATABASE_URL ?? '');
  try {
    let raw = '';
    for await (const part of process.stdin) raw += part;
    console.log(await provision(pool, JSON.parse(raw)));
  } catch {
    console.error('Provisioning failed. Check input, scope and uniqueness.');
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
