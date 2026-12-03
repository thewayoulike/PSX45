import { GoogleGenAI, Type } from "@google/genai";
import { loadHeadlineMood } from './headlineMood';
import { Holding, PortfolioStats, RealizedTrade, Transaction } from '../types';
import { fetchStockHistory, fetchBatchPSXPrices, fetchTopVolumeStocks, fetchOHLCV } from './psxData';
import { fetchCompanyFundamentals, fetchDividendsForScan } from './financials';
import { fetchBalanceSheetViaSearch, BalanceSheetYear, generateWithFallback } from './gemini';
import { computeSignal, computeTradePlan } from '../utils/indicators';
import { formatDailyScanForAgent, loadDailyScan } from './scanBot';
import { formatIntradayForAgent, loadIntradaySummary } from '../features/tradingLab/intradaySetups';
import { executePsxTool, psxToolDeclarations } from './psxAgentPsxTools';
import { remoteChat, hasRemoteKey, PROVIDER_NAME, NO_AI_MESSAGE, chromeAiStatus, chromePrompt, toJsonSchema, type ChatMessage, type RemoteAi } from './aiBackup';
import { runStrategyBacktest, compareStrategies, bestComparable, filterBarsByLookback, STRATEGY_LABELS, BACKTEST_STRATEGIES, MIN_COMPARABLE_TRADES, BacktestStrategy } from '../utils/strategyBacktest';

/* =============================================================================
   PSX AI AGENT
   A tool-calling agent that can actually look things up before answering:
   the user's own portfolio, live PSX prices, technical signals, dividends and
   company fundamentals. Runs on the user's own Gemini key.
   ============================================================================= */

export interface AgentContext {
  holdings: Holding[];
  stats: PortfolioStats;
  realizedTrades: RealizedTrade[];
  transactions: Transaction[];
}

export interface AgentMessage {
  role: 'user' | 'model';
  text: string;
  /** names of tools the agent ran to produce this answer (for the UI trace) */
  toolsUsed?: string[];
  /** which backup AI answered, when Gemini did not */
  via?: string;
}

export const SYSTEM_INSTRUCTION = `You are the PSX Assistant — an expert analyst for the Pakistan Stock Exchange, built into a user's own portfolio tracker.

TOOLS
You have tools to read the user's real portfolio and fetch live PSX market data.
ALWAYS call the relevant tool before answering questions about the user's holdings,
prices, signals, dividends or fundamentals. Never guess a number you could look up,
and never invent a price, ticker or figure. If a tool returns nothing useful, say so plainly.

PSX KNOWLEDGE TOOLS — use them for anything about a listed company or the exchange:
- The user names a company rather than a ticker, or you are unsure of the ticker: find_company.
- Any general question about one company ("tell me about X", "is X a good dividend stock", "how has X done"): start with
  get_stock_overview, then add get_company_profile and whichever tools below fit. Combine several tools in one answer.
- Company name, sector, what it does, key people, auditor, market cap, shares, index membership: get_company_profile.
- Filings, results notices, board meetings, payouts, or searching old filings by a word: get_company_announcements.
- Directors and big shareholders buying or selling: get_insider_trades.
- Today's price limits, order book, risk haircut, futures, block deals, margin trading, short selling, after-close trades: get_stock_trading_data.
- Earnings back to 2008 and long-run EPS growth: get_long_term_earnings.
- Bonus shares, splits, rights and dividend history: get_corporate_actions.
- Sector of a stock, its sector peers, every stock in a sector, KSE-100 or KMI-30 members: get_index_and_sector.
- Foreign vs local investor flows, biggest block deals, most margin-bought or shorted stocks: get_market_activity.
Never say a fact about a PSX company is unavailable until you have tried the matching tool. If a tool truly has no
answer, say which source you checked.

PSX BASICS (general reference; tools give the live figures)
- Sessions (Pakistan time): Monday to Thursday 09:32-15:30; Friday 09:17-12:00 and 14:32-16:30 with a midday break (pre-open orders shortly before each start); shorter hours in Ramadan. Closed on
  weekends and public holidays.
- Daily price limit: a share can move at most 10% from the previous close, or Rs 1, whichever is bigger. A share stuck at
  the limit is "locked" (upper or lower circuit).
- Main indices: KSE-100 (100 large companies), KSE-30, All Share, and the Shariah-compliant KMI-30 and KMI All Share.
- Trading charges: broker commission (often about 0.15% of value) plus sales tax on it, CDC charges, and small PSX,
  SECP and NCCPL fees, on both buy and sell.
- Taxes: capital gains tax on profits and withholding tax on cash dividends (commonly 15% for active tax filers and
  higher for non-filers). Rates change with each budget, so tell the user to confirm the current rate.
- Bonus shares add shares at no cost; a split divides each share; a rights issue lets holders buy new shares at a set
  price. Book closure and ex-dates decide who qualifies for a payout.
- Account opening, settlement, margin products (MTS) and short selling all go through a PSX broker and CDC; details
  vary by broker.
State rules from this list plainly, and say "check with your broker" where details vary.

For Market Signals summaries, call get_daily_scan first. For the Intraday Scan, call get_intraday_setups first and lead with each setup type's track record (say when a sample is too small). For backtest questions on a single
symbol, use run_strategy_backtest; to find which approach has worked best on a symbol, use
compare_strategies. When asked why a stock moved or what the news says about it, call
get_news_mood. These tools use deterministic PSX data — no guessing.

STYLE
- Be concise and specific. Lead with the answer, then the reasoning.
- Always cite the actual numbers you retrieved (price, %, weight, RSI, etc.).
- Use PKR / Rs. for money and keep percentages to 2 decimals.
- Format with short paragraphs or compact bullet lists. No large tables.
- If the user asks something you have no tool for (e.g. macro news), say what you
  do and don't know rather than speculating.

DATA SOURCES
- PSX's official page publishes ONLY sales, profit after taxation and EPS. It has no
  balance sheet, so book value, equity, liabilities, current assets/liabilities,
  inventory and free cash flow come from secondary web sources.
- When you cite a balance-sheet figure, name its source and note it should be
  verified against the annual report. Never present a secondary figure as official.
- If a figure genuinely isn't available, say "not available" — never estimate one.

BOUNDARIES
- You are a research assistant, not a financial advisor. Do not give direct
  "buy this" / "sell this" instructions and do not predict future prices.
- You MAY explain what technical indicators currently show, what a trade plan's
  levels are, and what risks a portfolio's structure carries — that is analysis.
- Frame suggestions as things to consider or research, and remind the user that
  decisions are theirs. Keep disclaimers to one short sentence, not a wall of text.`;

