import { cachedMarketFetch, mapConcurrent } from './marketCache';
import { SECTOR_CODE_MAP } from './sectors';
import { formatDatePK, isPsxMarketHours, todayPK } from '../utils/dates';
import { adjustBars, adjustPoints } from '../utils/priceAdjustment';
import { adjustmentEventsFor } from './pypsxArchive';
import { appendNewerBars, candlesFromTicks, parseIntradayTicks } from '../utils/intradaySession';
import { clipHistory } from '../utils/historyRange';

const TICKER_BLACKLIST = ['READY', 'FUTURE', 'OPEN', 'HIGH', 'LOW', 'CLOSE', 'VOLUME', 'CHANGE', 'SYMBOL', 'SCRIP', 'LDCP', 'MARKET', 'SUMMARY', 'CURRENT', 'SECTOR', 'LISTED IN'];

export type TimeRange = '1D' | '1M' | '6M' | 'YTD' | '1Y' | '3Y' | '5Y' | 'MAX';

// --- KEY STORAGE (legacy no-ops; scraper providers removed — Gemini only in Settings) ---
export const setScrapingApiKey = (_key: string | null) => {};
export const getScrapingApiKey = () => null as string | null;
export const setWebScrapingAIKey = (_key: string | null) => {};
export const getWebScrapingAIKey = () => null as string | null;

// Market data comes only from PSX Tracker's own /api/proxy. Public CORS relays could alter the
// prices shown, so a failed fetch returns null and the app shows the last saved prices with their time.
const fetchWithTimeout = (url: string, options: RequestInit = {}, timeout = 10000) => cachedMarketFetch(url, async () => {
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeout);
    try {
        const response = await fetch(url, { ...options, signal: controller.signal });
        clearTimeout(id);
        return response;
    } catch (error) {
        clearTimeout(id);
        throw error;
    }
});

export const fetchUrlWithFallback = async (targetUrl: string, minLength = 500): Promise<string | null> => {
    try {
        const response = await fetchWithTimeout(`/api/proxy?url=${encodeURIComponent(targetUrl)}`, {}, 10000);
        if (!response.ok) return null;
        const text = await response.text();
        // Ensure we aren't just getting the local Vite index.html fallback
        if (text && text.length > minLength && !text.includes('<title>PSX Portfolio Tracker</title>')) return text;
    } catch { /* Network or hosting check: the caller keeps its last saved data. */ }
    return null;
};

// Scrape Live Data (Fallback for 1D chart)
const fetchLivePriceData = async (symbol: string): Promise<{ time: number; price: number } | null> => {
    try {
        const data = await fetchBatchPSXPrices([symbol]);
        const stock = data[symbol];
        if (stock && stock.price > 0) {
            return {
                time: Date.now(),
                price: stock.price
            };
        }
    } catch (e) { console.error("Live scrap failed", e); }
    return null;
};

// A. FETCH STOCK HISTORY
/**
 * Closing prices from PSX. Raw by default: portfolio maths multiplies real share
 * counts, which already include bonuses and splits. Pass { adjusted: true } for
 * charts and signals, so a split doesn't look like a crash.
 */
export const fetchStockHistory = async (symbol: string, range: TimeRange = '1D', opts: { adjusted?: boolean } = {}): Promise<{ time: number; price: number }[]> => {
    const cleanSymbol = symbol.toUpperCase().replace('PSX:', '').trim();
    
    if (range === '1D') {
        const live = await fetchLivePriceData(cleanSymbol);
        return live ? [live] : [];
    }

    const targetUrl = `https://dps.psx.com.pk/timeseries/eod/${cleanSymbol}`;
    const htmlOrJson = await fetchUrlWithFallback(targetUrl);

    if (htmlOrJson) {
        try {
            const rawData = JSON.parse(htmlOrJson);
            if (rawData && rawData.data && Array.isArray(rawData.data)) {
                const points: { time: number; price: number }[] = rawData.data
                    .map((point: any[]) => {
                        const priceIndex = point.length >= 5 ? 4 : 1;
                        return {
                            time: point[0] * 1000,
                            price: Number(point[priceIndex])
                        };
                    })
                    .sort((a: any, b: any) => a.time - b.time);
                // Adjust the full series first: the ex-date may sit outside the clipped range.
                const series = opts.adjusted ? adjustPoints(points, await adjustmentEventsFor(cleanSymbol)) : points;
                return clipHistory(series, range);
            }
        } catch (e) { /* ignore */ }
    }

    console.warn("History fetch failed. Switching to Live Fallback...");
    const liveCandle = await fetchLivePriceData(cleanSymbol);
    return liveCandle ? [liveCandle] : [];
};

