import { engine } from '../server/src/agentProvider.ts';
import { importIcon } from '../server/src/importIcon.ts';
// Exercise the production identity bundle against real HTTP and an isolated PostgreSQL database.
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { randomBytes, randomUUID } from 'node:crypto';
import { request } from 'node:http';
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { launch } from './lib.mjs';
import { buildApp } from '../server/src/app.ts';
import { connect } from '../server/src/db.ts';
import { provision } from '../server/src/provision.ts';
import { migrate } from '../server/src/migrate.ts';
const adminUrl = new URL(process.env.TEST_ADMIN_URL ?? '');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(adminUrl.hostname));
const dbName = 'load_' + randomBytes(9).toString('hex');
const admin = connect(adminUrl.href);
const url = new URL('/' + dbName, adminUrl);
const operatorName = dbName + '_operator';
const operatorPassword = randomBytes(32).toString('hex');
url.username = operatorName;
url.password = operatorPassword;
const owner = connect(url.href);
const secret = () => randomBytes(32).toString('hex');
url.username = dbName;
url.password = secret();
const pool = connect(url.href);

// Time the runtime role only, including the driver round trip and result decoding.
const timings = [];
pool.on('connect', (client) => {
  const query = client.query.bind(client);
  client.query = (...args) => {
    const start = performance.now();
    // pool.query passes a callback for single-statement requests.
    const callback = args.at(-1);
    if (typeof callback === 'function') {
      args[args.length - 1] = (...values) => {
        timings.push(performance.now() - start);
        return callback(...values);
      };
      return query(...args);
    }
    const result = query(...args);
    if (!result?.then) return result;
    return result.then((value) => {
      timings.push(performance.now() - start);
      return value;
    });
  };
});
const malls = [];
async function seed(i) {
  const id = await provision(owner, { kind: 'mall', name: 'Load ' + i });
  // Reuse the traced plan. Deliberately collide tenant-local unit, node and store IDs.
  const map = i ? randomUUID() : (await importIcon(owner, id, true)).map;
  if (i) {
    await owner.query(
      `insert into map_version(mall_id,id,asset,published_at) values($1,$2,'icon-traced-v1',now())`,
      [id, map],
    );
    for (const [table, projection] of Object.entries({
      mall_floor: 'id,level,name',
      directory_category: 'id,name',
      mall_unit: 'id,floor_id,number',
      unit_shape: '$3,unit_id,shape_id,accuracy',
      store: 'id,name,active',
      listing: 'store_id,category_id,name,way,listed',
      occupancy: 'store_id,unit_id,started_at,ended_at',
      map_node: '$3,id,floor_id,unit_id,kind,name,x,y,active',
      map_edge: '$3,a,b,length,accessible,points',
      mall_qr: 'id,slug,$3,node_id,enabled',
    })) {
      await owner.query(`insert into ${table} select $1,${projection} from ${table} where mall_id=$2`, [
        id,
        malls[0].id,
        ...(projection.includes('$3') ? [map] : []),
      ]);
    }
  }
  await owner.query(
    "update listing set way=jsonb_build_object('en',$2::text,'ar',$2::text) where mall_id=$1",
    [id, 'Load ' + i],
  );
  await owner.query("update mall set saas_end=now()+interval '1 month' where id=$1", [id]);
  await owner.query('insert into agent_fund values($1,1000000000,1)', [id]);
  await owner.query('insert into agent_policy values($1,true,1000000000,1000000000,1000000000,$2,1)', [
    id,
    {
      hours: { opens: 0, closes: 1440, days: [0, 1, 2, 3, 4, 5, 6] },
      exceptions: [],
      events: [],
      faq: [],
      keepDays: 1,
    },
  ]);
  await owner.query(
    `insert into catalog_grant(mall_id,store_id,features,starts_at,ends_at)
 select mall_id,store_id,array['ai','product','offer'],now()-interval '1 minute',now()+interval '1 day' from listing where mall_id=$1 limit 20`,
    [id],
  );
  const price = 1250 + i;
  const data = { name: { ar: 'قهوة', en: 'Coffee' }, priceMinor: price };
  await owner.query(
    `insert into catalog_item(mall_id,store_id,kind,state,candidate,approved)
 select mall_id,store_id,'product','approved',$2,$2 from catalog_grant where mall_id=$1`,
    [id, data],
  );
  malls[i] = { id, map, price };
}

const violations = [];
const percentile = (arr, p = 0.95) => Math.ceil(arr.toSorted((a, b) => a - b)[Math.ceil(arr.length * p) - 1]);
function metric(name, times, limit) {
  const p95 = percentile(times);
  console.log(name, { n: times.length, p50: percentile(times, 0.5), p95, max: percentile(times, 1) });
  if (limit && p95 > limit) violations.push({ name, p95, limit });
}
let address,
  app,
  browser,
  server,
  requests = 0;
