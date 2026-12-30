// Defects found in the P9 review. The migration owner is not a superuser.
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
import { engine } from '../src/agentProvider.ts';

const adminUrl = new URL(process.env.TEST_ADMIN_URL ?? '');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(adminUrl.hostname));
const secret = () => randomBytes(32).toString('hex');
const name = 'icon_coupon_' + randomBytes(6).toString('hex');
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
  till = client(),
  tillB = client(),
  tillFar = client(),
  keeper = client();
let stores: string[];
const people: Record<string, string> = {};
// A stand-in for the provider.

const provider = engine(
  {
    OPENAI_API_KEY: 'fixture',
    ICON_AI_CEILING_NANO: '1000000000000',
    ICON_AI_MODELS: JSON.stringify([
      { model: 'first', input: 100, output: 300 },
      { model: 'second', input: 100, output: 300 },
    ]),
  },
  async () => {
    const args = {
      tool: 'recommend',
      query: 'قهوة',
      anchor: '',
      limit: 3,
      offersOnly: false,
      near: false,
      people: null,
      maxMinor: null,
      minMinor: null,
      floor: null,
      exclude: [],
    };
    return Response.json({
      status: 'completed',
      usage: { input_tokens: 100, output_tokens: 50 },
      output: [{ type: 'function_call', name: 'search_mall', arguments: JSON.stringify(args) }],
    });
  },
)!;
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
      ['till', 'cashier', mall, stores[1]],
      ['tillB', 'cashier', mall, stores[1]],
      ['tillFar', 'cashier', mall, stores[2]],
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
  app = await buildApp(pool, { origin, secret: secret() }, undefined, provider);
  for (const [i, who] of [manager, boss, till, tillB, tillFar, keeper].entries()) {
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
const allDay = { opens: 0, closes: 1440, days: [0, 1, 2, 3, 4, 5, 6] };
const conf = {
  scope: 'mall',
  enabled: true,
  monthly: 1e9,
  daily: 1e9,
  perSession: 1e9,
  settings: {
    hours: allDay,
    exceptions: [] as object[],
    events: [],
    faq: [{ question: 'هل يوجد موقف سيارات؟', answer: 'نعم، في الطابق السفلي' }],
  },
};
const save = async (more: object = {}) => {
  const { data } = await manager('views/agent');
  await manager('commands/agent/settings', { ...conf, ...more }, 200, { 'if-match': String(data.revision) });
};
const visitor = async (ip?: string) => {
  const who = client(ip);
  await who(`visitor/${mall}/session`, {});
  return who;
};
const sell = (storeId: string, ar: string, priceMinor: number, more: object = {}) =>
  owner.query(
    `insert into catalog_item(mall_id,store_id,kind,state,candidate,approved) values($1,$2,'product','approved',$3,$3)`,
    [mall, storeId, { name: { ar, en: 'Item' }, priceMinor, ...more }],
  );
type Coupon = { id: string; offerId: string; code?: string; state: string; priceMinor: number };
const wallet = async (ip?: string) => {
  const who = await visitor(ip);
  const send = async (body?: object, status = 200) =>
    (await who(`visitor/${mall}/coupons`, body, status, { 'idempotency-key': randomUUID() })).data;
  const take = async (offerId: string) => {
    const { proof } = await send({ op: 'claim', offerId });
    const done = await send({ op: 'confirm', proof });
    return done.coupons.find((c: Coupon) => c.id === done.id) as Coupon;
  };
  const offers = async () =>
    (await who(`visitor/${mall}/catalog?kind=offer`)).data.items as {
      id: string;
      data: { qty: number; perVisitor: number };
    }[];
  return { who, send, take, offers };
};
const redeem = async (who: typeof boss, code: string, op = 'redeem', key = randomUUID()) =>
  (await who('commands/shop/' + op, { code }, 200, { 'idempotency-key': key })).data;
let product: string;
const deal = async (qty: number, perVisitor = 1, productId: string | null = null, keep = false) => {
  // One open offer at a time, so a test never meets the offers of another.
  if (!keep) await owner.query(`update catalog_item set pub='ended' where kind='offer'`);
  return (
    await owner.query(
      `insert into catalog_item(mall_id,store_id,kind,state,candidate,approved)
      values($1,$2,'offer','approved',$3,$3) returning id`,
      [
        mall,
        stores[1],
        {
          name: { ar: 'قهوة بنص السعر', en: 'Half price coffee' },
          priceMinor: 750,
          beforeMinor: 1500,
          type: 'price',
          value: 750,
          terms: 'واحد',
          start: Date.now() - 1000,
          end: Date.now() + 1800000,
          qty,
          perVisitor,
          ...(productId ? { productId } : {}),
        },
      ],
    )
  ).rows[0].id as string;
};
test('setup', async () => {
  await boss('commands/agent/settings', { scope: 'platform', mallId: mall, allocation: 1e9 }, 200, {
    'if-match': '0',
  });
  await owner.query(
    `insert into catalog_grant(id,mall_id,store_id,features,starts_at,ends_at)
    select gen_random_uuid(),$1,s,'{product,offer,profile,ai,coupons}',now()-interval '1 second',now()+interval '1 hour' from unnest($2::uuid[]) s`,
    [mall, stores],
  );
  await sell(stores[1], 'قهوة عربية', 1500);
  product = (await owner.query('select id from catalog_item where store_id=$1', [stores[1]])).rows[0].id;
  await save();
});
test('taking the coupon of a planned stop, and using it, does not make the stop unavailable', async () => {
  const w = await wallet(),
    offerId = await deal(50);
  const go = async (body?: object) =>
    (await w.who(`visitor/${mall}/journey`, body, 200, { 'idempotency-key': randomUUID() })).data;
  const { proof } = await go({
    op: 'prepare',
    revision: null,
    add: [{ source: 'catalog', storeId: stores[1], itemId: offerId }],
    budget: null,
  });
  await go({ op: 'confirm', proof });
  const coupon = await w.take(offerId);
  let { plan } = await go();
  assert.equal(plan.stops[0].situation, 'ready');
  assert.equal(plan.total, 750);
  assert.equal((await redeem(till, coupon.code!)).result, 'valid');
  ({ plan } = await go());
  assert.equal(plan.stops[0].situation, 'ready');
  assert.equal(
    (await go({ op: 'arrive', revision: plan.revision, stopId: plan.stops[0].id })).plan.stops[0].state,
    'done',
  );
});
test('a redeemed item leaves the shelf, so the last piece is not promised again', async () => {
  await owner.query('update catalog_item set units=2 where id=$1', [product]);
  const offerId = await deal(50, 1, product);
  const [a, b, c] = await Promise.all([wallet(), wallet(), wallet()]);
  const first = await a.take(offerId),
    second = await b.take(offerId);
  await c.send({ op: 'claim', offerId }, 409);
  await redeem(till, first.code!);
  await redeem(till, second.code!);
  await c.send({ op: 'claim', offerId }, 409);
  const { rows } = await owner.query('select units,stock from catalog_item where id=$1', [product]);
  assert.deepEqual(rows[0], { units: 0, stock: 'out' });
  await owner.query(`update catalog_item set units=null,stock='in' where id=$1`, [product]);
  await owner.query(`update catalog_item set pub='ended' where id=$1`, [offerId]);
});
test('twenty visitors compete for five pieces of one product through two offers', async () => {
  await owner.query('update catalog_item set units=5 where id=$1', [product]);
  const offers = [await deal(50, 1, product), await deal(50, 1, product, true)];
  const people = await Promise.all(Array.from({ length: 20 }, () => wallet()));
  const taken = await Promise.allSettled(people.map((w, i) => w.take(offers[i % 2])));
  assert.equal(taken.filter((x) => x.status === 'fulfilled').length, 5);
  await owner.query(`update catalog_item set units=null where id=$1`, [product]);
  await owner.query(`update catalog_item set pub='ended' where id=any($1::uuid[])`, [offers]);
});
test('one visitor using an offer hides it only from that visitor, even when both look at the same moment', async () => {
  const offerId = await deal(50),
    a = await wallet(),
    b = await wallet();
  await a.take(offerId);
  for (let i = 0; i < 5; i++) {
    const [mine, theirs] = await Promise.all(
      i % 2 ? [a.offers(), b.offers()] : [a.offers(), b.offers()].reverse(),
    ).then((r) => (i % 2 ? r : r.reverse()));
    assert.ok(!mine.some((o) => o.id === offerId));
    assert.ok(theirs.some((o) => o.id === offerId && o.data.perVisitor === 1));
    const cards = await Promise.all(
      [a, b].map(async (w) =>
        (
          await w.who(
            `visitor/${mall}/agent`,
            { message: 'عروض قهوة', consent: false, lang: 'ar', conversation: randomUUID() },
            200,
            { 'idempotency-key': randomUUID() },
          )
        ).data.cards.some((c: { itemId: string }) => c.itemId === offerId),
      ),
    );
    assert.deepEqual(cards, [false, true]);
  }
  await owner.query(`update catalog_item set pub='ended' where id=$1`, [offerId]);
});
test('a cashier whose phone restarted can see that the redemption was theirs, and the owner sees who did what', async () => {
  const w = await wallet(),
    coupon = await w.take(await deal(50));
  await redeem(till, coupon.code!);
  const mine = await redeem(till, coupon.code!, 'check');
  assert.equal(mine.result, 'used');
  assert.equal(mine.mine, true);
  assert.ok(Math.abs(mine.usedAt - Date.now()) < 60000);
  const other = await redeem(tillB, coupon.code!, 'check');
  assert.equal(other.mine, false);
  assert.ok(!JSON.stringify(await redeem(tillFar, coupon.code!, 'check')).includes('usedAt'));
  const { recent } = (await keeper('views/coupons')).data;
  const line = recent.find((r: { operation: string }) => r.operation === 'redeem');
  assert.equal(line.by, 'till');
  assert.equal(line.title.ar, 'قهوة بنص السعر');
  assert.equal(line.priceMinor, 750);
  assert.ok(!JSON.stringify(recent).includes(coupon.code!));
});
test('sixty wallets and a busy till share the mall Wi-Fi', async () => {
  const people = await Promise.all(Array.from({ length: 60 }, () => wallet('203.0.113.6')));
  const offerId = await deal(100);
  const coupons = await Promise.all(people.map((w) => w.take(offerId)));
  assert.equal(new Set(coupons.map((c) => c.code)).size, 60);
  const times: number[] = [];
  await Promise.all(
    people.map(async (w) => {
      const start = performance.now();
      await w.send();
      times.push(performance.now() - start);
    }),
  );
  for (const c of coupons) {
    assert.equal((await redeem(till, c.code!, 'check')).result, 'valid');
    assert.equal((await redeem(till, c.code!)).result, 'valid');
  }
  console.log('wallet p95', Math.round(times.sort((a, b) => a - b)[56]), 'ms');
});
test('the daily cleanup removes old visits and keeps coupons as evidence', async () => {
  const { cleanup } = await import('../src/cleanup.ts');
  const count = async () => (await owner.query('select 1 from coupon')).rowCount;
  const before = await count();
  for (const t of [
    'coupon_review',
    'guest_session',
    'journey',
    'journey_receipt',
    'journey_proposal',
    'agent_thread',
  ])
    await owner.query(`update ${t} set expires_at=now()-interval '5 days'`);
  await owner.query(`update agent_turn set created_at=now()-interval '401 days'`);
  await cleanup(owner);
  assert.equal((await owner.query('select 1 from guest_session')).rowCount, 0);
  assert.equal(await count(), before);
});