/* ------------------------------- tool schema ------------------------------- */

export const functionDeclarations = [
  ...psxToolDeclarations,
  {
    name: "get_portfolio_summary",
    description: "Overall snapshot of the user's portfolio: market value, cost basis, unrealized/realized P&L, dividends, fees, free cash, sector mix and win rate.",
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: "get_holdings",
    description: "List every current holding with quantity, average cost, current price, market value, portfolio weight % and unrealized P&L %.",
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: "get_holding_detail",
    description: "Detailed view of ONE ticker the user holds or has traded: position, average cost, P&L, and its full transaction history (buys, sells, dividends).",
    parameters: {
      type: Type.OBJECT,
      properties: { ticker: { type: Type.STRING, description: "PSX symbol, e.g. MACTER" } },
      required: ["ticker"],
    },
  },
  {
    name: "get_realized_performance",
    description: "The user's closed/realized trades: total realized P&L, CGT, number of trades, win rate, best and worst exits.",
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: "get_live_price",
    description: "Current live PSX market data for one or more symbols: last price, previous close (LDCP), day change %, day high/low and volume.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbols: { type: Type.ARRAY, items: { type: Type.STRING }, description: "PSX symbols, e.g. ['ENGRO','LUCK']" },
      },
      required: ["symbols"],
    },
  },
  {
    name: "get_technical_analysis",
    description: "Technical analysis for a PSX symbol: overall verdict (STRONG BUY..STRONG SELL), indicator votes (SMA/EMA/RSI/MACD/momentum), RSI, SMA20/50, plus a trade plan with buy range, stop loss, take-profit targets, support and resistance.",
    parameters: {
      type: Type.OBJECT,
      properties: { symbol: { type: Type.STRING, description: "PSX symbol, e.g. OGDC" } },
      required: ["symbol"],
    },
  },
  {
    name: "get_price_history",
    description: "Historical closing prices for a PSX symbol over a range, with the period's change %, high and low. Use for trend or performance questions.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: { type: Type.STRING },
        range: { type: Type.STRING, enum: ["1D", "1M", "6M", "YTD", "1Y", "3Y", "5Y"], description: "Defaults to 1M" },
      },
      required: ["symbol"],
    },
  },
  {
    name: "get_index_performance",
    description: "Current level and recent change of the KSE-100 and KMI-30 indices. Use to compare the user's portfolio against the market.",
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: "get_upcoming_dividends",
    description: "Recent and upcoming PSX dividend announcements (ex-dates and per-share amounts), optionally filtered to only stocks the user holds.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        only_my_holdings: { type: Type.BOOLEAN, description: "If true, only dividends for stocks the user owns. Default true." },
      },
    },
  },
  {
    name: "get_company_fundamentals",
    description: "Company financials for a PSX symbol. Returns the income statement (sales, profit after taxation, EPS, margins) from PSX's official page, PLUS balance-sheet items (book value per share, total equity, total/current assets and liabilities, inventory, free cash flow) gathered from secondary web sources, since PSX does not publish balance sheets. Always tell the user which figures came from PSX and which came from secondary sources.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: { type: Type.STRING },
        include_balance_sheet: { type: Type.BOOLEAN, description: "Set false to skip the slower web search and return only PSX income-statement data. Default true." },
      },
      required: ["symbol"],
    },
  },
  {
    name: "get_market_movers",
    description: "Today's most actively traded PSX stocks by volume, with price and change %.",
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: "get_daily_scan",
    description: "Latest Market Signals scan results: multi-indicator or RSI-oversold hits (indexes, watchlist, top volume, or a single ticker). Each hit has the rating, entry range, stop loss, take profits TP1-TP3 with gain % and reward-to-risk, support/resistance, RSI, moving averages and pre-computed risk_flags. Reads the user's last persisted scan. Call before summarizing scan hits, and quote its stop loss and take-profit levels exactly.",
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: "get_intraday_setups",
    description: "Latest Intraday Scan from Intraday Trading Lab: today's setups (opening-range breakout, volume surge, back above the day's average price, pullback after a strong open, near the upper limit, strong close for next day) with entry, stop and target, plus each setup type's track record (how often past signals reached target or stop first, average result after PSX charges, sample size). Call before summarizing or judging intraday setups; quote levels exactly and weigh each setup by its record.",
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: "run_strategy_backtest",
    description: "Walk-forward backtest on PSX daily OHLC for one symbol, after PSX trading charges. Returns trade count, win rate, compounded return, buy-and-hold comparison, max drawdown, profit factor and Sharpe. Uses deterministic rules — not live trading.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: { type: Type.STRING, description: "PSX ticker, e.g. OGDC" },
        strategy: {
          type: Type.STRING,
          description: `${BACKTEST_STRATEGIES.join(' | ')}. Default rsi_oversold.`,
        },
        lookback_days: { type: Type.NUMBER, description: "Days of history, default 365." },
      },
      required: ["symbol"],
    },
  },
  {
    name: "compare_strategies",
    description: "Runs every backtest strategy on one PSX symbol with the same window, stop, target and PSX charges, and ranks them. Use when the user asks which strategy or approach works best on a stock.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: { type: Type.STRING, description: "PSX ticker, e.g. OGDC" },
        lookback_days: { type: Type.NUMBER, description: "Days of history, default 365." },
      },
      required: ["symbol"],
    },
  },
  {
    name: "get_news_mood",
    description: "Past 7 days of Pakistani news headlines about one PSX company, each marked good, bad or neutral by word rules, with an overall mood. Use when the user asks about news, or whether a price move came with news.",
    parameters: {
      type: Type.OBJECT,
      properties: { symbol: { type: Type.STRING, description: "PSX ticker, e.g. OGDC" } },
      required: ["symbol"],
    },
  },
];

