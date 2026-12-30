import { z } from 'zod';
import { sql } from 'drizzle-orm';
import type { Tx } from './db.ts';
import { requireAccess } from './access.ts';
import { edition } from './directory.ts';

const changes = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('favorite'), storeId: z.uuid(), save: z.boolean() }),
  z.strictObject({ op: z.literal('clear'), confirmed: z.literal(true) }),
]);
export async function personal(tx: Tx, visitor: string, days: number, body?: unknown) {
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
  const favorites = (
    await tx.execute(sql`select d.id,d.name,d."floorName",d.unit,d."shapeId" from guest g
  cross join lateral unnest(g.favorites) with ordinality saved(id,pos)
  join directory_entries(${map.id},false) d on d.id=saved.id where g.id=${visitor} order by saved.pos desc`)
  ).rows;
  return { favorites, days };
}
