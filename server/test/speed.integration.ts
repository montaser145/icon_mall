// Defects found in the P14 review. The migration owner is not a superuser.
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { base32 } from '@better-auth/utils/base32';
import { createOTP } from '@better-auth/utils/otp';
import { connect } from '../src/db.ts';
import { migrate } from '../src/migrate.ts';
import { provision } from '../src/provision.ts';
import { importIcon } from '../src/importIcon.ts';
import { buildApp } from '../src/app.ts';

const adminUrl = new URL(process.env.TEST_ADMIN_URL ?? '');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(adminUrl.hostname));
const secret = () => randomBytes(32).toString('hex');
const name = 'icon_speed_' + randomBytes(6).toString('hex');
const pw = secret();
const operator = connect(adminUrl.href);
const at = (user: string) => {
  const url = new URL('/' + name, adminUrl);
  url.username = user;
  url.password = pw;
  return url.href;
};
const owner = connect(at(name + '_own'));
const pool = connect(at(name), 5);
const origin = 'http://localhost:3000';
let app: Awaited<ReturnType<typeof buildApp>>;
let mall: string;
let next = 0;
function client(remoteAddress = '198.51.100.' + ++next) {
  const jar = new Map<string, string>();
  let context = '';
  return async (url: string, payload?: object, status = 200, headers: Record<string, string> = {}) => {
    const res = await app.inject({
      method: payload ? 'POST' : 'GET',
      url: '/v1/' + url,
      remoteAddress,
      headers: {
        origin,
        'idempotency-key': randomUUID(),
        'x-icon-context': context,
        cookie: Array.from(jar, ([k, v]) => k + '=' + v).join('; '),
        ...headers,
      },
      payload,
    });
    for (const c of res.cookies)
      if (c.value) jar.set(c.name, encodeURIComponent(c.value));
      else jar.delete(c.name);
    assert.equal(res.statusCode, status, url + ' ' + res.body.slice(0, 200));
    const { data } = res.json();
    if (data?.context) context = data.context;
    return { data, cookies: res.cookies, headers: res.headers };
  };
}
const manager = client(),
  boss = client(),
  partner = client(),
  keeper = client();
