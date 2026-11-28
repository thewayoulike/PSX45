import { cachedMarketFetch } from './marketCache';
import { isFundTicker } from '../utils/fundId';
import type { PsxCorporateAction } from '../utils/missingCorporateActions';
import { setExtraHolidays } from '../features/tradingLab/psxCalendar';
import type { AdjustmentEvent, AdjustmentFactors } from '../utils/priceAdjustment';

// Exchange archive data via pyPSX. Every visitor shares one API budget on the
// server, so results are kept in this browser for a day and reused.

const DAY = 24 * 60 * 60 * 1000;

function readStore<T>(key: string, maxAge: number): T | null {
  try {
    const entry = JSON.parse(localStorage.getItem(key) || 'null');
    return entry && Date.now() - entry.at < maxAge ? entry.value as T : null;
  } catch { return null; }
}
function writeStore(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), value })); } catch { /* storage full or blocked */ }
}

async function getJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await cachedMarketFetch(url, () => fetch(url, { signal: AbortSignal.timeout(40000) }));
    if (!res.ok) return null;
    const json = await res.json();
    return json && typeof json === 'object' && !json.error ? json : null;
  } catch { return null; }
}

const stockSymbols = (symbols: string[]) =>
  [...new Set(symbols.map(s => s.toUpperCase().replace(/^PSX:/, '').trim()))]
    .filter(s => /^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(s) && !isFundTicker(s)).sort();

/** Bonus, split and rights events for each symbol. Symbols that fail are left out. */
export async function fetchCorporateActions(symbols: string[]): Promise<Record<string, PsxCorporateAction[]>> {
  const out: Record<string, PsxCorporateAction[]> = {};
  const todo: string[] = [];
  for (const s of stockSymbols(symbols)) {
    const hit = readStore<PsxCorporateAction[]>(`psx_corp_actions_v1:${s}`, DAY);
    if (hit) out[s] = hit; else todo.push(s);
  }
  for (let i = 0; i < todo.length; i += 10) {
    const batch = todo.slice(i, i + 10);
    const json = await getJson(`/api/pypsx?mode=actions&symbols=${encodeURIComponent(batch.join(','))}`);
    const actions = (json?.actions || {}) as Record<string, PsxCorporateAction[]>;
    for (const s of batch) {
      if (!Array.isArray(actions[s])) continue;
      out[s] = actions[s];
      writeStore(`psx_corp_actions_v1:${s}`, actions[s]);
    }
  }
  return out;
}

/** Old company codes that the exchange now lists under a new code, e.g. { LINDE: 'PAKOXY' }. */
export async function fetchRenamedTickers(symbols: string[]): Promise<Record<string, string>> {
  const list = stockSymbols(symbols);
  if (!list.length) return {};
  const key = `psx_renamed_v1:${list.join(',')}`;
  const hit = readStore<Record<string, string>>(key, 7 * DAY);
  if (hit) return hit;
  const out: Record<string, string> = {};
  for (let i = 0; i < list.length; i += 10) {
    const json = await getJson(`/api/pypsx?mode=resolve&symbols=${encodeURIComponent(list.slice(i, i + 10).join(','))}`);
    if (!json) return out; // try again next visit rather than caching a failure
    Object.assign(out, json.resolved || {});
  }
  writeStore(key, out);
  return out;
}

/** Load this year's exchange holidays into the market clock. Safe to call on every start. */
export async function loadPsxHolidays(year = new Date().getFullYear()): Promise<string[]> {
  const key = `psx_holidays_v1:${year}`;
  let days = readStore<string[]>(key, DAY);
  if (!days) {
    const json = await getJson(`/api/pypsx?mode=calendar&year=${year}`);
    const rows = Array.isArray(json?.holidays) ? json!.holidays as { date?: string }[] : null;
    if (!rows) return [];
    days = rows.map(r => String(r.date || '')).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d));
    writeStore(key, days);
  }
  setExtraHolidays(days);
  return days;
}

