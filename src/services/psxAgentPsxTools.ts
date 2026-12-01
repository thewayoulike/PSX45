import { Type } from '@google/genai';
import { fetchCompanyInfo, fetchCompanyAnnouncements, fetchBoardMeetings } from './financials';
import {
  fetchBlockTrades, fetchCorporateActions, fetchFutures, fetchMarketActivity, fetchMarketDepth, fetchStockActivity,
  fetchStockExtras, searchFilings,
} from './pypsxArchive';
import { loadMarketData, type MarketStock } from './marketOverview';
import { insiderTotals, type InsiderReport } from './marketReports';
import { KMI30_SET, KSE100_SET, KMI30, KSE100 } from './indices';
import { getSector, stocksInSector } from './sectors';
import { companyName } from '../utils/psxCompanyProfile';
import { blockTotals, depthSummary, futuresPremium, haircutLabel, limitPosition, openInterestChange, seriesChange } from '../utils/stockExtras';
import { isFundTicker } from '../utils/fundId';

/*
 * PSX knowledge tools for the assistant: company profile, filings, insider deals,
 * exchange trading data (limits, order book, futures, margin, short sales, block deals),
 * long-run earnings, corporate actions, index membership and sectors, and market-wide activity.
 * Every answer is read from the same sources the app's own pages use.
 */

const sym = (v: unknown) => String(v || '').toUpperCase().replace(/^PSX:/, '').trim();
const r2 = (n: number | null | undefined) => n == null || !Number.isFinite(n) ? null : Math.round(n * 100) / 100;
const valid = (s: string) => /^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(s);