// Exercise real sockets and the normal rate limiter, one loopback client per user.
async function send(user, path, body) {
  const stream = path === 'agent';
  const start = performance.now();
  const headers = {
    origin,
    cookie: user.cookie ?? '',
    accept: stream ? 'text/event-stream' : 'application/json',
  };
  if (body) Object.assign(headers, { 'content-type': 'application/json', 'idempotency-key': randomUUID() });
  const res = await new Promise((resolve, reject) => {
    const req = request(
      address + '/v1/visitor/' + user.mall.id + '/' + path,
      {
        method: body ? 'POST' : 'GET',
        headers,
        localAddress: '127.0.0.' + (2 + user.i),
        signal: AbortSignal.timeout(15000),
      },
      resolve,
    );
    req.on('error', reject).end(JSON.stringify(body));
  });
  let text = '',
    feedback;
  for await (const chunk of res.setEncoding('utf8')) {
    text += chunk;
    if (stream && !feedback && text.includes('\n\n')) feedback = performance.now() - start;
  }
  const duration = performance.now() - start;
  requests++;
  assert.equal(res.statusCode, 200, path + ' ' + text.slice(0, 150));
  if (res.headers['set-cookie'])
    user.cookie = res.headers['set-cookie'].map((s) => s.split(';')[0]).join('; ');
  if (stream) {
    const stages = text
      .split('\n\n')
      .filter((e) => e.startsWith('event: progress\n'))
      .map((e) => JSON.parse(e.split('data: ')[1]).stage);
    assert.deepEqual(stages, [
      'checking',
      ...(body.consent ? ['interpreting'] : []),
      'searching',
      'inventory',
      'ranking',
    ]);
    assert.equal(text.split('event: answer\n').length, 2);
  }
  const { data } = JSON.parse(stream ? text.split('event: answer\ndata: ')[1] : text);
  return { data, duration, feedback };
}

const port = Number(process.env.LOAD_PORT ?? 4549);
const host = '127.0.0.1',
  origin = 'http://' + host + ':' + port;
const zone = 'floor-0-gate-a';
// The first visitor of a mall after a restart fills the shared map. Here a hundred malls do that at once.
const COLD = 1000;
async function measure(n) {
  console.log('tenants', n);
  timings.length = 0;
  const initialViews = Number(
    (await owner.query(`select count(*) from report_event where kind='view'`)).rows[0].count,
  );
  const clients = Array.from({ length: 100 }, (_, i) => ({ i, mall: malls[i % n] }));
  async function batch(name, action, limit) {
    const start = performance.now();
    const times = [],
      feedback = [];
    for (let i = 0; i < 100; i += 50) {
      const results = await Promise.all(clients.slice(i, i + 50).map(action));
      for (const r of results) {
        times.push(r.duration);
        if (r.feedback) feedback.push(r.feedback);
      }
    }
    metric(name, times, limit);
    console.log(
      'req/s',
      Math.round((times.length * 1000) / (performance.now() - start)),
      'DB p95 ms',
      percentile(timings),
      'queries',
      timings.length,
    );
    timings.length = 0;
    if (feedback.length) metric(name + ' progress', feedback, 1000);
  }
  await batch(
    'QR',
    async (u) => {
      const r = await send(u, 'session', { zone });
      u.from = r.data.location.nodeId;
      assert.ok(u.from);
      return r;
    },
    500,
  );
  const directory = async (u) => {
    const r = await send(u, 'directory?q=pizza');
    const { map, directory, revision } = r.data;
    assert.equal(map.id, u.mall.map);
    assert.equal(directory[0].way.en, 'Load ' + (u.i % n));
    u.route = `route?from=${u.from}&version=${map.id}&mode=lift&revision=${revision}&to=${directory[0].nodeId}`;
    return r;
  };
  await batch('directory initial', directory, COLD);
  await batch('directory', directory, 300);
  const catalog = async (u) => {
    const r = await send(u, 'catalog');
    assert.ok(r.data.items.length && r.data.items.every((x) => x.data.priceMinor === u.mall.price));
    u.item = r.data.items[0].id;
    return r;
  };
  await batch('catalog', catalog, 300);
  const route = async (u) => {
    const r = await send(u, u.route);
    assert.equal(r.data.legs.length, 6);
    return r;
  };
  await batch('route initial', route, COLD);
  await batch('route', route, 300);
  const write = async (u) => {
    const r = await send(u, 'impressions', { items: [u.item] });
    assert.ok(r.data.recorded);
    return r;
  };
  await batch('impressions', write, 500);
  // Keep all clients busy with alternating paths, including replayed impressions.
  const actions = [directory, catalog, route, write],
    samples = actions.map(() => []);
  const started = performance.now();
  await Promise.all(
    clients.slice(0, 50).map(async (u) => {
      for (let i = 0; i < 8; i++) {
        const index = (u.i + i) % actions.length;
        samples[index].push((await actions[index](u)).duration);
      }
    }),
  );
  console.log('mixed req/s', Math.round(400000 / (performance.now() - started)));
  samples.forEach((values, i) => metric('mixed ' + actions[i].name, values, i === 3 ? 500 : 300));
  timings.length = 0;
  for (const consent of [false, true]) {
    const before = modelCalls;
    await batch(
      consent ? 'fixture' : 'local',
      async (u) => {
        const r = await send(u, 'agent', {
          message: consent ? 'بدي إشي يدفيني' : 'بدي قهوة',
          lang: 'ar',
          consent,
          conversation: randomUUID(),
        });
        assert.equal(r.data.cards[0]?.priceMinor, u.mall.price);
        assert.equal(r.data.mode, consent ? 'model' : 'local');
        return r;
      },
      3000,
    );
    assert.equal(modelCalls - before, consent ? clients.length : 0);
  }
  // Transactions committed exactly one view per session and no reservations remain held.
  assert.equal(
    Number((await owner.query("select count(*) from report_event where kind='view'")).rows[0].count),
    initialViews + clients.length,
  );
  assert.equal(
    Number((await owner.query('select count(*) from agent_meter where held<>0')).rows[0].count),
    0,
  );
  return () => Promise.all(clients.slice(0, 49).map((u, i) => [directory, catalog, route][i % 3](u)));
}

