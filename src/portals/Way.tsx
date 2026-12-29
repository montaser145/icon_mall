import {useVisitRoute} from './Visit';
import { useState } from 'react';
import { defaultSpot, listedStores, visitorSpot, type Spot } from '../domain/selectors';
import type { DB, Store } from '../domain/types';
import { visitorOf } from '../data/visitorServices';
import { useApp } from '../data/store';
import { n, t } from '../i18n';
import { litOf, MallModel } from '../ui/art';
import { back, Btn, Empty, go, ui, useMall, useKept } from '../ui/kit';
import { FloorPlan, SLOTS, type Stop } from '../ui/plan';

import {Here} from './places';
interface Leg { floorId: string; path: [Stop, Stop]; text: string }
export function legsTo(db: DB, from: Spot, known: boolean, s: Store): Leg[] {
  const f = db.floors.find((x) => x.id === s.floorId), a = db.floors.find((x) => x.id === from.floorId), begin: Stop = from.unit ?? (a?.level === 0 ? 'entrance' : 'elevator'), start = known ? t(`أنت عند ${n(from.label)}`, `You are at ${n(from.label)}`) : t(`ادخل من ${n(from.label)}`, `Enter by ${n(from.label)}`), last = n(s.way) || t(`محل رقم ${s.unit}`, `Unit ${s.unit}`);
  if (from.floorId === s.floorId) return [{ floorId: s.floorId, path: [begin, s.unit], text: t(`${start}. ابقَ في نفس الطابق: ${last}`, `${start}. Stay on this floor: ${last}`) }];
  return [{ floorId: from.floorId, path: [begin, 'elevator'], text: t(`${start}. امشِ إلى المصعد`, `${start}. Walk to the elevator`) }, { floorId: s.floorId, path: ['elevator', s.unit], text: t(`انزل في ${n(f?.name)}: ${last}`, `Get off at ${n(f?.name)}: ${last}`) }];
}
export function WayPage({ id }: { id: string }) {
  const location = visitorOf().loc;
  return <RouteSteps key={JSON.stringify([id,location])} id={id} />;
}
function RouteSteps({id}:{id:string}) {
  const visit=useVisitRoute(id,'v-way-'+id);
  const [fromAgent] = useKept('fromAgent', false,'v-way-'+id);
  const { db } = useApp(), mall = useMall(), all = listedStores(db, mall.id), s = all.find((x) => x.id === id), spot = visitorSpot(db, visitorOf()), from = spot ?? defaultSpot(db, mall.id), [i, setI] = useState(0);
  if(visit?.blocked)return <div className="vw"><Btn kind="text" onClick={()=>go('v-chat')}>{t('رجوع للمساعد','Back to assistant')}</Btn>{visit.rail}</div>;
  if (!s || !from) return <div className="vw"><Empty title={t('هذا المحل غير موجود', 'Store not found')} action={<Btn onClick={() => go('v-stores')}>{t('كل المحلات', 'All stores')}</Btn>} /></div>;
  const legs = legsTo(db, from, !!spot, s), k = Math.min(i, legs.length - 1), leg = legs[k], floor = db.floors.find((f) => f.id === leg.floorId)!, lvl = (x: string) => db.floors.find((f) => f.id === x)?.level ?? 0, same = spot?.unit === s.unit && spot?.floorId === s.floorId;
  if(visit)return <section className="vw live-way">
    <div className="row between">
      <Btn kind="text" sm onClick={()=>back('v-chat')}>{t('رجوع للمساعد','Back to assistant')}</Btn><Here />
    </div>
    <div className="live-floor">
      <h1>{n(floor.name)} · {t('مخطط تجريبي','Demo map')}</h1>
      <FloorPlan label={t('مخطط ','Map of ')+n(floor.name)} ground={floor.level===0}
        stores={all.filter(x=>x.floorId===floor.id)} path={same?undefined:leg.path} active={s.id}
        onStore={x=>{if(x.id!==id)go('v-way-'+x.id)}}/>
    </div>
    <div className="live-sheet">
      {visit.rail}
      <div className="live-steps">
        <p role="status">{same?t('أنت عند الوجهة','You are here'):leg.text}</p>
        {s.unit>7&&leg.floorId===s.floorId&&<small>{t('المحل خارج المخطط. اتبع اللافتات.','Outside the map. Follow signs.')}</small>}
        <div className="row">
          {k>0&&<Btn sm onClick={()=>setI(k-1)}>{t('السابق','Previous')}</Btn>}
          {k<legs.length-1?<Btn sm kind="main" onClick={()=>setI(k+1)}>{t('وصلت المصعد، التالي','At the lift, next')}</Btn>:
            <Btn sm kind="main" onClick={visit.arrive}>{t('وصلت','I have arrived')}</Btn>}
        </div>
      </div>
    </div>
  </section>;
  return <div className="vw" style={{ paddingBottom: 44 }}><Btn kind="text" sm onClick={() => back(fromAgent ? 'v-chat' : `v-store-${s.id}`)}>{fromAgent ? t('رجوع للمساعد','Back to assistant') : n(s.name)}</Btn><h1 style={{ margin: '2px 0 6px' }}>{t('كيف توصل', 'Getting there')}</h1><Here />{k>0 && <Btn sm onClick={()=>setI(0)}>{t("ابدأ الطريق من جديد","Restart route")}</Btn>}
    {same ? <Empty title={t(`أنت عند ${n(s.name)}`, `You are at ${n(s.name)}`)} body={t('وصلت. اختر محلًا آخر من المخطط.', 'You have arrived. Pick another store on the plan.')} /> : <div className="panel on-wine" style={{ margin: '8px 0 16px' }}><p className="mute">{t(`الخطوة ${k + 1} من ${legs.length}`, `Step ${k + 1} of ${legs.length}`)}</p><h2 role="status" style={{ margin: '4px 0 14px' }}>{leg.text}</h2><div className="row"><Btn disabled={k === 0} why={t('هذه أول خطوة', 'This is the first step')} onClick={() => setI(k - 1)}>{t('السابق', 'Previous')}</Btn>{k < legs.length - 1 ? <Btn kind="main" onClick={() => setI(k + 1)}>{t('وصلت المصعد، التالي', 'At the elevator, next')}</Btn> : <Btn kind="main" onClick={() => { ui.toast(t('وصلت، أهلًا وسهلًا!', 'You have arrived!')); go(`v-store-${s.id}`); }}>{t('وصلت', 'I have arrived')}</Btn>}</div></div>}
    <div className="two"><div><div className="row between" style={{ marginBottom: 8 }}><h2>{n(floor.name)}</h2><span className="mute">{t('اضغط أي محل لترى طريقه', 'Tap any store for its route')}</span></div><FloorPlan label={t(`مخطط ${n(floor.name)}`, `Plan of ${n(floor.name)}`)} ground={floor.level === 0} stores={all.filter((x) => x.floorId === floor.id)} path={same ? undefined : leg.path} active={s.id} onStore={(x) => { setI(0); go(`v-way-${x.id}`); }} />{s.unit > 7 && leg.floorId === s.floorId && <p className="mute" style={{ marginTop: 8 }}>{t(`محل رقم ${s.unit} خارج المخطط المبسط. اتبع اللافتات.`, `Unit ${s.unit} is outside this simplified plan. Follow the signs.`)}</p>}<p className="mute" style={{ marginTop: 8 }}>{t('مخطط مبسّط ببيانات تجريبية.', 'Simplified plan with sample data.')}</p></div><div style={{ maxWidth: 380, justifySelf: 'center', width: '100%' }}><MallModel lit={litOf([s], lvl)} floor={floor.level} /></div></div></div>;
}
export const slotFree = (unit: number) => unit in SLOTS;
