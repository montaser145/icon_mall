import {useSyncExternalStore} from 'react';
import {go,visitState,writeVisit,subscribeVisit} from '../ui/nav';
import type {VisitorState} from '../domain/types';
import type {Visit} from '../domain/visit';

const key=(v:VisitorState)=>v.mallId+':'+v.id;
export const readVisit=(v:VisitorState)=>visitState('journey:'+key(v)) as Visit|undefined;
export function useJourney(v:VisitorState){
  return useSyncExternalStore(subscribeVisit,()=>readVisit(v));
}
export const saveVisit=(v:VisitorState,plan:Visit)=>writeVisit('journey:'+key(v),{
  ...plan,revision:crypto.randomUUID?.()??String(Date.now())
});
export const legacy=(v:VisitorState)=>({
  stops:visitState('agent-plan:'+key(v)) as Visit['stops']|undefined,
  trip:visitState('trip:'+key(v)) as {budget:string;choices:Visit['choices'];done:Visit['choices']}|undefined
});

let pending='';
export const startAsk = (q: string) => { if (!q.trim()) { go('v-chat'); return; } pending = q; go('v-chat'); };
export function takePending(){const q=pending;pending='';return q}
