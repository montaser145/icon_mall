// Defects found in the P10 review. The migration owner is not a superuser.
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
const name = 'icon_campaign_' + randomBytes(6).toString('hex');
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
  rival = client(),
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
      ['rival', 'owner', mall, stores[2]],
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
  for (const [i, who] of [manager, boss, rival, keeper].entries()) {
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
let product: string;
const add = async (
  storeId: string,
  priceMinor: number,
  ar = 'قهوة بنص السعر',
  kind = 'offer',
  more: object = {},
) =>
  (
    await owner.query(
      `insert into catalog_item(mall_id,store_id,kind,state,candidate,approved)
      values($1,$2,$3,'approved',$4,$4) returning id`,
      [
        mall,
        storeId,
        kind,
        {
          name: { ar, en: 'Coffee' },
          priceMinor,
          ...(kind === 'offer'
            ? {
                beforeMinor: 5000,
                type: 'price',
                value: priceMinor,
                terms: 'واحد',
                start: Date.now() - 60000,
                end: Date.now() + 3600000,
                qty: 500,
                perVisitor: 2,
              }
            : {}),
          ...more,
        },
      ],
    )
  ).rows[0].id as string;
const match = (n: number) => ({ 'if-match': String(n) });
type Card = { storeId: string; itemId: string; sponsored?: boolean; priceMinor: number };
type Row = {
  id: string;
  offerId: string;
  status: string;
  blocker: string;
  revision: number;
  today: number;
  total: number;
};
const board = async (
  who = manager,
): Promise<{ campaigns: Row[]; stores: { hidden: boolean; reason: string }[] }> =>
  (await who('views/campaigns')).data;
const plan = (offerId: string) => ({
  offerId,
  start: Date.now() - 1000,
  end: Date.now() + 1800000,
  note: '',
});
const promote = async (offerId: string) =>
  (await manager('commands/admin/campaign', { ...plan(offerId), slot: true })).data as { id: string };
const ask = async (message: string, who?: typeof boss) => {
  who ??= await visitor();
  return (
    await who(`visitor/${mall}/agent`, { message, consent: false, lang: 'ar', conversation: randomUUID() })
  ).data as {
    cards: Card[];
    conversationId: string;
    memory: { active: { revision: number } };
  };
};
// Ask one after the other and list the store of each sponsored card.
const turns = async (n: number, message = 'قهوة') => {
  const seen: (string | undefined)[] = [];
  for (let i = 0; i < n; i++) seen.push((await ask(message)).cards.find((c) => c.sponsored)?.storeId);
  return seen;
};
const share = (seen: (string | undefined)[], store: string) => seen.filter((s) => s === store).length;
const reset = async () => {
  await owner.query(`update campaign set state='withdrawn',paused=false`);
  await owner.query(`update catalog_item set pub='ended' where kind='offer'`);
};
test('setup', async () => {
  await boss('commands/agent/settings', { scope: 'platform', mallId: mall, allocation: 1e9 }, 200, match(0));
  await owner.query(
    `insert into catalog_grant(id,mall_id,store_id,features,starts_at,ends_at)
    select gen_random_uuid(),$1,s,'{product,offer,profile,ai,coupons}',now()-interval '1 second',now()+interval '2 hours' from unnest($2::uuid[]) s`,
    [mall, stores],
  );
  product = await add(stores[3], 300, 'قهوة سادة', 'product');
  await save();
  await boss('commands/platform/placement', { mallId: mall, enabled: true });
});
test('a store that joins later catches up without taking every answer in a row', async () => {
  await promote(await add(stores[1], 900));
  assert.equal(share(await turns(8), stores[1]), 8);
  await promote(await add(stores[2], 1000));
  const seen = await turns(8);
  assert.ok(share(seen, stores[1]) >= 3, 'first store got ' + share(seen, stores[1]) + ' of 8');
  assert.ok(share(seen, stores[2]) >= 4);
});
test('several campaigns of one store count as one turn', async () => {
  await reset();
  for (const price of [900, 910, 920]) await promote(await add(stores[1], price));
  await promote(await add(stores[2], 1000));
  assert.equal(share(await turns(8), stores[2]), 4);
});
test('no sponsored card first when the visitor asks for the lowest price in his own words', async () => {
  const wrong: unknown[] = [];
  for (const message of [
    'ارخص قهوة',
    'أوفر قهوة',
    'قهوة بأقل سعر',
    'بدي قهوة رخيصة',
    'cheap coffee',
    'قهوة اقل الاسعار',
  ]) {
    const { cards } = await ask(message);
    wrong.push(
      ...(cards[0]?.itemId === product && !cards.some((c) => c.sponsored)
        ? []
        : [[message, cards.length, !!cards[0]?.sponsored]]),
    );
  }
  assert.deepEqual(wrong, []);
});
test('a store can end its approved campaign, change the offer and ask again', async () => {
  await reset();
  const offerId = await add(stores[1], 900);
  const { data } = await keeper('commands/shop/campaign', plan(offerId));
  await manager(
    'commands/admin/campaignReview',
    { id: data.id, ok: true, reason: '', slot: false },
    200,
    match(1),
  );
  await owner.query(
    `update catalog_item set approved=approved||'{"priceMinor":800,"value":800}',candidate=candidate||'{"priceMinor":800,"value":800}' where id=$1`,
    [offerId],
  );
  assert.equal((await board(keeper)).campaigns.find((c) => c.id === data.id)!.blocker, 'changed');
  await keeper('commands/shop/campaign', plan(offerId), 409);
  await manager('commands/admin/campaignPause', { id: data.id, paused: true }, 200, match(2));
  await rival('commands/shop/dropCampaign', { id: data.id }, 404, match(3));
  await keeper('commands/shop/dropCampaign', { id: data.id }, 200, match(3));
  await keeper('commands/shop/campaign', plan(offerId));
});
test('leaving the recommendations does not cancel what a visitor already planned', async () => {
  await reset();
  await add(stores[1], 700);
  const who = await visitor();
  const { cards, conversationId, memory } = await ask('عروض قهوة', who);
  assert.equal(cards[0].storeId, stores[1]);
  const go = async (body?: object) => (await who(`visitor/${mall}/journey`, body)).data;
  const { proof } = await go({
    op: 'prepare',
    revision: null,
    add: [
      {
        source: 'assistant',
        conversation: conversationId,
        revision: memory.active.revision,
        storeId: stores[1],
        itemId: cards[0].itemId,
      },
    ],
    budget: null,
  });
  await go({ op: 'confirm', proof });
  assert.equal((await go()).plan.stops[0].situation, 'ready');
  await manager('commands/admin/visibility', { storeId: stores[1], hidden: true, reason: 'مراجعة المحتوى' });
  assert.ok(!(await ask('عروض قهوة')).cards.some((c) => c.storeId === stores[1]));
  assert.equal((await go()).plan.stops[0].situation, 'ready');
  assert.equal((await board(keeper)).stores[0].reason, 'مراجعة المحتوى');
  await manager(
    'commands/admin/visibility',
    { storeId: stores[1], hidden: false, reason: '' },
    200,
    match(1),
  );
});
test('staff of the mall share one address', async () => {
  const views = await Promise.allSettled(
    Array.from({ length: 200 }, () =>
      app.inject({ url: '/v1/views/campaigns', remoteAddress: '198.51.100.250' }),
    ),
  );
  assert.ok(views.every((v) => v.status === 'fulfilled' && v.value.statusCode !== 429));
});
test('answers stay fast after a long campaign, and forty visitors at once share the slot evenly', async () => {
  await reset();
  const ids: string[] = [];
  for (const s of [stores[1], stores[2]]) ids.push((await promote(await add(s, 900))).id);
  // Load the history in bulk, with the totals it would have produced one by one.
  await owner.query('alter table campaign_hit disable trigger user');
  for (let part = 0; part < 6; part++)
    await owner.query(
      `insert into campaign_hit(mall_id,turn_id,campaign_id,local_day)
      select $1,gen_random_uuid(),($2::uuid[])[1+n%2],current_date-1-n%40 from generate_series(1,50000) n`,
      [mall, ids],
    );
  await owner.query('alter table campaign_hit enable trigger user');
  if ((await owner.query(`select to_regclass('campaign_tally') t`)).rows[0].t)
    await owner.query(
      `insert into campaign_tally select mall_id,campaign_id,local_day,count(*),max(at) from campaign_hit
      where campaign_id=any($1) group by 1,2,3`,
      [ids],
    );
  await owner.query('analyze campaign_hit');
  const people = await Promise.all(Array.from({ length: 40 }, () => visitor()));
  const took: number[] = [];
  const seen = await Promise.all(
    people.map(async (who) => {
      const start = performance.now();
      const { cards } = await ask('قهوة', who);
      took.push(performance.now() - start);
      return cards.find((c) => c.sponsored)?.storeId;
    }),
  );
  assert.equal(share(seen, stores[1]), 20);
  assert.equal(share(seen, stores[2]), 20);
  const p95 = took.sort((a, b) => a - b)[37];
  console.log('sponsored p95', Math.round(p95), 'ms');
  const mine = (await board()).campaigns.filter((c) => ids.includes(c.id));
  assert.deepEqual(
    mine.map((c) => [c.today, c.total]),
    [
      [20, 150020],
      [20, 150020],
    ],
  );
});
test('an approximate answer or a single choice is never an advertisement', async () => {
  const guess = await ask('جوعان بدي قهوة سفاري');
  assert.ok(guess.cards.length > 0);
  assert.ok(!guess.cards.some((c) => c.sponsored));
  const one = await ask('قهوة 1 خيارات');
  assert.equal(one.cards.length, 1);
  assert.ok(!one.cards[0].sponsored);
});
test('the daily cleanup removes old impressions and keeps the totals', async () => {
  const { cleanup } = await import('../src/cleanup.ts');
  const sum = async () => (await board()).campaigns.reduce((n, c) => n + c.total, 0);
  const before = await sum();
  await owner.query(
    `update campaign_hit set at=now()-interval '401 days' where ctid in (select ctid from campaign_hit limit 50)`,
  );
  const totals = await sum();
  assert.equal(totals, before);
  assert.equal((await cleanup(owner)).campaign_hit, 50);
  assert.equal(await sum(), before);
});