let factorsPromise: Promise<AdjustmentFactors> | null = null;
/** Every stock's bonus and split factors (two market-wide archive calls, kept for a day). */
export function loadAdjustmentFactors(): Promise<AdjustmentFactors> {
  if (factorsPromise) return factorsPromise;
  const key = 'psx_adjust_factors_v1';
  const hit = readStore<AdjustmentFactors>(key, DAY);
  if (hit) return (factorsPromise = Promise.resolve(hit));
  factorsPromise = getJson('/api/pypsx?mode=adjustments').then(json => {
    const factors = json?.factors && typeof json.factors === 'object' ? json.factors as AdjustmentFactors : null;
    if (!factors) { factorsPromise = null; return {}; } // retry on the next chart load
    writeStore(key, factors);
    return factors;
  });
  return factorsPromise;
}

/** Bonus and split events for one stock; empty when unknown or unavailable. */
export async function adjustmentEventsFor(symbol: string): Promise<AdjustmentEvent[]> {
  const clean = symbol.toUpperCase().replace(/^PSX:/, '').trim();
  if (!clean || isFundTicker(clean)) return [];
  try { return (await loadAdjustmentFactors())[clean] || []; } catch { return []; }
}

// ---------------------------------------------------------------- stock page extras

/** basis 'rule' = worked out from yesterday's close (10% or Rs 1) because the exchange row didn't fit. */
export type PriceLimits = { date: string; upper: number; lower: number; close: number | null; basis: 'exchange' | 'rule' };
export type RiskHaircut = { date: string; var: number | null; haircut: number | null };
export type LongFinancialRow = { year: string; sales: string; totalIncome: string; profitAfterTax: string; eps: string };
export type StockExtras = {
  circuit: PriceLimits | null;
  risk: { latest: RiskHaircut | null; series: RiskHaircut[] } | null;
  financials: LongFinancialRow[];
};
export type FilingItem = { date: string; time?: string; title: string; category?: string; link?: string };
export type DepthLevel = { price: number; qty: number; orders?: number };
export type MarketDepth = { bids: DepthLevel[]; asks: DepthLevel[]; at: number };

const cleanSymbol = (symbol: string) => symbol.toUpperCase().replace(/^PSX:/, '').trim();

/** Price limits, risk haircut and yearly income figures since 2008 (kept 6 hours). */
export async function fetchStockExtras(symbol: string): Promise<StockExtras | null> {
  const clean = cleanSymbol(symbol);
  if (!clean || isFundTicker(clean)) return null;
  const key = `psx_stock_extras_v2:${clean}`;
  const hit = readStore<StockExtras>(key, DAY / 4);
  if (hit) return hit;
  const json = await getJson(`/api/pypsx?mode=extras&symbol=${encodeURIComponent(clean)}`);
  if (!json) return null;
  const circuit = json.circuit as Partial<PriceLimits> | null;
  const risk = json.risk as StockExtras['risk'] | null;
  const out: StockExtras = {
    circuit: circuit && circuit.upper && circuit.lower ? { date: String(circuit.date || ''), upper: Number(circuit.upper), lower: Number(circuit.lower), close: Number(circuit.close) > 0 ? Number(circuit.close) : null, basis: circuit.basis === 'rule' ? 'rule' : 'exchange' } : null,
    risk: risk?.latest ? { latest: risk.latest, series: Array.isArray(risk.series) ? risk.series : [] } : null,
    financials: Array.isArray(json.financials) ? json.financials as LongFinancialRow[] : [],
  };
  writeStore(key, out);
  return out;
}

/** Search every PSX filing for one company since 2004. Empty words gives the latest filings. */
export async function searchFilings(symbol: string, words: string): Promise<FilingItem[] | null> {
  const clean = cleanSymbol(symbol);
  if (!clean) return null;
  const contains = words.trim().slice(0, 40);
  const json = await getJson(`/api/pypsx?mode=filings&symbol=${encodeURIComponent(clean)}${contains ? `&contains=${encodeURIComponent(contains)}` : ''}`);
  return Array.isArray(json?.items) ? json!.items as FilingItem[] : null;
}

