import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { bind, type Tx } from './db.ts';
import { audit, Fault, once, requireAccess, type Actor } from './access.ts';

const id = z.uuid(),
  money = z.int().min(1).max(999999999),
  reason = z.string().trim().min(1).max(300);
const revision = z.string().regex(/^[1-9]\d{0,8}$/);
const names = z.strictObject({
  ar: z.string().trim().min(1).max(70),
  en: z.string().trim().min(1).max(70),
});
const features = z
  .array(z.enum(['profile', 'product', 'offer', 'coupons', 'ai', 'analytics']))
  .min(1)
  .max(6)
  .refine((v) => new Set(v).size === v.length);
const plan = z.strictObject({
  id: id.optional(),
  name: names,
  priceMinor: money,
  months: z.int().min(1).max(36),
  features,
  trialDays: z.int().min(0).max(365),
  remindDays: z.int().min(0).max(90),
  active: z.boolean(),
});
const sub = z.discriminatedUnion('act', [
  z.strictObject({ id, act: z.literal('renew'), planRevision: revision }),
  z.strictObject({
    id,
    act: z.literal('extend'),
    days: z.int().min(1).max(180),
  }),
  z.strictObject({ id, act: z.enum(['suspend', 'cancel']), reason }),
  z.strictObject({ id, act: z.literal('resume') }),
]);
const pay = z
  .strictObject({
    invoiceId: id,
    amountMinor: money,
    currency: z.string().regex(/^[A-Z]{3}$/),
    method: z.enum(['bank', 'cash']),
    ref: z.string().trim().min(3).max(80).optional(),
  })
  .refine((v) => (v.method === 'bank') === (v.ref !== undefined));
const reverse = z.strictObject({ paymentId: id, reason });
const voidDoc = z.strictObject({ id, reason });
const commands = {
  'admin/plan': plan,
  'admin/subscribe': z.strictObject({
    storeId: id,
    planId: id,
    planRevision: revision,
    trial: z.boolean(),
  }),
  'admin/sub': sub,
  'admin/invoice': z.strictObject({
    storeId: id,
    amountMinor: money,
    currency: z.string().length(3),
    description: reason,
    due: z.int().positive().max(8640000000000000),
  }),
  'admin/pay': pay,
  'admin/reverse': reverse,
  'admin/voidInvoice': voidDoc,
  'platform/contract': z.strictObject({
    mallId: id,
    annualMinor: money,
    trialEnabled: z.boolean(),
  }),
  'platform/renew': z.strictObject({ mallId: id }),
  'platform/pay': z.strictObject({ mallId: id, data: pay }),
  'platform/reverse': z.strictObject({ mallId: id, data: reverse }),
  'platform/voidInvoice': z.strictObject({ mallId: id, data: voidDoc }),
};
type Op = keyof typeof commands;
export const billingOps = Object.keys(commands) as Op[];
async function single<T extends Record<string, unknown>>(tx: Tx, query: SQL, status = 404) {
  const {
    rows: [row],
  } = await tx.execute<T>(query);
  requireAccess(row, status);
  return row;
}
type Doc = { id: string; revision: string };
type Mall = {
  id: string;
  currency: string;
  annualMinor: number | null;
  trialEnabled: boolean;
  revision: string;
  timezone: string;
  name: string;
  saasEnd: number | null;
  active: boolean;
};
async function mallInfo(tx: Tx, a: Actor, platformId?: string, lock = false) {
  requireAccess(!a.preview && (a.role === 'super' ? !!platformId : !!a.mallId && !platformId));
  const mall = platformId ?? a.mallId!;
  if (platformId) await bind(tx, 'mall', mall);
  return single<Mall>(
    tx,
    sql`select id,name,currency,timezone,annual_minor as "annualMinor",trial_enabled as "trialEnabled",
 billing_revision::text as revision, floor(extract(epoch from saas_end)*1000)::float8 as "saasEnd",
 active and (saas_end is null or saas_end>now()) as active from mall where id=${mall} ${lock ? sql`for update` : sql.empty()}`,
  );
}

