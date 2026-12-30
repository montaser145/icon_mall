import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { type Tx, bind } from './db.ts';
import { requireAccess, type Actor } from './access.ts';

const date = z.iso.date().refine((d) => d >= '0001-01-01' && d < '9999-12-31');
const scope = { mallId: z.uuid().optional() };
const period = z.union([
  z.strictObject({ ...scope, days: z.enum(['1', '7', '30', '90']).default('7') }),
  z
    .strictObject({ ...scope, from: date, to: date })
    .refine((q) => q.from <= q.to && Date.parse(q.to) - Date.parse(q.from) <= 365 * 86400000),
]);

export async function reports(tx: Tx, a: Actor, input: unknown) {
  const q = period.parse(input);
  const platform = a.role === 'super';
  requireAccess(
    !a.preview &&
      (platform
        ? q.mallId && a.permissions.includes('platform')
        : !q.mallId && a.mallId && a.permissions.includes(a.storeId ? 'm.analytics' : 'reports')),
  );
  if (q.mallId) await bind(tx, 'mall', q.mallId);
  const {
    rows: [row],
  } = await tx.execute(
    sql`select scoped_report(${'from' in q ? q.from : null}::date,${'to' in q ? q.to : null}::date,${'days' in q ? Number(q.days) : null}::int,${platform}) as data`,
  );
  requireAccess(row?.data, platform ? 404 : 403);
  return row.data;
}