export const psxToolDeclarations = [
  {
    name: 'find_company',
    description: "Find PSX tickers by company name or part of it (e.g. 'Tariq Glass', 'fauji', 'bank'). Use whenever the user names a company instead of a ticker, or is unsure of the ticker.",
    parameters: { type: Type.OBJECT, properties: { query: { type: Type.STRING, description: 'Company name, part of a name, or ticker' } }, required: ['query'] },
  },
  {
    name: 'get_stock_overview',
    description: "One-call snapshot of a PSX stock: full name, sector, every index it belongs to, Shariah (KMI) status, price and today's change, day range, volume vs its 30-day average, market cap, free-float value, P/E, dividend yield, returns over 1 week, 1/3/6 months and 1 year, and the 52-week high and low. Call this first for any general question about a PSX company, then add other tools for detail.",
    parameters: { type: Type.OBJECT, properties: { symbol: { type: Type.STRING } }, required: ['symbol'] },
  },
  {
    name: 'get_company_profile',
    description: "Who a PSX company is: full company name, sector, business description, key people (CEO, chairperson, company secretary), address, website, registrar, auditor, fiscal year end, market cap, shares, free float, index membership (KSE-100, KMI-30, Shariah screen), recent dividends and any upcoming board meeting. Use for 'what is X', 'company name of X', 'who runs X', 'is X in the KSE-100'.",
    parameters: { type: Type.OBJECT, properties: { symbol: { type: Type.STRING, description: 'PSX ticker, e.g. TGL' } }, required: ['symbol'] },
  },
  {
    name: 'get_company_announcements',
    description: "A company's PSX filings: the latest announcements (results, board meetings, payouts, notices) with dates and PDF links. Pass `search` to search every filing back to 2004 for a word such as dividend, bonus, right, merger or AGM.",
    parameters: { type: Type.OBJECT, properties: { symbol: { type: Type.STRING }, search: { type: Type.STRING, description: 'Optional word to search all filings since 2004' } }, required: ['symbol'] },
  },
  {
    name: 'get_insider_trades',
    description: "Share deals by a company's directors, executives, their spouses and big shareholders (who, buy or sell, shares, price, value) with buy/sell totals. Leave symbol empty for the biggest insider buyers and sellers across PSX.",
    parameters: { type: Type.OBJECT, properties: { symbol: { type: Type.STRING, description: 'Optional PSX ticker' } } },
  },
  {
    name: 'get_stock_trading_data',
    description: "Exchange trading data for one stock: today's upper/lower price limits and room to each, the live order book (best bids/asks, buyers vs sellers), the exchange's risk haircut and VaR, futures prices vs the share price and open interest, block (big negotiated) deals, margin-trading (MTS) balance, short selling and after-close trades over the last 30 days.",
    parameters: { type: Type.OBJECT, properties: { symbol: { type: Type.STRING } }, required: ['symbol'] },
  },
  {
    name: 'get_long_term_earnings',
    description: 'Yearly sales, profit after tax and EPS for a PSX company back to 2008 from the exchange archive, with long-run EPS growth. Use for long-history or growth questions.',
    parameters: { type: Type.OBJECT, properties: { symbol: { type: Type.STRING } }, required: ['symbol'] },
  },
  {
    name: 'get_corporate_actions',
    description: 'Bonus shares, stock splits and rights issues for a PSX company (ex-dates and terms), plus its cash dividend history.',
    parameters: { type: Type.OBJECT, properties: { symbol: { type: Type.STRING } }, required: ['symbol'] },
  },
  {
    name: 'get_index_and_sector',
    description: "Index and sector lookups: give `symbol` for its sector, sector peers and index membership; give `sector` (e.g. Cement, Commercial Banks) to list every stock in it; give `index` as KSE100 or KMI30 to list its current members.",
    parameters: { type: Type.OBJECT, properties: { symbol: { type: Type.STRING }, sector: { type: Type.STRING }, index: { type: Type.STRING, description: 'KSE100 or KMI30' } } },
  },
  {
    name: 'get_market_activity',
    description: 'Market-wide activity: who is buying Pakistan (foreign vs local investor flows by sector), the largest block deals of the last 30 days, the stocks most bought with borrowed money (margin) and the most sold short this week.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
];

export const PSX_TOOL_LABELS: Record<string, string> = {
  find_company: 'Company search',
  get_stock_overview: 'Stock overview',
  get_company_profile: 'Company profile',
  get_company_announcements: 'Announcements',
  get_insider_trades: 'Insider trades',
  get_stock_trading_data: 'Trading data',
  get_long_term_earnings: 'Long-run earnings',
  get_corporate_actions: 'Corporate actions',
  get_index_and_sector: 'Index & sector',
  get_market_activity: 'Market activity',
};

const settled = async <T,>(p: Promise<T>): Promise<T | null> => { try { return await p; } catch { return null; } };

export async function executePsxTool(name: string, args: any, currentPrice?: (s: string) => number | undefined): Promise<any> {
  const symbol = sym(args?.symbol);
  const needSymbol = () => (!symbol || !valid(symbol)) ? { error: 'Give a valid PSX ticker, e.g. OGDC.' } : null;

  switch (name) {
    case 'find_company': {
      const q = String(args?.query || '').trim().toLowerCase();
      if (q.length < 2) return { error: 'Give at least two letters of the company name.' };
      const stocks = ((await settled(loadMarketData('stocks')))?.data || []) as MarketStock[];
      if (!stocks.length) return { error: 'The PSX stock list is unavailable right now.' };
      return { query: q, ...matchCompanies(stocks, q) };
    }

    case 'get_stock_overview': {
      const bad = needSymbol(); if (bad) return bad;
      const [stocksRes, histRes] = await Promise.all([settled(loadMarketData('stocks')), settled(loadMarketData(`history:${symbol}`))]);
      const st = ((stocksRes?.data || []) as MarketStock[]).find(x => x.symbol === symbol);
      if (!st) return { symbol, error: `${symbol} is not on today's PSX market watch. Check the ticker with find_company.` };
      return stockOverview(st, (histRes?.data || []) as { time: number; price: number }[]);
    }

    case 'get_company_profile': {
      const bad = needSymbol(); if (bad) return bad;
      const [info, meetings] = await Promise.all([settled(fetchCompanyInfo(symbol)), settled(fetchBoardMeetings())]);
      if (!info) return { symbol, error: `No company profile found for ${symbol}. Check the ticker.` };
      const items = Object.fromEntries((info.fundamentals || []).map(s => [s.category, s.items.map(i => `${i.label}: ${i.value}`)]));
      const meeting = (meetings || []).find(m => m.ticker === symbol);
      return {
        symbol,
        company_name: companyName(info) || null,
        sector: getSector(symbol),
        business_description: info.businessDescription || null,
        profile: items,
        index_membership: { kse100: KSE100_SET.has(symbol), kmi30_shariah: KMI30_SET.has(symbol) },
        latest_dividend: info.latestDividend || null,
        recent_dividends: (info.dividendHistory || []).slice(0, 6),
        upcoming_board_meeting: meeting ? { date: new Date(meeting.date).toISOString().slice(0, 10), time: meeting.time, place: meeting.place } : null,
        source: 'PSX company page (dps.psx.com.pk) and pyPSX',
      };
    }

    case 'get_company_announcements': {
      const bad = needSymbol(); if (bad) return bad;
      const search = String(args?.search || '').trim();
      if (search) {
        const found = await settled(searchFilings(symbol, search));
        if (!found) return { symbol, error: 'The filings archive is unavailable right now.' };
        return { symbol, search, matches: found.length, filings: found.slice(0, 25), coverage: 'All PSX filings since 2004, newest first' };
      }
      const list = await settled(fetchCompanyAnnouncements(symbol));
      return { symbol, announcements: (list || []).slice(0, 20).map(a => ({ date: a.date, kind: a.kind, title: a.title, pdf: a.pdfUrl })), source: 'PSX company page' };
    }

    case 'get_insider_trades': {
      const report = (await settled(loadMarketData('insiders')))?.data as InsiderReport | undefined;
      if (!report) return { error: 'Insider records are unavailable right now.' };
      if (symbol) {
        const rows = report.records.filter(r => r.symbol.toUpperCase() === symbol).sort((a, b) => b.date.localeCompare(a.date));
        const t = insiderTotals(rows);
        return {
          symbol, deals: rows.length, bought_pkr: r2(t.buy), sold_pkr: r2(t.sell), net_pkr: r2(t.buy - t.sell),
          records: rows.slice(0, 20).map(r => ({ date: r.date, person: r.person, role: r.role, action: r.action, shares: r.shares, price: r.price, value_pkr: r.value })),
          coverage: report.coverage, note: 'Partial history. Gifts/transfers and unpriced deals are excluded from totals.',
        };
      }
      const t = insiderTotals(report.records.filter(r => r.date >= new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)));
      return { period: 'last 30 days', top_buyers: t.buyers.slice(0, 8).map(b => ({ symbol: b.symbol, bought_pkr: r2(b.buy), deals: b.buyCount })), top_sellers: t.sellers.slice(0, 8).map(s => ({ symbol: s.symbol, sold_pkr: r2(s.sell), deals: s.sellCount })), coverage: report.coverage };
    }

    case 'get_stock_trading_data': {
      const bad = needSymbol(); if (bad) return bad;
      if (isFundTicker(symbol)) return { symbol, error: 'Mutual funds have no exchange trading data.' };
      const [extras, depth, futures, activity, blocks] = await Promise.all([
        settled(fetchStockExtras(symbol)), settled(fetchMarketDepth(symbol)), settled(fetchFutures(symbol)),
        settled(fetchStockActivity(symbol)), settled(fetchBlockTrades()),
      ]);
      const price = currentPrice?.(symbol) || 0;
      const c = extras?.circuit;
      const where = c && price ? limitPosition(price, c.lower, c.upper) : null;
      const book = depth ? depthSummary(depth.bids, depth.asks) : null;
      const near = futures?.contracts[0];
      const deals = (blocks || []).filter(b => b.symbol === symbol);
      const margin = activity?.margin?.series || [], shorts = activity?.shorts?.series || [];
      return {
        symbol, current_price_pkr: price || null,
        price_limits: c ? { date: c.date, lower_pkr: c.lower, upper_pkr: c.upper, yesterday_close_pkr: c.close, room_to_rise_percent: r2(where?.toUpperPct), room_to_fall_percent: r2(where?.toLowerPct), rule: '10% of yesterday’s close or Rs 1, whichever is bigger' } : null,
        order_book: book && book.buyPct != null ? { buyers_percent: r2(book.buyPct), shares_waiting_to_buy: book.buyQty, shares_waiting_to_sell: book.sellQty, best_bid: book.bestBid, best_ask: book.bestAsk, spread_percent: r2(book.spreadPct), top_bids: depth!.bids.slice(0, 5), top_asks: depth!.asks.slice(0, 5) } : 'No orders waiting (market closed or no data)',
        risk: extras?.risk?.latest ? { haircut_percent: extras.risk.latest.haircut, var_percent: extras.risk.latest.var, label: haircutLabel(extras.risk.latest.haircut ?? extras.risk.latest.var), date: extras.risk.latest.date } : null,
        futures: futures && futures.contracts.length ? { date: futures.date, contracts: futures.contracts.map(f => ({ contract: f.contract, price: f.price, vs_share_percent: r2(futuresPremium(f.price, price)) })), open_interest_change_30d_percent: r2(openInterestChange(futures.oi)), nearest_premium_percent: near ? r2(futuresPremium(near.price, price)) : null } : 'No futures contracts for this stock',
        block_deals_30d: deals.length ? { ...blockTotals(deals), deals: deals.slice(0, 10) } : 'None in the last 30 days',
        margin_trading_30d: margin.length > 1 ? { latest: margin[margin.length - 1], change_percent: r2(seriesChange(margin)), measure: activity?.margin?.metric } : 'No margin trading data',
        short_selling_30d: shorts.length ? { latest: shorts[shorts.length - 1], days: shorts.length, total: shorts.reduce((s, x) => s + x.value, 0), measure: activity?.shorts?.metric } : 'No short selling reported',
        after_close_trades_30d: activity?.postClose.slice(0, 10) || [],
        source: 'PSX via pyPSX archive (limits, risk and activity can lag by a day)',
      };
    }

    case 'get_long_term_earnings': {
      const bad = needSymbol(); if (bad) return bad;
      const extras = await settled(fetchStockExtras(symbol));
      const rows = extras?.financials || [];
      if (!rows.length) return { symbol, error: 'No long-run yearly figures in the exchange archive for this company.' };
      const eps = rows.map(r => ({ year: r.year, eps: Number(String(r.eps).replace(/,/g, '')) })).filter(r => Number.isFinite(r.eps)).sort((a, b) => a.year.localeCompare(b.year));
      const first = eps.find(e => e.eps > 0), last = eps[eps.length - 1];
      const years = first && last ? Number(last.year) - Number(first.year) : 0;
      return {
        symbol, years: rows, units: 'Amounts as the exchange archive reports them; EPS in Rs per share.',
        eps_growth_per_year_percent: first && last && years > 0 && last.eps > 0 ? r2((Math.pow(last.eps / first.eps, 1 / years) - 1) * 100) : null,
        growth_period: first && last ? `${first.year}–${last.year}` : null,
        source: 'pyPSX exchange archive',
      };
    }

    case 'get_corporate_actions': {
      const bad = needSymbol(); if (bad) return bad;
      const [actions, info] = await Promise.all([settled(fetchCorporateActions([symbol])), settled(fetchCompanyInfo(symbol))]);
      return {
        symbol,
        bonus_split_rights: actions?.[symbol] || [],
        cash_dividends: (info?.dividendHistory || []).slice(0, 12),
        note: 'Bonus % is extra shares per 100 held; split ratio is new shares per old share.',
      };
    }

    case 'get_index_and_sector': {
      const index = sym(args?.index).replace('-', '');
      if (index === 'KSE100' || index === 'KMI30') {
        const list = index === 'KSE100' ? KSE100 : KMI30;
        return { index, members: list.length, symbols: list };
      }
      const sector = String(args?.sector || '').trim();
      if (sector) {
        const list = stocksInSector(sector);
        return list.length ? { sector, count: list.length, symbols: list } : { sector, error: 'No stocks found for that sector name. Try names like Cement, Commercial Banks, Fertilizer, Oil & Gas Exploration Companies.' };
      }
      const bad = needSymbol(); if (bad) return bad;
      const s = getSector(symbol);
      const peers = stocksInSector(s).filter(t => t !== symbol);
      return { symbol, sector: s, kse100: KSE100_SET.has(symbol), kmi30_shariah: KMI30_SET.has(symbol), sector_peers: peers.slice(0, 40), sector_size: peers.length + 1 };
    }

    case 'get_market_activity': {
      const [flows, blocks, leverage] = await Promise.all([settled(loadMarketData('flows')), settled(fetchBlockTrades()), settled(fetchMarketActivity())]);
      const cells = (flows?.data as { cells?: { sector: string; investor: string; value: number }[]; date?: string } | undefined);
      const equity = (cells?.cells || []).filter(c => c.sector !== 'Debt Market');
      const byInvestor: Record<string, number> = {};
      for (const c of equity) byInvestor[c.investor] = r2((byInvestor[c.investor] || 0) + c.value)!;
      const bySymbol = new Map<string, { value: number; deals: number }>();
      for (const b of blocks || []) { const g = bySymbol.get(b.symbol) || { value: 0, deals: 0 }; g.value += b.value || 0; g.deals++; bySymbol.set(b.symbol, g); }
      return {
        investor_flows: cells?.cells ? { session: cells.date, unit: 'USD million, + is net buying', net_by_investor_group: byInvestor } : 'Unavailable',
        block_deals_30d: blocks ? { total: blockTotals(blocks), biggest: [...bySymbol.entries()].sort((a, b) => b[1].value - a[1].value).slice(0, 8).map(([s, g]) => ({ symbol: s, value_pkr: r2(g.value), deals: g.deals })) } : 'Unavailable',
        most_bought_with_borrowed_money_7d: leverage?.margin?.items.slice(0, 8) || 'Unavailable',
        most_sold_short_7d: leverage?.shorts?.items.slice(0, 8) || 'Unavailable',
      };
    }

    default:
      return undefined;
  }
}