/** Daily OHLCV bar (same fields as pypsx_toolkit.download). */
export interface OhlcBar {
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    /** False when the upstream table did not report volume (distinct from zero). */
    volumeAvailable?: boolean;
}

/**
 * Full historical OHLCV via /api/proxy?ohlc=SYMBOL → PSX POST /historical
 * (equivalent of: pypsx_toolkit.download(symbol, period="1y")).
 */
export const fetchOHLCV = async (symbol: string, opts: { adjusted?: boolean } = {}): Promise<OhlcBar[]> => {
    const adjusted = opts.adjusted !== false;
    const clean = symbol.toUpperCase().replace('PSX:', '').trim();
    if (!clean) return [];
    try {
        const res = await fetchWithTimeout(`/api/proxy?ohlc=${encodeURIComponent(clean)}`, {}, 45000);
        if (res.status === 429) {
            noteHistoryLimit(res);
            return [];
        }
        if (!res.ok) throw new Error(`ohlc ${res.status}`);
        const json = await res.json();
        if (json?.error) throw new Error(json.error);
        const bars = Array.isArray(json?.bars) ? json.bars : [];
        const parsed: OhlcBar[] = bars
            .map((b: any) => ({
                time: Number(b.time),
                open: Number(b.open),
                high: Number(b.high),
                low: Number(b.low),
                close: Number(b.close),
                volume: Number(b.volume) || 0,
                volumeAvailable: b.volumeAvailable !== false && b.volume != null && b.volume !== '' && Number.isFinite(Number(b.volume)),
            }))
            .filter((b: OhlcBar) => b.time > 0 && b.close > 0 && b.high > 0 && b.low > 0 && b.open > 0)
            .sort((a: OhlcBar, b: OhlcBar) => a.time - b.time);
        // Charts and signals: divide prices before a bonus or split by its factor.
        return adjusted ? adjustBars(parsed, await adjustmentEventsFor(clean)) : parsed;
    } catch (e) {
        console.warn('fetchOHLCV failed', e);
        return [];
    }
};

export type IntradayInterval = '1m' | '5m' | '15m' | '30m' | '1h';

const INTRADAY_INTERVAL_MS: Record<IntradayInterval, number> = {
    '1m': 60_000,
    '5m': 300_000,
    '15m': 900_000,
    '30m': 1_800_000,
    '1h': 3_600_000,
};

/** Today's exchange prints, as candles. Empty when the tape is unavailable. */
export async function fetchOfficialSessionCandles(symbol: string, interval: IntradayInterval): Promise<OhlcBar[]> {
    try {
        const raw = await fetchUrlWithFallback(`https://dps.psx.com.pk/timeseries/int/${encodeURIComponent(symbol)}`, 40);
        if (!raw) return [];
        return candlesFromTicks(parseIntradayTicks(raw), INTRADAY_INTERVAL_MS[interval]);
    } catch {
        return [];
    }
}
export type IntradayPeriod = '1d' | '5d' | '1w' | '1mo' | 'all' | 'max';

/**
 * Intraday OHLCV via pyPSX (server keys). Same candles the Colab notebook uses.
 * Available to every app user — keys stay on the server.
 */
export class IntradayFetchError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'IntradayFetchError';
    }
}