/** Live best bids and asks. Not stored: the order book changes every second. */
export async function fetchMarketDepth(symbol: string): Promise<MarketDepth | null> {
  const clean = cleanSymbol(symbol);
  if (!clean || isFundTicker(clean)) return null;
  const json = await getJson(`/api/pypsx?mode=depth&symbol=${encodeURIComponent(clean)}`);
  if (!json || !Array.isArray(json.bids) || !Array.isArray(json.asks)) return null;
  return { bids: json.bids as DepthLevel[], asks: json.asks as DepthLevel[], at: Date.now() };
}

// ---------------------------------------------------------------- block trades and futures

export type BlockTrade = { date: string; symbol: string; qty: number; price: number | null; value: number | null; market?: string };
export type FuturesContract = { date: string; contract: string; price: number; volume: number | null };
export type FuturesData = { date?: string; contracts: FuturesContract[]; series: { date: string; price: number }[]; oi: { date: string; oi: number }[] };

let blocksPromise: Promise<BlockTrade[] | null> | null = null;
/** Big negotiated deals across PSX in the last 30 days (one shared call, kept 6 hours). */
export function fetchBlockTrades(): Promise<BlockTrade[] | null> {
  if (blocksPromise) return blocksPromise;
  const key = 'psx_block_trades_v1';
  const hit = readStore<BlockTrade[]>(key, DAY / 4);
  if (hit) return (blocksPromise = Promise.resolve(hit));
  blocksPromise = getJson('/api/pypsx?mode=blocks').then(json => {
    if (!Array.isArray(json?.items)) { blocksPromise = null; return null; }
    const items = json!.items as BlockTrade[];
    writeStore(key, items);
    return items;
  });
  return blocksPromise;
}

/** One stock's futures prices and open interest over the last 30 days (kept 6 hours). */
export async function fetchFutures(symbol: string): Promise<FuturesData | null> {
  const clean = cleanSymbol(symbol);
  if (!clean || isFundTicker(clean)) return null;
  const key = `psx_futures_v1:${clean}`;
  const hit = readStore<FuturesData>(key, DAY / 4);
  if (hit) return hit;
  const json = await getJson(`/api/pypsx?mode=futures&symbol=${encodeURIComponent(clean)}`);
  if (!json) return null;
  const out: FuturesData = {
    date: typeof json.date === 'string' ? json.date : undefined,
    contracts: Array.isArray(json.contracts) ? json.contracts as FuturesContract[] : [],
    series: Array.isArray(json.series) ? json.series as FuturesData['series'] : [],
    oi: Array.isArray(json.oi) ? json.oi as FuturesData['oi'] : [],
  };
  writeStore(key, out);
  return out;
}

// ---------------------------------------------------------------- margin, short sales, post-close, yearly statistics

export type MetricSeries = { series: { date: string; value: number }[]; metric: string | null };
export type StockActivity = { margin: MetricSeries | null; shorts: MetricSeries | null; postClose: BlockTrade[] };
export type Leader = { symbol: string; value: number; changePct?: number };
export type MarketActivityData = { since: string; margin: { items: Leader[]; metric: string | null } | null; shorts: { items: Leader[]; metric: string | null } | null };
export type Workbook = { year: string; sheet: string; sheets: string[]; header: string[]; rows: (string | number)[][]; truncated: boolean };

const asSeries = (v: unknown): MetricSeries | null => {
  const o = v as MetricSeries | null;
  return o && Array.isArray(o.series) ? { series: o.series, metric: o.metric ?? null } : null;
};

/** One stock's margin-financed balance, short sales and after-close trades over 30 days (kept 6 hours). */
export async function fetchStockActivity(symbol: string): Promise<StockActivity | null> {
  const clean = cleanSymbol(symbol);
  if (!clean || isFundTicker(clean)) return null;
  const key = `psx_stock_activity_v1:${clean}`;
  const hit = readStore<StockActivity>(key, DAY / 4);
  if (hit) return hit;
  const json = await getJson(`/api/pypsx?mode=activity&symbol=${encodeURIComponent(clean)}`);
  if (!json) return null;
  const post = json.postClose as { items?: BlockTrade[] } | null;
  const out: StockActivity = { margin: asSeries(json.margin), shorts: asSeries(json.shorts), postClose: Array.isArray(post?.items) ? post!.items : [] };
  writeStore(key, out);
  return out;
}

