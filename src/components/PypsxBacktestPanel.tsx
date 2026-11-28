import React, { useState } from 'react';
import { History, Loader2, Play } from 'lucide-react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { runPypsxBacktest, type PypsxBacktest } from '../services/pypsxArchive';

/** pyPSX's built-in daily strategies, in plain words. */
const STRATEGIES: [string, string, string][] = [
  ['sma_momentum', 'Moving-average trend', 'Buys when the price is above its moving average, sells when it drops below.'],
  ['dual_sma_momentum', 'Two moving averages', 'Buys when the short average crosses above the long one, sells on the reverse.'],
  ['rsi_momentum', 'RSI', 'Trades on the RSI momentum gauge moving out of oversold or overbought.'],
  ['macd_crossover', 'MACD cross', 'Buys when MACD crosses above its signal line, sells when it crosses back.'],
  ['bollinger_mean_reversion', 'Bollinger bounce', 'Buys near the lower band expecting a bounce back to the middle.'],
  ['stochastic', 'Stochastic', 'Buys when the stochastic gauge turns up from oversold.'],
  ['williams_r', 'Williams %R', 'Buys when Williams %R turns up from oversold.'],
  ['cci', 'CCI', 'Trades on the Commodity Channel Index leaving extreme readings.'],
  ['atr_breakout', 'Volatility breakout', 'Buys when the price breaks out by more than its usual daily range (ATR).'],
  ['obv_momentum', 'Volume trend (OBV)', 'Buys when on-balance volume shows buying pressure building.'],
];
const YEARS = ['1', '3', '5', '10', '20'];
const pct = (v: number | null) => v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`;
const tone = (v: number | null) => v == null ? 'text-slate-500' : v >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400';
const shortDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : s;

/** Long-history check: run one of pyPSX's built-in strategies on the server over up to 20 years. */
export const PypsxBacktestPanel: React.FC<{ symbol: string }> = ({ symbol }) => {
  const [strategy, setStrategy] = useState(STRATEGIES[1][0]);
  const [years, setYears] = useState('10');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PypsxBacktest | null>(null);
  const [error, setError] = useState('');
  const clean = symbol.toUpperCase().replace(/^PSX:/, '').trim();

  const run = async () => {
    if (!clean) return;
    setBusy(true); setError(''); setResult(null);
    const out = await runPypsxBacktest(strategy, clean, years);
    if ('error' in out) setError(out.error); else setResult(out);
    setBusy(false);
  };

  const label = 'text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1.5 block';
  const field = 'w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100';
  const hint = STRATEGIES.find(s => s[0] === strategy)?.[2];

  return (
    <section className="rounded-3xl border border-slate-200/60 dark:border-slate-800/60 bg-white dark:bg-slate-900 shadow-card dark:shadow-card-dark p-5" aria-label="Long-history check">
      <h3 className="font-display font-black text-lg text-slate-900 dark:text-white tracking-tight flex items-center gap-2"><History size={18} className="text-violet-500" /> Long-history check</h3>
      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Test one of pyPSX's ready-made strategies on {clean || 'a stock'} over up to 20 years of exchange data, run on our server. It's a second opinion with different rules from the test above, so the numbers won't match exactly.</p>
      <div className="grid grid-cols-1 sm:grid-cols-[1fr_120px_auto] gap-3 mt-4 items-end">
        <label><span className={label}>Strategy</span>
          <select className={field} value={strategy} onChange={e => setStrategy(e.target.value)}>{STRATEGIES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
        </label>
        <label><span className={label}>Years</span>
          <select className={field} value={years} onChange={e => setYears(e.target.value)}>{YEARS.map(y => <option key={y} value={y}>{y} year{y === '1' ? '' : 's'}</option>)}</select>
        </label>
        <button type="button" onClick={run} disabled={busy || !clean} className="inline-flex items-center justify-center gap-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-sm font-bold px-4 py-2 disabled:opacity-50">
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />} {busy ? 'Running…' : 'Run'}
        </button>
      </div>
      {hint && <p className="text-[11px] text-slate-400 mt-2">{hint}</p>}
      {busy && <p className="text-xs text-slate-500 mt-4">Replaying {years} year{years === '1' ? '' : 's'} of {clean}. Longer periods can take up to 40 seconds.</p>}
      {error && <p className="text-sm text-rose-600 dark:text-rose-400 mt-4">{error}</p>}
      {result && (
        <div className="mt-4 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[['Total return', pct(result.totalReturn), tone(result.totalReturn)],
              ['Worst drop', pct(result.maxDrawdown == null ? null : -Math.abs(result.maxDrawdown)), 'text-rose-600 dark:text-rose-400'],
              ['Sharpe ratio', result.sharpe == null ? '—' : result.sharpe.toFixed(2), 'text-slate-900 dark:text-white'],
              ['Trades', String(result.trades), 'text-slate-900 dark:text-white']].map(([k, v, c]) => (
              <div key={k} className="rounded-2xl bg-slate-50 dark:bg-slate-800/50 p-3">
                <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">{k}</div>
                <div className={`text-lg font-black tabular-nums ${c}`}>{v}</div>
              </div>
            ))}
          </div>
          {result.equity.length > 1 && (
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={result.equity} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
                  <XAxis dataKey="date" tickFormatter={shortDay} tick={{ fontSize: 10 }} minTickGap={40} tickLine={false} axisLine={false} />
                  <YAxis hide domain={['dataMin', 'dataMax']} />
                  <Tooltip formatter={(v: number) => [`Rs ${v.toLocaleString('en-PK', { maximumFractionDigits: 0 })}`, 'Account value']} labelFormatter={shortDay} contentStyle={{ borderRadius: 12, fontSize: 12 }} />
                  <Area dataKey="equity" type="monotone" stroke="#7c3aed" fill="#7c3aed" fillOpacity={0.12} strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
          <p className="text-[11px] text-slate-400 leading-relaxed">
            {result.start} to {result.end}, starting with Rs 1,000,000. Sharpe ratio compares the return with how bumpy it was (above 1 is good; below 0 lost money against the risk). pyPSX fills each signal at the next day's opening price, charges PSX commission, CDC fees and capital gains tax, adjusts for bonuses and splits, and skips days the share was locked at its price limit. Past results don't predict future ones. Not investment advice.
          </p>
        </div>
      )}
    </section>
  );
};