export const fetchIntradayOHLCV = async (
    symbol: string,
    interval: IntradayInterval = '5m',
    period: IntradayPeriod = '5d'
): Promise<OhlcBar[]> => {
    const clean = symbol.toUpperCase().replace('PSX:', '').trim();
    if (!clean) return [];
    // Call Python /api/pypsx directly — avoid /api/proxy → self-HTTP to pypsx (502 on Vercel).
    const qs = new URLSearchParams({
        mode: 'intraday',
        symbol: clean,
        interval,
        period,
        t: String(Date.now()),
    });
    const res = await fetchWithTimeout(`/api/pypsx?${qs.toString()}`, {}, 90000);
    let json: any = null;
    try {
        json = await res.json();
    } catch {
        throw new IntradayFetchError(
            `Intraday API returned non-JSON (HTTP ${res.status}). Local: restart Vite. Live: check /api/pypsx deploy.`
        );
    }
    if (!res.ok || json?.error) {
        const session = await fetchOfficialSessionCandles(clean, interval);
        if (session.length >= 2) return session;
        const detail = String(json?.error || json?.hint || `HTTP ${res.status}`);
        throw new IntradayFetchError(detail);
    }
    const bars = Array.isArray(json?.bars) ? json.bars : [];
    const history = bars
        .map((b: any) => ({
            time: Number(b.time),
            open: Number(b.open),
            high: Number(b.high),
            low: Number(b.low),
            close: Number(b.close),
            volume: Number(b.volume) || 0,
        }))
        .filter((b: OhlcBar) => b.time > 0 && b.close > 0 && b.high > 0 && b.low > 0 && b.open > 0)
        .sort((a: OhlcBar, b: OhlcBar) => a.time - b.time);
    const session = await fetchOfficialSessionCandles(clean, interval);
    return appendNewerBars(history, session);
};

/**
 * Live prices via pypsx.get_quote (server keys). Returns { SYMBOL: price }.
 * Empty object on failure — callers should keep market-watch / OHLC backup.
 */
export const fetchPypsxQuotes = async (symbols: string[]): Promise<Record<string, number>> => {
    const unique = [...new Set(
        symbols
            .map(s => (s || '').toUpperCase().replace(/^PSX:/, '').trim())
            .filter(s => s && !s.startsWith('MF:'))
    )].sort();
    if (unique.length === 0) return {};
    if (unique.length > 20) {
        const result: Record<string, number> = {};
        const batches: string[][] = [];
        for (let i = 0; i < unique.length; i += 20) batches.push(unique.slice(i, i + 20));
        for (const batch of await mapConcurrent(batches, 3, fetchPypsxQuotes)) Object.assign(result, batch);
        return result;
    }
    try {
        const qs = new URLSearchParams({
            mode: 'quotes',
            symbols: unique.join(','),
        });
        const res = await fetchWithTimeout(`/api/pypsx?${qs.toString()}`, {}, 60000);
        const json = await res.json().catch(() => ({}));
        if (!res.ok && !json?.quotes) return {};
        const { quotesPayloadToPriceMap } = await import('../utils/priceOverlay');
        return quotesPayloadToPriceMap(json);
    } catch (e) {
        console.warn('fetchPypsxQuotes failed', e);
        return {};
    }
};

/** Refresh KSE-100 / KMI-30 constituents from pypsx (no API key). */
export const fetchPypsxIndexSymbols = async (): Promise<{ KSE100?: string[]; KMI30?: string[]; sectors?: Record<string, string> }> => {
    try {
        const qs = new URLSearchParams({ mode: 'indices' });
        const res = await fetchWithTimeout(`/api/pypsx?${qs.toString()}`, {}, 30000);
        const json = await res.json().catch(() => ({}));
        if (!res.ok || json?.error) return {};
        return {
            KSE100: Array.isArray(json.KSE100) ? json.KSE100.map((s: string) => String(s).toUpperCase()) : undefined,
            KMI30: Array.isArray(json.KMI30) ? json.KMI30.map((s: string) => String(s).toUpperCase()) : undefined,
            sectors: json.sectors && typeof json.sectors === 'object' ? json.sectors as Record<string, string> : undefined,
        };
    } catch (e) {
        console.warn('fetchPypsxIndexSymbols failed', e);
        return {};
    }
};

