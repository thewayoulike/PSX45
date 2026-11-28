import { describe, expect, it } from 'vitest';
import { adjustBars, adjustPoints } from './priceAdjustment';

const t = (d: string) => Date.parse(`${d}T10:00:00Z`);
const bar = (d: string, c: number, v = 1000) => ({ time: t(d), open: c, high: c * 1.01, low: c * 0.99, close: c, volume: v });

describe('split and bonus adjustment', () => {
  it('divides prices before a raw 2-for-1 split and scales volume', () => {
    const bars = [bar('2026-05-01', 200), bar('2026-05-04', 202), bar('2026-05-05', 101), bar('2026-05-06', 103)];
    const out = adjustBars(bars, [['2026-05-05', 2]]);
    expect(out.map(b => b.close)).toEqual([100, 101, 101, 103]);
    expect(out[0].volume).toBe(2000);
    expect(out[2]).toBe(bars[2]);
  });
  it('leaves already-adjusted history alone', () => {
    const bars = [bar('2026-05-04', 101), bar('2026-05-05', 101.5)];
    expect(adjustBars(bars, [['2026-05-05', 2]])).toBe(bars);
  });
  it('adjusts a small bonus even when both readings fit, and compounds events', () => {
    const pts = [{ time: t('2026-01-02'), price: 110 }, { time: t('2026-03-12'), price: 100 }, { time: t('2026-05-05'), price: 50 }];
    const out = adjustPoints(pts, [['2026-03-12', 1.1], ['2026-05-05', 2]]);
    expect(out.map(p => Math.round(p.price * 100) / 100)).toEqual([50, 50, 50]);
  });
  it('ignores events outside the data and missing factors', () => {
    const bars = [bar('2026-05-04', 100), bar('2026-05-05', 101)];
    expect(adjustBars(bars, [['2025-01-01', 2], ['2027-01-01', 2]])).toBe(bars);
    expect(adjustBars(bars, undefined)).toBe(bars);
  });
});
