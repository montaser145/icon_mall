// Defects found in the P6 review. The migration owner is not a superuser.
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
const name = 'icon_agent_' + randomBytes(6).toString('hex');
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
let trips = 0;
pool.on('connect', (c) => {
  c.query = new Proxy(c.query, {
    apply(target, client, args) {
      trips++;
      return Reflect.apply(target, client, args);
    },
  });
});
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
let how: 'ok' | 'recount' | 'busy' | 'hang' | 'slow' | 'knowledge' = 'ok';
let calls = 0,
  asked: Record<string, unknown> = {};
const provider = engine(
  {
    OPENAI_API_KEY: 'fixture',
    ICON_AI_CEILING_NANO: '1000000000000',
    ICON_AI_MODELS: JSON.stringify([
      { model: 'first', input: 100, output: 300 },
      { model: 'second', input: 100, output: 300 },
    ]),
  },
  async (url, options) => {
    if (String(url).endsWith('/input_tokens')) return Response.json({ input_tokens: 100 });
    calls++;
    asked = JSON.parse(String(options?.body));
    if (how === 'busy') return new Response('{}', { status: 429 });
    if (how === 'slow') await new Promise((r) => setTimeout(r, 700));
    if (how === 'hang')
      await new Promise((_, no) => options?.signal?.addEventListener('abort', () => no(Error('timeout'))));
    const args = {
      tool: how === 'knowledge' ? 'knowledge' : 'recommend',
      query: how === 'knowledge' ? 'موقف سيارات' : 'قهوة',
      anchor: '',
      limit: 3,
      offersOnly: false,
      near: false,
      people: null,
      maxMinor: null,
      floor: null,
      exclude: [],
    };
    return Response.json({
      status: 'completed',
      usage: { input_tokens: how === 'recount' ? 101 : 100, output_tokens: 50 },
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
  stores = (await owner.query(`select store_id from listing order by name->>'en' limit 4`)).rows.map(
    (r) => r.store_id,
  );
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
const usage = async () => (await manager('views/agent')).data;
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
const ask = async (who: typeof boss, message: string, consent = false, key = randomUUID(), status = 200) =>
  (await who(`visitor/${mall}/agent`, text(message, consent), status, { 'idempotency-key': key })).data;
const sell = (storeId: string, ar: string, priceMinor: number, more: object = {}) =>
  owner.query(
    `insert into catalog_item(mall_id,store_id,kind,state,candidate,approved) values($1,$2,'product','approved',$3,$3)`,
    [mall, storeId, { name: { ar, en: 'Item' }, priceMinor, ...more }],
  );
let guest: typeof boss;
test('setup', async () => {
  await boss('commands/agent/settings', { scope: 'platform', mallId: mall, allocation: 1e9 }, 200, {
    'if-match': '0',
  });
  await owner.query(
    `insert into catalog_grant(id,mall_id,store_id,features,starts_at,ends_at)
    select gen_random_uuid(),$1,s,'{product,offer,profile,ai}',now()-interval '1 second',now()+interval '1 hour' from unnest($2::uuid[]) s`,
    [mall, stores],
  );
  await sell(stores[0], 'قهوة عربية', 1500);
  await sell(stores[1], 'حذاء رياضي', 20000);
  await sell(stores[2], 'ورد أحمر', 4500);
  await sell(stores[3], 'بيتزا عائلية', 6000, { serves: 4 });
  await save();
  guest = await visitor();
});
test('P16.4.4 only suggest within hard bounds, switch products and replay asides', async () => {
  const who = await visitor();
  for (const q of ['قهوة فوق ٢٠ شيكل', 'قهوة ما تزيد عن ١٠', 'قهوة من 20 شيكل وطالع']) {
    assert.equal((await ask(who, q)).cards.length, 0, q);
  }
  assert.equal((await ask(who, 'ما معي غير ٥٠ شيكل وبدي ورد')).cards[0]?.priceMinor, 4500);
  for (const q of ['بدي قهوة بدون سكر', 'بدي بيتزا بدون لحمة']) {
    const reply = await ask(who, q);
    assert.equal(reply.cards.length, 0);
    assert.match(reply.message, /المكونات/);
  }
  const above = await ask(who, 'قهوة فوق ١٠ شيكل');
  assert.equal(above.cards[0]?.priceMinor, 1500);
  assert.equal(above.memory.active.current.minMinor, 1001);
  assert.equal(above.memory.active.current.maxMinor, null);
  const conversation = randomUUID();
  const send = async (message: string, revision: number, key = randomUUID()) =>
    (
      await who('visitor/' + mall + '/agent', { ...text(message), conversation, revision }, 200, {
        'idempotency-key': key,
      })
    ).data;
  await send('بدي ورد', 0);
  await send('أقل من ٤٠ شيكل', 1);
  await send('لا خليها ٥٠', 2);
  assert.equal((await send('بدي قهوة بدل الورد', 3)).cards[0]?.priceMinor, 1500);
  await send('غيرها', 4);
  assert.equal((await send('مش قهوة، قصدي بيتزا', 5)).cards[0]?.priceMinor, 6000);
  const key = randomUUID();
  const first = await send('شكرا', 6, key),
    replay = await send('شكرا', 6, key);
  assert.deepEqual([replay.message, replay.cards], [first.message, []]);
  const current = (await who('visitor/' + mall + '/memory?lang=ar&conversation=' + conversation)).data;
  assert.equal(current.result.message, first.message);
  assert.equal((await send('أرخص', 7)).cards[0]?.priceMinor, 6000);
});
test('P16.4.4 a manual origin follows the current visit only, until another QR', async () => {
  const who = await visitor(),
    other = await visitor(),
    path = 'visitor/' + mall + '/';
  const { map, places } = (await who(path + 'directory')).data;
  const location = { node: places[0].id, version: map.id, revision: map.revision };
  const near = 'وين أقرب قهوة؟';
  assert.equal((await ask(who, near)).action, 'set-location');
  await who(path + 'location', location);
  assert.equal((await ask(who, near)).cards[0]?.title, 'قهوة عربية');
  assert.equal((await ask(other, near)).action, 'set-location');
  await who(path + 'location', { ...location, node: randomUUID() }, 404);
  await who(path + 'location', { ...location, revision: map.revision + 1 }, 409);
  assert.equal((await who(path + 'directory')).data.location.manual, true);
  await who(path + 'session', { zone: 'floor-0-gate-a' });
  assert.equal((await who(path + 'directory')).data.location.slug, 'floor-0-gate-a');
});
test('P16.4.4 a refused reservation at zero spend is not a usage threshold', async () => {
  const before = calls;
  await save({ daily: 1 });
  try {
    assert.equal((await ask(await visitor(), 'بدي إشي يدفيني', true)).mode, 'budget');
    const day = (await usage()).totals.find((r: { period: string }) => r.period === 'day');
    assert.deepEqual(day.alerts, []);
    assert.equal(day.blocked, true);
    assert.equal(calls, before);
  } finally {
    await save();
  }
});
test('a warm local question, fresh QR and impression have bounded database round trips', async () => {
  const who = client();
  trips = 0;
  const scan = await who(`visitor/${mall}/session`, { zone: 'floor-0-gate-a' });
  const qr = trips;
  assert.equal(scan.data.location.slug, 'floor-0-gate-a');
  await ask(who, 'بدي ورد');
  trips = 0;
  const coffee = await ask(who, 'بدي قهوة');
  const question = trips;
  assert.equal(coffee.cards[0].title, 'قهوة عربية');
  assert.equal(coffee.from, undefined);
  trips = 0;
  const seen = await who(`visitor/${mall}/impressions`, { items: [coffee.cards[0].itemId] });
  assert.ok(seen.data.recorded);
  const impressions = trips;
  const cookie = 'icon_device=' + 'a'.repeat(64) + '; icon_guest_' + mall + '=' + 'b'.repeat(64);
  await who(`visitor/${mall}/impressions`, { items: [coffee.cards[0].itemId] }, 401, { cookie });
  console.log('database calls including begin/commit', { qr, question, impressions });
  assert.ok(qr === 1 && question <= 8 && impressions === 1);
});
test('everyday Palestinian phrasing finds the product without paying for a model', async () => {
  for (const [message, title] of [
    ['بدي قهوة', 'قهوة عربية'],
    ['بدي كاسة قهوة سخنة', 'قهوة عربية'],
    ['وين بلاقي قهوه هون', 'قهوة عربية'],
    ['في عندكم قهوة؟', 'قهوة عربية'],
    ['بدي اشتري حذاء لابني', 'حذاء رياضي'],
    ['بدي ورد بأقل من خمسين شيكل', 'ورد أحمر'],
    ['ورد بخمسين شيكل', 'ورد أحمر'],
    ['بيتزا لأربع أشخاص', 'بيتزا عائلية'],
    ['بيتزا لـ ٤ أشخاص', 'بيتزا عائلية'],
  ])
    assert.equal((await ask(guest, message)).cards[0]?.title, title, message);
  // Words that no product in the mall uses are set aside, and the visitor is told.
  const near = await ask(guest, 'جوعان بدي بيتزا');
  assert.equal(near.cards[0].title, 'بيتزا عائلية');
  assert.match(near.message, /الأقرب/);
  // Never an unrelated substitute, and never above the budget.
  for (const message of [
    'بدي لابتوب أحمر',
    'ورد بعشرين شيكل',
    'بيتزا لعشرة أشخاص بخمسين شيكل',
    'كاسة شاي سخنة',
  ])
    assert.equal((await ask(guest, message)).cards.length, 0, message);
});
// Written before the matching was tuned to them. Keeps the understanding from getting worse unnoticed.
test('longer everyday sentences are understood, and nothing wrong is ever shown', async () => {
  const phrases: Record<string, string[]> = {
    'قهوة عربية': [
      'شو أرخص قهوة عندكم',
      'نفسي بفنجان قهوة',
      'وين ممكن أشرب قهوة',
      'بدي أشرب قهوة بسرعة',
      'قهوة لو سمحت',
      'مين ببيع قهوة',
      'قهوة مش غالية',
      'دخيلك وين القهوة',
      'تعبان وبدي قهوة أصحصح',
      'قهوة بعشرين شيكل أو أقل',
    ],
    'حذاء رياضي': [
      'بدي حذاء رياضي',
      'حذاء رياضة للمشي',
      'وين الأحذية',
      'بدي بوط رياضي',
      'حذاء للولد عمره ١٠ سنين',
      'بدي احذية نسائية',
    ],
    'ورد أحمر': [
      'بدي ورد لإمي',
      'في ورد طبيعي؟',
      'باقة ورد',
      'وردة لخطيبتي',
      'ورد بحدود الخمسين',
      'في محل ببيع ورد بالمول؟',
      'بدي اجيب ورد لعيد ميلاد مرتي',
      'لازم اشتري ورد هلأ',
      'ما معي غير ٥٠ شيكل وبدي ورد',
    ],
    'بيتزا عائلية': [
      'جوعان بدي بيتزا',
      'بيتزا لعيلة ٤ أشخاص',
      'بدي آكل بيتزا',
      'معي ١٠٠ شيكل بدي بيتزا',
      'بيتزا إلي ولصحابي',
      'عنا ضيوف بدنا بيتزا',
    ],
    '': [
      'بدي تلفون',
      'بدي شاحن ايفون',
      'وين بلاقي عطر',
      'ساعة رجالية',
      'ورد بعشرة شيكل',
      'بيتزا بخمسين شيكل',
      'بدي شنطة سفر',
      'دواء وجع راس',
      'بدي لعبة لبنتي',
      'قميص أبيض',
      'حذاء بمية شيكل',
      'نظارة شمسية',
      'بدي كتاب',
      'بيتزا لـ٨ أشخاص بـ ١٠٠ شيكل',
    ],
  };
  const missed: string[] = [];
  let total = 0;
  for (const [title, list] of Object.entries(phrases))
    for (const message of list) {
      total++;
      const shown = (await ask(await visitor(), message)).cards[0]?.title ?? '';
      if (shown === title) continue;
      assert.equal(shown, '', message);
      missed.push(message);
    }
  console.log('understood', total - missed.length, 'of', total, missed.join(' | '));
  assert.ok(missed.length <= 2, missed.join(' | '));
});
test('a question about one store never gets the hours of the mall', async () => {
  const { rows } = await owner.query(`select name->>'ar' as name from listing where store_id=$1`, [
    stores[0],
  ]);
  await save({
    settings: {
      ...conf.settings,
      exceptions: [{ storeId: stores[0], hours: { ...allDay, opens: 600, closes: 960 } }],
    },
  });
  const answer = await ask(guest, `متى بسكر ${rows[0].name}؟`);
  await save();
  assert.match(answer.message, /16:00/, rows[0].name + ' ' + answer.message);
  assert.ok(answer.message.includes(rows[0].name));
  assert.match((await ask(guest, 'لأيمتى فاتح المول؟')).message, /دوام المول/);
});
test('a differently worded question reaches its FAQ, and an unknown one is not answered with opening hours', async () => {
  assert.equal((await ask(guest, 'في موقف سيارات بالمول؟')).message, 'نعم، في الطابق السفلي');
  how = 'knowledge';
  assert.equal((await ask(guest, 'وين بصف سيارتي', true)).message, 'نعم، في الطابق السفلي');
  await save({ settings: { ...conf.settings, faq: [] } });
  const unknown = await ask(guest, 'وين بصف سيارتي', true);
  how = 'ok';
  await save();
  assert.ok(!unknown.message.includes('دوام المول'), unknown.message);
});
test('one answer is paid once, even if the token count differs by one', async () => {
  guest = await visitor();
  how = 'recount';
  const before = calls;
  const answer = await ask(guest, 'اشي يصحصحني', true);
  how = 'ok';
  assert.equal(answer.mode, 'model');
  assert.equal(calls, before + 1);
});
test('a busy provider neither uses the budget nor keeps being called', async () => {
  guest = await visitor();
  how = 'busy';
  const start = await usage();
  const before = calls;
  for (let i = 0; i < 6; i++) await ask(guest, 'اشي يصحصحني ' + i, true);
  const end = await usage();
  how = 'ok';
  const held = (d: typeof start) => d.totals.find((t: { period: string }) => t.period === 'month').held;
  assert.equal(held(end), held(start));
  assert.ok(calls - before <= 6, String(calls - before));
});
test('a rejected hold leaves the real thresholds alone and a larger budget clears the warning', async () => {
  guest = await visitor();
  provider.quiet = 0;
  await save({ daily: 1000 });
  assert.equal((await ask(guest, 'اشي دافي', true)).mode, 'budget');
  const day = async () => (await usage()).totals.find((t: { period: string }) => t.period === 'day').alerts;
  assert.ok(!(await day()).includes(100));
  await save();
  assert.deepEqual(await day(), []);
});
test('the same question sent again while the first is running gets the answer', async () => {
  guest = await visitor();
  how = 'slow';
  const key = randomUUID(),
    body = text('اشي للطاقة', true),
    before = calls;
  const send = () => guest(`visitor/${mall}/agent`, body, 200, { 'idempotency-key': key });
  const both = await Promise.all([send(), new Promise((r) => setTimeout(r, 200)).then(send)]);
  how = 'ok';
  assert.deepEqual(both[0].data.cards, both[1].data.cards);
  assert.equal(calls, before + 1);
});
test('a question abandoned by a server restart can be retried', async () => {
  const key = randomUUID(),
    body = text('بدي قهوة');
  const other = await visitor();
  await other(`visitor/${mall}/agent`, body, 200, { 'idempotency-key': key });
  await owner.query('update agent_turn set decision=null where nonce=$1', [key]);
  const again = await other(`visitor/${mall}/agent`, body, 200, { 'idempotency-key': key });
  assert.equal(again.data.cards.length, 1);
});
test('a silent provider costs the visitor seconds, not half a minute', async () => {
  how = 'hang';
  const start = performance.now();
  const answer = await ask(await visitor(), 'بدي إشي يصحصحني', true);
  const spent = performance.now() - start;
  how = 'ok';
  assert.equal(answer.mode, 'unavailable');
  assert.equal(answer.action, 'browse-directory');
  assert.ok(spent < 9500, String(Math.round(spent)));
});
test('mall Wi-Fi shares one address, while one visitor cannot flood', async () => {
  const people = await Promise.all(Array.from({ length: 50 }, () => visitor('203.0.113.9')));
  const times: number[] = [];
  for (let round = 0; round < 3; round++)
    await Promise.all(
      people.map(async (who) => {
        const start = performance.now();
        const { cards } = await ask(who, 'بدي قهوة');
        times.push(performance.now() - start);
        assert.equal(cards.length, 1);
      }),
    );
  const p95 = times.sort((a, b) => a - b)[Math.floor(times.length * 0.95)];
  console.log('agent p95', Math.round(p95), 'ms');
  assert.ok(p95 < 1000, String(p95));
  const noisy = await visitor();
  let refused = 0;
  for (let i = 0; i < 30; i++) await ask(noisy, 'بدي قهوة').catch(() => refused++);
  assert.ok(refused >= 5);
});
test('old questions are erased and their cost is kept', async () => {
  const { cleanup } = await import('../src/cleanup.ts');
  const spent = (await owner.query('select count(*)::int as n,sum(cost)::int as cost from agent_attempt'))
    .rows[0];
  await owner.query(`update agent_turn set created_at=now()-interval '401 days'`);
  await owner.query(`update guest_session set expires_at=now()-interval '401 days'`);
  await owner.query(`update agent_thread set expires_at=now()-interval '1 day'`);
  await cleanup(owner);
  for (const table of ['agent_turn', 'guest_session'])
    assert.equal((await owner.query('select 1 from ' + table)).rowCount, 0);
  assert.deepEqual(
    (await owner.query('select count(*)::int as n,sum(cost)::int as cost from agent_attempt')).rows[0],
    spent,
  );
  assert.equal(asked.store, false);
});
