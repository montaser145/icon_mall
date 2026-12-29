import { DAY, dayKey, isPro, lifecycle } from '../domain/rules';
import { campaignLive, campaignState, impactOf, shownTimes, sponsorSlotOn, visibleOffers } from '../domain/selectors';
import type { Campaign, CampaignState, DB, Offer } from '../domain/types';
import { admin, shop } from '../data/services';
import { useApp } from '../data/store';
import { d, date, n, num, t, when } from '../i18n';
import { Grid, Stat } from '../ui/reporting';
import { act, ask, Badge, Btn, Empty, fromLocal, opts, Page, toLocal, ui, useMall, type Field, type V } from '../ui/kit';
import { OfferTile } from './visitorCards';

/* ---------- ماذا يحدث لو توقف الاشتراك ---------- */
export function Impact({ storeId }: { storeId: string }) {
  const { db, now } = useApp(), x = impactOf(db, storeId, now), row = (l: string, v: string, bad: boolean) => <div key={l}><span className="grow">{l}</span><Badge tone={bad ? 'bad' : 'good'}>{v}</Badge></div>;
  const list = (l: { id: string }[], nm: (i: string) => string) => (l.length ? `: ${l.slice(0, 3).map((o) => nm(o.id)).join(t('، ', ', '))}${l.length > 3 ? '…' : ''}` : '');
  return <div className="lines" role="group" aria-label={t('أثر توقف الاشتراك', 'Impact of losing the subscription')}>
    {row(t(`عروض ظاهرة الآن ${x.offers.length}`, `Live offers ${x.offers.length}`) + list(x.offers, (i) => n(x.offers.find((o) => o.id === i)?.title)), t('تختفي', 'Hidden'), true)}
    {row(t(`منتجات ظاهرة ${x.products.length}`, `Visible products ${x.products.length}`), t('تختفي', 'Hidden'), true)}
    {row(t('اقتراح المساعد', 'Assistant recommendations'), x.ai ? t('يتوقف', 'Stops') : t('متوقف أصلًا', 'Already off'), true)}
    {x.campaigns.length > 0 && row(t(`حملات ممولة ${x.campaigns.length}`, `Sponsored campaigns ${x.campaigns.length}`), t('تتوقف', 'Stops'), true)}
    {row(t(`كوبونات مع الزبائن ${x.coupons}`, `Coupons held by customers ${x.coupons}`), t('تبقى صالحة', 'Stay valid'), false)}
    {row(t('الاسم والموقع في الدليل', 'Name and location in the directory'), t('يبقى', 'Stays'), false)}
    {row(t('كل البيانات المحفوظة', 'All saved data'), t('تبقى', 'Stays'), false)}</div>;
}

/* ---------- الحملات الممولة ---------- */
const ST: Record<CampaignState, [string, string, '' | 'good' | 'warn' | 'bad' | 'dark']> = { pending: ['بانتظار الموافقة', 'Pending approval', 'warn'], rejected: ['مرفوضة', 'Rejected', 'bad'], scheduled: ['مجدولة', 'Scheduled', 'dark'], active: ['سارية', 'Active', 'good'], paused: ['موقوفة', 'Paused', ''], expired: ['انتهت', 'Expired', ''] };
const stName = (s: CampaignState) => t(ST[s][0], ST[s][1]);
const can = (db: DB, now: number) => (o: Offer) => ['active', 'scheduled'].includes(lifecycle(o, now)) && isPro(db, o.storeId, now);
const spec = (offers: Offer[], now: number, name: (o: Offer) => string, c?: Campaign): { fields: Field[]; initial: V } => ({ initial: { offerId: c?.offerId ?? '', start: toLocal(c?.start ?? now), end: toLocal(c?.end ?? now + 7 * DAY), note: c?.note ?? '' }, fields: [{ k: 'offerId', label: t('أي عرض؟', 'Which offer?'), type: 'select', req: true, options: opts(offers, name) }, { k: 'start', label: t('تبدأ', 'Starts'), type: 'datetime', req: true, half: true }, { k: 'end', label: t('تنتهي', 'Ends'), type: 'datetime', req: true, half: true }, { k: 'note', label: t('ملاحظة', 'Note'), type: 'area' }] });
const val = (v: V) => ({ offerId: String(v.offerId), start: fromLocal(v.start), end: fromLocal(v.end), note: String(v.note ?? '') });
/** لماذا لا تظهر حملة سارية */
function Why({ c }: { c: Campaign }) {
  const { db, now } = useApp(), st = campaignState(c, now);
  if (c.reason) return <span className="mute">{d(c.reason)}</span>;
  if (st !== 'active' || campaignLive(db, c, now)) return null;
  return <span className="mute">{!sponsorSlotOn(db, c.mallId) ? t('لا تظهر: خانة "ممول" متوقفة', 'Not showing: the sponsored slot is off') : !isPro(db, c.storeId, now) ? t('لا تظهر: اشتراك المحل متوقف', 'Not showing: the store subscription is inactive') : t('لا تظهر: العرض غير متاح الآن', 'Not showing: the offer is not available now')}</span>;
}
const cols = (db: DB, now: number, store: boolean) => [
  { k: 'o', label: t('العرض', 'Offer'), val: (c: Campaign) => n(db.offers.find((o) => o.id === c.offerId)?.title) },
  ...(store ? [{ k: 'm', label: t('المحل', 'Store'), val: (c: Campaign) => n(db.stores.find((s) => s.id === c.storeId)?.name) }] : []),
  { k: 's', label: t('الحالة', 'Status'), val: (c: Campaign) => stName(campaignState(c, now)), cell: (c: Campaign) => { const s = campaignState(c, now); return <span><Badge tone={ST[s][2]}>{stName(s)}</Badge><br /><Why c={c} /></span>; } },
  { k: 'd', label: t('الفترة', 'Period'), val: (c: Campaign) => c.start, cell: (c: Campaign) => <span>{t(`${date(c.start)} إلى ${date(c.end)}`, `${date(c.start)} to ${date(c.end)}`)}</span> },
  { k: 'n', label: t('ظهرت', 'Shown'), val: (c: Campaign) => shownTimes(db, c.id), cell: (c: Campaign) => <span className="n">{num(shownTimes(db, c.id))}</span> },
];
const filter = (now: number) => ({ k: 's', label: t('الحالة', 'Status'), options: (Object.keys(ST) as CampaignState[]).map((x) => [x, stName(x)] as [string, string]), test: (c: Campaign, v: string) => campaignState(c, now) === v });