/**
 * Last candle close from the same PSX /historical feed the chart uses.
 * During a live session that bar's close usually tracks the broker quote more
 * closely than the market-watch CURRENT column Sync scrapes.
 *
 * Fetches a few symbols per refresh and remembers them, so a large book stays inside the proxy limit.
 */
const previousCloses: Record<string, number> = {};
const CLOSE_MEMORY_MS = 5 * 60 * 1000;
const CLOSES_PER_REFRESH = 8;
const rememberedCloses = new Map<string, { at: number; close: number; prev: number }>();
let historyPausedUntil = 0;

function noteHistoryLimit(res: Response) {
    const retryHeader = res.headers.get('Retry-After');
    const seconds = retryHeader && /^\d+$/.test(retryHeader) ? Number(retryHeader) : 60;
    const firstThisWindow = Date.now() >= historyPausedUntil;
    historyPausedUntil = Date.now() + Math.max(1000, seconds * 1000);
    if (firstThisWindow) console.warn('fetchOHLCV failed', new Error('ohlc 429'));
}

export function latestPreviousCloses(): Record<string, number> {
    return { ...previousCloses };
}

export const fetchLatestCloses = async (
    symbols: string[],
    concurrency = 4
): Promise<Record<string, number>> => {
    const unique = [...new Set(
        symbols
            .map(s => (s || '').toUpperCase().replace(/^PSX:/, '').trim())
            .filter(s => s && !s.startsWith('MF:'))
    )].sort();
    const out: Record<string, number> = {};
    if (unique.length === 0) return out;

    const marketOpen = isPsxMarketHours();
    const now = Date.now();
    const fresh: string[] = [];
    for (const sym of unique) {
        const saved = rememberedCloses.get(sym);
        if (saved && now - saved.at < CLOSE_MEMORY_MS) {
            if (saved.prev > 0) previousCloses[sym] = saved.prev;
            if (saved.close > 0) out[sym] = saved.close;
            continue;
        }
        fresh.push(sym);
    }
    const batch = fresh.slice(0, CLOSES_PER_REFRESH);
    for (let i = 0; i < batch.length; i += concurrency) {
        if (Date.now() < historyPausedUntil) break;
        const chunk = batch.slice(i, i + concurrency);
        await Promise.all(chunk.map(async (sym) => {
            // Raw: the day's change compares against the exchange's own previous close.
            const bars = await fetchOHLCV(sym, { adjusted: false });
            const last = bars[bars.length - 1];
            const prev = bars.length >= 2 ? bars[bars.length - 2] : null;
            const prevClose = prev && prev.close > 0 ? prev.close : 0;
            if (prevClose > 0) previousCloses[sym] = prevClose;
            if (!last || !(last.close > 0)) return;
            const barDay = formatDatePK(new Date(last.time > 1e12 ? last.time : last.time * 1000));
            const close = !marketOpen || barDay === todayPK() ? last.close : 0;
            if (close > 0) out[sym] = close;
            if (close > 0 || prevClose > 0) rememberedCloses.set(sym, { at: Date.now(), close, prev: prevClose });
        }));
    }
    return out;
};

export interface ChartAnalysisPoint {
    time: number;
    close: number;
    upper: number;
    middle: number;
    lower: number;
    rsi: number;
    macd?: number;
    macdSignal?: number;
    macdHist?: number;
}

/** Bollinger Bands + RSI + MACD via pypsx_toolkit (Python). */
export const fetchChartAnalysis = async (
    symbol: string,
    period: string = '6mo'
): Promise<ChartAnalysisPoint[]> => {
    const clean = symbol.toUpperCase().replace('PSX:', '').trim();
    if (!clean) return [];
    try {
        const res = await fetchWithTimeout(
            `/api/proxy?analysis=${encodeURIComponent(clean)}&period=${encodeURIComponent(period)}`,
            {},
            60000
        );
        if (!res.ok) throw new Error(`analysis ${res.status}`);
        const json = await res.json();
        if (json?.error) throw new Error(json.error);
        const points = Array.isArray(json?.points) ? json.points : [];
        return points
            .map((p: any) => ({
                time: Number(p.time),
                close: Number(p.close),
                upper: Number(p.upper),
                middle: Number(p.middle),
                lower: Number(p.lower),
                rsi: Number(p.rsi),
                macd: p.macd != null ? Number(p.macd) : undefined,
                macdSignal: p.macdSignal != null ? Number(p.macdSignal) : undefined,
                macdHist: p.macdHist != null ? Number(p.macdHist) : undefined,
            }))
            .filter(
                (p: ChartAnalysisPoint) =>
                    p.time > 0 &&
                    p.close > 0 &&
                    (Number.isFinite(p.rsi) || Number.isFinite(p.macd))
            )
            .sort((a: ChartAnalysisPoint, b: ChartAnalysisPoint) => a.time - b.time);
    } catch (e) {
        console.warn('fetchChartAnalysis failed', e);
        return [];
    }
};

