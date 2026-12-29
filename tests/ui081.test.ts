import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {getDB,resetDB,setSession,now} from '../src/data/store';
import {visitor,visitorOf} from '../src/data/visitorServices';
import {answer} from '../src/domain/assistant';
import {allocate,emptyVisit,parseVisit,project} from '../src/domain/visit';
import {dayKey} from '../src/domain/rules';
import {listedStores} from '../src/domain/selectors';
import {slotFor} from '../src/ui/tour/tenants';
import {maps,walk} from '../src/ui/tour/paths';
import type {ChatCtx} from '../src/domain/types';
beforeEach(()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date(2026,11,29,16));
  resetDB();setSession({visitorId:'phone',mallId:'m1',lang:'ar',userId:null,ro:null});
});
afterEach(()=>vi.useRealTimers());
const ask=(q:string,ctx?:ChatCtx|null)=>answer(getDB(),{q,ctx,lang:'ar',mallId:'m1',loc:null},now());
function trip(q:string){
  const db=getDB(),v=visitorOf();
  return project(db,v,now(),allocate(db,v,now(),{...emptyVisit,...parseVisit(q)}));
}
it('excludes pizza across languages and refinements',()=>{
  const a=ask('بدي أكل بدون بيتزا');
  for(const x of [a,ask('الأرخص',a.ctx),ask('food without pizza'),ask('شو في عروض اليوم بدون بيتزا')]){
    expect(x.cards.length).toBeGreaterThan(0);
    expect(x.cards.map(c=>c.id)).not.toContain('o1');
  }
});
it('counts different stores, including Arabic plurals and dual',()=>{
  expect(ask('بدي ٣ محلات برجر').cards).toHaveLength(1);
  expect(ask('اقترح علي ٣ مطاعم').cards).toHaveLength(3);
  expect(ask('اقترح علي مطعمين').cards).toHaveLength(2);
  expect(ask('بدي برجر').cards).toHaveLength(2);
});
it('only carries explicitly requested group and budget on topic change',()=>{
  const prev=ask('بيتزا لشخصين بميزانية ١٠٠ شيكل').ctx;
  const a=ask('بدي قهوة بنفس الميزانية ونفس العدد',prev);
  expect(a.ctx).toMatchObject({people:2,budget:100});expect(a.text).toContain('32');
  expect(ask('قهوة',prev).ctx?.people).toBeUndefined();
  expect(ask('قهوة بنفس العدد',prev).ctx?.budget).toBe(0);
});
it('keeps the requested floor even when there is no matching stop',()=>{
  expect(trip('رتبلي زيارة قهوة بالطابق الثاني').incomplete).toBe(true);
  expect(trip('plan a visit for coffee on the ground floor').total).toBe(16);
});
it('respects business hours and holidays while retaining the directory',()=>{
  const s=getDB().stores.find(x=>x.id==='s22')!;
  s.holidays.push({id:'h',date:dayKey(now()),name:'holiday'});
  expect(ask('عروض بيتزا').cards).toHaveLength(0);
  expect(ask('وين فرن الحارة').cards).toHaveLength(1);
  s.holidays=[];vi.setSystemTime(new Date(2026,11,29,9,59));
  expect(trip('بيتزا وقهوة').rows.every(r=>!r.selected)).toBe(true);
  vi.advanceTimersByTime(60000);expect(trip('بيتزا وقهوة').total).toBe(85);
});
it('keeps a held coupon but removes a spent discount only for its holder',()=>{
  const id=visitor.claim('o1');
  expect(trip('بيتزا وقهوة').total).toBe(85);
  getDB().coupons.find(c=>c.id===id)!.status='redeemed';
  expect(trip('بيتزا وقهوة').total).not.toBe(85);
  setSession({visitorId:'another'});expect(trip('بيتزا وقهوة').total).toBe(85);
});
it('plans a burger and coffee without replacing a burger with generic food',()=>{
  const r=trip('رتبلي زيارة برجر وقهوة');
  expect(r.rows.map(x=>x.selected?.store)).toEqual(['s01','s05']);
  expect(trip('Plan a visit for burgers and coffee').total).toBe(50);
});
it('provides 19 separate, routable demo units without relabelling brand landmarks',()=>{
  const list=listedStores(getDB(),'m1');
  expect(list).toHaveLength(19);
  const keys=new Set<string>();
  for(const x of list){
    const slot=slotFor(x)!;expect(slot).toBeDefined();
    keys.add(slot.level+':'+slot.unit);
    expect(maps[slot.level].units[slot.unit].key).toBe('@'+x.id);
    expect(walk(slot.level,'lift','@'+x.id).length).toBeGreaterThan(0);
  }
  expect(keys.size).toBe(19);
});
it('uses only confirmed stock or a held coupon even when the last coupon is claimed',()=>{
  const o=getDB().offers.find(o=>o.id==='o1')!;
  o.qty=getDB().coupons.filter(c=>c.offerId===o.id&&c.status!=='cancelled').length+1;
  visitor.claim('o1');
  expect(trip('بيتزا').total).toBe(69);
  setSession({visitorId:'another'});
  expect(trip('بيتزا').total).toBe(100);
});
it('distinguishes group memory from a new conversation and a different mall',()=>{
  const askAgain='قهوة بنفس العدد';
  expect(ask(askAgain).cards).toHaveLength(0);
  visitor.saveJourney(visitorOf().id,{...emptyVisit,stops:['coffee'],choices:{coffee:'p10'}},['s05']);
  expect(visitorOf().journey?.stops).toEqual(['coffee']);
  setSession({mallId:'m2'});expect(visitorOf().journey).toBeUndefined();
  setSession({mallId:'m1',visitorId:'other'});expect(visitorOf().journey).toBeUndefined();
  setSession({visitorId:'phone'});visitor.wipe();
  setSession({visitorId:'phone'});expect(visitorOf().journey).toBeUndefined();
});
it('supports an explicit addition without silently replacing an existing stop',async()=>{
  const {proposeEdit}=await import('../src/domain/visit');
  const original={...emptyVisit,...parseVisit('بيتزا وقهوة')};
  expect(proposeEdit('ضيف محطه عطر',original)).toEqual(['pizza','coffee','perfume']);
  expect(proposeEdit('ضيف محطه قهوه',original)).toEqual([]);
  expect(original.stops).toEqual(['pizza','coffee']);
});
it('preserves exclusions in the visit and while restoring a saved search',async()=>{
  const {queryFor}=await import('../src/portals/requestSummary');
  const a=ask('عروض اليوم بدون بيتزا');
  expect(ask(queryFor(a.ctx!)).cards.map(x=>x.id)).not.toContain('o1');
  const b=trip('رتبلي زيارة غداء بدون بيتزا');
  expect(b.rows[0].options.map(x=>x.id)).not.toContain('o1');
});
