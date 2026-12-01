// Daily PSX scan bot — deterministic signals + backtest stats, no LLM.
import { fetchUrlWithFallback, fetchStockHistory } from './psxData';
import {
  computeSignal,
  computeTradePlan,
  computeRsiOversoldPlan,
  backtestRsiOversold,
  mergeRsiOversoldBacktests,
  Verdict,
} from '../utils/indicators';
import { buildScanUniverse } from '../utils/scanUniverse';
import { computeTechnicalAnalysis, SCAN_DISCLAIMER } from '../utils/technicalRatings';
import { fetchTechnicalScanBars } from './technicalScanData';

const STORAGE_KEY = 'psx_daily_scan';
const SETTINGS_KEY = 'psx_scan_bot_settings';

const TICKER_BLACKLIST = ['READY', 'FUTURE', 'OPEN', 'HIGH', 'LOW', 'CLOSE', 'VOLUME', 'CHANGE', 'SYMBOL', 'SCRIP', 'LDCP', 'MARKET', 'SUMMARY', 'CURRENT', 'SECTOR', 'INDEX', 'KSE'];

export type ScanMode = 'composite' | 'rsi_oversold';
/** Legacy daily-scan universes + SYMBOL for single-ticker runs. */
export type ScanUniverse = 'KSE100' | 'KMI30' | 'WATCHLIST' | 'SYMBOL';

export interface DailyScanHit {
  symbol: string;
  current: number;
  changePct: number;
  volume: number;
  verdict: Verdict;
  rsi: number;
  score: number;
  referencePrice?: number;
  candleDate?: string;
  targets?: number[];
  model?: 'technical-26';
  stop?: number;
  target?: number;
  support?: number;
  resistance?: number;
  backtestWinRate?: number;
  backtestTrades?: number;
  backtestAvgReturnPct?: number;
  /** The same trade plan the scan screen shows (entry range, risk and reward per take profit). */
  entryLow?: number;
  entryHigh?: number;
  riskPct?: number;
  rewardPct?: number[];
  sma20?: number;
  sma50?: number;
  /** Technical rating and its vote counts (multi-indicator scan). */
  rating?: string;
  buys?: number;
  neutrals?: number;
  sells?: number;
  available?: number;
}

export interface DailyScanSnapshot {
  scannedAt: number;
  universe: string;
  mode: ScanMode;
  hits: DailyScanHit[];
  totalScanned: number;
  aggBacktest?: {
    trades: number;
    winRate: number;
    avgReturnPct: number;
  };
}

export interface ScanBotSettings {
  autoRunIfStale: boolean;
  staleHours: number;
  defaultUniverse: ScanUniverse;
  defaultMode: ScanMode;
}

const DEFAULT_SETTINGS: ScanBotSettings = {
  autoRunIfStale: false,
  staleHours: 24,
  defaultUniverse: 'KSE100',
  defaultMode: 'composite',
};

const numv = (s?: string | null) => {
  const v = parseFloat((s || '').replace(/,/g, '').trim());
  return isNaN(v) ? 0 : v;
};

interface Candidate { symbol: string; current: number; ldcp: number; changePct: number; volume: number; }

