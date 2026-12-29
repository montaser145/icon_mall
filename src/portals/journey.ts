import {go,visitState} from '../ui/nav';
import {getDB} from '../data/store';
import type {VisitorState} from '../domain/types';
import type {Visit} from '../domain/visit';

const key=(v:VisitorState)=>v.mallId+':'+v.id;
export const readVisit=(v:VisitorState)=>getDB().visitors.find(x=>x.id===v.id)?.journey ??
  (visitState('journey:'+key(v)) as Visit|undefined);
export function useJourney(v:VisitorState){
  return v.journey??readVisit(v);
}
export const legacy=(v:VisitorState)=>({
  stops:visitState('agent-plan:'+key(v)) as Visit['stops']|undefined,
  trip:visitState('trip:'+key(v)) as {budget:string;choices:Visit['choices'];done:Visit['choices']}|undefined
});

let pending='';
export const startAsk = (q: string) => { if (!q.trim()) { go('v-chat'); return; } pending = q; go('v-chat'); };
export function takePending(){const q=pending;pending='';return q}
