export function toLocal(at: number, zone: string) {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(at));
  return parts.replace(' ', 'T');
}
export function instant(input: string, zone: string) {
  const utc = Date.parse(input + 'Z');
  let at = utc;
  for (let i = 0; i < 3; i++) at += utc - Date.parse(toLocal(at, zone) + 'Z');
  if (toLocal(at, zone) !== input) throw Error();
  return at;
}
