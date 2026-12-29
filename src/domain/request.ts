import type { Card, ChatCtx, DB } from './types';
import { cardState, blockerOf } from './selectors';
import { norm } from '../i18n';

// Budget is for the whole group. Never count a single item as a group meal
// without a declared capacity, or multiply a discount that may be single-use.
export const priceText = (s:string) => norm(s).replaceAll('٫','.');
export const validPrice = (s:string) => !s || (/^\d{1,5}(?:\.\d{1,2})?$/.test(s) && Number(s)>0);
export function constraints(text:string) {
  const q = priceText(text);
  const party = q.match(/(?:ل|for )?(\d+)\s*(?:اشخاص|افراد|شخص|people|persons)/u)
    ?? q.match(/for (\d+)(?![\d.]|\s*(?:ils|nis|₪))/);
  const people = party ? Number(party[1]) : /شخصين|لاثنين|for two|two people/.test(q) ? 2 : /لشخص واحد|for one/.test(q) ? 1 : undefined;
  const range = q.match(/(?:بين |من |between |from )?(\d+(?:\.\d+)?)\s*(?:-|–|الي|و|and|to)\s*(\d+(?:\.\d+)?)/);
  const money = q.replace(/\d+\s*(?:اشخاص|افراد|شخص|people|persons)/gu,' ');
  const m = money.match(/(?:خليها|خليه|خليهم|معاي|عندي|تحت|اقل من|لحد|حدود|معي|ميزانيتي|ميزانيه|حوالي|within|around|under|below|max|less than|have|budget|make it|up to)\D{0,8}(\d+(?:\.\d+)?)/)
    ?? q.match(/(\d+(?:\.\d+)?)\s*(?:شيكل|شيقل|ils|nis|₪)/);
  const budget = range ? Number(range[2]) : Number(m?.[1] ?? 0);
  const minPrice = range ? Number(range[1]) : undefined;
  return {budget,minPrice,strict:!range && /اقل من|تحت|under|below|less than/.test(q),people,
    invalid:!!(m||range) && (!budget || budget>99999 || (minPrice??0)>budget) || people===0};
}

export function describeCard(db:DB,mallId:string,card:Card,now:number,visitorId?:string) {
  if(cardState(db,card,now,visitorId)!=='ok') return;
  const offer = card.kind==='offer' ? db.offers.find(o=>o.id===card.id && o.mallId===mallId) : undefined;
  const product = card.kind==='product' ? db.products.find(p=>p.id===card.id && p.mallId===mallId) : undefined;
  const storeId = card.kind==='store' ? card.id : offer?.storeId ?? product?.storeId;
  const store = db.stores.find(s=>s.id===storeId && s.mallId===mallId);
  const cfg = db.ai.find(a=>a.mallId===mallId);
  if(!store || !cfg || (card.kind!=='store' && blockerOf(db,store,cfg,now,visitorId))) return;
  const floor=db.floors.find(f=>f.id===store.floorId && f.mallId===mallId);
  return {store,floor,offer,product,title:offer?.title??product?.name??store.name,price:offer?.after??product?.price};
}

export function refer(q:string,ctx?:ChatCtx|null) {
  if(!ctx?.results?.length || /طابق|floor/.test(q)) return;
  const ranks = ['الاول|first','الثاني|second','الثالث|third','الرابع|fourth','الخامس|fifth'];
  const action = /قارن|مقارنه|compare/.test(q) ? 'compare' : /احفظ|مفضل|save|favou?rite/.test(q) ? 'save'
    : /كوبون|coupon/.test(q) ? 'coupon' : /يبعد|بعيد|how far/.test(q) ? 'distance'
    : /خذني|وديني|take me|directions/.test(q) ? 'route' : /خصم|discount/.test(q) ? 'discount' : 'select';
  const picks = ranks.flatMap((r,i)=>new RegExp('(?:^|\\s)(?:و|ل|لل|و لل)?(?:'+r+'|'+r.replace(/^ال/,'')+')(?:$|[ ؟?,،])').test(q)?[i]:[]);
  if(!picks.length && (action==='select' || !/هذا|هاي|عليه|اله|اليه|تبعه|احفظه|قارن|يبعد|وديني|\b(it|this|there|them|compare)\b/.test(q))) return;
  if(action==='compare'&&!picks.length) picks.push(0,1);
  if(!picks.length && ctx.focus!==undefined) picks.push(ctx.focus);
  const cards = picks.map(i=>ctx.results![i]);
  return {action,picks,cards};
}