export async function billingView(tx: Tx, a: Actor, input: unknown) {
  requireAccess(a.permissions.some((p) => ['platform', 'finance', 'subs', 'm.billing'].includes(p)));
  const q = z
    .strictObject({
      mallId: id.optional(),
      storeId: id.optional(),
      before: z
        .string()
        .regex(/^[1-9]\d{0,17}$/)
        .optional(),
    })
    .parse(input);
  const platform = a.role === 'super';
  requireAccess(!(q.storeId && (a.storeId || platform)), 422);
  const mall = await mallInfo(tx, a, q.mallId);
  const stores = platform
    ? []
    : (
        await tx.execute<{ id: string }>(
          sql`select id,name,active from store where mall_id=${mall.id} order by name,id`,
        )
      ).rows;
  const storeId = a.storeId ?? q.storeId ?? stores[0]?.id ?? null;
  if (storeId)
    requireAccess(
      stores.some((s) => s.id === storeId),
      404,
    );
  const plans = platform
    ? []
    : (
        await tx.execute(sql`select id,name,price_minor as "priceMinor",months,features,active,revision::text,
 trial_days as "trialDays",remind_days as "remindDays" from store_plan where mall_id=${mall.id} order by name->>'ar',id`)
      ).rows;
  const terms =
    storeId && (a.storeId || a.permissions.includes('subs'))
      ? (
          await tx.execute(sql`select g.id,g.plan_id as "planId",g.plan_name as name,g.features,g.trial,g.state,g.reason,g.revision::text,
 floor(extract(epoch from g.starts_at)*1000)::float8 as start,floor(extract(epoch from g.ends_at)*1000)::float8 as "end",
 g.state='active' and g.starts_at<=now() and now()<g.ends_at as effective,
 exists(select from catalog_grant n where n.mall_id=g.mall_id and n.previous_id=g.id and n.state<>'cancelled') as renewed
 from catalog_grant g where g.mall_id=${mall.id} and g.store_id=${storeId} order by g.ends_at desc,g.id`)
        ).rows
      : [];
  const canSee = platform || !!a.storeId || a.permissions.includes('finance');
  const docs = canSee
    ? (
        await tx.execute<{
          number: string;
        }>(sql`select i.id,i.number::text,i.issuer,i.party,i.term_id as "termId",i.currency,i.description,i.amount_minor as "amountMinor",i.revision::text,
 i.void_reason as "voidReason",floor(extract(epoch from i.due)*1000)::float8 as due,
 floor(extract(epoch from i.issued)*1000)::float8 as issued, r.paid::integer as "paidMinor",r.receipts
 from billing_invoice i cross join lateral (select coalesce(sum(p.amount_minor),0) as paid,
 coalesce(jsonb_agg(jsonb_build_object('id',p.id,'receiptId',p.receipt_id,'number',p.number::text,'amountMinor',p.amount_minor,
 'reverses',p.reverses,'method',p.method,'ref',p.reference,'actor',p.actor_name,'reason',p.reason,'at',floor(extract(epoch from p.posted_at)*1000)) order by p.number desc),'[]') as receipts
 from billing_posting p where p.mall_id=i.mall_id and p.invoice_id=i.id) r
 where i.mall_id=${mall.id} and i.store_id is not distinct from ${storeId}::uuid
 ${q.before ? sql`and i.number<${q.before}` : sql.empty()} order by i.number desc limit 31`)
      ).rows
    : [];
  const asOf = await single(tx, sql`select floor(extract(epoch from now())*1000)::float8 as ms`);
  return {
    mall: platform
      ? mall
      : {
          ...mall,
          annualMinor: undefined,
          saasEnd: a.storeId ? undefined : mall.saasEnd,
        },
    asOf: asOf.ms,
    stores,
    storeId,
    plans,
    terms,
    invoices: docs.slice(0, 30),
    before: docs.length > 30 ? docs[29].number : null,
  };
}

