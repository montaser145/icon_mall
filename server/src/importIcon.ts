// Operator-only import of the six approximate, traced plans. Never run by a migration.
import type pg from 'pg';
import { z } from 'zod';
import { maps, routeLine, waypoint } from '../../src/ui/tour/paths.ts';
import { connect } from './db.ts';
const text = (ar: string, en = ar) => JSON.stringify({ ar, en });
const floors = ['الأرضي', 'الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس'];
const categoryNames = [
  text('متاجر', 'Shopping'),
  text('مطاعم ومقاهٍ', 'Food'),
  text('ترفيه', 'Entertainment'),
];
const labels: Record<string, string> = {
  Pizza: 'بيتزا',
  KFC: 'كنتاكي',
  'Hyper Market': 'هايبر ماركت',
  'Titi Optics': 'تيتي للنظارات',
  'Lemon Cafe': 'ليمون كافيه',
  Cinema: 'سينما',
  KOTON: 'كوتون',
};
export async function importIcon(pool: pg.Pool, mall: string, examples = false) {
  const c = await pool.connect();
  const add = async (query: string, ...args: unknown[]) =>
    String((await c.query(query + ' returning id', [mall, ...args])).rows[0].id);
  try {
    await c.query('begin');
    const m = await c.query('select id from mall where id=$1 for update', [mall]);
    if (!m.rowCount) throw Error('Unknown mall');
    const { rows: existingFloors } = await c.query(
      'select id,level from mall_floor where mall_id=$1 for update',
      [mall],
    );
    const { rows: editions } = await c.query(
      'select id,asset,revision from map_version where mall_id=$1 for update',
      [mall],
    );
    // Reuse only the empty directory shell created by enroll_business. Keep its floor ID.
    if (existingFloors.length || editions.length) {
      if (
        existingFloors.length !== 1 ||
        existingFloors[0].level !== 0 ||
        editions.length !== 1 ||
        editions[0].asset !== 'directory-only' ||
        editions[0].revision !== 1 ||
        (
          await c.query(
            `select from mall_unit where mall_id=$1 union all select from map_node where mall_id=$1 limit 1`,
            [mall],
          )
        ).rowCount
      )
        throw Error('Expected an empty mall or a pristine directory');
      await c.query('update map_version set published_at=null where mall_id=$1 and id=$2', [
        mall,
        editions[0].id,
      ]);
    }
    const map = await add("insert into map_version(mall_id,asset) values($1,'icon-traced-v1')");
    const categories: string[] = [];
    for (const name of categoryNames)
      categories.push(await add('insert into directory_category(mall_id,name) values($1,$2)', name));
    const previous = new Map<string, string>();
    let count = 0;
    for (const [level, f] of maps.entries()) {
      const floor =
        level === 0 && existingFloors.length
          ? existingFloors[0].id
          : await add(
              'insert into mall_floor(mall_id,level,name) values($1,$2,$3)',
              level,
              text(floors[level], level ? 'Floor ' + level : 'Ground'),
            );
      const nodes = new Map<string, string>();
      async function node(key: string, kind: string, name: string, unit: string | null = null) {
        const [x, y] = waypoint(level, key);
        const id = await add(
          'insert into map_node(mall_id,map_id,floor_id,unit_id,kind,name,x,y) values($1,$2,$3,$4,$5,$6,$7,$8)',
          map,
          floor,
          unit,
          kind,
          name,
          x,
          y,
        );
        nodes.set(key, id);
        return id;
      }
      const gate = await node(
        'gate',
        level ? 'zone' : 'entrance',
        level ? text('الردهة', 'Lobby') : text('المدخل الرئيسي', 'Main entrance'),
      );
      await c.query('insert into mall_qr(mall_id,map_id,node_id,slug) values($1,$2,$3,$4)', [
        mall,
        map,
        gate,
        'floor-' + level + '-gate-a',
      ]);
      await node('service', 'facility', text('نقطة الخدمة', 'Service point'));
      for (const kind of ['lift', 'stairs']) {
        const id = await node(kind, kind, kind === 'lift' ? text('المصعد', 'Lift') : text('الدرج', 'Stairs'));
        if (level)
          await c.query("insert into map_edge values($1,$2,$3,$4,$5,$6,'[]')", [
            mall,
            map,
            previous.get(kind),
            id,
            kind === 'lift' ? 140 : 95,
            kind === 'lift',
          ]);
        previous.set(kind, id);
      }
      for (const [i, u] of f.units.entries()) {
        if (
          u.kind === 3 ||
          ['Entrance', 'Hotel Entrance', 'Panorama Elevator', 'Icon Mall Management'].includes(u.name)
        )
          continue;
        const unit = await add(
          'insert into mall_unit(mall_id,floor_id,number) values($1,$2,$3)',
          floor,
          i + 1,
        );
        await c.query("insert into unit_shape values($1,$2,$3,$4,'approximate')", [
          mall,
          map,
          unit,
          level + ':' + i,
        ]);
        await node('#' + i, 'unit', text('وحدة ' + (i + 1), 'Unit ' + (i + 1)), unit);
        if (!examples || !u.name) continue;
        const store = await add('insert into store(mall_id,name) values($1,$2)', u.name);
        const cat = /Cinema|Skating|Jungle|Break Out/i.test(u.name)
          ? 2
          : level === 5 || /Cafe|Cream|Croissant|Espresso|Segafredo/i.test(u.name)
            ? 1
            : 0;
        await c.query('insert into listing(mall_id,store_id,category_id,name,way) values($1,$2,$3,$4,$5)', [
          mall,
          store,
          categories[cat],
          text(labels[u.name] ?? u.name, u.name),
          text(''),
        ]);
        await c.query('insert into occupancy(mall_id,store_id,unit_id) values($1,$2,$3)', [
          mall,
          store,
          unit,
        ]);
        count++;
      }
      // Precompute aisle-only polylines. Costs are relative plan units, never metres.
      const edges = [];
      for (const [a, from] of nodes)
        for (const [b, to] of nodes) {
          if (a >= b) continue;
          const points = routeLine(level, a, b);
          const length = points
            .slice(1)
            .reduce((sum, [x, y], i) => sum + Math.hypot(x - points[i][0], y - points[i][1]), 0);
          edges.push({ a: from, b: to, points, length: Math.max(1, length) });
        }
      await c.query(
        'insert into map_edge select $1,$2,a,b,length,true,points from jsonb_to_recordset($3::jsonb) as v(a uuid,b uuid,length float8,points jsonb)',
        [mall, map, JSON.stringify(edges)],
      );
    }
    await c.query('update map_version set published_at=now() where mall_id=$1 and id=$2', [mall, map]);
    await c.query('commit');
    return { map, floors: maps.length, examples: count };
  } catch (e) {
    await c.query('rollback');
    throw e;
  } finally {
    c.release();
  }
}
if (import.meta.main) {
  const pool = connect(process.env.MIGRATION_DATABASE_URL ?? '');
  try {
    console.log(await importIcon(pool, z.uuid().parse(process.argv[2]), process.argv[3] === '--examples'));
  } finally {
    await pool.end();
  }
}
