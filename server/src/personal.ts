import { createHash } from 'node:crypto';
import { z } from 'zod';
import { sql } from 'drizzle-orm';
import type { Tx } from './db.ts';
import { requireAccess } from './access.ts';
import { edition } from './directory.ts';

const changes = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('favorite'), storeId: z.uuid(), save: z.boolean() }),
  z.strictObject({
    op: z.literal('clear'),
    confirmed: z.literal(true),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
  }),
]);
export async function personal(tx: Tx, visitor: string, days: number, body?: unknown, nonce?: string) {
  // authorized() serializes edits across this visitor's sessions.
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  async function revision() {
    const {
      rows: [row],
    } = await tx.execute<{ stamp: string }>(sql`select jsonb_build_array(
      v.id,v.qr_id,v.arrived_node,v.arrived_map,v.arrived_revision,v.active_thread,
      v.entry_keys->'privacy',g.favorites,
      (select jsonb_agg(jsonb_build_array(id,revision,generation) order by id) from agent_thread
       where visitor_id=g.id and not deleted),
      (select jsonb_agg(revision order by revision) from agent_preference where visitor_id=g.id)
    )::text as stamp from guest_session v join guest g on g.mall_id=v.mall_id and g.id=v.visitor_id
    where v.id=scope_id('visit') and v.visitor_id=${visitor}`);
    return hash(row.stamp);
  }
  const map = await edition(tx);
  if (body !== undefined) {
    const c = changes.parse(body);
    if (c.op === 'favorite') {
      if (c.save)
        requireAccess(
          (await tx.execute(sql`select from directory_entries(${map.id},false) where id=${c.storeId}`))
            .rowCount,
          404,
        );
      const result =
        await tx.execute(sql`update guest set favorites=case when ${c.save}::boolean then array_append(array_remove(favorites,${c.storeId}::uuid),${c.storeId}::uuid)
     else array_remove(favorites,${c.storeId}::uuid) end where id=${visitor} and (not ${c.save}::boolean or cardinality(favorites)<100 or ${c.storeId}::uuid=any(favorites))`);
      requireAccess(result.rowCount, 409);
    } else {
      requireAccess(nonce, 422);
      const key = hash('clear:' + nonce);
      const {
        rows: [row],
      } = await tx.execute<{ prior: string | null; full: boolean }>(
        sql`select entry_keys->>${key}::text as prior,pg_column_size(entry_keys)>20000 as "full" from guest_session where id=scope_id('visit')`,
      );
      if (row.prior) {
        requireAccess(row.prior === c.revision, 409);
        return personalSnapshot(tx, visitor, map.id, days, await revision());
      }
      requireAccess(c.revision === (await revision()), 409);
      requireAccess(!row.full, 429);
      await tx.execute(
        sql`update guest_session set entry_keys=entry_keys||jsonb_build_object(${key}::text,${c.revision}::text,'privacy',gen_random_uuid()) where id=scope_id('visit')`,
      );
      await tx.execute(sql`update guest set favorites='{}' where id=${visitor}`);
      await tx.execute(sql`delete from agent_preference where visitor_id=${visitor}`);
      await tx.execute(
        sql`update agent_thread set state=null,pinned=false,deleted=true,generation=generation+1,revision=revision+1 where visitor_id=${visitor} and not deleted`,
      );
      await tx.execute(sql`update agent_proof set expires_at=now() where visitor_id=${visitor}`);
      await tx.execute(
        sql`update guest_session set active_thread=null,qr_id=null,arrived_node=null,arrived_revision=null,arrived_map=null where id=scope_id('visit')`,
      );
    }
  }
  return personalSnapshot(tx, visitor, map.id, days, await revision());
}
async function personalSnapshot(tx: Tx, visitor: string, mapId: string, days: number, revision: string) {
  const favorites = (
    await tx.execute(sql`select d.id,d.name,d."floorName",d.unit,d."shapeId" from guest g
  cross join lateral unnest(g.favorites) with ordinality saved(id,pos)
  join directory_entries(${mapId},false) d on d.id=saved.id where g.id=${visitor} order by saved.pos desc`)
  ).rows;
  return { favorites, days, revision };
}
