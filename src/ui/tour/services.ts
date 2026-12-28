import { t, getLang } from '../../i18n';
import type { Destination } from './search';

export function levelNames() {
  return getLang() === 'en'
    ? ['Ground', 'First', 'Second', 'Third', 'Fourth', 'Fifth']
    : ['الأرضي', 'الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس'];
}
// These are mock waypoints, never paid listings or live positions.
export function demoServices(): Destination[] {
  const points = [
    ['lift', 'المصعد', 'Elevator', 'مصاعد اسانسير lift elevators'],
    ['stairs', 'الدرج', 'Stairs', 'السلالم درج سلم staircase'],
    ['wc', 'دورات المياه', 'Restrooms', 'حمام حمامات دورة مياه WC toilets bathroom'],
    ['parking', 'المواقف', 'Parking', 'موقف سيارات كراج car park'],
    ['gate', 'المدخل الرئيسي', 'Main entrance', 'بوابة gate'],
    ['service', 'خدمة الزبائن', 'Customer service', 'استعلامات information desk'],
  ];
  return levelNames().flatMap((_, level) =>
    points.slice(0, level ? 3 : 6).map(([key, ar, en, alias]) => ({
      level,
      place: '!' + key,
      title: t(ar, en),
      extra: [ar, en, alias].join(' '),
      facility: true,
    })),
  );
}
