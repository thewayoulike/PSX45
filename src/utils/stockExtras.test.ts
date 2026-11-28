import { describe, expect, it } from 'vitest';
import { blockTotals, depthSummary, epsGrowth, epsSeries, futuresPremium, futuresReading, haircutLabel, limitPosition, openInterestChange } from './stockExtras';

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

describe('futures and block helpers', () => {
  it('reads premium and open interest', () => {
    expect(futuresPremium(102, 100)).toBeCloseTo(2);
    expect(futuresPremium(0, 100)).toBeNull();
    expect(openInterestChange([{ oi: 1000 }, { oi: 1300 }])).toBeCloseTo(30);
    expect(openInterestChange([{ oi: 0 }, { oi: 5 }])).toBeNull();
    expect(futuresReading(1.5, 20)).toMatch(/betting on a rise/);
    expect(futuresReading(-1, 20)).toMatch(/betting on a fall/);
    expect(futuresReading(1, -20)).toMatch(/closing/);
    expect(futuresReading(null, 3)).toBeNull();
  });
  it('totals block deals', () => {
    expect(blockTotals([{ value: 5 }, { value: null }, { value: 10 }])).toEqual({ count: 3, value: 15 });
  });
});

describe('margin and short readings', () => {
  it('reads changes', async () => {
    const { seriesChange, marginReading, shortReading } = await import('./stockExtras');
    expect(seriesChange([{ value: 100 }, { value: 130 }])).toBeCloseTo(30);
    expect(marginReading(30)).toMatch(/rising fast/);
    expect(marginReading(-30)).toMatch(/being closed/);
    expect(marginReading(null)).toBeNull();
    const s = (v: number[]) => v.map(value => ({ value }));
    expect(shortReading(s([10, 10, 10, 10, 30]))).toMatch(/3\.0× its recent average/);
    expect(shortReading(s([10, 10, 10, 10, 2]))).toMatch(/lighter/);
    expect(shortReading(s([1, 2]))).toBeNull();
  });
});