let stores: string[];
const people: Record<string, string> = {};
before(async () => {
  await operator.query(`create role ${name}_own login password '${pw}'`);
  await operator.query(`create role ${name} login password '${pw}'`);
  await operator.query(`create database ${name} owner ${name}_own`);
  await migrate(owner, name);
  mall = await provision(owner, { kind: 'mall', name: 'M' });
  await importIcon(owner, mall, true);
  // A restaurant for the food, three ordinary shops for the rest.
  const picked = await owner.query(
    `select store_id, c.name->>'en' as kind from listing l join directory_category c on c.id=l.category_id
    order by l.name->>'en'`,
  );
  const of = (kind: string) => picked.rows.filter((r) => r.kind === kind).map((r) => r.store_id);
  stores = [of('Food')[0], ...of('Shopping').slice(0, 3)];
  await owner.query(`update mall set saas_end=now()+interval '2 months'`);
  for (const [i, [who, role, mallId, storeId]] of (
    [
      ['manager', 'admin', mall, null],
      ['boss', '', '', null],
      ['partner', 'owner', mall, stores[1]],
      ['keeper', 'owner', mall, stores[1]],
    ] as const
  ).entries()) {
    people[who] = await provision(owner, {
      kind: 'account',
      name: who,
      phone: '059000000' + i,
      password: pw,
      platformOwner: !role,
    });
    if (role)
      await provision(owner, {
        kind: 'membership',
        accountId: people[who],
        mallId,
        storeId,
        role,
      });
  }
  app = await buildApp(pool, { origin, secret: secret() });
  for (const [i, who] of [manager, boss, partner, keeper].entries()) {
    const { data } = await who('commands/auth/password', {
      phone: '059000000' + i,
      password: pw,
    });
    if (data.step !== 'enroll-mfa') continue;
    const setup = (await who('commands/auth/enrollMfa', { password: pw })).data;
    const totp = createOTP(base32.decode(new URL(setup.totpURI).searchParams.get('secret')!));
    await who('commands/auth/verifyMfa', { code: await totp.totp() });
  }
});
after(async () => {
  await app?.close();
  await Promise.all([pool.end(), owner.end()]);
  await operator.query(`drop database if exists ${name} with (force)`);
  await operator.query(`drop role if exists ${name}`);
  await operator.query(`drop role if exists ${name}_own`);
  await operator.end();
});
// A second mall whose map, stores, units and points carry the same identifiers, as after a copy of a template.
let twin: string;
const enter = async (id: string) => {
  const who = client();
  await who(`visitor/${id}/session`, {});
  const look = async (q = '') => (await who(`visitor/${id}/directory?limit=100${q}`)).data;
  return { who, look };
};
test('setup', async () => {
  twin = await provision(owner, { kind: 'mall', name: 'Twin' });
  for (const [table, columns] of Object.entries({
    map_version: 'id,asset,published_at',
    mall_floor: 'id,level,name',
    directory_category: 'id,name',
    mall_unit: 'id,floor_id,number',
    unit_shape: 'map_id,unit_id,shape_id,accuracy',
    store: 'id,name,active',
    listing: 'store_id,category_id,name,way,listed',
    occupancy: 'store_id,unit_id,started_at,ended_at',
    map_node: 'map_id,id,floor_id,unit_id,kind,name,x,y,active',
    map_edge: 'map_id,a,b,length,accessible,points',
    mall_qr: 'id,slug,map_id,node_id,enabled',
  }))
    await owner.query(
      `insert into ${table}(mall_id,${columns}) select $1,${columns} from ${table} where mall_id=$2`,
      [twin, mall],
    );
  await owner.query(`update mall set saas_end=now()+interval '2 months'`);
  await owner.query(`update listing set name='{"ar":"توأم","en":"Twin"}' where mall_id=$1`, [twin]);
});
test('a rejected first QR leaves no visitor or session and a warm directory keeps locations separate', async () => {
  const counts = async () =>
    (await owner.query('select (select count(*) from guest) as people, count(*) as visits from guest_session')).rows[0];
  const before = await counts();
  const first = client(), second = client();
  const url = `visitor/${mall}/session`;
  const invalid = await first(url, { zone: 'missing-gate' }, 404);
  assert.equal(invalid.cookies.length, 0);
  assert.deepEqual(await counts(), before);
  const key = { 'idempotency-key': randomUUID() };
  await first(url, { zone: 'floor-0-gate-a' }, 200, key);
  await first(url, { zone: 'floor-1-gate-a' }, 409, key);
  await second(url, { zone: 'floor-1-gate-a' });
  const directory = `visitor/${mall}/directory`;
  for (const visit of [first, second, first]) {
    const { data } = await visit(directory);
    assert.equal(data.location.slug, visit === first ? 'floor-0-gate-a' : 'floor-1-gate-a');
    assert.equal(data.marker, undefined);
  }
});
test('two malls with the same map identifiers never see each other through the shared map', async () => {
  const pairs = await Promise.all(Array.from({ length: 30 }, (_, i) => enter(i % 2 ? twin : mall)));
  for (let round = 0; round < 3; round++) {
    const seen = await Promise.all(pairs.map((p) => p.look()));
    seen.forEach((d, i) => {
      const twins = d.directory.filter((s: { name: { en: string } }) => s.name.en === 'Twin').length;
      assert.equal(twins, i % 2 ? d.directory.length : 0);
      assert.ok(d.directory.length > 50);
      assert.equal(d.map.generation, undefined);
    });
  }
});
test('a warm route respects a hidden destination even without a manual revision bump', async () => {
  const here = await enter(mall);
  const other = await enter(twin);
  const data = await here.look();
  const [from, to] = data.directory.filter((row: { nodeId: string | null }) => row.nodeId);
  const path = async (id: string, client: typeof here, status = 200) => {
    const { map } = await client.look();
    const params = new URLSearchParams({
      version: map.id, revision: String(map.revision), from: from.nodeId, to: to.nodeId, mode: 'lift',
    });
    return (await client.who(`visitor/${id}/route?${params}`, undefined, status)).data;
  };
  const warm = await path(mall, here);
  assert.ok(warm.legs.length);
  assert.deepEqual(await path(mall, here), warm);
  const revoked = client();
  const { data: visit } = await revoked(`visitor/${mall}/session`, {});
  const url = `visitor/${mall}/route?version=${data.map.id}&revision=${data.map.revision}&from=${from.nodeId}&to=${to.nodeId}&mode=lift`;
  assert.deepEqual((await revoked(url)).data, warm);
  await owner.query('update guest_session set revoked_at=now() where mall_id=$1 and id=$2', [mall, visit.sessionId]);
  await revoked(url, undefined, 401);
  const change = (active: boolean) => owner.query(
    'update map_node set active=$3 where mall_id=$1 and id=$2', [mall, to.nodeId, active],
  );
  try {
    await change(false);
    await path(mall, here, 404);
    assert.deepEqual((await path(twin, other)).legs, warm.legs);
  } finally {
    await change(true);
  }
  assert.deepEqual((await path(mall, here)).legs, warm.legs);
});
test('any change shows on the next request, whoever made it, and only in its own mall', async () => {
  const here = await enter(mall),
    there = await enter(twin);
  const first = (await here.look()).directory.find((s: { nodeId: string }) => s.nodeId);
  await there.look();
  const find = async () => (await here.look()).directory.find((s: { id: string }) => s.id === first.id);
  const steps: [string, unknown[], (x: typeof first) => boolean][] = [
    [
      `update listing set name='{"ar":"جديد","en":"Fresh"}' where mall_id=$1 and store_id=$2`,
      [mall, first.id],
      (x) => x.name.en === 'Fresh',
    ],
    [`update store set active=false where mall_id=$1 and id=$2`, [mall, first.id], (x) => !x],
    [`update store set active=true where mall_id=$1 and id=$2`, [mall, first.id], (x) => !!x],
    [`update listing set listed=false where mall_id=$1 and store_id=$2`, [mall, first.id], (x) => !x],
    [`update listing set listed=true where mall_id=$1 and store_id=$2`, [mall, first.id], (x) => !!x],
    [
      `update mall_floor set name='{"ar":"طابق","en":"Moved"}' where mall_id=$1 and id=$2`,
      [mall, first.floorId],
      (x) => x.floorName.en === 'Moved',
    ],
    [
      `update map_node set active=false where mall_id=$1 and id=$2`,
      [mall, first.nodeId],
      (x) => x.nodeId === null,
    ],
    [
      `update map_node set active=true where mall_id=$1 and id=$2`,
      [mall, first.nodeId],
      (x) => x.nodeId === first.nodeId,
    ],
  ];
  for (const [sql, args, seen] of steps) {
    await owner.query(sql, args);
    assert.ok(seen(await find()), sql);
  }
  const other = (await there.look()).directory.find((s: { id: string }) => s.id === first.id);
  assert.equal(other.name.en, 'Twin');
  assert.equal(other.floorName.en, first.floorName.en);
});
test('visitors reading during a storm of changes always get one consistent map', async () => {
  const people = await Promise.all(Array.from({ length: 10 }, () => enter(mall)));
  const [one, two] = (await people[0].look()).directory;
  let writing = true,
    reads = 0;
  const writer = (async () => {
    // A fast machine would finish writing before anyone has read enough.
    for (let i = 0; i < 60 || (reads < 60 && i < 5000); i++)
      await owner.query(
        `update listing set name=jsonb_build_object('ar',$3::text,'en',$3::text) where mall_id=$1 and store_id=any($2::uuid[])`,
        [mall, [one.id, two.id], 'v' + i],
      );
    writing = false;
  })();
  await Promise.all(
    people.map(async (p) => {
      let last = -1;
      while (writing) {
        const { directory } = await p.look();
        const names = directory
          .filter((s: { id: string }) => s.id === one.id || s.id === two.id)
          .map((s: { name: { en: string } }) => s.name.en);
        if (!names.some((n: string) => /^v\d/.test(n))) continue;
        assert.equal(names[0], names[1]);
        const n = names[0].startsWith('v') ? Number(names[0].slice(1)) : -1;
        assert.ok(n >= last, `went back from ${last} to ${n}`);
        last = n;
        reads++;
      }
    }),
  );
  await writer;
  assert.ok(reads > 20, String(reads));
});
test('a failed first read is not remembered', async () => {
  const who = await enter(mall);
  await owner.query(`update mall_floor set level=level where mall_id=$1`, [mall]);
  await owner.query(`revoke execute on function directory_entries(uuid,boolean) from ${name}`);
  await who.who(`visitor/${mall}/directory`, undefined, 503);
  await owner.query(`grant execute on function directory_entries(uuid,boolean) to ${name}`);
  assert.ok((await who.look()).directory.length > 50);
});