export function ShopCampaigns() {
  const { db, me, now } = useApp(), mall = useMall(), sid = me!.storeId!, rows = db.campaigns.filter((c) => c.storeId === sid), offers = db.offers.filter((o) => o.storeId === sid).filter(can(db, now)), why = !mall.flags.sponsored ? t('المنصة لم تفتح الإعلانات الممولة لهذا المول', 'The platform has not enabled sponsored placement for this mall') : !isPro(db, sid, now) ? t('الحملات للمشتركين. جدّد اشتراكك أولًا.', 'Campaigns need an active subscription.') : !offers.length ? t('لازم عرض وافقت عليه الإدارة أولًا', 'You need an approved offer first') : '';
  const ask_ = () => { const x = spec(offers, now, (o) => n(o.title)); ui.form({ title: t('اطلب ظهورًا ممولًا', 'Request sponsored placement'), ...x, note: t('يظهر عرضك أولًا مع كلمة "ممول"، فقط لمن يسأل عن شيء يناسبه. إذا تساوى أكثر من محل، يظهرون بالدور.', 'Your offer appears first, labelled Sponsored, only for matching questions. Stores take turns when several qualify.'), aside: (v) => { const o = offers.find((y) => y.id === v.offerId); return o ? <div className="tint"><p className="mute" style={{ marginBottom: 8 }}>{t('هيك يظهر للزائر', 'Visitors will see')}</p><div style={{ width: 178 }}><OfferTile o={o} db={db} spon /></div></div> : null; }, submit: t('أرسل الطلب للإدارة', 'Send request'), done: t('وصل طلبك للإدارة', 'Request sent'), run: (v) => { const y = val(v); shop.campaign(y.offerId, y.start, y.end, y.note); } }); };
  return <Page title={t('بدك تظهر أول؟', 'Sponsored placement')} sub={t('الظهور الممول مكتوب عليه دائمًا "ممول"، ولا يغيّر السعر ولا شروط العرض.', 'Sponsored results are always labelled and never change the price or terms.')} actions={<Btn kind="main" disabled={!!why} why={why} onClick={ask_}>{t('اطلب حملة', 'Request a campaign')}</Btn>}><Grid rows={rows} empty={<Empty title={t('لا حملات بعد', 'No campaigns yet')} body={why || t('اختر عرضًا وفترة، والإدارة توافق.', 'Pick an offer and dates, then management approves.')} />} filters={[filter(now)]} cols={cols(db, now, false)} actions={(c) => ['pending', 'rejected'].includes(campaignState(c, now)) && <Btn sm onClick={() => ask({ title: t('تسحب الطلب؟', 'Withdraw this request?'), yes: t('اسحبه', 'Withdraw') }, () => shop.dropCampaign(c.id), t('سُحب الطلب', 'Withdrawn'))}>{t('اسحبه', 'Withdraw')}</Btn>} /></Page>;
}
export function AdminCampaigns() {
  const { db, now } = useApp(), mall = useMall(), rows = db.campaigns.filter((c) => c.mallId === mall.id), on = sponsorSlotOn(db, mall.id), offers = db.offers.filter((o) => o.mallId === mall.id).filter(can(db, now)), nm = (o: Offer) => `${n(o.title)}${t('، ', ', ')}${n(db.stores.find((s) => s.id === o.storeId)?.name)}`, live = rows.filter((c) => campaignLive(db, c, now)), day = dayKey(now), off = !mall.flags.sponsored ? t('المنصة لم تفتح الإعلانات الممولة لهذا المول', 'The platform has not enabled sponsored placement for this mall') : '';
  const slot: Field = { k: 'slot', label: t('شغّل خانة "ممول" الآن', 'Turn the sponsored slot on now'), type: 'check', hint: t('بدونها تبقى الحملة معتمدة ولا تظهر', 'Otherwise the campaign is approved but not shown') };
  const form = (c?: Campaign) => { const x = spec(c ? [...offers, ...db.offers.filter((o) => o.id === c.offerId && !offers.includes(o))] : offers, now, nm, c); ui.form({ id: c?.id, title: c ? t('عدّل الحملة', 'Edit campaign') : t('حملة جديدة', 'New campaign'), ...x, initial: { ...x.initial, slot: true }, fields: [...x.fields, ...(on ? [] : [slot])], run: (v) => { admin.campaign(c?.id ?? null, val(v), !on && !!v.slot); } }); };
  const approve = (c: Campaign) => { const o = db.offers.find((x) => x.id === c.offerId)!; ui.form({ id: c.id, title: t('توافق على الحملة؟', 'Approve this campaign?'), initial: { slot: true }, fields: on ? [] : [slot], note: <div className="row" style={{ alignItems: 'start' }}><div style={{ width: 178 }}><OfferTile o={o} db={db} spon /></div><dl className="kv" style={{ flex: 1 }}><dt>{t('المحل', 'Store')}</dt><dd>{n(db.stores.find((s) => s.id === c.storeId)?.name)}</dd><dt>{t('من', 'From')}</dt><dd>{when(c.start)}</dd><dt>{t('إلى', 'To')}</dt><dd>{when(c.end)}</dd>{c.note && <><dt>{t('ملاحظة', 'Note')}</dt><dd>{d(c.note)}</dd></>}</dl></div>, submit: t('وافق', 'Approve'), done: t('الحملة معتمدة', 'Campaign approved'), run: (v) => admin.campaignReview(c.id, true, '', !on && !!v.slot) }); };
  return <Page title={t('مين يظهر أول؟', 'Sponsored campaigns')} sub={t('خانة واحدة في كل جواب، مكتوب عليها "ممول"، وبالدور بين المؤهلين.', 'One slot per answer, always labelled, rotating fairly among eligible stores.')} actions={<Btn kind="main" disabled={!!off || !offers.length} why={off || t('لا يوجد عرض معتمد لمحل مشترك', 'No approved offer from a subscribed store')} onClick={() => form()}>{t('أضف حملة', 'Add campaign')}</Btn>}>
    <div className="stats"><Stat v={on ? t('شغّالة', 'On') : t('متوقفة', 'Off')} label={t('خانة "ممول"', 'Sponsored slot')} small={off || undefined} to="admin-ai" /><Stat v={live.length} label={t('حملات تظهر الآن', 'showing now')} /><Stat hot={rows.some((c) => c.mod === 'pending')} v={rows.filter((c) => c.mod === 'pending').length} label={t('طلبات بانتظارك', 'awaiting you')} /></div>
    {live.length > 1 && <section><h2 style={{ marginBottom: 10 }}>{t('توزيع الدور اليوم', 'Rotation today')}</h2><div className="lines">{live.map((c) => <div key={c.id}><span className="grow">{n(db.offers.find((o) => o.id === c.offerId)?.title)}</span><b className="n">{shownTimes(db, c.id, day)}</b></div>)}</div></section>}
    <Grid rows={rows} file="campaigns" sort={['d', -1]} empty={<Empty title={t('لا حملات بعد', 'No campaigns yet')} body={t('التجار يطلبون من لوحتهم، أو أضف أنت واحدة.', 'Merchants request them, or add one yourself.')} />} filters={[filter(now)]} cols={cols(db, now, true)} actions={(c) => { const s = campaignState(c, now); return <>{s === 'pending' && <><Btn sm kind="main" onClick={() => approve(c)}>{t('راجع ووافق', 'Review & approve')}</Btn><Btn sm onClick={() => ask({ title: t('ترفض الحملة؟', 'Reject campaign?'), reason: t('السبب، يصل للتاجر', 'Reason, sent to the merchant'), yes: t('ارفض', 'Reject') }, (r) => admin.campaignReview(c.id, false, r), t('رُفضت الحملة', 'Rejected'))}>{t('ارفض', 'Reject')}</Btn></>}{['active', 'scheduled', 'paused'].includes(s) && <><Btn sm onClick={() => act(() => admin.campaignPause(c.id, s !== 'paused'), s === 'paused' ? t('عادت الحملة', 'Resumed') : t('توقفت الحملة', 'Paused'))}>{s === 'paused' ? t('شغّلها', 'Resume') : t('أوقفها', 'Pause')}</Btn><Btn sm onClick={() => form(c)}>{t('عدّل الموعد', 'Reschedule')}</Btn></>}</>; }} />
    <p className="mute">{t(`عروض الزوار الآن: ${visibleOffers(db, mall.id, now).length}. الممول يظهر فقط إذا ناسب السؤال.`, `Visitor-visible offers now: ${visibleOffers(db, mall.id, now).length}. Sponsored results only appear when they match the question.`)}</p></Page>;
}
