import { describe, expect, it } from 'vitest';
import { depthSummary, epsGrowth, epsSeries, haircutLabel, limitPosition } from './stockExtras';

const row = (year: string, eps: string) => ({ year, eps, sales: '-', totalIncome: '-', profitAfterTax: '-' });

describe('stock extras helpers', () => {
  it('places the price inside the daily limits', () => {
    const p = limitPosition(105, 90, 110)!;
    expect(p.position).toBeCloseTo(0.75);
    expect(p.toUpperPct).toBeCloseTo(4.76, 1);
    expect(p.nearUpper).toBe(false);
    expect(limitPosition(109, 90, 110)!.nearUpper).toBe(true);
    expect(limitPosition(0, 90, 110)).toBeNull();
  });

  it('sums the order book', () => {
    const s = depthSummary([{ price: 100, qty: 300 }, { price: 99.9, qty: 100 }], [{ price: 100.2, qty: 100 }]);
    expect(s.buyPct).toBe(80);
    expect(s.spread).toBeCloseTo(0.2);
    expect(depthSummary([], []).buyPct).toBeNull();
  });

  it('works out EPS growth only between profitable years', () => {
    const rows = [row('2025', '16.11'), row('2020', '10'), row('2009', '1,000'), row('2015', '-')];
    expect(epsSeries(rows).map(r => r.year)).toEqual(['2009', '2015', '2020', '2025']);
    const g = epsGrowth(rows)!;
    expect([g.from, g.to, g.span]).toEqual(['2020', '2025', 5]);
    expect(g.pct).toBeCloseTo(10, 0);
    expect(epsGrowth([row('2020', '-2'), row('2025', '5')])).toBeNull();
  });

  it('labels the haircut', () => {
    expect(haircutLabel(15)).toBe('Lower risk');
    expect(haircutLabel(50)).toBe('Higher risk');
    expect(haircutLabel(null)).toBeNull();
  });
});
