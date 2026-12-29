import {useSyncExternalStore} from 'react';
import {visitState,writeVisit,subscribeVisit} from '../ui/nav';
import type {VisitorState} from '../domain/types';
import type {Visit} from '../domain/visit';

const key=(v:VisitorState)=>v.mallId+':'+v.id;
export const readVisit=(v:VisitorState)=>visitState('journey:'+key(v)) as Visit|undefined;
export function useJourney(v:VisitorState){
  return useSyncExternalStore(subscribeVisit,()=>readVisit(v));
}
export const saveVisit=(v:VisitorState,plan:Visit)=>writeVisit('journey:'+key(v),plan);
export const legacy=(v:VisitorState)=>({
  stops:visitState('agent-plan:'+key(v)) as Visit['stops']|undefined,
  trip:visitState('trip:'+key(v)) as {budget:string;choices:Visit['choices'];done:Visit['choices']}|undefined
});
