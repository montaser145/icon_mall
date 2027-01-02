// Defects found in the P12 review. The migration owner is not a superuser.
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
const name = 'icon_reports_' + randomBytes(6).toString('hex');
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
const match = (n: number) => ({ 'if-match': String(n) });
const report = async (who = manager, query = '') => (await who('views/reports' + query)).data;
const threads = new Map<string, { revision: number; generation: number }>();
const ask = async (who: typeof boss, message: string, conversation = randomUUID() as string) => {
  const last = threads.get(conversation);
  const { data } = await who(`visitor/${mall}/agent`, {
    message,
    consent: false,
    lang: 'ar',
    conversation,
    ...(last ? { revision: last.revision, generation: last.generation } : {}),
  });
  threads.set(conversation, data.memory.active);
  return data as { cards: { storeId: string }[]; message: string };
};
test('setup', async () => {
  await boss('commands/agent/settings', { scope: 'platform', mallId: mall, allocation: 1e9 }, 200, match(0));
  await owner.query(
    `insert into catalog_grant(id,mall_id,store_id,features,starts_at,ends_at)
    select gen_random_uuid(),$1,s,'{product,offer,profile,ai,coupons,analytics}',now()-interval '1 second',now()+interval '30 days' from unnest($2::uuid[]) s`,
    [mall, stores],
  );
  for (const [i, s] of stores.entries())
    await owner.query(
      `insert into catalog_item(mall_id,store_id,kind,state,candidate,approved) values($1,$2,'product','approved',$3,$3)`,
      [mall, s, { name: { ar: 'قهوة', en: 'Coffee' }, priceMinor: 1000 + i * 100 }],
    );
  await save();
});
test('one wish asked in several steps is one request, and every store shown still counts', async () => {
  const before = (await report()).demand;
  const who = await visitor(),
    conversation = randomUUID();
  const first = await ask(who, 'بدي قهوة', conversation);
  assert.equal(first.cards.length, 3);
  await ask(who, 'أرخص', conversation);
  await ask(who, 'غيرها', conversation);
  const after = (await report()).demand;
  assert.equal(after.searches - before.searches, 1);
  assert.equal(after.misses - before.misses, 0);
  assert.ok(after.totals.shown - before.totals.shown >= 6);
});
test('a closed shop at night is not a missing product', async () => {
  const before = (await report()).demand;
  const now = new Date().getUTCHours() * 60;
  const closed = { opens: (now + 600) % 1440, closes: (now + 660) % 1440 || 1440, days: allDay.days };
  await save({ settings: { ...conf.settings, hours: closed } });
  assert.equal((await ask(await visitor(), 'بدي قهوة')).cards.length, 0);
  await save();
  const after = (await report()).demand;
  assert.equal(after.searches - before.searches, 1);
  assert.equal(after.misses - before.misses, 0);
});
test('the mall learns which product is missing, and never what the visitor wrote', async () => {
  const before = (await report()).demand;
  for (const text of ['بدي لابتوب لأخوي سامر', 'لابتوب 0599123456', 'عندكم زرافة؟'])
    assert.equal((await ask(await visitor(), text)).cards.length, 0);
  const after = (await report()).demand;
  assert.equal(after.misses - before.misses, 3);
  assert.deepEqual(after.wanted, [{ word: 'لابتوب', n: 2 }]);
  assert.equal((await report(keeper)).demand.wanted, undefined);
  const { rows } = await owner.query('select word from report_word');
  assert.ok(rows.every((r) => r.word === 'لابتوب'));
});
test('one interrupted question does not blank the averages of the month', async () => {
  const session = (await owner.query('select id from guest_session limit 1')).rows[0].id;
  const turn = async (decision: string | null) =>
    (
      await owner.query(
        `insert into agent_turn(mall_id,session_id,nonce,digest,conversation,decision) values($1,$2,gen_random_uuid()::text,'t',gen_random_uuid(),$3) returning id`,
        [mall, session, decision],
      )
    ).rows[0].id;
  await owner.query(
    `insert into agent_attempt(mall_id,session_id,turn_id,attempt,model,input_rate,output_rate,input_max,output_max,reserved,buckets,caps,started_at,completed_at,input_tokens,output_tokens,cost)
    values($1,$2,$3,1,'m',100,200,500,500,500000,'{}','{}',now(),now(),10,5,5000)`,
    [mall, session, await turn('{}')],
  );
  await turn(null);
  const { usage } = await report();
  assert.equal(usage.unfinished, 1);
  assert.ok(usage.perQuestion > 0 && usage.perVisitor > 0);
  assert.equal(usage.partial, true);
});
test('two hundred phones on one address report what they saw', async () => {
  const ip = '198.51.100.250';
  const item = (await owner.query('select id from catalog_item limit 1')).rows[0].id;
  const guests = await Promise.all(Array.from({ length: 8 }, () => visitor(ip)));
  for (let i = 0; i < 25; i++)
    await Promise.all(guests.map((who) => who(`visitor/${mall}/impressions`, { items: [item] })));
  assert.equal((await report()).demand.totals.views, 8);
});
test('questions of a hundred days ago are still in the report after the daily cleanup', async () => {
  const { cleanup } = await import('../src/cleanup.ts');
  await owner.query(`update agent_turn set created_at=now()-interval '100 days' where decision is not null`);
  const from = new Date(Date.now() - 110 * 864e5).toISOString().slice(0, 10),
    to = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
  const before = (await report(manager, `?from=${from}&to=${to}`)).usage.questions;
  assert.ok(before > 0);
  await cleanup(owner);
  assert.equal((await report(manager, `?from=${from}&to=${to}`)).usage.questions, before);
});
test('a million events: every period opens quickly and the figures are exact', async () => {
  const before = (await report(manager, '?days=90')).demand;
  for (let part = 0; part < 10; part++)
    await owner.query(
      `with e as materialized (select gen_random_uuid() id,now()-random()*interval '80 days' as at,n from generate_series(1,20000) n),
      s as (select id,row_number() over (order by id) k from store where mall_id=$1),
      c as (select id from directory_category where mall_id=$1 order by id limit 1)
      insert into report_event(mall_id,kind,event_id,ref,store_id,at)
      select $1,'search',e.id,e.id,null::uuid,e.at from e union all
      select $1,'category',e.id,c.id,null,e.at from e,c union all
      select $1,'eligible',e.id,s.id,s.id,e.at from e join s on s.k=1+e.n%100 union all
      select $1,'shown',e.id,s.id,s.id,e.at from e join s on s.k=1+e.n%100 union all
      select $1,'view',e.id,s.id,s.id,e.at from e join s on s.k=1+e.n%100`,
      [mall],
    );
  await owner.query('analyze report_event');
  const took: number[] = [];
  let long = before;
  for (const [who, query] of [
    [manager, '?days=7'],
    [manager, '?days=90'],
    [keeper, '?days=90'],
  ] as const) {
    const start = performance.now();
    const { demand } = await report(who, query);
    if (who === manager && query === '?days=90') long = demand;
    took.push(Math.round(performance.now() - start));
  }
  console.log('reports', took.join(' / '), 'ms');
  assert.equal(long.searches - before.searches, 200000);
  assert.equal(long.totals.shown - before.totals.shown, 200000);
  assert.ok(took.every((ms) => ms < 2500));
});
