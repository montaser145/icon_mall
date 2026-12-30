// Defects found in the P8 review. The migration owner is not a superuser.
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
const name = 'icon_visit_' + randomBytes(6).toString('hex');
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
  boss = client();
let stores: string[];
const people: Record<string, string> = {};
// A stand-in for the provider. `how` decides what the next generation does.
let plan: Record<string, unknown> = {};
let calls = 0;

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
    calls++;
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
      ...plan,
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
  for (const [i, who] of [manager, boss].entries()) {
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
const text = (message: string, consent = false) => ({
  message,
  consent,
  lang: 'ar',
  conversation: randomUUID(),
});
const sell = (storeId: string, ar: string, priceMinor: number, more: object = {}) =>
  owner.query(
    `insert into catalog_item(mall_id,store_id,kind,state,candidate,approved) values($1,$2,'product','approved',$3,$3)`,
    [mall, storeId, { name: { ar, en: 'Item' }, priceMinor, ...more }],
  );
type Active = { id: string; revision: number; generation: number };
type Reply = {
  message: string;
  action?: string;
  cards: { title?: string; name: string; storeId?: string; priceMinor?: number }[];
  memory: {
    active: Active & {
      current: {
        query: string;
        maxMinor: number | null;
        people: number | null;
        floor: number | null;
        offersOnly: boolean;
      } | null;
    };
  };
};
// Talk like the app does: every message continues the active conversation.
async function talk(...messages: string[]) {
  const who = await visitor();
  let active: Active | undefined, reply!: Reply;
  for (const message of messages) {
    reply = (
      await who(
        `visitor/${mall}/agent`,
        {
          ...text(message),
          ...(active
            ? { conversation: active.id, revision: active.revision, generation: active.generation }
            : {}),
        },
        200,
        { 'idempotency-key': randomUUID() },
      )
    ).data;
    active = reply.memory.active;
  }
  const say = async (message: string) => {
    reply = (
      await who(
        `visitor/${mall}/agent`,
        {
          ...text(message),
          conversation: active!.id,
          revision: active!.revision,
          generation: active!.generation,
        },
        200,
        { 'idempotency-key': randomUUID() },
      )
    ).data;
    active = reply.memory.active;
    return reply;
  };
  return { who, reply, say, titles: () => reply.cards.map((c) => c.title ?? c.name) };
}
const titles = (r: Reply) => r.cards.map((c) => c.title ?? c.name);
const FAMILY = 'بيتزا عائلية',
  COFFEE = 'قهوة عربية';
const SHOES = 'حذاء رياضي',
  GIFT = 'هدية شمع',
  BOX = 'وجبة أطفال';
test('setup', async () => {
  await boss('commands/agent/settings', { scope: 'platform', mallId: mall, allocation: 1e9 }, 200, {
    'if-match': '0',
  });
  await owner.query(
    `insert into catalog_grant(id,mall_id,store_id,features,starts_at,ends_at)
    select gen_random_uuid(),$1,s,'{product,offer,profile,ai}',now()-interval '1 second',now()+interval '1 hour' from unnest($2::uuid[]) s`,
    [mall, stores],
  );
  await sell(stores[0], FAMILY, 6900, { serves: 4 });
  await sell(stores[0], BOX, 2500, { serves: 1 });
  await sell(stores[1], COFFEE, 1500);
  await sell(stores[2], SHOES, 9000);
  await sell(stores[3], GIFT, 4000, { keywords: ['هدية', 'هدايا'] });
  await save();
});
type Stop = {
  id: string;
  state: string;
  situation: string;
  storeId: string;
  paidMinor: number | null;
  quote: { priceMinor: number | null } | null;
};
type Plan = {
  revision: string;
  stops: Stop[];
  total: number;
  paid: number;
  over: boolean;
  remaining: number | null;
};
type Data = { plan: Plan | null; proof?: string; review?: Plan; origin?: string | null; expiresAt?: number };
const trip = async (ip?: string) => {
  const who = await visitor(ip);
  const go = async (body?: object, status = 200) =>
    (await who(`visitor/${mall}/journey`, body, status, { 'idempotency-key': randomUUID() })).data as Data;
  const items = (await owner.query('select id,store_id from catalog_item where mall_id=$1', [mall])).rows;
  const add = (index: number) => ({
    source: 'catalog',
    storeId: stores[index],
    itemId: items.find((i) => i.store_id === stores[index]).id,
  });
  const start = async (indexes: number[], budget: number | null = null) => {
    const { proof } = await go({ op: 'prepare', revision: null, add: indexes.map(add), budget });
    return (await go({ op: 'confirm', proof })).plan!;
  };
  return { who, go, add, start };
};
test('the visit is planned from the way people ask for it', async () => {
  for (const [message, want] of [
    ['رتبلي زيارة قهوة وهدية بميزانية ١٥٠ شيكل', [COFFEE, GIFT]],
    ['عندي 150 شيكل، بدي أشرب قهوة وأشتري هدية، رتّبلي زيارتي', [COFFEE, GIFT]],
    ['معي 200 شيكل بدي حذاء وقهوة وهدية', [SHOES, COFFEE, GIFT]],
    ['رتبلي جولة: وجبة أطفال وقهوة', [BOX, COFFEE]],
    ['خططلي زيارة بيتزا وحذاء لشخصين', [FAMILY, SHOES]],
    ['Plan my visit: coffee and shoes', [COFFEE, SHOES]],
  ] as [string, string[]][])
    assert.deepEqual((await talk(message)).titles(), want, message);
  // "And" inside one wish is not a visit.
  assert.deepEqual((await talk('بدي قهوة')).titles(), [COFFEE]);
  const t = await talk('رتبلي زيارة حذاء وقهوة وهدية بميزانية ١٥٠ شيكل', 'وين المصعد؟');
  assert.deepEqual(titles(await t.say('خليها 60')), [COFFEE, GIFT]);
});
test('a model may split one sentence into several wishes, and the server still chooses the products', async () => {
  const who = await visitor();
  const before = calls;
  plan = { query: '', topics: ['قهوة', 'هدية'], maxMinor: 10000 };
  const { data } = await who(`visitor/${mall}/agent`, text('يومي طويل بدي اصحصح وافرح امي', true), 200, {
    'idempotency-key': randomUUID(),
  });
  plan = {};
  assert.equal(calls, before + 1);
  assert.deepEqual(titles(data), [COFFEE, GIFT]);
});
// Written before the planner was tuned to them.
test('unrehearsed visit requests', async () => {
  for (const [messages, want] of [
    [['عندي 150 شيكل، بدي أتغدى وأشرب قهوة وأشتري هدية، رتّبلي زيارتي'], [BOX, COFFEE, GIFT]],
    [['بدي أتغدى وبعدين قهوة'], [BOX, COFFEE]],
    [['رتبيلي مشوار: هدية لأمي وقهوة'], [GIFT, COFFEE]],
    [['بدي قهوة وحذاء بميزانية 100 شيكل'], [COFFEE]],
    [['شو رايك نروح نشرب قهوة ونشتري هدية'], [COFFEE, GIFT]],
    [['خططلي زيارة لشخصين: بيتزا وقهوة وهدية'], [FAMILY, GIFT]],
    [['بدي حذاء رياضي ومريح'], [SHOES]],
    [['رتبلي زيارة قهوة وهدية', 'بميزانية 50'], [COFFEE]],
    [
      ['رتبلي زيارة قهوة وهدية وحذاء', 'بدون حذاء'],
      [COFFEE, GIFT],
    ],
    [['رتبلي زيارة قهوة وهدية', 'الثاني'], [GIFT]],
    [['رتبلي زيارة قهوة وهدية', 'شكرا', 'لحد 40'], [COFFEE]],
    [['بدي أزور المول: حذاء، قهوة'], [SHOES, COFFEE]],
    [['بدي هدية ووجبة أطفال'], [GIFT, BOX]],
    [['حذاء + قهوة + هدية بحدود 150 شيكل'], [SHOES, COFFEE, GIFT]],
    [['I want coffee and a gift under 60 ILS'], [COFFEE, GIFT]],
    [['رتبلي زيارة لابتوب وقهوة'], [COFFEE]],
    [['بدي قهوة وأقعد شوي'], [COFFEE]],
    [['قهوة وكيك'], [COFFEE]],
    [['خطة زيارة قهوة وهدية بنص ساعة'], [COFFEE, GIFT]],
    [['رتبلي زيارة هدية'], [GIFT]],
  ] as [string[], string[]][])
    assert.deepEqual((await talk(...messages)).titles(), want, messages.join(' > '));
});
test('renewing a subscription is not a change the visitor must review', async () => {
  const { go, start } = await trip();
  const plan = await start([1, 3]);
  await owner.query(
    `update catalog_grant set ends_at=ends_at+interval '30 days' where store_id=any($1::uuid[])`,
    [stores],
  );
  await owner.query(`update listing set way=jsonb_set(way,'{ar}','"بجانب الدرج"') where store_id=$1`, [
    stores[1],
  ]);
  const now = (await go()).plan!;
  assert.deepEqual(
    now.stops.map((s) => s.situation),
    ['ready', 'ready'],
  );
  assert.equal(
    (await go({ op: 'arrive', revision: plan.revision, stopId: plan.stops[0].id })).plan!.stops[0].state,
    'done',
  );
});
test('an edit elsewhere on the map loses neither the review nor the confirmed position', async () => {
  const { who, go, add } = await trip();
  const { proof } = await go({ op: 'prepare', revision: null, add: [add(1), add(3)], budget: null });
  await owner.query('update map_version set revision=revision+1 where mall_id=$1', [mall]);
  const { plan } = await go({ op: 'confirm', proof });
  await go({ op: 'arrive', revision: plan!.revision, stopId: plan!.stops[0].id });
  await owner.query('update map_version set revision=revision+1 where mall_id=$1', [mall]);
  assert.ok((await go()).origin);
  assert.equal((await who(`visitor/${mall}/directory`)).data.location.arrival, true);
});
test('a wrong tap on "arrived" or "skip" can be undone until money is recorded', async () => {
  const { go, start } = await trip();
  let plan = await start([1, 3]);
  const [first, second] = plan.stops;
  for (const op of ['arrive', 'skip']) {
    plan = (await go({ op, revision: plan.revision, stopId: first.id })).plan!;
    plan = (await go({ op: 'undo', revision: plan.revision, stopId: first.id })).plan!;
    assert.deepEqual(
      plan.stops.map((s) => s.state),
      ['todo', 'todo'],
    );
  }
  plan = (await go({ op: 'arrive', revision: plan.revision, stopId: first.id })).plan!;
  plan = (await go({ op: 'spend', revision: plan.revision, stopId: first.id, paidMinor: 1400 })).plan!;
  await go({ op: 'undo', revision: plan.revision, stopId: first.id }, 409);
  await go({ op: 'undo', revision: plan.revision, stopId: second.id }, 409);
});
test('a mall that closes after midnight does not drop visits at midnight', async () => {
  const { rows } = await owner.query(
    `select (extract(hour from t)*60+extract(minute from t))::int as m from (select now() at time zone timezone t from mall where id=$1) x`,
    [mall],
  );
  // Open now, and until one minute before the opening time of the next day.
  const opens = Math.max(1, rows[0].m - 5);
  await save({ settings: { ...conf.settings, hours: { ...allDay, opens, closes: opens - 1 } } });
  const { go, start } = await trip();
  await start([1]);
  const { expiresAt } = await go();
  await save();
  const midnight = await owner.query(
    `select (extract(epoch from (((now() at time zone timezone)::date+1)::timestamp at time zone timezone))*1000)::float8 as at from mall where id=$1`,
    [mall],
  );
  assert.ok(opens < 2 || expiresAt! > midnight.rows[0].at);
});
test('money: paid, remaining and total stay right through price changes, parallel edits and lost answers', async () => {
  const { who, go, start } = await trip();
  let plan = await start([1, 2, 3], 15000);
  assert.equal(plan.total, 14500);
  await owner.query(
    `update catalog_item set candidate=jsonb_set(candidate,'{priceMinor}','9500'),approved=jsonb_set(approved,'{priceMinor}','9500') where store_id=$1`,
    [stores[2]],
  );
  let seen = (await go()).plan!;
  assert.equal(seen.total, 15000);
  assert.equal(seen.stops[1].situation, 'changed');
  const key = randomUUID(),
    arrive = { op: 'arrive', revision: plan.revision, stopId: plan.stops[0].id };
  const twice = await Promise.all(
    [0, 1].map(() => who(`visitor/${mall}/journey`, arrive, 200, { 'idempotency-key': key })),
  );
  assert.equal(twice[0].data.plan.revision, twice[1].data.plan.revision);
  plan = twice[0].data.plan;
  const writes = await Promise.allSettled(
    [1000, 2000, 3000].map((paidMinor) =>
      go({ op: 'spend', revision: plan.revision, stopId: plan.stops[0].id, paidMinor }),
    ),
  );
  assert.equal(writes.filter((w) => w.status === 'fulfilled').length, 1);
  seen = (await go()).plan!;
  assert.equal(seen.remaining, 15000 - seen.paid);
  assert.equal(seen.total, seen.paid + 9500 + 4000);
  await owner.query(
    `update catalog_item set candidate=jsonb_set(candidate,'{priceMinor}','9000'),approved=jsonb_set(approved,'{priceMinor}','9000') where store_id=$1`,
    [stores[2]],
  );
});
test('one unavailable stop does not block the rest of the plan', async () => {
  const { go, start, add } = await trip();
  const plan = await start([1, 3]);
  await owner.query(`update catalog_item set stock='out' where store_id=$1`, [stores[1]]);
  const { proof, review } = await go({ op: 'prepare', revision: plan.revision, add: [add(2)], budget: null });
  assert.deepEqual(
    review!.stops.map((s) => s.situation),
    ['unavailable', 'ready', 'ready'],
  );
  const next = (await go({ op: 'confirm', proof })).plan!;
  assert.equal(next.stops.length, 3);
  await go({ op: 'arrive', revision: next.revision, stopId: next.stops[0].id }, 409);
  await owner.query(`update catalog_item set stock='in' where store_id=$1`, [stores[1]]);
});
test('fifty visitors on the mall Wi-Fi keep their plans open, among thousands of plans', async () => {
  const direct = new URL(at(name));
  direct.username = adminUrl.username;
  direct.password = adminUrl.password;
  const root = connect(direct.href, 1);
  await root.query(
    `with g as (insert into guest(mall_id,subject) select $1,'load-'||n from generate_series(1,3000) n returning mall_id,id)
    insert into journey(mall_id,visitor_id,revision,expires_at) select mall_id,id,gen_random_uuid(),now()+interval '5 hours' from g`,
    [mall],
  );
  await root.end();
  await owner.query('analyze');
  const people = await Promise.all(Array.from({ length: 50 }, () => trip('203.0.113.7')));
  await Promise.all(people.map((p) => p.start([1, 3])));
  const times: number[] = [];
  for (let round = 0; round < 3; round++)
    await Promise.all(
      people.map(async (p) => {
        const begin = performance.now();
        await p.go();
        times.push(performance.now() - begin);
      }),
    );
  const p95 = Math.round(times.sort((a, b) => a - b)[142]);
  console.log('visit p95', p95, 'ms');
  assert.ok(p95 < 900, String(p95));
});
