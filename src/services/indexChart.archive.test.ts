import { describe, expect, it } from 'vitest';
import { parseIndexBars, prependArchiveBars } from './indexChart';

describe('prependArchiveBars', () => {
  it('adds only days before PSX history starts', () => {
    const psx = parseIndexBars({ bars: [{ time: Date.parse('2021-11-29T11:30:00Z'), open: 1, high: 2, low: 1, close: 2, volume: 5 }] });
    const out = prependArchiveBars(psx, { bars: [
      { date: '2001-01-02', open: 1500, high: 1510, low: 1490, close: 1505 },
      { date: '2021-11-29', open: 9, high: 9, low: 9, close: 9 },
    ] });
    expect(out.map(b => b.close)).toEqual([1505, 2]);
    expect(out[0].volumeAvailable).toBe(false);
    expect(prependArchiveBars(psx, null)).toEqual(psx);
  });
});