// Grow one tenant after the original scenarios, retaining the original stock and grants.
// Exercise 50 independent sessions before and after the planner learns the new distribution.
async function largeCatalog() {
  const mall = malls[0];
  const users = Array.from({ length: 50 }, (_, i) => ({ mall, i: 120 + i }));
  await Promise.all(users.map((u) => send(u, 'session', { zone })));
  await owner.query(
    `insert into catalog_item(mall_id,store_id,kind,state,candidate,approved)
 select $1,g.store_id,'product','approved',d,d from catalog_grant g cross join generate_series(1,124) k
 cross join lateral (select jsonb_build_object('name',jsonb_build_object('ar','منتج '||k,'en','Item '||k),'priceMinor',k) d) x
 where g.mall_id=$1`,
    [mall.id],
  );
  const count = await owner.query('select count(*) from catalog_item where mall_id=$1', [mall.id]);
  assert.equal(Number(count.rows[0].count), 2500);
  await owner.query('analyze catalog_item');
  for (const stage of ['after import', 'analyzed']) {
    if (stage === 'analyzed') await owner.query('analyze');
    const pages = await Promise.all(users.map((u) => send(u, 'catalog')));
    assert.ok(pages.every((p) => p.data.items.length > 0));
    metric(
      '2500 catalog ' + stage,
      pages.map((p) => p.duration),
      300,
    );
    const replies = await Promise.all(
      users.map((u) =>
        send(u, 'agent', { message: 'بدي قهوة', conversation: randomUUID(), lang: 'ar', consent: false }),
      ),
    );
    for (const { data } of replies) {
      assert.equal(data.mode, 'local');
      assert.equal(data.cards[0]?.priceMinor, mall.price);
    }
    metric(
      '2500 local ' + stage,
      replies.map((r) => r.duration),
      3000,
    );
    metric(
      '2500 feedback ' + stage,
      replies.map((r) => r.feedback),
      1000,
    );
  }
}
async function mobile(otherVisitors) {
  server = await preview({
    mode: 'identity',
    logLevel: 'silent',
    preview: { host, port, strictPort: true, proxy: { '/v1': address } },
  });
  browser = await launch();
  for (const width of [320, 390]) {
    const context = await browser.newContext({
      isMobile: true,
      hasTouch: true,
      viewport: { width, height: 780 },
    });
    await context.route(/fonts\./, (r) => r.abort());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 100,
      downloadThroughput: 500000,
      uploadThroughput: 125000,
    });
    await page.goto(origin + '/?mall=' + malls[0].id + '&zone=' + zone + '#v-agent');
    await page.locator('.ag-welcome').waitFor();
    const initial = await page.evaluate(() => ({
      ready: Math.ceil(performance.now()),
      scripts: performance
        .getEntriesByType('resource')
        .map((r) => new URL(r.name))
        .filter((u) => u.origin === location.origin && u.pathname.endsWith('.js'))
        .map((u) => u.pathname),
    }));
    let bytes = 0;
    for (const script of initial.scripts)
      bytes += gzipSync(await readFile(new URL('../dist' + script, import.meta.url))).length;
    console.log('mobile', width, 'QR to ready ms', initial.ready, 'gzip bytes', bytes);
    assert.ok(bytes > 0 && bytes <= 150000);
    assert.doesNotMatch(initial.scripts.join(' '), /three-|Workspace-|SignIn-|LiveModel-/);
    for (const lang of ['ar', 'en']) {
      if (lang === 'en') {
        await page.getByText('EN', { exact: true }).first().tap();
        await page
          .locator('.agent-live form button:enabled, .agent-live input.inp:enabled')
          .first()
          .waitFor();
      }
      const feedback = [],
        answers = [];
      for (let i = 0; i < 5; i++) {
        const input = page.locator('.agent-live input.inp');
        await input.fill(lang === 'ar' ? 'بدي قهوة' : 'coffee');
        await page.evaluate(() => {
          const section = document.querySelector('.agent-live');
          const form = section.querySelector('form');
          window.sample = {};
          form.addEventListener(
            'submit',
            () => {
              const start = performance.now();
              function frame() {
                const status = section.querySelector('p[role=status]');
                const card = section.querySelector('.ag-result article');
                if (status?.getClientRects().length && !window.sample.feedback)
                  window.sample.feedback = performance.now() - start;
                if (card?.innerText.includes('12.50')) window.sample.answer = performance.now() - start;
                else requestAnimationFrame(frame);
              }
              requestAnimationFrame(frame);
            },
            { once: true, capture: true },
          );
        });
        // Start 49 other visitors' reads when the phone submits each question.
        const concurrent = page
          .waitForRequest((r) => r.url().endsWith('/agent') && r.method() === 'POST')
          .then(otherVisitors);
        await Promise.all([
          concurrent,
          page
            .locator('.agent-live form button')
            .tap()
            .then(() => page.waitForFunction(() => window.sample.answer)),
        ]);
        const sample = await page.evaluate(() => window.sample);
        assert.ok(sample.feedback > 0 && sample.feedback <= sample.answer);
        feedback.push(sample.feedback);
        answers.push(sample.answer);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      }
      metric(lang + ' visible feedback', feedback, 1000);
      metric(lang + ' rendered local result', answers, 3000);
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
}