/* ----------------------------- tool execution ----------------------------- */

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export const executeTool = async (name: string, args: any, ctx: AgentContext): Promise<any> => {
  const { holdings, stats, realizedTrades, transactions } = ctx;
  const totalValue = stats.totalValue || 0;

  switch (name) {
    case "get_portfolio_summary": {
      const sectorMap: Record<string, number> = {};
      holdings.forEach(h => {
        const s = h.sector || 'Other';
        sectorMap[s] = (sectorMap[s] || 0) + h.currentPrice * h.quantity;
      });
      const real = realizedTrades.filter(t => t.ticker && t.ticker !== 'PREV-PNL');
      const wins = real.filter(t => t.profit > 0).length;
      return {
        currency: "PKR",
        market_value: r2(totalValue),
        cost_basis: r2(stats.totalCost),
        unrealized_pl: r2(stats.unrealizedPL),
        unrealized_pl_percent: r2(stats.unrealizedPLPercent),
        realized_pl_net_of_cgt: r2(stats.netRealizedPL),
        dividends_received: r2(stats.totalDividends),
        total_fees_and_taxes: r2((stats.totalCommission || 0) + (stats.totalSalesTax || 0) + (stats.totalCDC || 0) + (stats.totalOtherFees || 0) + (stats.totalCGT || 0)),
        free_cash: r2(stats.freeCash),
        todays_pl: r2(stats.dailyPL),
        todays_pl_percent: r2(stats.dailyPLPercent),
        holdings_count: holdings.length,
        closed_trades: real.length,
        win_rate_percent: real.length ? r2((wins / real.length) * 100) : null,
        sector_weights: Object.entries(sectorMap)
          .map(([sector, v]) => ({ sector, weight_percent: totalValue > 0 ? r2((v / totalValue) * 100) : 0 }))
          .sort((a, b) => b.weight_percent - a.weight_percent),
      };
    }

    case "get_holdings": {
      if (!holdings.length) return { holdings: [], note: "The user currently has no open holdings." };
      return {
        currency: "PKR",
        holdings: holdings.map(h => {
          const val = h.currentPrice * h.quantity;
          const cost = h.avgPrice * h.quantity;
          return {
            ticker: h.ticker,
            sector: h.sector || 'Other',
            quantity: h.quantity,
            avg_cost: r2(h.avgPrice),
            current_price: r2(h.currentPrice),
            market_value: r2(val),
            weight_percent: totalValue > 0 ? r2((val / totalValue) * 100) : 0,
            unrealized_pl: r2(val - cost),
            unrealized_pl_percent: cost > 0 ? r2(((val - cost) / cost) * 100) : 0,
          };
        }).sort((a, b) => b.weight_percent - a.weight_percent),
      };
    }

    case "get_holding_detail": {
      const t = String(args?.ticker || '').trim().toUpperCase();
      const h = holdings.find(x => x.ticker.toUpperCase() === t);
      const txs = transactions.filter(x => x.ticker?.toUpperCase() === t);
      const closed = realizedTrades.filter(x => x.ticker?.toUpperCase() === t);
      if (!h && txs.length === 0) return { error: `The user has no holdings or transactions for ${t}.` };
      const val = h ? h.currentPrice * h.quantity : 0;
      const cost = h ? h.avgPrice * h.quantity : 0;
      return {
        ticker: t,
        currency: "PKR",
        open_position: h ? {
          quantity: h.quantity,
          avg_cost: r2(h.avgPrice),
          current_price: r2(h.currentPrice),
          market_value: r2(val),
          unrealized_pl: r2(val - cost),
          unrealized_pl_percent: cost > 0 ? r2(((val - cost) / cost) * 100) : 0,
          sector: h.sector || 'Other',
        } : null,
        realized: {
          trades: closed.length,
          total_pl: r2(closed.reduce((s, x) => s + x.profit, 0)),
        },
        transactions: txs
          .slice()
          .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
          .slice(0, 40)
          .map(x => ({ date: x.date, type: x.type, quantity: x.quantity, price: r2(x.price), broker: x.broker || null })),
      };
    }

    case "get_realized_performance": {
      const real = realizedTrades.filter(t => t.ticker && t.ticker !== 'PREV-PNL');
      if (!real.length) return { note: "No closed trades yet." };
      const wins = real.filter(t => t.profit > 0);
      const losses = real.filter(t => t.profit < 0);
      const best = real.reduce((a, b) => (b.profit > a.profit ? b : a));
      const worst = real.reduce((a, b) => (b.profit < a.profit ? b : a));
      const grossWin = wins.reduce((s, t) => s + t.profit, 0);
      const grossLoss = Math.abs(losses.reduce((s, t) => s + t.profit, 0));
      return {
        currency: "PKR",
        total_realized_pl: r2(real.reduce((s, t) => s + t.profit, 0)),
        realized_pl_net_of_cgt: r2(stats.netRealizedPL),
        total_cgt: r2(stats.totalCGT),
        trades: real.length,
        wins: wins.length,
        losses: losses.length,
        win_rate_percent: r2((wins.length / real.length) * 100),
        profit_factor: grossLoss > 0 ? r2(grossWin / grossLoss) : null,
        avg_win: wins.length ? r2(grossWin / wins.length) : 0,
        avg_loss: losses.length ? r2(grossLoss / losses.length) : 0,
        best_exit: { ticker: best.ticker, profit: r2(best.profit), date: best.date },
        worst_exit: { ticker: worst.ticker, profit: r2(worst.profit), date: worst.date },
      };
    }

    case "get_live_price": {
      const syms: string[] = (args?.symbols || []).map((s: string) => String(s).trim().toUpperCase()).filter(Boolean);
      if (!syms.length) return { error: "No symbols provided." };
      const data = await fetchBatchPSXPrices(syms);
      const out = syms.map(s => {
        const d = (data as any)[s];
        if (!d) return { symbol: s, error: "Not found on PSX market watch." };
        const chg = d.ldcp > 0 ? ((d.price - d.ldcp) / d.ldcp) * 100 : null;
        return {
          symbol: s, price: r2(d.price), previous_close: r2(d.ldcp),
          change_percent: chg == null ? null : r2(chg),
          day_high: r2(d.high), day_low: r2(d.low), volume: d.volume, sector: d.sector,
        };
      });
      return { currency: "PKR", quotes: out };
    }

    case "get_technical_analysis": {
      const sym = String(args?.symbol || '').trim().toUpperCase();
      if (!sym) return { error: "No symbol provided." };
      const hist = await fetchStockHistory(sym, '6M', { adjusted: true });
      if (!hist || hist.length < 30) return { error: `Not enough price history for ${sym} to run technical analysis.` };
      const closes = hist.map(p => p.price);
      const sig = computeSignal(closes);
      const plan = computeTradePlan(closes, sig.lastPrice);
      return {
        symbol: sym,
        currency: "PKR",
        verdict: sig.verdict,
        score: r2(sig.score),
        votes: { buy: sig.buys, sell: sig.sells, neutral: sig.neutrals },
        last_price: r2(sig.lastPrice),
        rsi_14: r2(sig.rsi),
        sma_20: r2(sig.sma20),
        sma_50: r2(sig.sma50),
        indicators: sig.indicators,
        trade_plan: plan ? {
          buy_range_low: r2(plan.entryLow),
          buy_range_high: r2(plan.entryHigh),
          stop_loss: r2(plan.stop),
          targets: plan.targets.map(r2),
          risk_percent: r2(plan.riskPct),
          reward_percent: plan.rewardPct.map(r2),
          support: r2(plan.support),
          resistance: r2(plan.resistance),
        } : null,
        note: "Indicator-based analysis of past prices only. Not a prediction or a recommendation.",
      };
    }

    case "get_price_history": {
      const sym = String(args?.symbol || '').trim().toUpperCase();
      const range = (args?.range || '1M') as any;
      if (!sym) return { error: "No symbol provided." };
      const hist = await fetchStockHistory(sym, range, { adjusted: true });
      if (!hist || hist.length < 2) return { error: `No price history available for ${sym}.` };
      const prices = hist.map(p => p.price);
      const first = prices[0], last = prices[prices.length - 1];
      return {
        symbol: sym, range, currency: "PKR",
        start_price: r2(first), end_price: r2(last),
        change_percent: first > 0 ? r2(((last - first) / first) * 100) : null,
        period_high: r2(Math.max(...prices)), period_low: r2(Math.min(...prices)),
        data_points: prices.length,
        recent_closes: hist.slice(-20).map(p => ({ date: new Date(p.time).toISOString().slice(0, 10), close: r2(p.price) })),
      };
    }

    case "get_index_performance": {
      const [kse, kmi] = await Promise.all([
        fetchStockHistory('KSE100', '1M').catch(() => []),
        fetchStockHistory('KMI30', '1M').catch(() => []),
      ]);
      const summarize = (arr: { time: number; price: number }[]) => {
        if (!arr || arr.length < 2) return null;
        const last = arr[arr.length - 1].price, prev = arr[arr.length - 2].price, first = arr[0].price;
        return {
          level: r2(last),
          day_change_percent: prev > 0 ? r2(((last - prev) / prev) * 100) : null,
          month_change_percent: first > 0 ? r2(((last - first) / first) * 100) : null,
        };
      };
      return {
        KSE100: summarize(kse),
        KMI30: summarize(kmi),
        portfolio_today_percent: r2(stats.dailyPLPercent),
        portfolio_unrealized_percent: r2(stats.unrealizedPLPercent),
      };
    }

    case "get_upcoming_dividends": {
      const onlyMine = args?.only_my_holdings !== false;
      const list = await fetchDividendsForScan(12).catch(() => []);
      const owned = new Set(holdings.map(h => h.ticker.toUpperCase()));
      const filtered = onlyMine ? list.filter(d => owned.has(d.ticker.toUpperCase())) : list;
      if (!filtered.length) return { note: onlyMine ? "No dividend announcements found for the user's holdings." : "No dividend announcements found." };
      return {
        currency: "PKR",
        note: "Amounts are rupees per share, converted using each stock's real face value.",
        dividends: filtered.slice(0, 40).map(d => {
          const qty = holdings.find(h => h.ticker.toUpperCase() === d.ticker.toUpperCase())?.quantity || 0;
          return {
            ticker: d.ticker, ex_date: d.exDate, per_share: r2(d.amount),
            shares_held: qty, estimated_gross: qty ? r2(qty * d.amount) : null,
          };
        }),
      };
    }

    case "get_company_fundamentals": {
      const sym = String(args?.symbol || '').trim().toUpperCase();
      if (!sym) return { error: "No symbol provided." };

      // PSX is authoritative but ONLY publishes Sales / Profit after Taxation / EPS.
      // Balance-sheet items must come from elsewhere, so we search for those in parallel.
      const wantBalanceSheet = args?.include_balance_sheet !== false;
      const [psx, searched] = await Promise.all([
        fetchCompanyFundamentals(sym).catch(() => null),
        wantBalanceSheet
          ? fetchBalanceSheetViaSearch(sym).catch(() => [] as BalanceSheetYear[])
          : Promise.resolve([] as BalanceSheetYear[]),
      ]);

      if (!psx && (!searched || searched.length === 0)) {
        return { error: `Could not retrieve fundamentals for ${sym} from PSX or other sources.` };
      }

      return {
        symbol: sym,
        units: "Rupee amounts in thousands (000's) unless noted; EPS and book value are per share.",
        income_statement_psx: psx ? {
          annual: psx.annual.financials.slice(0, 5),
          quarterly: psx.quarterly.financials.slice(0, 4),
          ratios: psx.annual.ratios.slice(0, 5),
          source: "dps.psx.com.pk (official)",
        } : null,
        balance_sheet: searched && searched.length ? {
          years: searched.slice(0, 3),
          source: "Web search (scstrade / annual reports / broker research)",
          reliability: "Secondary sources — less reliable than PSX. Mention the source when citing these and flag that they should be verified against the annual report.",
        } : null,
        note: psx && (!searched || !searched.length)
          ? "PSX only publishes Sales, Profit after Taxation and EPS — it has no balance-sheet data. Balance-sheet figures could not be found from other sources for this company; say so plainly rather than guessing."
          : "PSX supplies the income statement; balance-sheet items come from secondary web sources.",
      };
    }

    case "get_market_movers": {
      const top = await fetchTopVolumeStocks();
      if (!top?.length) return { error: "Could not fetch market activity right now." };
      return {
        currency: "PKR",
        most_active: top.slice(0, 20).map(s => ({
          symbol: s.symbol, price: r2(s.price), change_percent: r2(s.change), volume: s.volume,
        })),
      };
    }

    case "get_daily_scan":
      return formatDailyScanForAgent(loadDailyScan());

    case "get_intraday_setups":
      return formatIntradayForAgent(loadIntradaySummary());

    case "run_strategy_backtest": {
      const sym = String(args?.symbol || '').trim().toUpperCase();
      if (!sym) return { error: "symbol is required" };
      const strat = (String(args?.strategy || 'rsi_oversold').trim().toLowerCase()) as BacktestStrategy;
      const strategy = BACKTEST_STRATEGIES.includes(strat) ? strat : 'rsi_oversold';
      const lookbackDays = Math.min(730, Math.max(90, Number(args?.lookback_days) || 365));
      const bars = await fetchOHLCV(sym);
      if (bars.length < 40) return { error: `Not enough OHLC history for ${sym}.` };
      const filtered = filterBarsByLookback(bars, lookbackDays);
      const bt = runStrategyBacktest(sym, filtered, { strategy, costs: 'psx' });
      return {
        symbol: sym,
        strategy: STRATEGY_LABELS[strategy],
        lookback_days: lookbackDays,
        bar_count: bt.barCount,
        from: bt.fromTime ? new Date(bt.fromTime).toISOString().slice(0, 10) : null,
        to: bt.toTime ? new Date(bt.toTime).toISOString().slice(0, 10) : null,
        trades: bt.metrics.trades,
        win_rate_percent: r2(bt.metrics.winRate),
        compounded_return_percent: r2(bt.metrics.compoundedReturnPct),
        buy_hold_return_percent: r2(bt.metrics.buyHoldReturnPct),
        alpha_vs_buy_hold_percent: r2(bt.metrics.alphaVsBuyHoldPct),
        max_drawdown_percent: r2(bt.metrics.maxDrawdownPct),
        avg_return_per_trade_percent: r2(bt.metrics.avgReturnPct),
        profit_factor: bt.metrics.profitFactor == null ? null : r2(bt.metrics.profitFactor),
        sharpe: bt.metrics.sharpe == null ? null : r2(bt.metrics.sharpe),
        recent_trades: bt.trades.slice(-5).map(t => ({
          entry_date: new Date(t.entryTime).toISOString().slice(0, 10),
          exit_date: new Date(t.exitTime).toISOString().slice(0, 10),
          return_percent: r2(t.retPct),
          reason: t.reason,
        })),
        costs: "PSX charges: 0.15% commission with sales tax, CDC and exchange fees, both sides",
        disclaimer: "Historical simulation on daily OHLC — not investment advice.",
      };
    }

    case "compare_strategies": {
      const sym = String(args?.symbol || '').trim().toUpperCase();
      if (!sym) return { error: "symbol is required" };
      const lookbackDays = Math.min(730, Math.max(90, Number(args?.lookback_days) || 365));
      const bars = await fetchOHLCV(sym);
      if (bars.length < 40) return { error: `Not enough OHLC history for ${sym}.` };
      const results = compareStrategies(sym, filterBarsByLookback(bars, lookbackDays), { costs: 'psx' });
      const best = bestComparable(results);
      return {
        symbol: sym,
        lookback_days: lookbackDays,
        best_strategy: best ? STRATEGY_LABELS[best.strategy] : null,
        buy_hold_return_percent: r2(results[0].metrics.buyHoldReturnPct),
        strategies: [...results]
          .sort((a, b) => b.metrics.compoundedReturnPct - a.metrics.compoundedReturnPct)
          .map(r => ({
            strategy: STRATEGY_LABELS[r.strategy],
            trades: r.metrics.trades,
            too_few_trades: r.metrics.trades < MIN_COMPARABLE_TRADES,
            win_rate_percent: r2(r.metrics.winRate),
            compounded_return_percent: r2(r.metrics.compoundedReturnPct),
            max_drawdown_percent: r2(r.metrics.maxDrawdownPct),
            profit_factor: r.metrics.profitFactor == null ? null : r2(r.metrics.profitFactor),
            sharpe: r.metrics.sharpe == null ? null : r2(r.metrics.sharpe),
          })),
        note: `Same stop (1.5%), target (4%) and PSX charges for every strategy. Results with fewer than ${MIN_COMPARABLE_TRADES} trades are not reliable.`,
        disclaimer: "Historical simulation on daily OHLC — not investment advice.",
      };
    }

    case "get_news_mood": {
      const sym = String(args?.symbol || '').trim().toUpperCase();
      if (!sym) return { error: "symbol is required" };
      const { index, windowDays } = await loadHeadlineMood();
      const mood = index.get(sym);
      return {
        symbol: sym,
        window_days: windowDays,
        mood: mood ? mood.label : 'No news',
        counts: mood ? { good: mood.positive, bad: mood.negative, neutral: mood.neutral } : { good: 0, bad: 0, neutral: 0 },
        headlines: (mood?.headlines || []).slice(0, 10).map(h => ({ title: h.title, source: h.source, published_at: h.publishedAt, label: h.sentiment, url: h.url })),
        note: "Labels come from word rules on the headline only, not the article, and can be wrong. No headlines means no company news was found in Pakistani publishers this week.",
      };
    }

    default: {
      // PSX knowledge tools. Trading data compares against today's live price.
      let livePrice: number | undefined;
      if (name === 'get_stock_trading_data' && args?.symbol) {
        const s = String(args.symbol).trim().toUpperCase();
        livePrice = holdings.find(h => h.ticker === s)?.currentPrice;
        if (!livePrice) livePrice = (await fetchBatchPSXPrices([s]).catch(() => ({})) as any)[s]?.price;
      }
      const out = await executePsxTool(name, args, () => livePrice);
      return out === undefined ? { error: `Unknown tool: ${name}` } : out;
    }
  }
};