async function invoice(
  tx: Tx,
  a: Actor,
  m: Mall,
  store: string | null,
  amount: number,
  desc: string,
  term?: string,
  due?: number,
) {
  const doc = await single<Doc>(
    tx,
    sql`insert into billing_invoice(mall_id,store_id,term_id,description,currency,amount_minor,due,issued_by)
 values(${m.id},${store},${term ?? null},${desc},${store ? m.currency : 'USD'},${amount},
 ${due ? sql`to_timestamp(${due}/1000.0)` : sql`now()`},${a.id}) returning id,revision::text`,
  );
  await audit(tx, a.id, m.id, 'billing.invoice', doc.id, {
    store,
    amount,
    term,
  });
  return doc;
}
async function storeLock(tx: Tx, m: Mall, store: string, closing = false) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${m.id + ':' + store},0))`);
  await single(
    tx,
    sql`select id from store where mall_id=${m.id} and id=${store} and (active or ${closing})`,
  );
}
type Term = Doc & {
  store_id: string;
  plan_id: string | null;
  state: string;
  expired: boolean;
};
async function activate(
  tx: Tx,
  a: Actor,
  m: Mall,
  store: string,
  planId: string,
  planRev: string,
  trial: boolean,
  prior?: Term,
) {
  const sold = await single<
    Doc & {
      name: { ar: string; en: string };
      price_minor: number;
      trial_days: number;
    }
  >(
    tx,
    sql`select id,name,price_minor,trial_days,revision::text from store_plan
 where mall_id=${m.id} and id=${planId} and active for share`,
  );
  requireAccess(sold.revision === planRev, 409);
  if (trial) {
    requireAccess(m.trialEnabled && sold.trial_days > 0);
    requireAccess(
      !(await tx.execute(sql`select from catalog_grant where mall_id=${m.id} and store_id=${store}`))
        .rowCount,
      409,
    );
  }
  const start = prior
    ? sql`greatest(now(),(select ends_at from catalog_grant where mall_id=${m.id} and id=${prior.id}))`
    : sql`now()`;
  const term = await single<Doc>(
    tx,
    sql`with d as (select ${start} as at)
 insert into catalog_grant(mall_id,store_id,plan_id,plan_name,features,trial,starts_at,ends_at,previous_id)
 select p.mall_id,${store},p.id,p.name,p.features,${trial},d.at,
 ((d.at at time zone ${m.timezone})+case when ${trial} then make_interval(days=>p.trial_days) else make_interval(months=>p.months) end) at time zone ${m.timezone},${prior?.id ?? null}
 from store_plan p cross join d where p.mall_id=${m.id} and p.id=${planId} returning id,revision::text`,
  );
  const bill = trial
    ? null
    : await invoice(
        tx,
        a,
        m,
        store,
        sold.price_minor,
        (prior ? 'تجديد ' : 'اشتراك ') + sold.name.ar,
        term.id,
      );
  return { ...term, invoiceId: bill?.id ?? null };
}

type Settlement = z.infer<typeof pay> | z.infer<typeof reverse> | z.infer<typeof voidDoc>;
async function settle(tx: Tx, a: Actor, m: Mall, rev: string, data: Settlement) {
  const original =
    'paymentId' in data
      ? await single<{
          invoice_id: string;
          id: string;
          amount_minor: number;
          method: string;
          reference: string | null;
        }>(
          tx,
          sql`select invoice_id,id,amount_minor,method,reference from billing_posting where mall_id=${m.id} and id=${data.paymentId} and reverses is null`,
        )
      : null;
  const invoiceId = 'invoiceId' in data ? data.invoiceId : 'id' in data ? data.id : original!.invoice_id;
  const doc = await single<Doc & { amount_minor: number; currency: string; void_at: unknown }>(
    tx,
    sql`select id,amount_minor,currency,revision::text,void_at from billing_invoice where mall_id=${m.id} and id=${invoiceId}
 and (store_id is null)=${a.role === 'super'} for update`,
  );
  requireAccess(!doc.void_at && doc.revision === rev, 409);
  const { paid } = await single<{ paid: number }>(
    tx,
    sql`select coalesce(sum(amount_minor),0)::int as paid from billing_posting where mall_id=${m.id} and invoice_id=${doc.id}`,
  );
  if ('id' in data) {
    requireAccess(!paid, 409);
    return single<Doc>(
      tx,
      sql`update billing_invoice set void_at=now(),void_by=${a.id},void_reason=${data.reason},revision=revision+1 where mall_id=${m.id} and id=${doc.id} returning id,revision::text`,
    );
  }
  if ('invoiceId' in data) {
    requireAccess(data.currency === doc.currency, 422);
    requireAccess(data.amountMinor <= doc.amount_minor - paid, 409);
  }
  const posting = await single<{
    paymentId: string;
    receiptId: string;
    number: string;
  }>(
    tx,
    sql`insert into billing_posting(mall_id,invoice_id,amount_minor,method,reference,reverses,reason,actor,actor_name)
 values(${m.id},${doc.id},${'amountMinor' in data ? data.amountMinor : -original!.amount_minor},${'method' in data ? data.method : original!.method},
 ${'method' in data ? (data.ref ?? null) : original!.reference},${original?.id ?? null},${'reason' in data ? data.reason : null},${a.id},${a.name})
 returning id as "paymentId",receipt_id as "receiptId",number::text`,
  );
  return { ...posting, invoiceId: doc.id, revision: String(Number(rev) + 1) };
}

async function execute(tx: Tx, a: Actor, m: Mall, op: Op, input: unknown, rev: string | null) {
  switch (op) {
    case 'platform/contract': {
      const b = commands[op].parse(input);
      return single<Doc>(
        tx,
        sql`update mall set annual_minor=${b.annualMinor},trial_enabled=${b.trialEnabled},billing_revision=billing_revision+1 where id=${m.id} and billing_revision=${rev} returning id,billing_revision::text as revision`,
        409,
      );
    }
    case 'platform/renew': {
      requireAccess(m.annualMinor && m.revision === rev, 409);
      const term = await single<Doc>(
        tx,
        sql`update mall set saas_end=((greatest(saas_end,now()) at time zone timezone)+interval '1 year') at time zone timezone,
 billing_revision=billing_revision+1 where id=${m.id} returning id,billing_revision::text as revision`,
      );
      const bill = await invoice(tx, a, m, null, m.annualMinor, 'ICON AI · ' + m.name + ' · 12 months');
      return { ...term, invoiceId: bill.id };
    }
    case 'admin/plan': {
      const b = plan.parse(input);
      requireAccess(!!b.id === !!rev, 422);
      const title = JSON.stringify(b.name),
        list = JSON.stringify(b.features);
      return single<Doc>(
        tx,
        b.id
          ? sql`update store_plan set name=${title}::jsonb,price_minor=${b.priceMinor},features=array(select jsonb_array_elements_text(${list}::jsonb)),
 months=${b.months},trial_days=${b.trialDays},remind_days=${b.remindDays},active=${b.active},revision=revision+1 where mall_id=${m.id} and id=${b.id} and revision=${rev} returning id,revision::text`
          : sql`insert into store_plan(mall_id,name,price_minor,months,features,trial_days,remind_days,active) values(${m.id},${title}::jsonb,${b.priceMinor},${b.months},array(select jsonb_array_elements_text(${list}::jsonb)),${b.trialDays},${b.remindDays},${b.active}) returning id,revision::text`,
        409,
      );
    }
    case 'admin/subscribe': {
      const b = commands[op].parse(input);
      await storeLock(tx, m, b.storeId);
      return activate(tx, a, m, b.storeId, b.planId, b.planRevision, b.trial);
    }
    case 'admin/sub': {
      const b = sub.parse(input);
      const target = await single<{ store_id: string }>(
        tx,
        sql`select store_id from catalog_grant where mall_id=${m.id} and id=${b.id}`,
      );
      // The subscription of a store that was switched off can still be stopped.
      await storeLock(tx, m, target.store_id, b.act === 'cancel' || b.act === 'suspend');
      const current = await single<Term>(
        tx,
        sql`select store_id,id,plan_id,state,revision::text,ends_at<=now() as expired from catalog_grant
 where mall_id=${m.id} and id=${b.id} for update`,
      );
      requireAccess(current.revision === rev && current.state !== 'cancelled', 409);
      if (b.act === 'renew') {
        requireAccess(current.plan_id && current.state === 'active', 409);
        const term = await activate(
          tx,
          a,
          m,
          current.store_id,
          current.plan_id,
          b.planRevision,
          false,
          current,
        );
        await tx.execute(
          sql`update catalog_grant set revision=revision+1 where mall_id=${m.id} and id=${b.id}`,
        );
        return term;
      }
      requireAccess(!current.expired, 409);
      let change: SQL;
      // A queued renewal follows its term. Otherwise a suspended or cancelled store returns by itself on that date.
      let queued: SQL | undefined;
      if (b.act === 'extend') {
        requireAccess(current.state === 'active', 409);
        change = sql`ends_at=((ends_at at time zone ${m.timezone})+make_interval(days=>${b.days})) at time zone ${m.timezone}`;
      } else if (b.act === 'resume') {
        requireAccess(current.state === 'suspended', 409);
        change = sql`state='active',reason=null`;
        queued = sql`state='suspended' and reason=(select reason from catalog_grant where mall_id=${m.id} and id=${b.id})`;
      } else {
        requireAccess(b.act === 'cancel' || current.state === 'active', 409);
        change = sql`state=${b.act === 'suspend' ? 'suspended' : 'cancelled'},reason=${b.reason}`;
        queued = b.act === 'suspend' ? sql`state='active'` : sql`state<>'cancelled'`;
      }
      if (queued)
        await tx.execute(sql`update catalog_grant set ${change},revision=revision+1 where mall_id=${m.id} and store_id=${current.store_id}
 and ${queued} and starts_at>=(select ends_at from catalog_grant where mall_id=${m.id} and id=${b.id})`);
      return single<Doc>(
        tx,
        sql`update catalog_grant set ${change},revision=revision+1 where mall_id=${m.id} and id=${b.id} returning id,revision::text`,
      );
    }
    case 'admin/invoice': {
      const b = commands[op].parse(input);
      requireAccess(b.currency === m.currency, 422);
      await storeLock(tx, m, b.storeId);
      return invoice(tx, a, m, b.storeId, b.amountMinor, b.description, undefined, b.due);
    }
    case 'platform/pay':
    case 'platform/reverse':
    case 'platform/voidInvoice':
      return settle(tx, a, m, rev!, commands[op].parse(input).data);
    default:
      return settle(tx, a, m, rev!, commands[op].parse(input));
  }
}
export async function billingCommand(
  tx: Tx,
  a: Actor,
  key: string,
  rev: string | null,
  op: Op,
  input: unknown,
) {
  const platform = op.startsWith('platform/');
  const permission = platform
    ? 'platform'
    : ['admin/plan', 'admin/subscribe', 'admin/sub'].includes(op)
      ? 'subs'
      : 'finance';
  requireAccess(!a.preview && !a.readOnly && a.permissions.includes(permission));
  const data = commands[op].parse(input);
  if (op !== 'admin/plan') requireAccess(!!rev === !['admin/subscribe', 'admin/invoice'].includes(op), 422);
  const mall = await mallInfo(tx, a, 'mallId' in data ? data.mallId : undefined, platform);
  requireAccess(platform || mall.active);
  try {
    return await once(tx, a, key, 'billing', [op, rev, data], async () => {
      const result = await execute(tx, a, mall, op, data, rev);
      const target = 'paymentId' in result ? result.paymentId : result.id;
      const action = op === 'admin/sub' && 'act' in data ? op + '.' + data.act : op;
      await audit(tx, a.id, mall.id, 'billing.' + action, target, {
        rev,
        result,
        ...('reason' in data ? { reason: data.reason } : {}),
        ...('days' in data ? { days: data.days } : {}),
      });
      return result;
    });
  } catch (e) {
    const code = (e as { cause?: { code?: string } })?.cause?.code;
    if (code === '23505' || code === '23P01' || code === '23514') throw new Fault(409);
    throw e;
  }
}
