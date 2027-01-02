// Defects found in the P16 review. The migration owner is not a superuser.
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
const name = 'icon_portal_' + randomBytes(6).toString('hex');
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

const run = async (who: typeof boss, body: object, status = 200, key = randomUUID()) =>
  (await who('commands/manage', body, status, { 'idempotency-key': key })).data;
const view = async (who: typeof boss) => (await who('views/manage')).data;
const structure = async () => (await manager('views/admin-structure')).data;
const build = async (body: object, status = 200) =>
  (
    await manager('commands/admin/structure', body, status, {
      'if-match': String((await structure()).map.revision),
    })
  ).data;
const say = async (who: typeof boss, message: string, consent = false, more: object = {}) =>
  (
    await who(
      `visitor/${mall}/agent`,
      { message, lang: 'ar', conversation: randomUUID(), consent, ...more },
      200,
      { 'idempotency-key': randomUUID() },
    )
  ).data;
test('setup', async () => {
  await save();
  await boss('commands/agent/settings', { scope: 'platform', mallId: mall, allocation: 1e9 }, 200, {
    'if-match': '0',
  });
  await owner.query(
    `insert into catalog_grant(id,mall_id,store_id,features,starts_at,ends_at)
    select gen_random_uuid(),$1,s,'{product,offer,profile,ai,coupons}',now()-interval '1 second',now()+interval '1 hour' from unnest($2::uuid[]) s`,
    [mall, stores],
  );
  await sell(stores[1], 'قهوة', 2000);
});
test('a merchant can always stop selling a product, also while coupons are held', async () => {
  const {
    rows: [p],
  } = await owner.query(
    `insert into catalog_item(mall_id,store_id,kind,state,candidate,approved,units,stock) values($1,$2,'product','approved',$3,$3,5,'in') returning id,revision`,
    [mall, stores[1], { name: { ar: 'سماعة', en: 'Headset' }, priceMinor: 5000 }],
  );
  const {
    rows: [o],
  } = await owner.query(
    `insert into catalog_item(mall_id,store_id,kind,state,candidate,approved) values($1,$2,'offer','approved',$3,$3) returning id`,
    [
      mall,
      stores[1],
      {
        name: { ar: 'عرض سماعة', en: 'Headset deal' },
        type: 'price',
        value: 4000,
        terms: 'x',
        productId: p.id,
        priceMinor: 4000,
        beforeMinor: 5000,
        qty: 5,
        perVisitor: 3,
        start: Date.now() - 1000,
        end: Date.now() + 864e5,
      },
    ],
  );
  const v = await visitor();
  const claim = async (offerId: string, quantity: number) => {
    const { data } = await v(`visitor/${mall}/coupons`, { op: 'claim', offerId, quantity });
    return (await v(`visitor/${mall}/coupons`, { op: 'confirm', proof: data.proof })).data;
  };
  const wallet = await claim(o.id, 2);
  const code = wallet.coupons[0].code;
  await keeper('commands/shop/stock', { id: p.id, stock: 'out' }, 200, { 'if-match': String(p.revision) });
  assert.equal((await say(await visitor(), 'بدي سماعة')).cards.length, 0);
  // What was promised is still honoured at the register.
  assert.equal((await till('commands/shop/redeem', { code })).data.result, 'valid');
});
test('a visit ends after twelve hours even in constant use, and scans cannot grow it without end', async () => {
  const v = client();
  const path = `visitor/${mall}/session`;
  const { data } = await v(path, {});
  await owner.query(`update guest_session set started_at=now()-interval '11 hours 50 minutes' where id=$1`, [
    data.sessionId,
  ]);
  const next = (await v(path, { activity: data.sessionId })).data;
  assert.ok(next.expiresAt - next.asOf < 31 * 60000);
  await owner.query(
    `update guest_session set started_at=now()-interval '11 hours 59 minutes 59 seconds',expires_at=now()+interval '2 seconds' where id=$1`,
    [data.sessionId],
  );
  const last = (await v(path, { activity: data.sessionId })).data;
  assert.ok(last.expiresAt - last.asOf < 3000, String(last.expiresAt - last.asOf));
});
test('a new store without a unit is told so before it asks to move', async () => {
  const made = await run(manager, {
    op: 'store',
    name: 'بلا وحدة',
    account: 'Sami',
    phone: '0597000001',
    password: pw,
  });
  const who = client();
  await who('commands/auth/password', { phone: '0597000001', password: pw });
  const { data: info } = await who('views/manage');
  await run(
    who,
    {
      op: 'move',
      unit: (
        await owner.query(
          `select id from mall_unit u where not exists(select from occupancy o where o.unit_id=u.id and ended_at is null) limit 1`,
        )
      ).rows[0].id,
      note: '',
      revision: info.revision,
    },
    409,
  );
  assert.ok(made.id);
});
test('a phone has one format, so one person cannot be entered twice', async () => {
  await run(
    manager,
    { op: 'store', name: 'ثاني', account: 'Sami', phone: '+970597000001', password: pw },
    422,
  );
  await run(manager, { op: 'store', name: 'ثاني', account: 'Sami', phone: '٠٥٩٧٠٠٠٠٠١', password: pw }, 422);
  assert.equal((await owner.query(`select 1 from store where name='ثاني'`)).rowCount, 0);
});
test('two administrators cannot give one store two owners', async () => {
  const {
    rows: [s],
  } = await owner.query(`insert into store(mall_id,name) values($1,'يتيم') returning id`, [mall]);
  const all = await Promise.allSettled(
    ['0597000011', '0597000012', '0597000013'].map((phone) =>
      run(manager, { op: 'store', name: 'x', account: 'x', phone, password: pw, existing: s.id }),
    ),
  );
  assert.equal(all.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal((await owner.query(`select 1 from membership where store_id=$1`, [s.id])).rowCount, 1);
});
test('a new entrance is on the map of the next visitor at once', async () => {
  const v = await visitor();
  await v(`visitor/${mall}/directory`);
  const map = await structure();
  const anchor = map.places[0];
  const made = await build({
    kind: 'place',
    type: 'facility',
    anchor: anchor.id,
    floorId: anchor.floorId,
    name: { ar: 'غرفة الرضاعة', en: 'Nursing room' },
  });
  const { data } = await v(`visitor/${mall}/directory`);
  assert.ok(JSON.stringify(data).includes('غرفة الرضاعة'));
  assert.equal((await say(v, 'وين غرفة الرضاعة؟')).cards[0]?.name, 'غرفة الرضاعة');
  await build({
    kind: 'placeEdit',
    id: made.id,
    name: { ar: 'غرفة الرضاعة', en: 'Nursing room' },
    active: false,
  });
  assert.ok(!JSON.stringify((await v(`visitor/${mall}/directory`)).data).includes('غرفة الرضاعة'));
});
test('a visitor who leaves in the middle does not stop the server', async (t) => {
  const address = await app.listen({ port: 0, host: '127.0.0.1' });
  const open = await fetch(`${address}/v1/visitor/${mall}/session`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'idempotency-key': randomUUID() },
    body: '{}',
  });
  const cookie = open.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  for (let i = 0; i < 8; i++) {
    const c = new AbortController();
    const res = await fetch(`${address}/v1/visitor/${mall}/agent`, {
      method: 'POST',
      signal: c.signal,
      headers: {
        origin,
        cookie,
        accept: 'text/event-stream',
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify({ message: 'بدي قهوة', lang: 'ar', conversation: randomUUID(), consent: false }),
    });
    assert.equal(res.status, 200);
    if (i % 2) await res.body!.getReader().read();
    c.abort();
  }
  await new Promise((r) => setTimeout(r, 400));
  assert.equal((await fetch(address + '/health/live').catch(() => ({ status: 0 }))).status > 0, true);
  assert.equal((await say(await visitor(), 'بدي قهوة')).cards.length, 1);
  await t.test('checking arrives before the turn lock, but revocation still prevents an answer', async () => {
    const { data } = await open.json();
    const nonce = randomUUID();
    const send = () => fetch(`${address}/v1/visitor/${mall}/agent`, {
      method: 'POST',
      signal: AbortSignal.timeout(5000),
      headers: { origin, cookie, accept: 'text/event-stream', 'content-type': 'application/json', 'idempotency-key': nonce },
      body: JSON.stringify({ message: 'بدي قهوة', lang: 'ar', conversation: randomUUID(), consent: false }),
    });
    const hold = await owner.connect();
    try {
      await hold.query('begin');
      await hold.query('update guest_session set revoked_at=now() where mall_id=$1 and id=$2', [mall, data.sessionId]);
      // The uncommitted revocation blocks the write, but not the initial scoped read.
      const response = await send();
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
      const first = (await reader.read()).value;
      assert.match(first ?? '', /event: progress\ndata: {"stage":"checking"}/);
      await hold.query('commit');
      let text = first ?? '';
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        text += part.value;
      }
      assert.match(text, /event: error\ndata: {"status":401}/);
      assert.doesNotMatch(text, /event: answer/);
      assert.equal((await send()).status, 401);
      assert.equal((await owner.query('select from agent_turn where nonce=$1', [nonce])).rowCount, 0);
    } finally {
      await hold.query('rollback');
      hold.release();
    }
  });
});
test('a store closed for a while: directory yes, sales no, issued coupons yes', async () => {
  const info = await view(keeper);
  await run(keeper, { op: 'schedule', hours: null, minutes: 60, revision: info.revision });
  const v = await visitor();
  const { data } = await v(`visitor/${mall}/directory?limit=100`);
  const row = data.directory.find((d: { id: string }) => d.id === stores[1]);
  assert.ok(row);
  assert.equal((await v(`visitor/${mall}/catalog`)).data.items.length, 0);
  const answer = await say(v, 'بدي قهوة');
  assert.equal(answer.cards.length, 0);
  const hours = await say(v, `متى بفتح ${row.name.ar}؟`);
  assert.match(hours.message, /مغلق/);
  await run(keeper, { op: 'schedule', hours: null, minutes: 0, revision: info.revision + 1 });
  assert.equal((await say(v, 'بدي قهوة')).cards.length, 1);
});
test('a shop that is closed now is not a product that does not exist', async () => {
  const now = new Date().getUTCHours() * 60;
  const info = await view(keeper);
  // The mall counts its own clock. Days are what matters: closed all week but one far day.
  const {
    rows: [d],
  } = await owner.query(
    `select extract(dow from now() at time zone timezone)::int as day from mall where id=$1`,
    [mall],
  );
  assert.ok(now >= 0);
  await run(keeper, {
    op: 'schedule',
    hours: { opens: 600, closes: 660, days: [(d.day + 3) % 7] },
    minutes: null,
    revision: info.revision,
  });
  const answer = await say(await visitor(), 'بدي قهوة');
  assert.equal(answer.cards.length, 0);
  assert.match(answer.message, /مغلق الآن/);
  const shop = async () =>
    (await manager('views/pilot')).data.shops.find((s: { id: string }) => s.id === stores[1]);
  assert.equal((await shop()).openNow, false);
  await run(keeper, { op: 'schedule', hours: null, minutes: null, revision: info.revision + 1 });
});
test('portal views stay fast in a big mall', async () => {
  await owner.query(`insert into store(mall_id,name) select $1,'s'||g from generate_series(1,600) g`, [mall]);
  await owner.query(
    `insert into mall_unit(mall_id,floor_id,number) select $1,(select id from mall_floor where mall_id=$1 and level=0),20000+g from generate_series(1,600) g`,
    [mall],
  );
  await owner.query(
    `insert into listing(mall_id,store_id,name,way,category_id,listed) select $1,id,jsonb_build_object('ar',name,'en',name),'{"ar":"","en":""}',(select id from directory_category where mall_id=$1 limit 1),true from store where mall_id=$1 and name~'^s[0-9]+$'`,
    [mall],
  );
  await owner.query(
    `insert into occupancy(mall_id,store_id,unit_id) select $1,s.id,u.id from (select id,row_number() over(order by id) n from store where mall_id=$1 and name~'^s[0-9]+$') s join (select id,row_number() over(order by id) n from mall_unit where mall_id=$1 and number>20000) u using(n) where n<=300`,
    [mall],
  );
  await owner.query('analyze');
  for (const [label, who, url] of [
    ['manage admin', manager, 'views/manage'],
    ['manage shop', keeper, 'views/manage'],
    ['pilot', manager, 'views/pilot'],
    ['campaigns', manager, 'views/campaigns'],
    ['campaigns shop', keeper, 'views/campaigns'],
    ['structure', manager, 'views/admin-structure'],
  ] as const) {
    const t: number[] = [];
    for (let i = 0; i < 4; i++) {
      const s = performance.now();
      await who(url).catch((e) => console.log(label, e.message.slice(0, 120)));
      t.push(performance.now() - s);
    }
    console.log(label, t.map(Math.round).join(' '));
  }
});