export const parseMarketWatchCandidates = (html: string): Candidate[] => {
  const out: Candidate[] = [];
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('table').forEach((table) => {
    const trs = table.querySelectorAll('tr');
    if (trs.length < 2) return;
    const col: Record<string, number> = { SYMBOL: 0, LDCP: 1, CURRENT: 5, CHANGE: 6, VOLUME: 7 };
    let found = false;
    trs[0].querySelectorAll('th, td').forEach((cell, i) => {
      const t = (cell.textContent || '').trim().toUpperCase();
      if (t === 'SYMBOL' || t === 'SCRIP') { col.SYMBOL = i; found = true; }
      if (t === 'LDCP' || t === 'PREV') col.LDCP = i;
      if (t === 'CURRENT' || t === 'PRICE' || t === 'RATE') col.CURRENT = i;
      if (t === 'CHANGE' || t === 'NET CHANGE') col.CHANGE = i;
      if (t.includes('VOL')) col.VOLUME = i;
    });
    trs.forEach((tr, r) => {
      if (found && r === 0) return;
      const cols = tr.querySelectorAll('td');
      if (cols.length <= col.CURRENT) return;
      let symbol = cols[col.SYMBOL]?.querySelector('a')?.textContent?.trim().toUpperCase() || '';
      if (!symbol) symbol = (cols[col.SYMBOL]?.textContent || '').replace(/\s+/g, ' ').trim().toUpperCase().split(/[\s-]/)[0];
      if (!symbol || TICKER_BLACKLIST.includes(symbol) || symbol.length > 8 || !isNaN(Number(symbol))) return;
      const current = numv(cols[col.CURRENT]?.textContent);
      if (current <= 0) return;
      const ldcp = numv(cols[col.LDCP]?.textContent);
      const change = numv(cols[col.CHANGE]?.textContent) || (ldcp ? current - ldcp : 0);
      const changePct = ldcp > 0 ? (change / ldcp) * 100 : 0;
      const volume = numv(cols[col.VOLUME]?.textContent);
      out.push({ symbol, current, ldcp, changePct, volume });
    });
  });
  const best = new Map<string, Candidate>();
  out.forEach((c) => { const p = best.get(c.symbol); if (!p || c.volume > p.volume) best.set(c.symbol, c); });
  return Array.from(best.values()).sort((a, b) => b.volume - a.volume);
};

async function mapPool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R | void>,
  onProgress?: (done: number) => void
): Promise<void> {
  let idx = 0;
  let done = 0;
  const worker = async () => {
    while (idx < items.length) {
      const i = idx++;
      try { await fn(items[i]); } catch { /* skip */ }
      onProgress?.(++done);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

export const loadDailyScan = (): DailyScanSnapshot | null => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as DailyScanSnapshot;
  } catch {
    return null;
  }
};

export const saveDailyScan = (snap: DailyScanSnapshot): void => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(snap));
};

export const loadScanBotSettings = (): ScanBotSettings => {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
};

export const saveScanBotSettings = (s: ScanBotSettings): void => {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
};

export const isScanStale = (snap: DailyScanSnapshot | null, staleHours: number): boolean => {
  if (!snap?.scannedAt) return true;
  return Date.now() - snap.scannedAt > staleHours * 3600000;
};

export interface RunDailyScanOpts {
  universe: string;
  mode: ScanMode;
  watchlist?: string[];
  /** Required when universe is SYMBOL */
  symbol?: string;
  /** When true (default for bot), only BUY / STRONG BUY (or RSI hits). */
  buysOnly?: boolean;
  onProgress?: (done: number, total: number) => void;
}