const parsePsxTimeseries = (raw: string): { time: number; price: number }[] => {
    try {
        const rawData = JSON.parse(raw);
        if (!rawData?.data || !Array.isArray(rawData.data)) return [];
        return rawData.data
            .map((point: any[]) => {
                const priceIndex = point.length >= 5 ? 4 : 1;
                return { time: Number(point[0]) * 1000, price: Number(point[priceIndex]) };
            })
            .filter((p: { time: number; price: number }) => p.time > 0 && p.price > 0)
            .sort((a: { time: number }, b: { time: number }) => a.time - b.time);
    } catch {
        return [];
    }
};

/** Live index level + today's change vs previous session close. */
export const fetchIndexQuote = async (symbol: string): Promise<{ value: number; changePct: number | null; asOfDate: string } | null> => {
    const clean = symbol.toUpperCase().replace('PSX:', '').trim();
    const [intRaw, eodRaw] = await Promise.all([
        fetchUrlWithFallback(`https://dps.psx.com.pk/timeseries/int/${clean}`, 20),
        fetchUrlWithFallback(`https://dps.psx.com.pk/timeseries/eod/${clean}`, 20),
    ]);
    const intra = intRaw ? parsePsxTimeseries(intRaw) : [];
    const eod = eodRaw ? parsePsxTimeseries(eodRaw) : [];
    const lastIntra = intra.length ? intra[intra.length - 1] : null;
    const lastEod = eod.length ? eod[eod.length - 1] : null;
    const latest = lastIntra && (!lastEod || lastIntra.time >= lastEod.time) ? lastIntra : lastEod;
    const live = latest?.price || 0;
    if (!live) return null;
    const asOfDate = formatDatePK(new Date(latest!.time));
    const prevClose = [...eod].reverse().find(point => formatDatePK(new Date(point.time)) < asOfDate)?.price || 0;

    const changePct = prevClose > 0 ? ((live - prevClose) / prevClose) * 100 : null;
    return { value: live, changePct, asOfDate };
};

// B. FETCH BATCH PRICES (Sync PSX)
export const fetchBatchPSXPrices = async (tickers: string[]): Promise<Record<string, { price: number, sector: string, ldcp: number, high: number, low: number, volume: number, listedIn: string }>> => {
    const results: Record<string, any> = {};
    const targetUrl = `https://dps.psx.com.pk/market-watch`;
    const targetTickers = new Set(tickers.map(t => t.trim().toUpperCase()));

    const html = await fetchUrlWithFallback(targetUrl);

    if (html && html.length > 500) {
        parseMarketWatchTable(html, results, targetTickers);
    }

    return results;
};

// B2. FETCH EVERY SYMBOL ON THE MARKET-WATCH BOARD (whole-market sync, one request)
export const fetchAllPSXPrices = async (): Promise<Record<string, { price: number, sector: string, ldcp: number, high: number, low: number, volume: number, listedIn: string }>> => {
    const results: Record<string, any> = {};
    const targetUrl = `https://dps.psx.com.pk/market-watch`;

    const html = await fetchUrlWithFallback(targetUrl);

    if (html && html.length > 500) {
        parseMarketWatchTable(html, results, null); // null = grab all symbols
    }

    return results;
};

