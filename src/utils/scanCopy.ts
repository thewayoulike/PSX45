import { SCAN_DISCLAIMER } from './technicalRatings';

/** What the copy buttons need from one scan result. Plan levels are the same ones shown on screen. */
export interface CopyRow {
  symbol: string;
  price: number;
  changePct: number;
  rsi?: number | null;
  sma20?: number | null;
  sma50?: number | null;
  signal: string;
  votes?: { buys: number; neutrals: number; sells: number; available?: number; total?: number };
  plan?: {
    entryLow: number; entryHigh: number; stop: number; targets: number[]; riskPct: number; rewardPct: number[];
    support: number; resistance: number;
  } | null;
  backtest?: { winRate: number; trades: number } | null;
}

const num = (n?: number | null, d = 2) =>
  n == null || !Number.isFinite(n) ? '' : n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const show = (n?: number | null, d = 2) => num(n, d) || '—';
const signed = (n?: number | null, d = 2) => n == null || !Number.isFinite(n) ? '—' : `${n >= 0 ? '+' : '−'}${num(Math.abs(n), d)}%`;
const entry = (p: NonNullable<CopyRow['plan']>) => Math.abs(p.entryHigh - p.entryLow) < 0.005 ? num(p.entryHigh) : `${num(p.entryLow)}-${num(p.entryHigh)}`;

/** Tab-separated table for every result (pastes straight into Excel or Google Sheets). */
export function scanTableText(rows: CopyRow[], rsiMode: boolean): string {
  const head = ['SYMBOL', 'PRICE', 'CHG %', ...(rsiMode ? [] : ['SMA20', 'SMA50']), 'RSI14', 'ENTRY', 'SL', 'TP1', 'TP2', 'TP3', 'SUPPORT', 'RESISTANCE',
    ...(rsiMode ? ['1Y_WIN%', '1Y_TRADES'] : []), 'SIGNAL'];
  const body = rows.map(r => {
    const p = r.plan;
    return [r.symbol, num(r.price), num(r.changePct), ...(rsiMode ? [] : [num(r.sma20), num(r.sma50)]), num(r.rsi, 1),
      p ? entry(p) : '', p ? num(p.stop) : '', ...[0, 1, 2].map(i => p?.targets[i] != null ? num(p.targets[i]) : ''),
      p ? num(p.support) : '', p ? num(p.resistance) : '',
      ...(rsiMode ? [r.backtest ? num(r.backtest.winRate, 1) : '', r.backtest ? String(r.backtest.trades) : ''] : []), r.signal].join('\t');
  });
  return [head.join('\t'), ...body, SCAN_DISCLAIMER].join('\n');
}

/** One stock as a short, readable note for chat apps or notes. */
export function symbolCopyText(r: CopyRow, scannedAt?: string | null): string {
  const p = r.plan;
  const lines = [`${r.symbol} · ${r.signal.toUpperCase()}`, `Price: Rs ${show(r.price)} (${signed(r.changePct)})`];
  if (p) {
    lines.push('', `Entry: ${entry(p)}`, `Stop loss (SL): ${show(p.stop)} (${signed(-Math.abs(p.riskPct))})`);
    p.targets.forEach((t, i) => lines.push(`Take profit ${i + 1} (TP${i + 1}): ${show(t)} (${signed(p.rewardPct[i])})`));
    lines.push(`Support: ${show(p.support)} · Resistance: ${show(p.resistance)}`);
  } else {
    lines.push('', 'Trade levels: not available (needs at least 20 daily candles).');
  }
  const ind = [r.rsi != null && Number.isFinite(r.rsi) ? `RSI 14: ${show(r.rsi, 1)}` : '', r.sma20 ? `SMA 20: ${show(r.sma20)}` : '', r.sma50 ? `SMA 50: ${show(r.sma50)}` : ''].filter(Boolean);
  if (ind.length) lines.push('', ind.join(' · '));
  if (r.votes) lines.push(`Signals: ${r.votes.buys} Buy · ${r.votes.neutrals} Neutral · ${r.votes.sells} Sell${r.votes.total ? ` (${r.votes.available ?? r.votes.buys + r.votes.neutrals + r.votes.sells}/${r.votes.total} available)` : ''}`);
  if (r.backtest && r.backtest.trades > 0) lines.push(`1-year RSI test: ${show(r.backtest.winRate, 1)}% wins over ${r.backtest.trades} trades`);
  lines.push('', `${scannedAt ? `Scanned ${scannedAt} · ` : ''}PSX Tracker`, SCAN_DISCLAIMER);
  return lines.join('\n');
}
