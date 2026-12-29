import './openHours';
import { beforeEach, expect, it } from 'vitest';
import { visitor, visitorOf, system } from '../src/data/services';
import { getDB, resetDB, setSession } from '../src/data/store';

const chat = () => getDB().convs.find(c=>c.id===visitorOf().convId)!;
const ask = (q:string) => {
  visitor.push(q);
  visitor.reply(q);
  return chat().msgs.at(-1)!;
};
beforeEach(()=>{
  resetDB();
  setSession({visitorId:'journey',mallId:'m1',lang:'ar',userId:null,ro:null});
});
it('keeps the task over direct lookups and ambiguous replies',()=>{
  ask('بدي بيتزا لحد 80 شيكل');
  expect(ask('وين فرن الحارة؟').source).toBe('directory');
  ask('؟؟؟');
  expect(ask('ميزانيتي ٥٠').minimum).toBe(69);
});
it('refines an amount in dialect and can remove one filter at a time',()=>{
  ask('عروض بيتزا بحدود ٨٠');
  expect(ask('خليها ٥٠').minimum).toBe(69);
  ask('الطابق الخامس');
  expect(ask('كل الطوابق').minimum).toBe(69);
  ask('مش بس عروض');
  expect(chat().ctx).toMatchObject({budget:50,offersOnly:false});
  expect(ask('ورجيني الأرخص').minimum).toBe(69);
});
it('replaces negated terms while keeping explicitly shared limits',()=>{
  ask('بيتزا لحد 70 شيكل');
  expect(ask('مش بيتزا، بدي برجر بنفس الميزانية').cards.map(c=>c.id).sort()).toEqual(['o2','p6']);
});
it('interprets strict bounds, ranges and fractional ILS',()=>{
  expect(ask('بيتزا بأقل من ٦٩ شيكل').cards).toHaveLength(0);
  expect(ask('بيتزا لحد ٦٩ شيكل').cards).toHaveLength(1);
  expect(ask('برجر بين ٤٠ و ٧٠ شيكل').cards.map(c=>c.id)).toEqual(['o2']);
  ask('خليها ٥٠٫٥ شيكل');
  expect(chat().ctx?.budget).toBe(50.5);
});
it('checks group prices and known servings',()=>{
  expect(ask('أكل لشخصين بأقل من 50 شيكل').cards).toHaveLength(0);
  expect(ask('خليها ٨٠').cards.map(c=>c.id).sort()).toEqual(['o1','o2','p8']);
});
it('resolves ordinals against original positions, scopes memory, revalidates availability',()=>{
  const items=ask('عروض اليوم').cards;
  expect(items).toHaveLength(3);
  expect(ask('الثاني').cards).toEqual([items[1]]);
  expect(ask('قارن الأول والثالث').cards).toEqual([items[0],items[2]]);
  visitor.forgetContext();
  expect(ask('الثاني').cards).toEqual([]);
  ask('عروض بيتزا');
  system.shift(5);
  expect(ask('خذني للأول').cards).toEqual([]);
});
it('understands a second step in English and keeps the active person count',()=>{
  setSession({lang:'en'});
  ask('Food for two under 80 ILS');
  expect(ask('make it 50').minimum).toBe(62);
  expect(chat().ctx?.people).toBe(2);
  expect(ask('make it 75').cards.length).toBe(3);
  expect(ask('take me to the second').source).toBe('choice-route');
});
it('does not save an old result when a side lookup is in focus',()=>{
  ask('عروض بيتزا');
  ask('وين فرن الحارة؟');
  ask('احفظ هذا بالمفضلة');
  expect(visitorOf().favOffers).toEqual([]);
  expect(ask('نفس الاشي بس أرخص').cards.map(c=>c.id)).toEqual(['o1']);
});
it('never applies saved preferences to another mall or another visitor',()=>{
  ask('عروض بيتزا لحد ٨٠');
  visitor.saveRequest(chat().ctx!);
  expect(visitorOf().savedRequest?.results).toBeUndefined();
  setSession({mallId:'m2'});
  expect(visitorOf().savedRequest).toBeUndefined();
  setSession({mallId:'m1',visitorId:'different'});
  expect(visitorOf().savedRequest).toBeUndefined();
  expect(ask('الثاني').cards).toEqual([]);
});
