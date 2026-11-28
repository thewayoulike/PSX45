import { FittedLine } from './MobileFitLine';
import React, { useEffect, useMemo, useState } from 'react';
import { Trophy, TrendingDown } from 'lucide-react';
import { todayPK } from '../utils/dates';
import { compoundPerformance, type PerformanceRow } from '../utils/stockPerformance';
import { fetchIndexQuote } from '../services/psxData';
import { compareOverWindow, indexCoverage, windowRows, type LongWindow } from '../utils/benchmarkWindows';
import { KSE100_SET, KMI30_SET } from '../services/indices';

// Each entry: { rawDate, Portfolio, KSE100, KMI30 }  (daily return %)
interface Props {
  data: PerformanceRow[];
  quoteTime?: string | null;
  sessionDate?: string;
  // Live "today" portfolio move (same number as the Today's P&L card). Optional.
  portfolioTodayPct?: number | null;
  /** Every saved day since the first trade, for the longer periods. */
  fullData?: PerformanceRow[];
  /** Current stock holdings and their market value, for index coverage. */
  holdings?: { ticker: string; value: number }[];
}

type Win = '1D' | '1W' | '1M' | LongWindow;
const LONG: Win[] = ['3M', '1Y', '5Y', 'ALL'];
const SHORT: Record<Win, string> = { '1D': 'Today', '1W': '1W', '1M': '1M', '3M': '3M', '1Y': '1Y', '5Y': '5Y', 'ALL': 'All' };
const LABEL: Record<Win, string> = { '1D': 'Latest session', '1W': '1 Week', '1M': '1 Month', '3M': '3 Months', '1Y': '1 Year', '5Y': '5 Years', 'ALL': 'Since first trade' };
const PHRASE: Record<Win, string> = { '1D': '', '1W': 'this week', '1M': 'this month', '3M': 'over 3 months', '1Y': 'over the past year', '5Y': 'over 5 years', 'ALL': 'since your first trade' };

