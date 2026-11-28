import type { DepthLevel, LongFinancialRow } from '../services/pypsxArchive';

const num = (v: unknown) => {
  const n = Number(String(v ?? '').replace(/,/g, ''));
  return String(v ?? '').trim() !== '' && String(v) !== '-' && Number.isFinite(n) ? n : null;
};

/** Where today's price sits between the lower and upper limit, and how far each limit is. */
export function limitPosition(price: number, lower: number, upper: number) {
  if (!(price > 0) || !(upper > lower) || !(lower > 0)) return null;
  const position = Math.min(1, Math.max(0, (price - lower) / (upper - lower)));
  return {
    position,
    toUpperPct: ((upper - price) / price) * 100,
    toLowerPct: ((price - lower) / price) * 100,
    nearUpper: upper - price <= (upper - lower) * 0.1,
    nearLower: price - lower <= (upper - lower) * 0.1,
  };
}

/** Buyers' share of the shares waiting in the order book (0-100), and the gap between the best prices. */
export function depthSummary(bids: DepthLevel[], asks: DepthLevel[]) {
  const buyQty = bids.reduce((s, l) => s + l.qty, 0);
  const sellQty = asks.reduce((s, l) => s + l.qty, 0);
  const total = buyQty + sellQty;
  const bestBid = bids[0]?.price ?? null;
  const bestAsk = asks[0]?.price ?? null;
  const spread = bestBid != null && bestAsk != null ? bestAsk - bestBid : null;
  return {
    buyQty, sellQty,
    buyPct: total > 0 ? (buyQty / total) * 100 : null,
    bestBid, bestAsk, spread,
    spreadPct: spread != null && bestBid ? (spread / bestBid) * 100 : null,
  };
}

/** Yearly EPS, oldest first, ignoring years with no figure. */
export function epsSeries(rows: LongFinancialRow[]) {
  return rows
    .map(r => ({ year: r.year, eps: num(r.eps), profit: num(r.profitAfterTax), sales: num(r.sales) ?? num(r.totalIncome) }))
    .filter(r => /^\d{4}$/.test(r.year))
    .sort((a, b) => a.year.localeCompare(b.year));
}

/**
 * Yearly EPS growth (%) over the last `years` years. Only when both ends are profits,
 * because growth from a loss has no meaning.
 */
export function epsGrowth(rows: LongFinancialRow[], years = 5) {
  const series = epsSeries(rows).filter(r => r.eps != null);
  if (series.length < 2) return null;
  const last = series[series.length - 1];
  const first = series.find(r => Number(r.year) >= Number(last.year) - years) ?? series[0];
  const span = Number(last.year) - Number(first.year);
  if (span < 1 || !(first.eps! > 0) || !(last.eps! > 0)) return null;
  return { from: first.year, to: last.year, span, pct: (Math.pow(last.eps! / first.eps!, 1 / span) - 1) * 100 };
}

/** Plain words for the exchange's risk haircut. */
export function haircutLabel(haircut: number | null) {
  if (haircut == null) return null;
  if (haircut <= 20) return 'Lower risk';
  if (haircut <= 35) return 'Moderate risk';
  return 'Higher risk';
}