/** Market-wide leaders over the last 7 days: margin-financed balances and short sales (kept 6 hours). */
export async function fetchMarketActivity(): Promise<MarketActivityData | null> {
  const key = 'psx_market_activity_v1';
  const hit = readStore<MarketActivityData>(key, DAY / 4);
  if (hit) return hit;
  const json = await getJson('/api/pypsx?mode=marketactivity');
  if (!json) return null;
  const pick = (v: unknown) => { const o = v as { items?: Leader[]; metric?: string } | null; return o && Array.isArray(o.items) ? { items: o.items, metric: o.metric ?? null } : null; };
  const out: MarketActivityData = { since: String(json.since || ''), margin: pick(json.margin), shorts: pick(json.shorts) };
  writeStore(key, out);
  return out;
}

/** The exchange's yearly market statistics; one sheet at a time (kept a day). */
export async function fetchWorkbook(year = '', sheet = ''): Promise<Workbook | null> {
  const key = `psx_workbook_v2:${year}:${sheet}`;
  const hit = readStore<Workbook>(key, DAY);
  if (hit) return hit;
  const params = new URLSearchParams({ mode: 'workbook' });
  if (year) params.set('year', year);
  if (sheet) params.set('name', sheet);
  const json = await getJson(`/api/pypsx?${params}`);
  if (!json || !Array.isArray(json.rows)) return null;
  const out = json as unknown as Workbook;
  writeStore(key, out);
  return out;
}

/** KSE-100 or KMI-30 daily history from the archive (back to the 2000s). Null when unavailable. */
export async function fetchIndexArchive(index: 'KSE100' | 'KMI30' | string): Promise<{ bars: unknown[] } | null> {
  if (index !== 'KSE100' && index !== 'KMI30') return null;
  const json = await getJson(`/api/pypsx?mode=indexhistory&index=${index}`);
  return Array.isArray(json?.bars) ? { bars: json!.bars as unknown[] } : null;
}

// ---------------------------------------------------------------- server backtests and archive freshness

export type PypsxBacktest = {
  strategy: string; symbol: string; start: string; end: string;
  totalReturn: number | null; sharpe: number | null; maxDrawdown: number | null; trades: number;
  equity: { date: string; equity: number }[]; metrics: Record<string, number>;
};

/** One built-in pyPSX strategy on years of daily exchange data, run on the server. */
export async function runPypsxBacktest(strategy: string, symbol: string, years: string): Promise<PypsxBacktest | { error: string }> {
  const clean = cleanSymbol(symbol);
  const url = `/api/pypsx?mode=backtest&symbol=${encodeURIComponent(clean)}&strategy=${encodeURIComponent(strategy)}&years=${encodeURIComponent(years)}`;
  try {
    const res = await cachedMarketFetch(url, () => fetch(url, { signal: AbortSignal.timeout(50000) }));
    const json = await res.json().catch(() => null);
    if (res.status === 504) return { error: 'The test took too long. Try fewer years.' };
    if (!res.ok || !json || json.error) return { error: 'The exchange backtest is unavailable right now. Try again later or with fewer years.' };
    return json as PypsxBacktest;
  } catch {
    return { error: 'The test took too long or the connection dropped. Try fewer years.' };
  }
}

export type ArchiveDataset = { name: string; to: string; refreshed: string };
/** What the exchange archive holds and when it was last refreshed (kept 30 minutes). */
export async function fetchArchiveStatus(): Promise<ArchiveDataset[] | null> {
  const key = 'psx_archive_status_v1';
  const hit = readStore<ArchiveDataset[]>(key, 30 * 60 * 1000);
  if (hit) return hit;
  const json = await getJson('/api/pypsx?mode=status');
  if (!Array.isArray(json?.datasets)) return null;
  const rows = json!.datasets as ArchiveDataset[];
  writeStore(key, rows);
  return rows;
}
