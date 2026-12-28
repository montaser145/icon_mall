import { createContext, useContext } from 'react';
import { DAY, remaining, canClaim, entitled, isOpen, quotaOf } from '../domain/rules';
import { listedStores, visibleOffers } from '../domain/selectors';
import type { DB, Offer, Product, Store } from '../domain/types';
import { left, n, num, t } from '../i18n';
import { useApp } from '../data/store';
import { visitor, visitorOf } from '../data/visitorServices';
import { Art, Icon, isPhoto } from '../ui/art';
import { act, Badge, Btn, go, ui, useMall } from '../ui/kit';
import { offerTag } from '../ui/labels';

/** معاينة داخل لوحة: نفس شاشة الزائر، بلا تنقل ولا عدّ */
export const Peek = createContext(false);

export const useV = () => { const a = useApp(), mall = useMall(), v = visitorOf(); return { ...a, mall, v, get offers() { return visibleOffers(a.db, mall.id, a.now); }, get stores() { return listedStores(a.db, mall.id); }, flo: (id: string) => a.db.floors.find((f) => f.id === id), lvl: (id: string) => a.db.floors.find((f) => f.id === id)?.level ?? 0 }; };
/** آخر كوبون أُخذ الآن: تذكرته تُقصّ مرة واحدة، لا عند كل فتح */
const cut = { id: '', at: 0 };
export const justCut = (id: string) => cut.id === id && Date.now() - cut.at < 2500;
const claim = (id: string) => act(() => visitor.claim(id), t('الكوبون صار معك', 'Coupon claimed')).then((c) => { if (c) { cut.id = c; cut.at = Date.now(); go(`v-coupons-${c}`); } });
type Favourite='favOffers'|'favProducts'|'favStores';
async function toggleSaved(kind:Favourite,id:string) {
  const owner=visitorOf(),removed=owner[kind].includes(id);
  const done=await act(()=>{visitor.favorite(kind,id);return true;});
  if(done&&removed)ui.toast(t('أزلناه من المفضلة','Removed from favourites'),false,()=>{
    const current=visitorOf();
    if(current.id===owner.id&&!current[kind].includes(id))void act(()=>visitor.favorite(kind,id),t('عاد للمفضلة','Restored'));
  });
}
export const Fav = ({ kind, id, on }: { kind: 'favStores' | 'favProducts' | 'favOffers'; id: string; on: boolean }) => <button type="button" className="ib" aria-pressed={on} aria-label={on ? t('أزل من المفضلة', 'Remove from favourites') : t('أضف إلى المفضلة', 'Add to favourites')} onClick={() => toggleSaved(kind,id)}><Icon k="heart" fill={on} /></button>;