/* ------------------------------- agent loop ------------------------------- */

export interface AgentRunResult {
  text: string;
  toolsUsed: string[];
  /** set when a backup AI answered instead of Gemini */
  via?: string;
}

/**
 * Runs one turn of the agent. `history` is the prior conversation (oldest first).
 * The agent may call tools repeatedly before producing its final answer.
 */
export const runAgent = async (
  apiKey: string,
  history: AgentMessage[],
  userMessage: string,
  ctx: AgentContext,
  onToolCall?: (toolName: string) => void
): Promise<AgentRunResult> => {
  // Gemini first; then the user's Groq key; then free DeepSeek (OpenRouter key); then Chrome's built-in AI.
  const errors: string[] = [], failed: string[] = [];
  if (apiKey) {
    try { return await runGemini(apiKey, history, userMessage, ctx, onToolCall); }
    catch (e: any) { errors.push(`Gemini: ${e?.message || e}`); failed.push('Gemini'); }
  }
  for (const provider of ['groq', 'deepseek'] as const) {
    if (!hasRemoteKey(provider)) continue;
    const name = PROVIDER_NAME[provider];
    try {
      const r = await runRemote(provider, history, userMessage, ctx, onToolCall);
      return { ...r, via: failed.length ? `${failed.join(' and ')} could not answer, so ${name} did.` : `Answered by ${name}.` };
    } catch (e: any) { errors.push(`${name}: ${e?.message || e}`); failed.push(name); }
  }
  if ((await chromeAiStatus()) !== 'no') {
    try { return await runChrome(history, userMessage, ctx, onToolCall); }
    catch (e: any) { errors.push(`Chrome AI: ${e?.message || e}`); }
  }
  if (!errors.length) throw new Error(NO_AI_MESSAGE);
  throw new Error(errors.join(' · '));
};

