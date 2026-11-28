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

/** Futures price above (+) or below (-) the share price, in percent. */
export function futuresPremium(futures: number, spot: number) {
  return futures > 0 && spot > 0 ? ((futures - spot) / spot) * 100 : null;
}

/** Change in open interest from the first to the last day, in percent. */
export function openInterestChange(series: { oi: number }[]) {
  if (series.length < 2 || !(series[0].oi > 0)) return null;
  return ((series[series.length - 1].oi - series[0].oi) / series[0].oi) * 100;
}

/** Plain-words reading of futures price and open interest together. */
export function futuresReading(premiumPct: number | null, oiChangePct: number | null) {
  if (premiumPct == null || oiChangePct == null) return null;
  const rising = oiChangePct > 5, falling = oiChangePct < -5;
  if (premiumPct > 0 && rising) return 'More traders are betting on a rise: futures cost more than the share and open bets are growing.';
  if (premiumPct < 0 && rising) return 'More traders are betting on a fall: futures cost less than the share and open bets are growing.';
  if (falling) return 'Traders are closing their futures bets, so the current move may be losing steam.';
  return 'No strong signal from futures right now.';
}

/** Total value and count of block deals, newest first. */
export function blockTotals(rows: { value: number | null }[]) {
  return { count: rows.length, value: rows.reduce((s, r) => s + (r.value ?? 0), 0) };
}

/** Change from the first to the last value of a daily series, in percent. */
export function seriesChange(series: { value: number }[]) {
  if (series.length < 2 || !(series[0].value > 0)) return null;
  return ((series[series.length - 1].value - series[0].value) / series[0].value) * 100;
}

/** Plain reading of money borrowed to buy the share (margin trading). */
export function marginReading(changePct: number | null) {
  if (changePct == null) return null;
  if (changePct > 15) return 'Borrowed-money buying is rising fast. That can push the price up, but forced selling can follow if it falls.';
  if (changePct < -15) return 'Borrowed-money positions are being closed, which can mean selling pressure has been working through.';
  return 'Borrowed-money buying is steady.';
}

/** Plain reading of short selling compared with its own recent average. */
export function shortReading(series: { value: number }[]) {
  if (series.length < 5) return null;
  const last = series[series.length - 1].value;
  const avg = series.slice(0, -1).reduce((s, r) => s + r.value, 0) / (series.length - 1);
  if (!(avg > 0)) return last > 0 ? 'Short selling showed up on the latest day after a quiet spell.' : null;
  const ratio = last / avg;
  if (ratio > 2) return `Short selling on the latest day was ${ratio.toFixed(1)}× its recent average: more traders are betting on a fall.`;
  if (ratio < 0.5) return 'Short selling is lighter than usual.';
  return 'Short selling is around its usual level.';
}
