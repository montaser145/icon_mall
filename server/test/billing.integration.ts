// Defects found in the P5 review. The migration owner is not a superuser.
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
const name = 'icon_bill_' + randomBytes(6).toString('hex');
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
const shop = client(),
  finance = client(),
  manager = client(),
  outsider = client(),
  boss = client();
let store: string, second: string, otherMall: string, otherStore: string;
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
  await importIcon(owner, mall, true);
  const stores = await owner.query('select store_id from listing order by store_id limit 2');
  [store, second] = stores.rows.map((r) => r.store_id);
  otherMall = await provision(owner, { kind: 'mall', name: 'Second mall' });
  otherStore = await provision(owner, {
    kind: 'store',
    mallId: otherMall,
    name: 'Far',
  });
  await owner.query(`update mall set saas_end=now()+interval '2 months'`);
  for (const [i, [who, role, mallId, storeId]] of (
    [
      ['shop', 'owner', mall, store],
      ['finance', 'finance', mall, null],
      ['manager', 'admin', mall, null],
      ['outsider', 'finance', otherMall, null],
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
  app = await buildApp(pool, { origin, secret: secret() });
  for (const [i, who] of [shop, finance, manager, outsider, boss].entries()) {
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
const plan = {
  name: { ar: 'شهرية', en: 'Monthly' },
  priceMinor: 10000,
  months: 1,
  features: ['product', 'offer'],
  trialDays: 0,
  remindDays: 3,
  active: true,
};
const books = async (who = manager, storeId = store) =>
  (await who('views/billing' + (who === shop ? '' : '?storeId=' + storeId))).data;
const bill = (storeId = store, amountMinor = 1000, who = finance) =>
  act(who, 'admin/invoice', {
    storeId,
    amountMinor,
    currency: 'ILS',
    description: 'رسوم',
    due: Date.now(),
  });
const pay = (invoiceId: string, revision: number, more = {}, status = 200, who = finance) =>
  act(
    who,
    'admin/pay',
    { invoiceId, amountMinor: 100, currency: 'ILS', method: 'cash', ...more },
    revision,
    status,
  );
let planId: string;
test('document numbers are per mall, without gaps after refused payments, even under load', async () => {
  planId = (await act(manager, 'admin/plan', plan)).id;
  const far = await act(outsider, 'admin/invoice', {
    storeId: otherStore,
    amountMinor: 500,
    currency: 'ILS',
    description: 'x',
    due: Date.now(),
  });
  assert.ok(far.id);
  const docs = [];
  for (let i = 0; i < 6; i++) docs.push(await bill());
  await pay(docs[0].id, 1, { method: 'bank', ref: 'TR-100' });
  for (let i = 0; i < 5; i++)
    await pay(docs[1].id, 1, { method: 'bank', ref: i % 2 ? 'tr-100' : 'TR ١٠٠' }, 409);
  await Promise.all(docs.slice(1).map((d) => pay(d.id, 1)));
  const numbers = async (table: string, mallId: string) =>
    (
      await owner.query(`select number::int as n from ${table} where mall_id=$1 order by number`, [mallId])
    ).rows.map((r) => r.n);
  assert.deepEqual(await numbers('billing_invoice', mall), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(await numbers('billing_posting', mall), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(await numbers('billing_invoice', otherMall), [1]);
  // The platform's own invoices to the mall are a separate series, so the mall sees no gap in its books.
  await act(boss, 'platform/contract', { mallId: mall, annualMinor: 5000, trialEnabled: false }, 1);
  await act(boss, 'platform/renew', { mallId: mall }, 2);
  const [saas] = (await boss('views/billing?mallId=' + mall)).data.invoices;
  assert.equal(saas.number, '1');
  await bill();
  assert.equal((await books(finance)).invoices[0].number, '7');
});
test('a cancelled renewal can be replaced before the current term ends', async () => {
  const first = await act(manager, 'admin/subscribe', {
    storeId: store,
    planId,
    planRevision: '1',
    trial: false,
  });
  const next = await act(manager, 'admin/sub', { id: first.id, act: 'renew', planRevision: '1' }, 1);
  await act(manager, 'admin/sub', { id: first.id, act: 'renew', planRevision: '1' }, 2, 409);
  await act(manager, 'admin/sub', { id: next.id, act: 'cancel', reason: 'خطأ' }, 1);
  const current = (await books()).terms.find((t: { id: string }) => t.id === first.id);
  assert.equal(current.renewed, false);
  const again = await act(manager, 'admin/sub', { id: first.id, act: 'renew', planRevision: '1' }, 2);
  const { terms } = await books();
  const at = (id: string) => terms.find((t: { id: string }) => t.id === id);
  assert.equal(at(again.id).start, at(first.id).end);
});
test('a suspended store does not come back by itself when its renewal starts', async () => {
  const { terms } = await books();
  const current = terms.find((t: { effective: boolean }) => t.effective);
  const next = terms.find(
    (t: { start: number; state: string }) => t.start === current.end && t.state === 'active',
  );
  await act(
    manager,
    'admin/sub',
    { id: current.id, act: 'suspend', reason: 'مخالفة' },
    Number(current.revision),
  );
  const after = (await books()).terms;
  const find = (id: string) => after.find((t: { id: string }) => t.id === id);
  assert.equal(find(next.id).state, 'suspended');
  await act(manager, 'admin/sub', { id: current.id, act: 'resume' }, Number(find(current.id).revision));
  assert.ok((await books()).terms.filter((t: { state: string }) => t.state === 'active').length === 2);
});
test('the subscription of a store that was switched off can still be cancelled, with its renewal', async () => {
  const first = await act(manager, 'admin/subscribe', {
    storeId: second,
    planId,
    planRevision: '1',
    trial: false,
  });
  await act(manager, 'admin/sub', { id: first.id, act: 'renew', planRevision: '1' }, 1);
  await owner.query('update store set active=false where id=$1', [second]);
  await act(manager, 'admin/sub', { id: first.id, act: 'cancel', reason: 'غادر' }, 2);
  assert.ok((await books(manager, second)).terms.every((t: { state: string }) => t.state === 'cancelled'));
  await act(manager, 'admin/subscribe', { storeId: second, planId, planRevision: '1', trial: false }, 0, 404);
  await owner.query('update store set active=true where id=$1', [second]);
});
test('an old invoice keeps the names it was issued with', async () => {
  const doc = (await books(finance)).invoices.at(-1);
  await owner.query(`update store set name='Renamed' where id=$1`, [store]);
  await owner.query(`update mall set name='New mall name' where id=$1`, [mall]);
  const same = (await books(finance)).invoices.at(-1);
  assert.equal(same.id, doc.id);
  assert.ok(doc.party && doc.issuer && doc.party !== 'Renamed');
  assert.deepEqual([same.party, same.issuer], [doc.party, doc.issuer]);
});
test('a store cannot see the mall contract, and no scope crosses malls', async () => {
  const own = await books(shop);
  assert.equal(own.mall.saasEnd, undefined);
  assert.equal(own.mall.annualMinor, undefined);
  const { invoices } = await books(finance);
  await pay(invoices[0].id, 1, {}, 404, outsider);
  await pay(invoices[0].id, 1, {}, 403, shop);
  await pay(invoices[0].id, 1, {}, 403, boss);
  await outsider('views/billing?storeId=' + store, undefined, 404);
  await act(
    manager,
    'admin/subscribe',
    { storeId: otherStore, planId, planRevision: '1', trial: false },
    0,
    404,
  );
});
test('money never exceeds the invoice under twenty simultaneous payments and reversals', async () => {
  const doc = await bill(second, 1000);
  await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      app
        .inject({ url: '/health/live' })
        .then(() => pay(doc.id, 1, { amountMinor: 600 }, 200, i % 2 ? finance : manager).catch(() => 0)),
    ),
  );
  const read = async () => (await books(finance, second)).invoices[0];
  assert.equal((await read()).paidMinor, 600);
  const [receipt] = (await read()).receipts;
  await Promise.all(
    Array.from({ length: 10 }, () =>
      act(finance, 'admin/reverse', { paymentId: receipt.id, reason: 'x' }, 2).catch(() => 0),
    ),
  );
  assert.equal((await read()).paidMinor, 0);
  assert.equal((await read()).receipts.length, 2);
  const db = await pool.connect();
  try {
    for (const statement of [
      'update billing_posting set amount_minor=1',
      'delete from billing_invoice',
      'update billing_invoice set amount_minor=1',
    ])
      await assert.rejects(db.query(statement), { code: '42501' });
  } finally {
    db.release();
  }
});
test('the books stay fast with years of documents', async () => {
  await owner.query(
    `insert into billing_invoice(mall_id,store_id,description,currency,amount_minor,due,issued_by)
    select $1,$2,'قديم','ILS',1000,now(),$3 from generate_series(1,600)`,
    [mall, second, people.finance],
  );
  await owner.query(
    `insert into billing_posting(mall_id,invoice_id,amount_minor,method,actor,actor_name)
    select mall_id,id,200,'cash',$1,'x' from billing_invoice, generate_series(1,4) where description='قديم'`,
    [people.finance],
  );
  await owner.query('analyze');
  await books(finance, second);
  const start = performance.now();
  await books(finance, second);
  const spent = Math.round(performance.now() - start);
  console.log('billing page', spent, 'ms');
  assert.ok(spent < 400, String(spent));
});