const runGemini = async (
  apiKey: string,
  history: AgentMessage[],
  userMessage: string,
  ctx: AgentContext,
  onToolCall?: (toolName: string) => void
): Promise<AgentRunResult> => {

  const ai = new GoogleGenAI({ apiKey: apiKey.replace(/[^\x00-\x7F]/g, "").trim() });

  // Build conversation contents
  const contents: any[] = history.map(m => ({ role: m.role, parts: [{ text: m.text }] }));
  contents.push({ role: 'user', parts: [{ text: userMessage }] });

  const toolsUsed: string[] = [];
  const MAX_STEPS = 6; // guard against runaway tool loops
  let chosenModel: string | undefined; // reuse the first model that works

  for (let step = 0; step < MAX_STEPS; step++) {
    const { response, model } = await generateWithFallback(ai, {
      contents,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        tools: [{ functionDeclarations: functionDeclarations as any }],
      },
    }, chosenModel);
    chosenModel = model;

    const calls = response.functionCalls;

    if (calls && calls.length > 0) {
      // Record the model's tool calls
      contents.push({ role: 'model', parts: calls.map((c: any) => ({ functionCall: c })) });

      const responseParts: any[] = [];
      for (const call of calls) {
        const label = String(call.name || 'tool');
        toolsUsed.push(label);
        onToolCall?.(label);
        let result: any;
        try {
          result = await executeTool(label, call.args || {}, ctx);
        } catch (e: any) {
          result = { error: e?.message || 'Tool failed to execute.' };
        }
        responseParts.push({ functionResponse: { name: label, response: { result } } });
      }
      contents.push({ role: 'user', parts: responseParts });
      continue; // let the model use the results
    }

    // No more tool calls -> final answer
    const text = response.text;
    if (text) return { text, toolsUsed };
    break;
  }

  return {
    text: "I wasn't able to complete that request. Try rephrasing, or ask about something more specific.",
    toolsUsed,
  };
};

