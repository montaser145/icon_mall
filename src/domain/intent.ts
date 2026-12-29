import {norm,t} from '../i18n';

export const floors: [number, string[]][] = [
  [0,['الطابق الارضي','الارضي','ground floor']],
  [1,['الطابق الاول','طابق 1','floor 1','first floor']],
  [2,['الطابق الثاني','طابق 2','floor 2','second floor']],
  [3,['الطابق الثالث','طابق 3','floor 3','third floor']],
  [4,['الطابق الرابع','طابق 4','floor 4','fourth floor']],
  [5,['الطابق الخامس','طابق 5','floor 5','fifth floor']],
];
export const floorIn=(q:string)=>floors.find(([,names])=>names.some(name=>q.includes(name)))?.[0];
export const sameGroup=(q:string)=>/نفس (?:العدد|الاشخاص)|same (?:group|party|number)/.test(q);
export const sameLimit=(q:string)=>/نفس (?:الميزانيه|المبلغ|السعر)|same budget/.test(q);

const aliases=[
  ['بيتزا','بيتسا','بيتزه','بتزا','pizza','pizzas','piza','pizzza'],
  ['برجر','برغر','بركر','همبرغر','همبرجر','burger','burgers'],
  ['قهوه','كافيه','coffee','latte','لاتيه'],
  ['عطر','عطور','perfume','fragrance'],['كنافه','kunafa','knafeh'],
  ['هديه','gift'],['سينما','cinema','movie'],['اطفال','kids','children'],
  ['حذاء','احذيه','shoe','shoes'],['كيك','cake'],['دجاج','chicken'],['فلافل','falafel']
];
export function exclusionLabel(word:string){
  const english=alternatives(word).find(alias=>/^[a-z]/.test(alias))??word;
  return t('بدون '+word.replace(/ه$/,'ة'),'Without '+english);
}
export const alternatives=(token:string)=>aliases.find(group=>group.includes(token))??[token];

// Strip only recognized negative product phrases. Unknown ingredient constraints
// stay in the query so they cannot silently become unrestricted searches.
export function preferences(text:string){
  const excluded:string[]=[];
  const q=norm(text).replace(/(^|[\s،,])(?:و?بدون|بلاش|بلا|و?مش|غير|و?ما بدي|without|exclude|no|not|skip|احذف)\s+(?:ال|the )?([\p{L}]+)/gu,
    (all,space:string,word:string)=>{
      const group=aliases.find(g=>g.includes(word));
      if(!group)return all;
      excluded.push(group[0]);
      return space;
    }).replace(/\s+/g,' ').trim();
  return {q,excluded};
}
export function storeRequest(q:string) {
  const dual=/(?:^|\s)(?:مطعمين|محلين)(?:$|[\s؟،])/.test(q);
  const count=q.match(/(\d+)\s*(?:محلات|مطاعم|متاجر|stores?|restaurants?|shops?)/);
  const distinct=dual||!!count||/(?:^|\s)(?:مطاعم|محلات|متاجر|مطعم|restaurants?|stores|shops)(?:$|[\s؟،?])/.test(q);
  return {distinct,limit:dual?2:count?Number(count[1]):undefined};
}