const spct = (n: number | null) => n == null ? '—' : `${n >= 0 ? '+' : '-'}${Math.abs(n).toFixed(2)}%`;
const posNeg = (v: number | null) => v == null ? 'text-slate-500' : (v >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400');

export const BenchmarkPanel: React.FC<Props> = ({ data, portfolioTodayPct, quoteTime, sessionDate = todayPK(), fullData, holdings }) => {
  const [win, setWin] = useState<Win>('1M');
  const [live, setLive] = useState<{ kse: number | null; kmi: number | null; fetchedAt: string | null }>({ kse: null, kmi: null, fetchedAt: null });
  useEffect(() => {
    let alive = true;
    (async () => {
      const [kse, kmi] = await Promise.all([
        fetchIndexQuote('KSE100').catch(() => null), fetchIndexQuote('KMI30').catch(() => null),
      ]);
      if (alive) setLive({ kse: kse?.asOfDate === sessionDate ? kse.changePct : null,
        kmi: kmi?.asOfDate === sessionDate ? kmi.changePct : null, fetchedAt: new Date().toISOString() });
    })();
    return () => { alive = false; };
  }, [quoteTime, sessionDate]);
  const long = useMemo(() => LONG.includes(win) ? compareOverWindow(windowRows(fullData || [], win as LongWindow)) : null, [win, fullData]);
  const coverage = useMemo(() => holdings?.length ? { kse: indexCoverage(holdings, KSE100_SET), kmi: indexCoverage(holdings, KMI30_SET) } : null, [holdings]);
  const stats = useMemo(() => {
    if (LONG.includes(win)) return long?.result ?? null;
    const clean = (data || []).filter(d => d && d.rawDate);
    const rows = win === '1D' ? clean.filter(d => d.rawDate === sessionDate) : win === '1W' ? clean.slice(-5) : clean;
    const port = win === '1D' && portfolioTodayPct !== undefined ? portfolioTodayPct : compoundPerformance(rows, 'Portfolio');
    const kse = (win === '1D' ? live.kse : null) ?? compoundPerformance(rows, 'KSE100');
    const kmi = (win === '1D' ? live.kmi : null) ?? compoundPerformance(rows, 'KMI30');
    if (port == null && kse == null && kmi == null) return null;
    return { port, kse, kmi, vsKse: port != null && kse != null ? port - kse : null };
  }, [data, win, live, portfolioTodayPct, sessionDate, long]);
  const lastUpdated = win === '1D' ? live.fetchedAt : data.at(-1)?.fetchedAt;

  const formatLastUpdated = (date: Date) => {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Karachi',
    }).format(date);
  };

  const chip = (active: boolean) => `px-3 py-1 rounded-lg text-[11px] font-bold transition-colors ${active ? 'bg-emerald-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700'}`;

  return (
    <div className="dashboard-benchmark bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/60 dark:border-slate-800/60 shadow-card dark:shadow-card-dark p-5 h-full flex flex-col min-h-0 overflow-y-auto">
      <div className="dashboard-benchmark-heading flex items-center justify-between mb-4 flex-wrap gap-3">
        <div>
          <h3 className="text-sm font-display font-black text-slate-900 dark:text-white uppercase tracking-widest">
            Performance vs Index
          </h3>
          {lastUpdated && (
            <div className="text-[10px] font-medium text-slate-400 dark:text-slate-500 mt-0.5">
              Retrieved: {formatLastUpdated(new Date(lastUpdated))} PKT
            </div>
          )}
        </div>
        <div className="dashboard-benchmark-periods flex flex-wrap gap-1.5">
          {(['1D', '1W', '1M', ...(fullData?.length ? LONG : [])] as Win[]).map(w => (
            <button key={w} onClick={() => setWin(w)} className={chip(win === w)} title={LABEL[w]} aria-label={LABEL[w]} aria-pressed={win === w}>
              {SHORT[w]}
            </button>
          ))}
        </div>
      </div>

      {!stats ? (
        <p className="text-sm text-slate-500 dark:text-slate-400 py-4 text-center">
          {long && long.total > 0
            ? `Not enough complete days for this period: ${long.usable} of ${long.total} trading days have prices for every holding. Try a shorter period.`
            : 'A comparison needs complete daily prices. Refresh the performance chart to try again.'}
        </p>
      ) : (
        <div className="flex-1 flex flex-col justify-between shrink-0">
          {/* Headline */}
          {stats.vsKse != null ? <div className={`flex items-center gap-2 mb-4 p-3 rounded-2xl ${stats.vsKse >= 0 ? 'bg-emerald-50 dark:bg-emerald-500/10' : 'bg-rose-50 dark:bg-rose-500/10'}`}>
            {stats.vsKse >= 0 ? <Trophy size={18} className="text-emerald-600 dark:text-emerald-400 shrink-0" /> : <TrendingDown size={18} className="text-rose-500 shrink-0" />}
            <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
              {stats.vsKse >= 0 ? 'Beating' : 'Lagging'} KSE-100 by <span className={posNeg(stats.vsKse)}>{Math.abs(stats.vsKse).toFixed(2)} percentage points</span> {win === '1D' ? `for ${sessionDate}` : PHRASE[win]}
            </span>
          </div>

          : <p className="mb-4 text-sm text-slate-500">Comparison unavailable: prices are incomplete or a corporate action needs verification.</p>}

          {/* Stats */}
          <div className="dashboard-benchmark-metrics grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-slate-50/60 dark:bg-slate-800/40 rounded-2xl p-3 border border-slate-100 dark:border-slate-700/50">
              <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Your stock P&L</div>
              <div className={`text-lg font-display font-black tabular-nums ${posNeg(stats.port)}`}><FittedLine max={20}>{spct(stats.port)}</FittedLine></div>
            </div>
            <div className="bg-slate-50/60 dark:bg-slate-800/40 rounded-2xl p-3 border border-slate-100 dark:border-slate-700/50">
              <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">KSE-100</div>
              <div className={`text-lg font-display font-black tabular-nums ${posNeg(stats.kse)}`}><FittedLine max={20}>{spct(stats.kse)}</FittedLine></div>
            </div>
            <div className="bg-slate-50/60 dark:bg-slate-800/40 rounded-2xl p-3 border border-slate-100 dark:border-slate-700/50">
              <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">KMI-30</div>
              <div className={`text-lg font-display font-black tabular-nums ${posNeg(stats.kmi)}`}><FittedLine max={20}>{spct(stats.kmi)}</FittedLine></div>
            </div>
            <div className="bg-slate-50/60 dark:bg-slate-800/40 rounded-2xl p-3 border border-slate-100 dark:border-slate-700/50">
              <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Outperformance</div>
              <div className={`text-lg font-display font-black tabular-nums ${posNeg(stats.vsKse)}`}><FittedLine max={20}>{stats.vsKse == null ? '—' : `${stats.vsKse >= 0 ? '+' : ''}${stats.vsKse.toFixed(2)} pp`}</FittedLine></div>
            </div>
          </div>
          {coverage && (coverage.kse.of > 0 || coverage.kmi.of > 0) && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-3 leading-snug" title={[...coverage.kse.tickers].join(', ')}>
              You hold <b className="text-slate-700 dark:text-slate-200">{coverage.kse.held} of the {coverage.kse.of}</b> KSE-100 stocks
              {coverage.kse.valuePct != null ? ` (${coverage.kse.valuePct.toFixed(0)}% of your stock value)` : ''} and <b className="text-slate-700 dark:text-slate-200">{coverage.kmi.held} of the {coverage.kmi.of}</b> KMI-30 stocks.
              {coverage.kse.valuePct != null && coverage.kse.valuePct < 50 ? ' Most of your money is outside the KSE-100, so expect your results to move differently from it.' : ''}
            </p>
          )}
          <p className="text-[10px] text-slate-400 mt-auto pt-2 leading-snug">
            {win === '1D'
              ? 'Today uses the P&L card’s calculation and same-session index changes.'
              : long
                ? `Compounded daily returns over ${long.usable} of ${long.total} trading days (${long.from} to ${long.to}); days with a missing price are skipped. PSX daily prices go back about 5 years. Cash, fees and dividends are excluded.`
                : 'Compounded daily stock P&L percentages over available sessions, up to 30 days. A missing return makes the comparison unavailable. Cash, fees and dividends are excluded.'}
          </p>
        </div>
      )}
    </div>
  );
};
