// Defects found in the P4 review. The migration owner is not a superuser.
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { connect } from '../src/db.ts';
import { migrate } from '../src/migrate.ts';
import { provision } from '../src/provision.ts';
import { importIcon } from '../src/importIcon.ts';
import { buildApp } from '../src/app.ts';

const adminUrl = new URL(process.env.TEST_ADMIN_URL ?? '');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(adminUrl.hostname));
const secret = () => randomBytes(32).toString('hex');
const name = 'icon_cat_' + randomBytes(6).toString('hex');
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
    if (url.startsWith('media'))
      return {
        data: res.rawPayload,
        cookies: res.cookies,
        headers: res.headers,
      };
    const { data } = res.json();
    if (data?.context) context = data.context;
    return { data, cookies: res.cookies, headers: res.headers };
  };
}
const shop = client(),
  rival = client(),
  reviewer = client();
let store: string, second: string;
const people: Record<string, string> = {};
const at1 = (revision: number) => ({ 'if-match': String(revision) });
const act = async (who: typeof shop, op: string, body: object, revision?: number, status = 200) =>
  (await who('commands/' + op, body, status, revision ? at1(revision) : {})).data;
before(async () => {
  await operator.query(`create role ${name}_own login password '${pw}'`);
  await operator.query(`create role ${name} login password '${pw}'`);
  await operator.query(`create database ${name} owner ${name}_own`);
  await migrate(owner, name);
  mall = await provision(owner, { kind: 'mall', name: 'M' });
  await owner.query(`update mall set saas_end=now()+interval '1 year'`);
  await importIcon(owner, mall, true);
  const stores = await owner.query('select store_id from listing order by store_id limit 2');
  [store, second] = stores.rows.map((r) => r.store_id);
  for (const [i, [who, role, storeId]] of (
    [
      ['shop', 'owner', store],
      ['rival', 'owner', second],
      ['mod', 'moderator', null],
    ] as const
  ).entries()) {
    people[who] = await provision(owner, {
      kind: 'account',
      name: who,
      phone: '059000000' + i,
      password: pw,
    });
    await provision(owner, {
      kind: 'membership',
      accountId: people[who],
      mallId: mall,
      storeId,
      role,
    });
  }
  for (const storeId of [store, second])
    await owner.query(
      `insert into catalog_grant(id,mall_id,store_id,features,starts_at,ends_at)
      values(gen_random_uuid(),$1,$2,'{product,offer,profile}',now()-interval '1 second',now()+interval '1 hour')`,
      [mall, storeId],
    );
  app = await buildApp(pool, { origin, secret: secret() });
  for (const [i, who] of [shop, rival, reviewer].entries())
    await who('commands/auth/password', {
      phone: '059000000' + i,
      password: pw,
    });
});
after(async () => {
  await app?.close();
  await Promise.all([pool.end(), owner.end()]);
  await operator.query(`drop database if exists ${name} with (force)`);
  await operator.query(`drop role if exists ${name}`);
  await operator.query(`drop role if exists ${name}_own`);
  await operator.end();
});
const visitor = async () => {
  const v = client();
  await v(`visitor/${mall}/session`, {});
  return async (q = '') => (await v(`visitor/${mall}/catalog${q}`)).data;
};
const product = (ar: string, en: string, priceMinor = 1000, more = {}) => ({
  name: { ar, en },
  priceMinor,
  ...more,
});
async function publish(kind: string, data: object) {
  const { id } = await act(shop, 'shop/' + kind, { submit: true, data });
  await act(reviewer, 'admin/review', { id, kind, ok: true }, 1);
  return id as string;
}
// A structurally valid baseline JPEG header with the given size.
function photo(width: number, height: number, fill = 400) {
  const size = Buffer.alloc(4);
  size.writeUInt16BE(height, 0);
  size.writeUInt16BE(width, 2);
  const body = Buffer.concat([
    Buffer.from('ffd8ffe000104a46494600010100000100010000ffc0000b08', 'hex'),
    size,
    Buffer.from('01011100ffda0008010100003f00', 'hex'),
    randomBytes(fill),
    Buffer.from('ffd9', 'hex'),
  ]);
  return 'data:image/jpeg;base64,' + body.toString('base64');
}
test('photos are stored once and lists carry an address, not the picture', async () => {
  const image = photo(480, 320, 60000);
  const id = await publish('product', product('صورة', 'Photo', 1000, { image }));
  const browse = await visitor();
  const page = await browse();
  assert.ok(JSON.stringify(page).length < 2000);
  const path = page.items[0].data.image as string;
  assert.match(path, new RegExp(`^/v1/media/${mall}/${store}/[0-9a-f]{64}$`));
  const served = await client()(path.slice(4));
  assert.deepEqual(served.data, Buffer.from(image.split(',')[1], 'base64'));
  assert.equal(served.headers['content-type'], 'image/jpeg');
  assert.match(String(served.headers['cache-control']), /immutable/);
  await client()(path.slice(4, -4) + '0000', undefined, 404);
  // Editing keeps the photo by its address, and another store cannot borrow it.
  await act(
    shop,
    'shop/product',
    {
      id,
      submit: false,
      data: product('صورة', 'Photo', 1100, { image: path }),
    },
    2,
  );
  await act(
    rival,
    'shop/product',
    { submit: false, data: product('سرقة', 'Copy', 900, { image: path }) },
    0,
    422,
  );
  for (const bad of [photo(30000, 30000), 'data:image/jpeg;base64,/9j/' + 'A'.repeat(400)])
    await act(shop, 'shop/product', { submit: false, data: product('س', 'x', 1, { image: bad }) }, 0, 422);
  assert.equal((await owner.query('select 1 from catalog_image')).rowCount, 1);
  const history = await owner.query('select max(length(snapshot::text)) as size from catalog_event');
  assert.ok(history.rows[0].size < 1000);
});
test('a stock update does not cancel a review, but a changed proposal does', async () => {
  const data = product('خبز', 'Bread', 500);
  const { id } = await act(shop, 'shop/product', { submit: true, data });
  await act(shop, 'shop/stock', { id, stock: 'in', units: 9 }, 1);
  const decision = { id, kind: 'product', ok: true };
  await act(reviewer, 'admin/review', decision, 1);
  await act(shop, 'shop/stock', { id, stock: 'in', units: 7 }, 2); // the merchant's page predates the approval
  await act(shop, 'shop/stock', { id, stock: 'in', units: 6 }, 2, 409); // but not another stock count
  await act(shop, 'shop/product', { id, submit: true, data: product('خبز', 'Bread', 600) }, 4);
  await act(shop, 'shop/withdraw', { id, kind: 'product' }, 5);
  await act(shop, 'shop/product', { id, submit: true, data: product('خبز', 'Bread', 9900) }, 6);
  await act(reviewer, 'admin/review', decision, 5, 409); // never approve a price the reviewer has not seen
  await act(reviewer, 'admin/review', decision, 99, 409);
  const { rows } = await owner.query('select approved,units from catalog_item where id=$1', [id]);
  assert.equal(rows[0].approved.priceMinor, 500);
  assert.equal(rows[0].units, 7);
});
test('an ended offer can be copied, and an offer hidden by a price change says so', async () => {
  const productId = await publish('product', product('عصير', 'Juice', 1000));
  const offer = await publish('offer', {
    name: { ar: 'خصم', en: 'Deal' },
    productId,
    type: 'percent',
    value: 10,
    beforeMinor: 1000,
    start: Date.now() - 1000,
    end: Date.now() + 60000,
    terms: '',
    qty: 5,
    perVisitor: 1,
  });
  await act(shop, 'shop/product', { id: productId, submit: true, data: product('عصير', 'Juice', 1200) }, 2);
  await act(reviewer, 'admin/review', { id: productId, kind: 'product', ok: true }, 3);
  assert.equal((await (await visitor())('?kind=offer')).items.length, 0);
  const listed = (await shop('views/catalog?kind=offer')).data.items[0];
  assert.equal(listed.priceChanged, true);
  await owner.query(
    `update catalog_item set approved=approved||'{"end":2}',candidate=candidate||'{"end":2}' where id=$1`,
    [offer],
  );
  const copy = await act(shop, 'shop/duplicate', { id: offer, kind: 'offer' }, 2);
  const draft = (await shop('views/catalog?state=draft&kind=offer')).data.items[0];
  assert.equal(draft.id, copy.id);
  await act(
    shop,
    'shop/offer',
    {
      id: copy.id,
      submit: true,
      data: { ...draft.candidate, priceMinor: undefined },
    },
    1,
    422,
  );
});
test('search follows Arabic spelling and does not match field names', async () => {
  await publish('product', product('قهوة مُثلّجة', 'Iced coffee', 1300, { keywords: ['مشروبات باردة'] }));
  const browse = await visitor();
  const names = async (q: string) =>
    (await browse('?q=' + encodeURIComponent(q))).items.map(
      (i: { data: { name: { en: string } } }) => i.data.name.en,
    );
  for (const q of ['قهوه', 'مثلجة قهوة', 'بارده', 'ICED', 'coffee iced'])
    assert.deepEqual(await names(q), ['Iced coffee'], q);
  assert.deepEqual(await names('zzz'), []);
  await owner.query(`update listing set name='{"ar":"س","en":"X"}'`);
  assert.deepEqual(await names('ar"'), []);
  assert.ok((await names('en')).every((x: string) => /en/i.test(x)));
});
test('row security refuses approval, release and foreign photos from a store session', async () => {
  const id = (
    await act(shop, 'shop/product', {
      submit: true,
      data: product('ح', 'Guard'),
    })
  ).id;
  const { rows } = await owner.query(
    `select id from "session" where "userId"=$1 order by "createdAt" desc limit 1`,
    [people.shop],
  );
  const db = await pool.connect();
  try {
    for (const statement of [
      `update catalog_item set approved=candidate where id='${id}'`,
      `update catalog_item set approved=candidate,state='approved' where id='${id}'`,
      `update catalog_item set held=true where id='${id}'`,
      `insert into catalog_item(mall_id,store_id,kind,candidate,approved,state,submitted_by)
       select mall_id,store_id,kind,candidate,candidate,'approved',submitted_by from catalog_item where id='${id}'`,
      `insert into catalog_image(mall_id,store_id,digest,body) values('${mall}','${second}',repeat('a',64),decode(repeat('00',200),'hex'))`,
    ]) {
      await db.query('begin');
      await db.query(
        `select set_config('icon.actor',$1,true),set_config('icon.sid',$2,true),set_config('icon.mall',$3,true),set_config('icon.store',$4,true)`,
        [people.shop, rows[0].id, mall, store],
      );
      assert.equal((await db.query('select 1 from catalog_item where id=$1', [id])).rowCount, 1);
      await assert.rejects(db.query(statement), { code: '42501' }, statement);
      await db.query('rollback');
    }
  } finally {
    await db.query('rollback');
    db.release();
  }
});
test('lists stay fast with thousands of items, for a whole mall on one address', async () => {
  await owner.query(
    `insert into catalog_item(mall_id,store_id,kind,candidate,approved,state,submitted_by)
    select $1,$2,'product',d,d,'approved',$3 from generate_series(1,2500) g,
    lateral (select jsonb_build_object('name',jsonb_build_object('ar','م'||g,'en','P'||g),'priceMinor',g) d) x`,
    [mall, store, people.shop],
  );
  await owner.query('analyze');
  const clock = async (f: () => Promise<unknown>) => {
    const start = performance.now();
    await f();
    return Math.round(performance.now() - start);
  };
  await reviewer('views/catalog');
  const review = await clock(() => reviewer('views/catalog'));
  const v = client('203.0.113.60');
  await v(`visitor/${mall}/session`, {});
  const times: number[] = [];
  await Promise.all(
    Array.from({ length: 200 }, async () => {
      times.push(await clock(() => v(`visitor/${mall}/catalog`)));
    }),
  );
  console.log('review list', review, 'ms; 200 shopping pages, slowest', Math.max(...times), 'ms');
  assert.ok(review < 500, 'review ' + review);
});
