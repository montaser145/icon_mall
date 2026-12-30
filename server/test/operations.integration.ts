// Defects found in the P11 review. The migration owner is not a superuser.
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
const name = 'icon_operations_' + randomBytes(6).toString('hex');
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
const visitor = async (ip?: string) => {
  const who = client(ip);
  await who(`visitor/${mall}/session`, {});
  return who;
};
const add = async (storeId: string) =>
  (
    await owner.query(
      `insert into catalog_item(mall_id,store_id,kind,state,candidate,approved)
      values($1,$2,'offer','approved',$3,$3) returning id`,
      [
        mall,
        storeId,
        {
          name: { ar: 'قهوة بنص السعر', en: 'Coffee' },
          priceMinor: 900,
          beforeMinor: 5000,
          type: 'price',
          value: 900,
          terms: 'واحد',
          start: Date.now() - 60000,
          end: Date.now() + 3600000,
          qty: 5000,
          perVisitor: 5,
        },
      ],
    )
  ).rows[0].id as string;
const match = (n: number) => ({ 'if-match': String(n) });
type Notice = { id: string; event: string; n: number; read: boolean; ticket?: string };
const inbox = async (who: typeof boss, more = '') =>
  (await who('views/inbox' + more)).data as { unread: number; items: Notice[] };
