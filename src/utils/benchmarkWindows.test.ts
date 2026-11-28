import { describe, expect, it } from 'vitest';
import { compareOverWindow, indexCoverage, windowRows } from './benchmarkWindows';
import type { PerformanceRow } from './stockPerformance';

const row = (rawDate: string, Portfolio: number | null, KSE100 = 1, KMI30 = 0.5) =>
  ({ date: rawDate, rawDate, Portfolio, KSE100, KMI30, method: '', sourceKey: '', fetchedAt: '' }) as PerformanceRow;

describe('long benchmark windows', () => {
  it('keeps the chosen period', () => {
    const rows = [row('2025-01-10', 1), row('2026-06-01', 1), row('2026-11-27', 1)];
    expect(windowRows(rows, '1Y').map(r => r.rawDate)).toEqual(['2026-06-01', '2026-11-27']);
    expect(windowRows(rows, 'ALL')).toHaveLength(3);
  });

  it('compounds over usable days and withholds when too many are missing', () => {
    const rows = Array.from({ length: 20 }, (_, i) => row(`2026-01-${String(i + 1).padStart(2, '0')}`, i === 5 ? null : 1, 0.5));
    const out = compareOverWindow(rows);
    expect([out.usable, out.total]).toEqual([19, 20]);
    expect(out.result!.port).toBeCloseTo((1.01 ** 19 - 1) * 100);
    expect(out.result!.vsKse).toBeCloseTo(out.result!.port - (1.005 ** 19 - 1) * 100);
    const gappy = rows.map((r, i) => i % 3 === 0 ? { ...r, Portfolio: null } : r);
    expect(compareOverWindow(gappy).result).toBeNull();
  });

  it('counts holdings inside an index', () => {
    const c = indexCoverage([{ ticker: 'OGDC', value: 300 }, { ticker: 'xyz', value: 100 }, { ticker: 'HUBC', value: 0 }], new Set(['OGDC', 'HUBC', 'PPL']));
    expect(c).toEqual({ held: 1, of: 3, valuePct: 75, tickers: ['OGDC'] });
  });
});