export function OfferTile({ o, db, spon, saved }: { o: Offer; db: DB; spon?: boolean; saved?: boolean }) {
  const { now } = useApp();
  const store = db.stores.find((x) => x.id === o.storeId)!, title = n(o.title);
  const card = <button type="button" className="tile" onClick={() => go(`v-offer-${o.id}`)}>
    <span className="tag">{offerTag(o)}</span>
    {spon && <span className="tag spon">{t('ممول', 'Sponsored')}</span>}
    <span className="pic" data-pic={`offer-${o.id}`}><Art k={o.image} w={isPhoto(o.image) ? '100%' : 150} /></span>
    <span className="tx">
      <h3>{title}</h3>
      <span className="mute">{n(store.name)}</span>
      <span className="price n"><bdi>{num(o.after, 2)}</bdi> <small>{t('شيكل', 'ILS')} {o.before > o.after && <s><bdi>{num(o.before, 2)}</bdi></s>}</small></span>
      <span className="stockline"><span className={o.end>now&&o.end-now<DAY?'ending-today':''}>{o.end>now&&o.end-now<DAY?t('ينتهي خلال 24 ساعة','Ends within 24h'):left(o.end,now)}</span>
        {remaining(db,o)===0 ? t('نفدت الكوبونات','No coupons left') : t(`${remaining(db,o)} كوبون`,`${remaining(db,o)} left`)}</span>
    </span>
  </button>;
  // Only the visitor's home and offer list enable quick save. Previews stay read-only.
  if (saved === undefined || spon) return card;
  return <div className="offer-card">
    {card}
    <button type="button" className="ib quick-save" aria-pressed={saved}
      aria-label={t(`حفظ ${title} في المفضلة`, `Save ${title} to favourites`)}
      onClick={() => toggleSaved('favOffers',o.id)}>
      <Icon k="heart" s={20} fill={saved} />
    </button>
  </div>;
}
export const ProductTile = ({ p, db }: { p: Product; db: DB }) => <button type="button" className="tile" onClick={() => go(`v-product-${p.id}`)}><span className="pic" data-pic={`product-${p.id}`}><Art k={p.image} w={isPhoto(p.image) ? '100%' : 150} /></span><span className="tx"><h3>{n(p.name)}</h3><span className="mute">{p.stock === 'out' ? t('خلص اليوم', 'Out of stock') : n(db.stores.find((s) => s.id === p.storeId)?.name)}</span><span className="price n">{num(p.price, 2)}<small>{t('شيكل', 'ILS')}</small></span></span></button>;
/** الصورة تُكبَّر، والمنتج له صفحة */
export const zoom = (k: string, title: string) => ui.show(title, isPhoto(k) ? <img src={k} alt={title} style={{ width: '100%' }} /> : <Art k={k} w="100%" alt={title} />);
export function StoreLine({ s }: { s: Store }) {
  const { db, now, flo } = useV(), pro = entitled(db, s.id, 'profile', now);
  return <button type="button" className="li" onClick={() => go(`v-store-${s.id}`)}><span style={{ width: 14, height: 40, background: pro ? s.color : '#A58A93', flex: 'none' }} /><span className="grow"><h3>{n(s.name)}</h3><span className="mute">{n(flo(s.floorId)?.name)}</span></span>{pro && <Badge tone={isOpen(s, now) ? 'good' : ''}>{isOpen(s, now) ? t('مفتوح', 'Open') : t('مغلق', 'Closed')}</Badge>}</button>;
}
export const StoreTile = ({ s, db }: { s: Store; db: DB }) => <button type="button" className="tile" style={{ minHeight: 150 }} onClick={() => go(`v-store-${s.id}`)}><span className="tx"><span style={{ height: 8, width: 44, background: '#A58A93' }} /><h3 style={{ marginTop: 8 }}>{n(s.name)}</h3><span className="mute">{n(db.floors.find((f) => f.id === s.floorId)?.name)}</span></span></button>;
/** بطاقات المحادثة القديمة تُفحص من جديد في كل مرة: لا سعر ولا كوبون لما توقف */
export function ClaimBtn({ id }: { id: string }) {
  const { db, session, now } = useV(), peek = useContext(Peek), o = db.offers.find((x) => x.id === id)!, e = canClaim(db, o, session.visitorId, now), q = quotaOf(db, o, session.visitorId), last = db.coupons.find((c) => c.offerId === id && c.visitorId === session.visitorId && c.status !== 'cancelled'), why = { hidden: t('العرض لم يعد متاحًا', 'This offer is no longer available'), exhausted: t('خلصت الكوبونات لهذا العرض', 'This offer has run out of coupons'), noCoupons: t('باقة هذا المحل بلا كوبونات. ادفع السعر المخفّض في المحل.', 'This store’s plan has no coupons. Pay the offer price in store.'), limit: t(`أخذت كل حصتك من هذا العرض: ${o.perVisitor}`, `You already claimed your limit of ${o.perVisitor}`) };
  return <div className="col" style={{ gap: 10 }}><div className="row">{last && <Btn kind={e ? 'main' : ''} onClick={() => go(`v-coupons-${last.id}`)}>{t('افتح كوبونك', 'Open your coupon')}</Btn>}{(!last || q.limit > 1) && <Btn kind="main" disabled={!!e || peek} why={peek ? t('هذه معاينة فقط', 'Preview only') : e ? why[e] : undefined} onClick={() => claim(id)}>{q.taken ? t('خذ كوبونًا إضافيًا', 'Get another coupon') : t('خذ الكوبون', 'Get the coupon')}</Btn>}</div>{q.limit > 1 && <p className="mute" role="status">{t(`معك ${q.taken} من ${q.limit}، وتقدر تأخذ ${q.left}`, `You have ${q.taken} of ${q.limit}, ${q.left} left to claim`)}</p>}</div>;
}
