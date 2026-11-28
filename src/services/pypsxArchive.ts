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
