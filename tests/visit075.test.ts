import './openHours';
import {beforeEach, expect, it} from 'vitest';
import {visitorOf} from '../src/data/visitorServices';
import {getDB, now, resetDB, setSession} from '../src/data/store';
import {allocate,emptyVisit,groupFloors,parseVisit,project,proposeEdit,visitReply,type Visit} from '../src/domain/visit';
import {norm} from '../src/i18n';

beforeEach(()=>{
  resetDB();
  setSession({visitorId:'visit075',mallId:'m1',lang:'ar',userId:null,ro:null});
});
const sample=():Visit=>allocate(getDB(),visitorOf(),now(),{...emptyVisit,stops:['food','coffee','gift'],budget:'150'});
const summary=(v:Visit)=>project(getDB(),visitorOf(),now(),v);
it('distinguishes next from out of range and unsupported ordinals',()=>{
  const v=sample(),ask=(q:string)=>visitReply(q,v,()=>summary(v))?.source;
  for(const q of ['خذني للمحطة الرابعة','وديني للمحطة ٠','take me to stop 11','take me to the eighth stop','خذني للمحطة ١٢'])expect(ask(q)).toBe('visit-summary');
  for(const q of ['خذني للمحطة الثانية','وديني للمحطة رقم ٢','take me to the second stop'])expect(ask(q)).toBe('visit-route:coffee');
  expect(ask('وديني للمحطة الجاي')).toBe('visit-route:food');
  expect(ask('رتبلي ٣ محطات قهوة وهدية وأكل')).toBeUndefined();
});
it('retains product-level stops, ignores exclusions, and limits distinct stations',()=>{
  expect(parseVisit('مطعم بيتزا وقهوة بدون هدية').stops).toEqual(['pizza','coffee']);
  expect(parseVisit('Plan my visit for a gift without coffee').stops).toEqual(['gift']);
  expect(parseVisit('بدي عطر وهدية وكنافة وقهوة')).toMatchObject({more:true,stops:['perfume','gift','dessert']});
});
it('asks for confirmation, does not replace completed stops or fabricate cinema ticket prices',()=>{
  const v=sample();
  const replace=proposeEdit(norm('خلص بلاش الهدية، بدنا سينما بدلها'),v);
  expect(replace).toEqual(['food','coffee','cinema']);
  const changed=allocate(getDB(),visitorOf(),now(),{...v,stops:replace!});
  expect(summary(changed).incomplete).toBe(true);
  expect(v.stops[2]).toBe('gift');
  expect(proposeEdit('remove the fifth stop',v)).toEqual([]);
  expect(proposeEdit('replace coffee with gift',v)).toEqual([]);
  const visited={...v,done:{food:summary(v).rows[0].selected}};
  expect(proposeEdit('remove the first stop',visited)).toEqual([]);
  expect(summary(visited).paid).toBe(0);
  expect(summary({...visited,paid:{food:18}}).paid).toBe(18);
});
it('groups floors without moving finished stops or changing the saved order',()=>{
  const v=sample(),s=summary(v);
  expect(groupFloors(getDB(),visitorOf(),s)).toEqual(['coffee','food','gift']);
  const done={...v,done:{coffee:s.rows[1].selected}};
  expect(groupFloors(getDB(),visitorOf(),summary(done))).toBeUndefined();
  expect(v.stops).toEqual(['food','coffee','gift']);
});
it('invalidates pending choices on store closure, stock and price changes but keeps visited quotes',()=>{
  const v=sample(),db=getDB(),coffee=summary(v).rows[1].selected!;
  const completed={...v,done:{coffee}};
  const product=db.products.find(p=>p.id===coffee.product)!;
  product.price+=1;
  expect(summary(v).total).toBe(49);
  product.stock='out';
  expect(summary(v).incomplete).toBe(true);
  product.stock='in';
  db.stores.find(s=>s.id===coffee.store)!.closedUntil=now()+60000;
  expect(summary(v).rows[1].selected).toBeUndefined();
  expect(summary(completed).total).toBe(48);
});
