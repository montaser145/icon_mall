
// Index by the seed unit number on its original floor. Never infer a moved
// tenant's 3D location from a name, a category or an unrelated named landmark.
const demoUnits = [
  [4, 15, 14, 13, 5],
  [4, 5, 7, 6, 8],
  [3, 9, 21, 13, 16],
  [15, 19, 5, 13],
];
export const slots = demoUnits.flatMap((units, level) =>
  units.map((unit, index) => ({ id: 's' + level + (index + 1), level, unit, number: index + 1 }))
);
export function slotFor(s: {mallId:string; id:string; floorId:string; unit:number}) {
  return s.mallId === 'm1'
    ? slots.find((slot) => slot.id === s.id && s.floorId === 'f' + slot.level && slot.number === s.unit)
    : undefined;
}
export function unitKey(level: number, index: number, name: string) {
  const slot = slots.find((s) => s.level === level && s.unit === index);
  return name || (slot ? '@' + slot.id : '');
}
