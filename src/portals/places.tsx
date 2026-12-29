import { useState } from 'react';
import { listedStores, visitorSpot } from '../domain/selectors';
import type { Loc } from '../domain/types';
import { visitor, visitorOf } from '../data/visitorServices';
import { useApp } from '../data/store';
import { n, t } from '../i18n';
import { act, Btn, Tabs, ui, useMall } from '../ui/kit';

export const locate = (then?: () => void) => ui.show(t('وين أنت الآن؟', 'Where are you now?'), <Locator then={then} />);
function Locator({ then }: { then?: () => void }) {
  const { db } = useApp(), mall = useMall(), v = visitorOf(), [tab, setTab] = useState<'entrance' | 'floor' | 'zone' | 'store'>('entrance'), my = <T extends { mallId: string }>(l: T[]) => l.filter((x) => x.mallId === mall.id), fl = (id: string) => n(db.floors.find((f) => f.id === id)?.name);
  const pick = (loc: Loc | null) => act(() => visitor.locate(loc), loc ? t('عرفت مكانك', 'Location set') : t('مسحنا مكانك', 'Location cleared')).then(() => { ui.close(); if (loc) then?.(); });
  const rows: [string, string, string][] = tab === 'entrance' ? my(db.entrances).filter((e) => e.open).map((e) => [e.id, n(e.name), fl(e.floorId)]) : tab === 'floor' ? my(db.floors).sort((a, b) => a.level - b.level).map((f) => [f.id, n(f.name), t('عند المصعد', 'By the elevator')]) : tab === 'zone' ? my(db.zones).map((z) => [z.id, n(z.name), fl(z.floorId)]) : listedStores(db, mall.id).map((s) => [s.id, n(s.name), fl(s.floorId)]);
  return <div className="col"><p className="mute">{t('نستخدمه لترتيب الأقرب ورسم الطريق فقط. لا نطلب GPS.', 'Used only to sort what is near and draw your route. No GPS.')}</p><Tabs label={t('طريقة التحديد', 'Choose by')} value={tab} set={setTab} items={[['entrance', t('المدخل', 'Entrance')], ['floor', t('الطابق', 'Floor')], ['zone', t('المنطقة', 'Zone')], ['store', t('عند محل', 'At a store')]]} />{rows.length ? <div className="lines">{rows.map(([id, a, b]) => <button key={id} type="button" className="li" aria-pressed={v.loc?.kind === tab && v.loc.id === id} onClick={() => pick({ kind: tab, id })}><span className="grow"><h3>{a}</h3></span><span className="mute">{v.loc?.kind === tab && v.loc.id === id ? t('أنت هنا', 'You are here') : b}</span></button>)}</div> : <p className="mute">{t('لا يوجد في هذا المول.', 'None in this mall.')}</p>}{v.loc && <Btn onClick={() => pick(null)}>{t('امسح مكاني', 'Clear my location')}</Btn>}</div>;
}
export function Here() {
  const { db } = useApp(), spot = visitorSpot(db, visitorOf());
  return <button type="button" className="mute" style={{ textDecoration: 'underline', textUnderlineOffset: 5, minHeight: 44, fontSize: 15 }} onClick={() => locate()}>{spot ? t(`أنت عند ${n(spot.label)}، غيّره`, `You are at ${n(spot.label)}, change`) : t('حدد مكانك', 'Set your location')}</button>;
}