const text = { subject: 'سؤال مهم', body: 'تفاصيل السؤال' };
let offer: string;
const take = async () => {
  const who = await visitor();
  const send = async (body: object) => (await who(`visitor/${mall}/coupons`, body)).data;
  const { proof } = await send({ op: 'claim', offerId: offer });
  return send({ op: 'confirm', proof });
};
test('setup', async () => {
  await owner.query(
    `insert into catalog_grant(id,mall_id,store_id,features,starts_at,ends_at)
    select gen_random_uuid(),$1,s,'{product,offer,profile,ai,coupons}',now()-interval '1 second',now()+interval '30 days' from unnest($2::uuid[]) s`,
    [mall, stores],
  );
  offer = await add(stores[1]);
  await owner.query('delete from notification');
});
test('sixty coupons are one unread line with a count, also when they are issued together', async () => {
  for (let i = 0; i < 40; i++) await take();
  const one = await inbox(keeper);
  assert.equal(one.unread, 1);
  assert.equal(one.items[0].n, 40);
  await Promise.all(Array.from({ length: 20 }, take));
  const all = (await inbox(keeper)).items.filter((x) => x.event === 'coupon.issue');
  assert.equal(
    all.reduce((sum, x) => sum + x.n, 0),
    60,
  );
  assert.ok(all.length <= 5, String(all.length));
  await keeper('commands/system/read', { ids: all.map((x) => x.id) });
  await take();
  assert.equal((await inbox(keeper)).items[0].n, 1);
});
test('a renewal request belongs to the store: the other owner sees it and can answer', async () => {
  const { data } = await keeper('commands/shop/request', { ...text, kind: 'renewal' });
  assert.equal((await partner('views/support?id=' + data.id)).data.items[0].subject, text.subject);
  await manager('commands/admin/reply', { id: data.id, text: 'لأي باقة؟', done: false }, 200, match(1));
  assert.ok((await inbox(partner)).items.some((x) => x.ticket === data.id));
  await partner('commands/shop/followUp', { id: data.id, text: 'نفس الباقة', done: false }, 200, match(2));
  // Technical help stays between the employee and the mall.
  const own = (await keeper('commands/shop/request', { ...text, kind: 'support' })).data;
  await partner('views/support?id=' + own.id, undefined, 404);
  await partner('commands/shop/followUp', { id: own.id, text: 'x', done: false }, 404, match(1));
});
test('a visitor can answer the mall while the complaint is open, and nobody else can', async () => {
  const who = await visitor(),
    other = await visitor();
  const { id } = (await who(`visitor/${mall}/complaint`, text)).data;
  await manager('commands/admin/reply', { id, text: 'أي طابق؟', done: false }, 200, match(1));
  const say = (person: typeof boss, revision: number, status = 200) =>
    person(`visitor/${mall}/followUp`, { id, text: 'الثاني', revision }, status);
  await say(other, 2, 404);
  await say(who, 1, 409);
  await say(who, 2);
  const thread = (await manager('views/support?id=' + id)).data.items[0];
  assert.deepEqual(
    thread.replies.map((r: { origin: string }) => r.origin),
    ['mall', 'visitor'],
  );
  for (let i = 3; i < 12; i++) await say(who, i);
  await say(who, 12, 429);
  await manager('commands/admin/reply', { id, text: 'تم', done: true }, 200, match(12));
  await say(who, 13, 409);
});
test('a mall whose contract ended can still write to the platform, and change nothing else', async () => {
  await owner.query(`update mall set saas_end=now()-interval '1 minute' where id=$1`, [mall]);
  await manager('session');
  const { data } = await manager('commands/admin/askPlatform', {
    subject: 'تجديد العقد',
    body: 'نريد التجديد',
  });
  await boss('commands/admin/reply', { id: data.id, text: 'أكيد', done: false }, 200, match(1));
  await manager('commands/admin/followUp', { id: data.id, text: 'شكرًا', done: false }, 200, match(2));
  const note = (await inbox(manager)).items.find((x) => x.ticket === data.id)!;
  await manager('commands/system/read', { ids: [note.id] });
  const { rows } = await owner.query(
    `select id,revision from help_ticket where source='shop' and not done limit 1`,
  );
  await manager(
    'commands/admin/reply',
    { id: rows[0].id, text: 'x', done: false },
    403,
    match(rows[0].revision),
  );
  await owner.query(`update mall set saas_end=now()+interval '2 months' where id=$1`, [mall]);
  for (const who of [manager, keeper, partner]) await who('session');
});
test('the log says who did it by name', async () => {
  const { items } = (await manager('views/audit?action=support.reply')).data;
  assert.equal(items.find((x: { role: string }) => x.role === 'mall').who, 'manager');
});
test('two hundred phones on one address read their inbox', async () => {
  const ip = '198.51.100.251';
  const guests = await Promise.all(Array.from({ length: 8 }, () => visitor(ip)));
  for (let i = 0; i < 25; i++) await Promise.all(guests.map((who) => who(`visitor/${mall}/inbox?count=1`)));
  const staff = await Promise.all(
    Array.from({ length: 200 }, () => app.inject({ url: '/v1/views/inbox', remoteAddress: ip })),
  );
  assert.ok(staff.every((r) => r.statusCode !== 429));
});
test('a full inbox and a long log answer quickly', async () => {
  await owner.query(
    `insert into notification(mall_id,recipient,perm,event,at) select $1,id,'m.coupons','coupon.issue',now()-n*interval '1 minute'
    from membership,generate_series(1,5000) n where user_id=$2`,
    [mall, people.keeper],
  );
  await owner.query(
    `insert into operation_event(mall_id,role,action,at) select $1,'visitor','coupon.issue',now()-n*interval '1 second' from generate_series(1,60000) n`,
    [mall],
  );
  await owner.query('analyze notification');
  await owner.query('analyze operation_event');
  const took = async (who: typeof boss, url: string) => {
    const start = performance.now();
    await who('views/' + url);
    return Math.round(performance.now() - start);
  };
  const box = await took(keeper, 'inbox?count=1'),
    log = await took(manager, 'audit?action=agent.nothing');
  console.log('inbox', box, 'ms, log', log, 'ms');
  assert.ok(box < 300 && log < 300);
});
test('the daily job warns once before a subscription ends, and forgets old notifications', async () => {
  const { cleanup } = await import('../src/cleanup.ts');
  await owner.query(`delete from notification`);
  await owner.query(`update catalog_grant set ends_at=now()+interval '3 days' where store_id=$1`, [
    stores[1],
  ]);
  await owner.query(`delete from notification`);
  assert.equal((await cleanup(owner)).reminded, 1);
  assert.equal((await cleanup(owner)).reminded, 0);
  assert.equal((await inbox(keeper)).items[0].event, 'subscription.ending');
  await owner.query(`update notification set at=now()-interval '91 days'`);
  assert.ok((await cleanup(owner)).notification > 0);
  assert.equal((await inbox(keeper)).unread, 0);
});
