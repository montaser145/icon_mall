import type { Store } from '../../domain/types';

// Only these vacant outlines have demo tenants. Never match an unrelated brand by category or name.
export const slots = [
  { id: 's01', level: 0, unit: 4, number: 1 },
  { id: 's11', level: 1, unit: 4, number: 1 },
  { id: 's22', level: 2, unit: 9, number: 2 },
  { id: 's32', level: 3, unit: 19, number: 2 },
];
export function slotFor(s: Store) {
  return s.mallId === 'm1'
    ? slots.find((slot) => slot.id === s.id && s.floorId === 'f' + slot.level && slot.number === s.unit)
    : undefined;
}
export function unitKey(level: number, index: number, name: string) {
  const slot = slots.find((s) => s.level === level && s.unit === index);
  return name || (slot ? '@' + slot.id : '');
}
