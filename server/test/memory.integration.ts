// Defects found in the P7 review. The migration owner is not a superuser.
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
const name = 'icon_mem_' + randomBytes(6).toString('hex');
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
  async (_url, options) => {
    calls++;
    asked = JSON.parse(String(options?.body));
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
const MARG = 'بيتزا مارغريتا',
  VEG = 'بيتزا خضار',
  FAMILY = 'بيتزا عائلية',
  BURGER = 'برجر دجاج',
  COFFEE = 'قهوة عربية';
let shopName = '';
test('setup', async () => {
  await boss('commands/agent/settings', { scope: 'platform', mallId: mall, allocation: 1e9 }, 200, {
    'if-match': '0',
  });
  await owner.query(
    `insert into catalog_grant(id,mall_id,store_id,features,starts_at,ends_at)
    select gen_random_uuid(),$1,s,'{product,offer,profile,ai}',now()-interval '1 second',now()+interval '1 hour' from unnest($2::uuid[]) s`,
    [mall, stores],
  );
  await sell(stores[0], MARG, 4500);
  await sell(stores[1], VEG, 5500);
  await sell(stores[2], FAMILY, 6900, { serves: 4 });
  await sell(stores[3], BURGER, 3400, { serves: 1 });
  await sell(stores[3], COFFEE, 1500);
  shopName = (await owner.query(`select name->>'ar' as ar from listing where store_id=$1`, [stores[2]]))
    .rows[0].ar;
  await save();
});
test('a side question does not make the assistant forget the task', async () => {
  const t = await talk('بدي بيتزا لحد 80 شيكل', `وين ${shopName}؟`);
  assert.equal(t.reply.cards[0].storeId, stores[2]);
  assert.deepEqual(titles(await t.say('ميزانيتي 50 شيكل')), [MARG]);
  const thanks = await talk('بدي بيتزا لحد 80 شيكل', 'شكرا');
  assert.deepEqual(titles(await thanks.say('خليها ٥٠ شيكل')), [MARG]);
  const hours = await talk('بدي بيتزا لحد 80 شيكل', 'دوام المول');
  assert.deepEqual(titles(await hours.say('خليها 50')), [MARG]);
});
test('natural follow-ups change one thing and keep the rest', async () => {
  const start = 'بدي بيتزا لحد 80 شيكل';
  for (const [follow, want] of [
    ['خليها ٥٠ شيكل', [MARG]],
    ['خليها بخمسين', [MARG]],
    ['ورجيني الأرخص', [MARG, VEG, FAMILY]],
    ['بدي أرخص', [MARG, VEG, FAMILY]],
    ['مش بيتزا، بدي برجر بنفس الميزانية', [BURGER]],
    ['طيب وبرجر بنفس الميزانية؟', [BURGER]],
    ['كل الطوابق', [MARG, VEG, FAMILY]],
    ['مش بس عروض', [MARG, VEG, FAMILY]],
    ['لأربع أشخاص', [FAMILY]],
    ['احنا أربعة', [FAMILY]],
    ['غالي، بدي تحت الخمسين', [MARG]],
  ] as [string, string[]][]) {
    const t = await talk(start, follow);
    assert.deepEqual(t.titles(), want, follow);
  }
});
test('"less than" and "up to" differ', async () => {
  assert.deepEqual((await talk('بيتزا عائلية بأقل من 69 شيكل')).titles(), []);
  assert.deepEqual((await talk('بيتزا عائلية لحد 69 شيكل')).titles(), [FAMILY]);
  assert.deepEqual((await talk('برجر لشخصين بأقل من 50 شيكل')).titles(), []);
  assert.deepEqual((await talk('بيتزا بين 50 و 60 شيكل')).titles(), [VEG]);
});
test('ordinals keep pointing at the list the visitor saw', async () => {
  const t = await talk('بدي بيتزا');
  assert.deepEqual(t.titles(), [MARG, VEG, FAMILY]);
  assert.deepEqual(titles(await t.say('الثاني')), [VEG]);
  assert.deepEqual(titles(await t.say('خذني للثالث')), [FAMILY]);
  assert.deepEqual(titles(await t.say('قارن الأول والثالث')), [MARG, FAMILY]);
  await t.who(`visitor/${mall}/memory?lang=ar`);
  const now = (await t.who(`visitor/${mall}/memory?lang=ar`)).data.memory.active;
  const last = await t.who(
    `visitor/${mall}/agent`,
    { ...text('وين الأول؟'), conversation: now.id, revision: now.revision, generation: now.generation },
    200,
    { 'idempotency-key': randomUUID() },
  );
  assert.deepEqual(titles(last.data), [MARG]);
});
test('"others" leaves out everything already shown', async () => {
  const t = await talk('بدي بيتزا', 'الأول');
  assert.deepEqual(titles(await t.say('غيرهم')), []);
  const another = await talk('بدي بيتزا', 'الأول');
  assert.deepEqual(titles(await another.say('غيره')), [VEG, FAMILY]);
  const one = await talk('بدي بيتزا', 'غير الأول');
  assert.deepEqual(one.titles(), [VEG, FAMILY]);
});
test('a new subject starts clean', async () => {
  const t = await talk('بدي بيتزا لحد 50 شيكل', 'بدي قهوة');
  assert.deepEqual(t.titles(), [COFFEE]);
  assert.equal(t.reply.memory.active.current?.maxMinor, null);
});
test('questions about one result, small talk and going back', async () => {
  const t = await talk('بدي بيتزا', 'الثاني');
  for (const q of ['في خصم عليه؟', 'كم يبعد عني؟', 'سعره', 'وين مكانه'])
    assert.deepEqual(titles(await t.say(q)), [VEG], q);
  const fresh = await talk('شكرا كتير');
  assert.match(fresh.reply.message, /على راسي/);
  const side = await talk('بدي بيتزا', `وين ${shopName}؟`);
  assert.deepEqual(titles(await side.say('الثاني')), [VEG]);
  const unknown = await talk('بدي بيتزا');
  assert.equal((await unknown.say('الثاني والثالث والأول')).cards.length, 3);
});
test('when only a model can understand, it is told what the search is about, and nothing personal', async () => {
  const who = await visitor();
  const say = async (message: string, active?: Active) =>
    (
      await who(
        `visitor/${mall}/agent`,
        {
          ...text(message, true),
          ...(active
            ? { conversation: active.id, revision: active.revision, generation: active.generation }
            : {}),
        },
        200,
        { 'idempotency-key': randomUUID() },
      )
    ).data;
  const first = await say('بدي بيتزا لحد 80 شيكل');
  const before = calls;
  plan = { query: 'بيتزا', maxMinor: 4600 };
  const second = await say('جيبتي ما بتسمح كل هالقد صراحة', first.memory.active);
  assert.equal(calls, before + 1);
  // The visitor named no amount. The model may not invent one, nor drop the one that was agreed.
  assert.equal(second.memory.active.current.maxMinor, 8000);
  assert.deepEqual(titles(second), titles(first));
  const input = String(asked.input);
  assert.match(input, /<search>.*بيتزا.*8000.*<\/search>/);
  assert.ok(!stores.some((id) => input.includes(id)));
});
// Another set, written before it was run once.
test('forty more unrehearsed messages', async () => {
  const all = [MARG, VEG, FAMILY];
  const cases: [string[], string[]][] = [
    [['بدي قهوة لشخصين', 'بدي بيتزا لحالي'], all],
    [['بدي قهوة بعشرين شيكل', 'بدي بيتزا بدون ميزانية'], all],
    [['بدي قهوة', 'بدي لابتوب بأي طابق'], []],
    [['بيتزا بين ٥٠ و٦٠ شيكل'], [VEG]],
    [['بيتزا من خمسين لستين شيكل'], [VEG]],
    [['بدي بيتزا بأربعين دينار'], []],
    [['بدي بيتزا بخمسين'], [MARG]],
    [['معي ستين شيكل وجاي عبالي بيتزا'], [MARG, VEG]],
    [['والله جوعان كثير بدي بيتزا'], all],
    [['بيتزاااا'], []],
    [['شو عندكم بيتزا رخيصة؟'], all],
    [['بديش بيتزا بدي قهوة'], [COFFEE]],
    [['ما بدي قهوة، بدي بيتزا'], all],
    [['بدي بيتزا بس مش خضار'], [MARG, FAMILY]],
    [['بيتزا', '٢'], [VEG]],
    [['بيتزا', 'رقم ٣'], [FAMILY]],
    [['بيتزا', 'بدي الأولى', 'ارجع'], all],
    [['بيتزا', 'لحد 50', 'ارجع'], all],
    [['بيتزا', 'قهوة', 'ارجع خطوة'], all],
    [['بيتزا', 'لحد 60', 'شيل الميزانية'], all],
    [['بيتزا لحد 60', 'لا قصدي خمسين'], [MARG]],
    [['بيتزا لحد 60', 'قهوة بنفس الميزانية'], [COFFEE]],
    [['بيتزا', 'غيرهم'], []],
    [
      ['بيتزا', 'بدون الثانية'],
      [MARG, FAMILY],
    ],
    [['بيتزا', 'كم سعر الثالثة؟'], [FAMILY]],
    [['pizza please', 'cheaper than 50'], [MARG]],
    [['a pizza between 50 and 60 ils'], [VEG]],
    [['بيتزا ٥٠ دولار'], []],
    [['بيتزا', 'يسلمو', 'لحد 50'], [MARG]],
    [['شو في مطاعم بيتزا؟'], all],
    [['بيتزا مارغريتا'], [MARG]],
    [['قديش البيتزا العائلية؟'], [FAMILY]],
    [['بيتزا اقل من خمسة وخمسين شيكل'], [MARG]],
    [['بيتزا بمية شيكل'], all],
    [['بيتزا تحت الستين'], [MARG, VEG]],
    [['أرخص بيتزا عندكم'], all],
    [['بيتزا بخمسة وأربعين شيكل'], [MARG]],
    [['بدنا بيتزا احنا أربعة'], [FAMILY]],
    [['بدي بيتزا ومعي بس ٥٠'], [MARG]],
    [['وين ممكن أشرب قهوة؟'], [COFFEE]],
  ];
  const wrong: string[] = [];
  for (const [messages, want] of cases) {
    const got = (await talk(...messages)).titles();
    if (JSON.stringify(got) !== JSON.stringify(want))
      wrong.push(messages.join(' > ') + ' => ' + got.join(' | '));
  }
  assert.deepEqual(wrong, []);
});
// Written before the follow-up rules were tuned to them.
test('thirty two unrehearsed conversations', async () => {
  const cases: [string[], string[]][] = [
    [['بدي بيتزا', 'بس الي 50 شيكل'], [MARG]],
    [
      ['في برجر؟', 'لا بدي بيتزا'],
      [MARG, VEG, FAMILY],
    ],
    [['بدي بيتزا', 'اعرضلي الثالث'], [FAMILY]],
    [['بدي بيتزا تحت 60', 'وين الحمام؟', 'الثاني'], [VEG]],
    [
      ['بدي بيتزا', 'بدون خضار'],
      [MARG, FAMILY],
    ],
    [
      ['بدي بيتزا لحد 50', 'زيد الميزانية ل 60'],
      [MARG, VEG],
    ],
    [
      ['بدي بيتزا لحد 50', 'مش مهم السعر'],
      [MARG, VEG, FAMILY],
    ],
    [
      ['بدي بيتزا', 'قارنهم'],
      [MARG, VEG, FAMILY],
    ],
    [['بدي بيتزا', 'أول واحد', 'والثاني؟'], [VEG]],
    [['بدي بيتزا', 'اشي غيره'], []],
    [
      ['بدي قهوة', 'وبيتزا كمان'],
      [MARG, VEG, FAMILY],
    ],
    [
      ['بدي بيتزا لحد 50 شيكل', 'طب ل 70'],
      [MARG, VEG, FAMILY],
    ],
    [['I want pizza', 'under 50'], [MARG]],
    [['I want pizza', 'the second one'], [VEG]],
    [
      ['I want pizza', 'compare first and third'],
      [MARG, FAMILY],
    ],
    [
      ['pizza under 50', 'where is the lift?', 'make it 60'],
      [MARG, VEG],
    ],
    [['بدي بيتزا', 'اشي ارخص من 50'], [MARG]],
    [['بدي بيتزا', 'لا مش هيك، بدي قهوة'], [COFFEE]],
    [['بدي بيتزا', 'ميزانيتي صارت ٥٠'], [MARG]],
    [['بدي بيتزا', 'بدي الاولى'], [MARG]],
  ];
  const more: [string[], string[]][] = [
    [
      ['وين القى بيتزا', 'ميزانيتي زادت صارت ٦٠'],
      [MARG, VEG],
    ],
    [
      ['بدي بيتزا لحد 50', 'أي سعر'],
      [MARG, VEG, FAMILY],
    ],
    [['بدي بيتزا لحد 80 شيكل', 'نزلها لخمسين'], [MARG]],
    [
      ['بدي بيتزا', 'وين المصعد؟', 'ارجع'],
      [MARG, VEG, FAMILY],
    ],
    [['بدي بيتزا', 'الثاني', 'لا، الأول'], [MARG]],
    [
      ['بدي بيتزا', 'رتبهم من الارخص'],
      [MARG, VEG, FAMILY],
    ],
    [['بدي برجر', 'لشخصين', 'لحد 60'], []],
    [['بدي بيتزا', 'احنا 4 اشخاص', 'لحد 70 شيكل'], [FAMILY]],
    [['بدي بيتزا لحد 80', 'تمام', 'الأخير'], [FAMILY]],
    [['بدي بيتزا', 'مرحبا', 'أقل من 50'], [MARG]],
    [
      ['بدي قهوة', 'بدي بيتزا', 'الأرخص فيهم'],
      [MARG, VEG, FAMILY],
    ],
    [['بدي بيتزا', 'دوام المول', 'الثالث'], [FAMILY]],
  ];
  for (const [messages, want] of [...cases, ...more])
    assert.deepEqual((await talk(...messages)).titles(), want, messages.join(' > '));
});
test('an extended visit keeps its conversation', async () => {
  const t = await talk('بدي بيتزا');
  await owner.query(`update guest_session set expires_at=now()+interval '3 seconds'`);
  await owner.query(`update agent_thread set expires_at=now()+interval '3 seconds'`);
  await t.who(`visitor/${mall}/session`, {});
  const { rows } = await owner.query(
    `select t.expires_at>=g.expires_at as kept from agent_thread t join guest_session g on g.id=t.session_id where t.id=$1`,
    [t.reply.memory.active.id],
  );
  assert.equal(rows[0].kept, true);
});
test('fifty phones on the mall Wi-Fi keep their conversations open', async () => {
  const people = await Promise.all(Array.from({ length: 50 }, () => visitor('203.0.113.8')));
  for (let i = 0; i < 4; i++) await Promise.all(people.map((who) => who(`visitor/${mall}/memory?lang=ar`)));
  await Promise.all(people.map((who) => ask(who, 'بدي بيتزا')));
  const times: number[] = [];
  await Promise.all(
    people.map(async (who) => {
      const start = performance.now();
      await who(`visitor/${mall}/memory?lang=ar`);
      times.push(performance.now() - start);
    }),
  );
  console.log('memory p95', Math.round(times.sort((a, b) => a - b)[47]), 'ms');
});
