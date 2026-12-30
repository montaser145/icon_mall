import { Icon } from './art';

const paths: Record<string, string> = {
  switch: 'M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4', account:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-5 3-7 8-7s8 2 8 7',
  sound: 'M3 9h4l5-5v16l-5-5H3zM15 8q4 4 0 8M18 5q7 7 0 14',
  hand: 'M8 12V5a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v7q0 7-7 7h-1q-4 0-6-4L3 12q0-3 3-1l2 2',
  haptic: 'M8 3h8v18H8zM5 7v10M2 9v6M19 7v10M22 9v6',
  paste: 'M8 5H5v16h14V5h-3M8 3h8v4H8zM9 11h6M9 15h5',
  home: 'M3 3h7v7H3zM14 3h7v5h-7zM3 14h7v7H3zM14 12h7v9h-7z',
  redeem: 'M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5M3 12h18M8 8v8M12 6v12M16 8v8',
  catalog: 'M3 4h18v16H3zM7 9h10M7 14h6',
  products: 'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
  reports: 'M3 20h18M5 16v-4M12 16V4M19 16V8',
  staff: 'M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 8a7 6 0 0 1 14 0M16 5a3 3 0 0 1 0 6m2 4q4 1 4 5',
  store: 'M4 11v10h16V11M2 8l3-5h14l3 5c0 5-7 5-7 0 0 5-6 5-6 0 0 5-7 5-7 0zM9 21v-6h6v6',
  billing: 'M3 5h18v14H3zM3 10h18M6 15h4',
  moderation: 'M7 4H4v17h16V4h-3M8 2h8v5H8zM8 14l3 3 5-6',
  manage: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 4h4v6H7zM13 14h4v6h-4z',
  campaigns: 'M3 9h4l13-5v16l-13-5H3zM8 15l2 6H6l-2-6M7 9v6',
  ai: 'M11 3c0 6-3 9-9 9 6 0 9 3 9 9 0-6 3-9 9-9-6 0-9-3-9-9zM19 2v5m-2.5-2.5h5',
  health: 'M2 12h5l3-9 4 18 3-9h5',
  audit: 'M3 5v5h5M3 10a9 9 0 1 1 2 8M12 7v6l3 2',
  malls: 'M2 21h20M4 21V4h10v17m0-13h6v13M8 8h2m-2 4h2m-2 4h2',
  knowledge: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  content: 'M3 4h18v16H3zM7 9h10M7 13h6M7 17h4',
  support: 'M3 14v-2a9 9 0 0 1 18 0v5q0 4-8 4M3 12h4v6H3zM17 12h4v6h-4z',
};
const aliases: Record<string, string> = {
  inbox: 'bell', offers: 'tag', coupons: 'ticket', stores: 'store', finance: 'billing', subs: 'billing',
  pilot: 'reports', users: 'staff', usage: 'reports', convs: 'chat', structure: 'map', categories: 'products', settings: 'cog',
};
export function StaffIcon({ name, size = 20 }: { name: string; size?: number }) {
  const key = aliases[name] ?? name;
  return paths[key] ? <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[key]} /></svg>
    : <Icon k={key} s={size} />;
}