let modelCalls = 0;

const provider = engine(
  {
    OPENAI_API_KEY: 'test-only',
    ICON_AI_CEILING_NANO: '1000000000',
    ICON_AI_MODELS: JSON.stringify([{ model: 'fixture-model', input: 100, output: 300 }]),
  },
  async (url) => {
    if (String(url).endsWith('/input_tokens')) return Response.json({ input_tokens: 100 });
    modelCalls++;
    return Response.json({
      status: 'completed',
      usage: { input_tokens: 100, output_tokens: 50 },
      output: [
        {
          type: 'function_call',
          name: 'search_mall',
          arguments: JSON.stringify({
            tool: 'recommend',
            query: 'coffee',
            limit: 1,
            floor: null,
            anchor: '',
            maxMinor: null,
            minMinor: null,
            topics: [],
            people: null,
            offersOnly: false,
            near: false,
            exclude: [],
          }),
        },
      ],
    });
  },
);
try {
  await admin.query('CREATE ROLE ' + operatorName + " LOGIN PASSWORD '" + operatorPassword + "'");
  await admin.query('CREATE DATABASE ' + dbName + ' OWNER ' + operatorName);
  await admin.query('CREATE ROLE ' + dbName + " LOGIN PASSWORD '" + url.password + "'");
  await migrate(owner, dbName);
  app = await buildApp(pool, { origin, secret: secret() }, undefined, provider);
  address = await app.listen({ host, port: 0 });
  for (const n of [1, 10, 100]) {
    while (malls.length < n) {
      const offset = malls.length;
      await Promise.all(Array.from({ length: Math.min(6, n - offset) }, (_, i) => seed(offset + i)));
    }
    await owner.query(
      'analyze mall,store,guest,guest_session,mall_floor,map_version,listing,occupancy,mall_unit,unit_shape,map_node,map_edge,mall_qr,catalog_grant,catalog_item',
    );
    const concurrent = await measure(n);
    if (n === 100) await mobile(concurrent);
  }
  await largeCatalog();
  console.log('validated loopback HTTP requests (excluding Playwright)', requests);
  assert.deepEqual(violations, []);
} finally {
  await browser?.close();
  if (server) await new Promise((r) => server.httpServer.close(r));
  await app?.close();
  await Promise.all([pool.end(), owner.end()]);
  await admin.query('drop database if exists ' + dbName);
  await admin.query('drop role if exists ' + dbName + ',' + operatorName);
  await admin.end();
}