/** Run a market scan — no Gemini; shared rules with Market Signals. */
export const runDailyScan = async (opts: RunDailyScanOpts): Promise<DailyScanSnapshot> => {
  const html = await fetchUrlWithFallback('https://dps.psx.com.pk/market-watch');
  if (!html || html.length < 500) throw new Error('Could not fetch the market snapshot. Try again in a moment.');

  const watchlist = opts.watchlist || [];
  const universeKey = (opts.universe || 'KSE100').toUpperCase();
  const candidates = buildScanUniverse(parseMarketWatchCandidates(html), universeKey, {
    watchlist,
    symbol: opts.symbol,
  });
  if (candidates.length === 0) {
    if (universeKey === 'WATCHLIST') {
      throw new Error('Watchlist is empty or none of your tickers appeared in today\'s market snapshot.');
    }
    if (universeKey === 'SYMBOL') {
      throw new Error('Enter a PSX ticker to scan (e.g. OGDC).');
    }
    throw new Error('No matching stocks found for this universe.');
  }

  const rsiMode = opts.mode === 'rsi_oversold';
  const buysOnly = opts.buysOnly !== false && universeKey !== 'SYMBOL';
  const concurrency = candidates.length > 80 ? 8 : 6;
  const hits: DailyScanHit[] = [];
  const btParts: ReturnType<typeof backtestRsiOversold>[] = [];

  await mapPool(candidates, concurrency, async (c) => {
    if (!rsiMode) {
      const a = computeTechnicalAnalysis(await fetchTechnicalScanBars(c.symbol));
      if (a.score == null || (buysOnly && !['BUY', 'STRONG BUY'].includes(a.rating))) return;
      hits.push({ symbol: c.symbol, current: c.current > 0 ? c.current : a.summary.lastPrice,
        changePct: c.changePct, volume: c.volume, verdict: a.summary.verdict, score: a.score, rsi: a.summary.rsi,
        stop: a.plan?.stop, target: a.plan?.targets[0], targets: a.plan?.targets, support: a.plan?.support, resistance: a.plan?.resistance,
        referencePrice: a.summary.lastPrice, candleDate: a.candleDate || undefined, model: 'technical-26' });
      return;
    }
    const history = await fetchStockHistory(c.symbol, '1Y', { adjusted: true });
    const closes = history.map((h) => h.price);
    if (closes.length < 35) return;
    const price = c.current > 0 ? c.current : closes[closes.length - 1];
    const summary = computeSignal(closes);

    if (rsiMode) {
      const bt = backtestRsiOversold(closes);
      btParts.push(bt);
      const oversold = summary.rsi < 30;
      if (!oversold && universeKey !== 'SYMBOL') return;
      if (oversold) {
        const plan = computeRsiOversoldPlan(price);
        hits.push({
          symbol: c.symbol,
          current: price,
          changePct: c.changePct,
          volume: c.volume,
          verdict: 'BUY',
          rsi: summary.rsi,
          score: summary.score,
          stop: plan?.stop,
          target: plan?.targets[0],
          support: plan?.support,
          resistance: plan?.resistance,
          backtestWinRate: bt.trades > 0 ? bt.winRate : undefined,
          backtestTrades: bt.trades > 0 ? bt.trades : undefined,
          backtestAvgReturnPct: bt.trades > 0 ? bt.avgReturnPct : undefined,
        });
      } else {
        const planC = computeTradePlan(closes, price);
        hits.push({
          symbol: c.symbol,
          current: price,
          changePct: c.changePct,
          volume: c.volume,
          verdict: summary.verdict,
          rsi: summary.rsi,
          score: summary.score,
          stop: planC?.stop,
          target: planC?.targets[0],
          support: planC?.support,
          resistance: planC?.resistance,
          backtestWinRate: bt.trades > 0 ? bt.winRate : undefined,
          backtestTrades: bt.trades > 0 ? bt.trades : undefined,
          backtestAvgReturnPct: bt.trades > 0 ? bt.avgReturnPct : undefined,
        });
      }
      return;
    }

  }, (done) => opts.onProgress?.(done, candidates.length));

  if (rsiMode) {
    hits.sort((a, b) => a.rsi - b.rsi || b.volume - a.volume);
  } else {
    hits.sort((a, b) => b.score - a.score || b.volume - a.volume);
  }

  const agg = rsiMode ? mergeRsiOversoldBacktests(btParts) : undefined;
  const snap: DailyScanSnapshot = {
    scannedAt: Date.now(),
    universe: opts.universe,
    mode: opts.mode,
    hits,
    totalScanned: candidates.length,
    aggBacktest: agg && agg.trades > 0 ? {
      trades: agg.trades,
      winRate: agg.winRate,
      avgReturnPct: agg.avgReturnPct,
    } : undefined,
  };
  saveDailyScan(snap);
  return snap;
};

/** Compact summary for PSX Assistant tool responses. */
const round = (n: number | undefined | null, d = 2) => n == null || !Number.isFinite(n) ? undefined : Math.round(n * 10 ** d) / 10 ** d;

/** Plain-words cautions worked out from the numbers, so the assistant flags real risks rather than guessing. */
export function scanRiskFlags(h: DailyScanHit): string[] {
  const flags: string[] = [];
  const price = h.current;
  if (h.rsi >= 70) flags.push(`RSI ${h.rsi.toFixed(1)} is overbought (70+): a pullback is common after a run like this`);
  else if (h.rsi <= 30) flags.push(`RSI ${h.rsi.toFixed(1)} is oversold (30 or below): can bounce, but the trend is still down`);
  if (h.resistance && price > 0) {
    const gap = (h.resistance - price) / price * 100;
    if (gap >= 0 && gap < 2) flags.push(`Only ${gap.toFixed(1)}% below resistance (${h.resistance.toFixed(2)}): it needs to break that level to reach the targets`);
    else if (gap < 0) flags.push(`Already above the 20-session high (${h.resistance.toFixed(2)}): a breakout, but extended`);
  }
  const tp1 = h.targets?.[0] ?? h.target;
  if (tp1 && h.resistance && tp1 > h.resistance && price < h.resistance) flags.push(`Take profit 1 (${tp1.toFixed(2)}) sits above resistance (${h.resistance.toFixed(2)})`);
  if (h.riskPct != null && h.riskPct > 6) flags.push(`Wide stop: ${h.riskPct.toFixed(1)}% below the price, so size the position smaller`);
  if (h.sma50 && price < h.sma50) flags.push(`Price is below its 50-day average (${h.sma50.toFixed(2)}): the longer trend is not up yet`);
  if (h.changePct >= 7) flags.push(`Up ${h.changePct.toFixed(1)}% today, close to the 10% daily limit: chasing a big day is risky`);
  if (h.volume > 0 && h.volume < 100_000) flags.push(`Thin trading (${h.volume.toLocaleString('en-US')} shares today): orders may fill at worse prices`);
  return flags;
}