// C. FETCH TOP VOLUME STOCKS (Ticker)
export const fetchTopVolumeStocks = async (): Promise<{ symbol: string; price: number; change: number; volume: number }[]> => {
    const targetUrl = `https://dps.psx.com.pk/market-watch`;
    const html = await fetchUrlWithFallback(targetUrl);

    if (!html || html.length < 500) return [];

    const stocks: { symbol: string; price: number; change: number; volume: number }[] = [];
    
    try {
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, "text/html");
        const tables = doc.querySelectorAll("table");

        tables.forEach(table => {
            const rows = table.querySelectorAll("tr");
            if (rows.length < 2) return;
            
            const headerCells = rows[0].querySelectorAll("th, td");
            const colMap = { SYMBOL: -1, PRICE: -1, CHANGE: -1, VOLUME: -1 };

            headerCells.forEach((cell, idx) => {
                const txt = cell.textContent?.trim().toUpperCase() || "";
                if (txt === 'SYMBOL' || txt === 'SCRIP') colMap.SYMBOL = idx;
                if (txt === 'CURRENT' || txt === 'PRICE' || txt === 'RATE') colMap.PRICE = idx;
                if (txt === 'CHANGE' || txt === 'NET CHANGE') colMap.CHANGE = idx;
                if (txt.includes('VOL') || txt === 'VOLUME') colMap.VOLUME = idx;
            });

            if (colMap.SYMBOL === -1 || colMap.PRICE === -1) {
                colMap.SYMBOL = 0;
                colMap.PRICE = 5;
                colMap.CHANGE = 6;
                colMap.VOLUME = 7;
            }

            rows.forEach((row, rIdx) => {
                if (rIdx === 0) return; 

                const cols = row.querySelectorAll("td");
                const maxIndex = Math.max(colMap.SYMBOL, colMap.PRICE, colMap.CHANGE, colMap.VOLUME);
                if (cols.length <= maxIndex) return; 

                let symbol = "";
                const symCell = cols[colMap.SYMBOL];
                const anchor = symCell.querySelector('a');
                if (anchor) {
                    symbol = anchor.textContent?.trim().toUpperCase() || "";
                } else {
                    const rawText = symCell.textContent?.trim().toUpperCase() || "";
                    symbol = rawText.split(/[\s-]/)[0]; 
                }

                if (!symbol || TICKER_BLACKLIST.includes(symbol) || symbol.length > 8 || !isNaN(Number(symbol))) return;

                const priceText = cols[colMap.PRICE]?.textContent?.trim().replace(/,/g, '');
                const price = parseFloat(priceText || '0');

                const changeText = cols[colMap.CHANGE]?.textContent?.trim().replace(/,/g, '');
                const change = parseFloat(changeText || '0');

                const volText = cols[colMap.VOLUME]?.textContent?.trim().replace(/,/g, '');
                const volume = parseFloat(volText || '0');

                if (price > 0 && volume > 0) {
                    stocks.push({ symbol, price, change, volume });
                }
            });
        });

        return stocks.sort((a, b) => b.volume - a.volume).slice(0, 20);
    } catch (e) {
        console.error("Ticker Parse Error:", e);
        return [];
    }
};