/** Companies whose ticker or name matches the words, best first. */
export function matchCompanies(stocks: MarketStock[], query: string) {
  const q = query.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const scored = stocks.map(st => {
    const n = st.name.toLowerCase(), t = st.symbol.toLowerCase();
    const score = t === q ? 100 : n === q ? 90 : t.startsWith(q) ? 70 : words.every(w => n.includes(w)) ? 50 + (n.startsWith(words[0]) ? 10 : 0) : 0;
    return { st, score };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score || (b.st.marketCap || 0) - (a.st.marketCap || 0));
  return {
    matches: scored.slice(0, 10).map(({ st }) => ({ symbol: st.symbol, name: st.name, sector: st.sector, price_pkr: st.price })),
    note: scored.length ? undefined : 'No listed company matched. Try a shorter part of the name.',
  };
}

/** Price, valuation, returns and 52-week range from the market watch row and daily closes. */
export function stockOverview(st: MarketStock, history: { time: number; price: number }[]) {
  const hist = history.filter(p => p.price > 0).sort((a, b) => a.time - b.time);
  const last = hist[hist.length - 1];
  const back = (days: number) => {
    if (!last) return null;
    const cut = last.time - days * 86400000;
    let then: { price: number } | undefined;
    for (let i = hist.length - 1; i >= 0; i--) if (hist[i].time <= cut) { then = hist[i]; break; }
    return then ? r2((last.price / then.price - 1) * 100) : null;
  };
  const year = last ? hist.filter(p => p.time >= last.time - 365 * 86400000) : [];
  const hi = year.length ? Math.max(...year.map(p => p.price)) : null;
  const lo = year.length ? Math.min(...year.map(p => p.price)) : null;
  return {
    symbol: st.symbol, name: st.name, sector: st.sector, indices: st.indices,
    shariah_compliant: st.indices.some(i => /^KMI/i.test(i)) || KMI30_SET.has(st.symbol),
    shariah_note: 'Based on KMI index membership (KMI-30 / KMI All Share)',
    price_pkr: st.price, change_today_percent: r2(st.change), previous_close_pkr: st.previous, day_high_pkr: st.high, day_low_pkr: st.low,
    volume: st.volume, avg_volume_30d: st.avgVolume30 ?? null,
    market_cap_pkr: st.marketCap, free_float_value_pkr: st.freeFloatCap ? r2(st.freeFloatCap) : null,
    pe_ratio: st.pe ?? null, dividend_yield_percent: st.dividendYield ?? null,
    returns_percent: { '1w': back(7), '1m': back(30), '3m': back(91), '6m': back(182), '1y': back(365) ?? st.changeYear ?? null },
    week52_high_pkr: hi, week52_low_pkr: lo,
    from_52w_high_percent: hi ? r2((st.price / hi - 1) * 100) : null,
    notes: 'P/E and yield are PSX screener figures (left empty when not meaningful). Returns use daily closes adjusted for bonuses and splits.',
    source: 'PSX market watch, screener and daily history',
  };
}