export const formatDailyScanForAgent = (snap: DailyScanSnapshot | null): Record<string, unknown> => {
  if (!snap) return { note: 'No market scan has been run yet. Ask the user to open Market Signals and run a scan first.' };
  const verdicts: Record<string, number> = {};
  for (const h of snap.hits) { const v = h.rating || h.verdict; verdicts[v] = (verdicts[v] || 0) + 1; }
  const avgChange = snap.hits.length ? snap.hits.reduce((s, h) => s + h.changePct, 0) / snap.hits.length : 0;
  return {
    scanned_at: new Date(snap.scannedAt).toISOString(),
    universe: snap.universe,
    mode: snap.mode,
    total_scanned: snap.totalScanned,
    hits_count: snap.hits.length,
    overview: {
      ratings_count: verdicts,
      average_change_today_percent: round(avgChange),
      overbought_count: snap.hits.filter(h => h.rsi >= 70).length,
    },
    aggregate_backtest_1y: snap.aggBacktest || null,
    presentation_guide: 'For each name give: rating and score, price and today\'s change, entry range, stop loss (stop_loss_pkr, never support), take profits TP1-TP3 with gain % and reward-to-risk, support and resistance, one line on why, and its risk_flags. Use stop_loss_pkr and take_profits exactly as given.',
    disclaimer: SCAN_DISCLAIMER,
    hits: snap.hits.slice(0, 25).map((h) => {
      const targets = h.targets?.length ? h.targets : h.target ? [h.target] : [];
      const riskPct = h.riskPct ?? (h.stop && h.current > 0 ? (h.current - h.stop) / h.current * 100 : undefined);
      return {
        symbol: h.symbol,
        rating: h.rating || h.verdict,
        score: round(h.score),
        votes: h.buys != null ? { buy: h.buys, neutral: h.neutrals, sell: h.sells, available: h.available } : undefined,
        price_pkr: h.current,
        change_today_percent: round(h.changePct),
        volume: h.volume,
        plan_reference_close_pkr: h.referencePrice,
        daily_candle_date: h.candleDate,
        rating_model: h.model || 'legacy / RSI strategy',
        rsi14: round(h.rsi, 1),
        sma20_pkr: round(h.sma20),
        sma50_pkr: round(h.sma50),
        entry_range_pkr: h.entryLow != null && h.entryHigh != null ? [round(h.entryLow), round(h.entryHigh)] : undefined,
        stop_loss_pkr: round(h.stop),
        stop_loss_percent: riskPct == null ? undefined : round(-Math.abs(riskPct)),
        take_profits: targets.map((t, i) => {
          const gain = h.rewardPct?.[i] ?? (h.current > 0 ? (t - h.current) / h.current * 100 : undefined);
          return { level: `TP${i + 1}`, price_pkr: round(t), gain_percent: round(gain), reward_to_risk: gain != null && riskPct ? round(gain / Math.abs(riskPct), 1) : undefined };
        }),
        support_pkr: round(h.support),
        resistance_pkr: round(h.resistance),
        risk_flags: scanRiskFlags(h),
        backtest_1y_win_rate_percent: h.backtestWinRate,
        backtest_1y_trades: h.backtestTrades,
      };
    }),
    note: snap.hits.length > 25 ? `Showing top 25 of ${snap.hits.length} hits.` : undefined,
  };
};
