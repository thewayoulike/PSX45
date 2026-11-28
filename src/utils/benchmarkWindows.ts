import type { PerformanceRow } from './stockPerformance';

export type LongWindow = '3M' | '1Y' | '5Y' | 'ALL';
const MONTHS: Record<Exclude<LongWindow, 'ALL'>, number> = { '3M': 3, '1Y': 12, '5Y': 60 };

/** Rows inside a window ending on the last row's date. 'ALL' keeps everything (since the first trade). */
export function windowRows(rows: PerformanceRow[], win: LongWindow): PerformanceRow[] {
  const clean = rows.filter(r => r?.rawDate).sort((a, b) => a.rawDate.localeCompare(b.rawDate));
  if (win === 'ALL' || !clean.length) return clean;
  const end = new Date(clean[clean.length - 1].rawDate + 'T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth() - MONTHS[win]);
  const start = end.toISOString().slice(0, 10);
  return clean.filter(r => r.rawDate > start);
}

const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Compounded returns over a long window, using only days where your return and both
 * index returns are known. A few gaps over a year are normal (a missing price, a
 * corporate action being checked); the result is withheld when more than 10% are missing.
 */
export function compareOverWindow(rows: PerformanceRow[]) {
  const usable = rows.filter(r => ok(r.Portfolio) && ok(r.KSE100) && ok(r.KMI30));
  if (!rows.length || usable.length < 2 || usable.length < rows.length * 0.9) return { usable: usable.length, total: rows.length, result: null };
  const grow = (key: 'Portfolio' | 'KSE100' | 'KMI30') => (usable.reduce((v, r) => v * (1 + (r[key] as number) / 100), 1) - 1) * 100;
  const port = grow('Portfolio'), kse = grow('KSE100'), kmi = grow('KMI30');
  return { usable: usable.length, total: rows.length, from: usable[0].rawDate, to: usable[usable.length - 1].rawDate, result: { port, kse, kmi, vsKse: port - kse } };
}

/** How many of an index's stocks you hold, and what share of your stock value they make up. */
export function indexCoverage(holdings: { ticker: string; value: number }[], members: Set<string>) {
  const stocks = holdings.filter(h => h.value > 0);
  const total = stocks.reduce((s, h) => s + h.value, 0);
  const inside = stocks.filter(h => members.has(h.ticker.toUpperCase()));
  const value = inside.reduce((s, h) => s + h.value, 0);
  return { held: inside.length, of: members.size, valuePct: total > 0 ? (value / total) * 100 : null, tickers: inside.map(h => h.ticker) };
}