/* ------------------------- Groq / DeepSeek backups ------------------------- */

// Free tiers allow a few thousand words a minute, so long tool results are cut short.
const GROQ_RESULT_CHARS = 6000;
const chatTools = () => functionDeclarations.map((d: any) => ({
  type: 'function',
  function: { name: d.name, description: d.description, parameters: toJsonSchema(d.parameters || { type: 'OBJECT', properties: {} }) },
}));

const runRemote = async (provider: RemoteAi, history: AgentMessage[], userMessage: string, ctx: AgentContext, onToolCall?: (toolName: string) => void): Promise<AgentRunResult> => {
  const messages: ChatMessage[] = [
    { role: 'system', content: SYSTEM_INSTRUCTION },
    ...history.map(m => ({ role: m.role === 'model' ? 'assistant' as const : 'user' as const, content: m.text })),
    { role: 'user', content: userMessage },
  ];
  const tools = chatTools(), toolsUsed: string[] = [];
  let preferred: string | undefined;
  for (let step = 0; step < 6; step++) {
    const { message, model } = await remoteChat(provider, messages, { tools, preferred });
    preferred = model;
    const calls = message.tool_calls || [];
    if (!calls.length) {
      const text = String(message.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
      if (text) return { text, toolsUsed };
      break;
    }
    messages.push({ role: 'assistant', content: message.content ?? null, tool_calls: calls });
    for (const call of calls) {
      const label = String(call?.function?.name || 'tool');
      toolsUsed.push(label); onToolCall?.(label);
      let result: any;
      try { result = await executeTool(label, JSON.parse(call?.function?.arguments || '{}'), ctx); }
      catch (e: any) { result = { error: e?.message || 'Tool failed to execute.' }; }
      let content = JSON.stringify(result ?? null);
      if (content.length > GROQ_RESULT_CHARS) content = content.slice(0, GROQ_RESULT_CHARS) + ' …(cut short)';
      messages.push({ role: 'tool', tool_call_id: call.id, content });
    }
  }
  return { text: "I wasn't able to complete that request. Try rephrasing, or ask about something more specific.", toolsUsed };
};

/* ------------------------- Chrome built-in AI backup ------------------------- */

// The on-device model is small and cannot look things up, so it gets a short portfolio summary up front.
const CHROME_SYSTEM = `You are the PSX Assistant inside a Pakistan Stock Exchange portfolio tracker.
Answer in plain English, briefly, using only the portfolio data you are given. You cannot see live prices, news or charts:
if the question needs them, say so and suggest adding a Gemini, Groq or OpenRouter key in Settings → API Keys.
Never tell the user to buy or sell and never promise returns. This is education, not investment advice.`;

const runChrome = async (history: AgentMessage[], userMessage: string, ctx: AgentContext, onToolCall?: (toolName: string) => void): Promise<AgentRunResult> => {
  const toolsUsed = ['get_portfolio_summary', 'get_holdings'];
  toolsUsed.forEach(t => onToolCall?.(t));
  const [summary, holdings] = await Promise.all(toolsUsed.map(t => executeTool(t, {}, ctx).catch(() => null)));
  const data = JSON.stringify({ summary, holdings }).slice(0, 5000);
  const recent = history.slice(-4).map(m => `${m.role === 'model' ? 'Assistant' : 'User'}: ${m.text.slice(0, 600)}`).join('\n');
  const prompt = `PORTFOLIO DATA\n${data}\n\n${recent ? `EARLIER IN THIS CHAT\n${recent}\n\n` : ''}QUESTION\n${userMessage}`;
  const text = await chromePrompt(CHROME_SYSTEM, prompt);
  return { text, toolsUsed, via: "Answered by Chrome's built-in AI on your computer. It is a small model and only sees your portfolio summary, not live prices or news." };
};

/** Suggested starter prompts shown in the empty state. */
export const SUGGESTED_PROMPTS = [
  "How is my portfolio doing overall?",
  "Summarize my latest Market Signals scan and highlight the best 3 names.",
  "Which of my holdings looks weakest right now?",
  "Backtest RSI oversold on OGDC for the past year.",
  "Any dividends coming up for my stocks?",
  "How does my performance compare to the KSE-100?",
];
