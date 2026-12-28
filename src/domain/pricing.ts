import type { DB, Model, Usage } from './types';

// Integer nanodollars keep half-microdollar token prices and exact cap boundaries stable.
export const units = (usd: number) => Math.round(usd * 1e9);
export const dollars = (amount: number) => amount / 1e9;
export const ratesFor = (db: DB) => {
  const active = (id: string) => db.models.find(m => m.id === id &&
    db.providers.some(p => p.id === m.providerId && p.enabled && p.simulate === 'ok'));
  return active(db.platform.primary) ?? (db.platform.autoFallback ? active(db.platform.fallback) : undefined);
};
type Rates = Pick<Model, 'inPrice' | 'outPrice'>;
export function price(rates: Rates, input: number, output: number) {
  const i = units(input * rates.inPrice / 1e6), o = units(output * rates.outPrice / 1e6);
  return { inputCost: dollars(i), outputCost: dollars(o), cost: dollars(i + o) };
}
export const baseTokens = { input: 780, output: 470 };
export function historicalPrice(db: DB, u: Usage) {
  // Existing demo records predate price snapshots. Preserve the booked total.
  const rates = u.rates ?? db.models.find(m => m.id === u.model);
  if (!rates) return { inputCost: 0, outputCost: 0, unknownCost: u.cost };
  const split = price(rates, u.inTok, u.outTok);
  if (units(split.cost) !== units(u.cost)) return { inputCost: 0, outputCost: 0, unknownCost: u.cost };
  return { ...split, unknownCost: 0 };
}