// targetTickers = null means "match EVERY symbol on the board" (whole-market sync).
const parseMarketWatchTable = (html: string, results: Record<string, any>, targetTickers: Set<string> | null) => {
    try {
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, "text/html");
        const tables = doc.querySelectorAll("table");
        if (tables.length === 0) return;

        tables.forEach(table => {
            const rows = table.querySelectorAll("tr");
            if (rows.length < 2) return;

            const colMap = { SYMBOL: -1, PRICE: -1, SECTOR: -1, LISTEDIN: -1, LDCP: -1, HIGH: -1, LOW: -1, VOLUME: -1 };
            
            const headerRow = rows[0];
            const cells = headerRow.querySelectorAll("th, td");
            cells.forEach((cell, idx) => {
                const txt = cell.textContent?.trim().toUpperCase() || "";
                if (txt === 'SYMBOL' || txt === 'SCRIP') colMap.SYMBOL = idx;
                if (txt.includes('CURRENT') || txt === 'PRICE' || txt === 'RATE') colMap.PRICE = idx;
                if (txt === 'SECTOR') colMap.SECTOR = idx;
                if (txt === 'LISTED IN' || txt.includes('LISTED')) colMap.LISTEDIN = idx; // MAPS THE LISTED IN COLUMN
                if (txt === 'LDCP' || txt === 'PREV') colMap.LDCP = idx;
                if (txt === 'HIGH') colMap.HIGH = idx;
                if (txt === 'LOW') colMap.LOW = idx;
                if (txt.includes('VOL')) colMap.VOLUME = idx;
            });

            if (colMap.SYMBOL === -1) { 
                colMap.SYMBOL = 0; colMap.SECTOR = 1; colMap.LDCP = 1; 
                colMap.HIGH = 3; colMap.LOW = 4; 
                colMap.PRICE = 5; colMap.VOLUME = 7; 
            }

            let currentGroupHeader = "Unknown Sector";

            rows.forEach(row => {
                const cols = row.querySelectorAll("td");
                if (cols.length === 1 || (cols.length > 0 && cols.length < 4)) {
                    const text = cols[0]?.textContent?.trim();
                    if (text && text.length > 3 && !TICKER_BLACKLIST.includes(text.toUpperCase())) {
                        currentGroupHeader = text;
                    }
                    return; 
                }

                if (!cols[colMap.SYMBOL] || !cols[colMap.PRICE]) return;

                const symCell = cols[colMap.SYMBOL];
                let symbolText = symCell.querySelector('a')?.textContent?.trim().toUpperCase() || "";
                if (!symbolText) {
                    // Read text from an inert copy. Upstream HTML is never put into the live page.
                    const cell = symCell.cloneNode(true) as Element;
                    cell.querySelectorAll('br').forEach(br => br.replaceWith(' '));
                    symbolText = (cell.textContent || "").toUpperCase().replace(/\s+/g, ' ').trim();
                }
                
                let matchedTicker: string | null = null;
                if (targetTickers === null) {
                    // Whole-market mode: take the first token of the symbol cell as the ticker.
                    const sym = symbolText.split(/\s+/)[0];
                    if (sym && !TICKER_BLACKLIST.includes(sym) && sym.length <= 12 && !results[sym]) {
                        matchedTicker = sym;
                    }
                } else {
                    for (const ticker of targetTickers) {
                        if (symbolText === ticker || symbolText.startsWith(ticker + ' ')) {
                            matchedTicker = ticker; break;
                        }
                    }
                }

                if (!matchedTicker) return;

                const getVal = (idx: number) => {
                    if (idx === -1 || !cols[idx]) return 0;
                    const val = parseFloat(cols[idx].textContent?.trim().replace(/,/g, '') || '0');
                    return isNaN(val) ? 0 : val;
                };

                const price = getVal(colMap.PRICE);
                const high = colMap.HIGH !== -1 ? getVal(colMap.HIGH) : price;
                const low = colMap.LOW !== -1 ? getVal(colMap.LOW) : price;
                const volume = colMap.VOLUME !== -1 ? getVal(colMap.VOLUME) : 0;
                let ldcp = colMap.LDCP !== -1 ? getVal(colMap.LDCP) : 0;

                let sector = currentGroupHeader;
                if (colMap.SECTOR !== -1 && cols[colMap.SECTOR]) {
                    const secText = cols[colMap.SECTOR].textContent?.trim();
                    if (secText) sector = SECTOR_CODE_MAP[secText] || secText;
                }

                // --- EXTRACT LISTED IN STRING ---
                let listedIn = "";
                if (colMap.LISTEDIN !== -1 && cols[colMap.LISTEDIN]) {
                    listedIn = cols[colMap.LISTEDIN].textContent?.trim() || "";
                }

                if (price > 0) { 
                    results[matchedTicker] = { price, sector, ldcp, high, low, volume, listedIn };
                    
                    // --- DEBUG LOG ADDED HERE ---
                    console.log(`[PSX Scraper] Parsed ${matchedTicker}:`, { price, listedIn });
                }
            });
        });
    } catch (e) { console.error("Error parsing HTML", e); }
};
