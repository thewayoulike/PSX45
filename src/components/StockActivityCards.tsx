import React, { useEffect, useState } from 'react';
import { Coins, Loader2, MoonStar, TrendingDown } from 'lucide-react';
import { Area, AreaChart, Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { isFundTicker } from '../utils/fundId';
import { fetchStockActivity, type StockActivity } from '../services/pypsxArchive';
import { marginReading, seriesChange, shortReading } from '../utils/stockExtras';

const card = 'rounded-3xl border border-slate-200/60 dark:border-slate-800/60 bg-white dark:bg-slate-900 shadow-card dark:shadow-card-dark p-5';
const title = 'font-display font-black text-base text-slate-900 dark:text-white tracking-tight flex items-center gap-2';
const help = 'text-xs leading-relaxed text-slate-500 dark:text-slate-400';
const compact = (n: number) => n.toLocaleString('en-PK', { notation: Math.abs(n) >= 100_000 ? 'compact' : 'standard', maximumFractionDigits: Math.abs(n) >= 100_000 ? 2 : 0 });
const shortDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : s;
const metricName = (m: string | null) => m ? m.replace(/_/g, ' ').replace(/\b(mts|mtf|qty)\b/gi, s => s.toUpperCase()) : 'figure';

/** Stock page: borrowed-money buying, short selling and after-close trades over the last 30 days. */
export const StockActivityCards: React.FC<{ symbol: string | null }> = ({ symbol }) => {
  const [data, setData] = useState<StockActivity | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    setData(null);
    if (!symbol || isFundTicker(symbol)) return;
    setLoading(true);
    fetchStockActivity(symbol).then(d => { if (live) { setData(d); setLoading(false); } });
    return () => { live = false; };
  }, [symbol]);

  if (!symbol || isFundTicker(symbol)) return null;
  const margin = data?.margin?.series || [];
  const shorts = data?.shorts?.series || [];
  const marginChange = seriesChange(margin);
  const unavailable = <p className={`${help} mt-3`}>This data isn't available right now.</p>;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
      <section className={card} aria-label="Margin trading">
        <h3 className={title}><Coins size={16} className="text-amber-500" /> Bought with borrowed money</h3>
        {loading ? <Loading /> : !data ? unavailable : margin.length < 2 ? (
          <p className={`${help} mt-3`}>No margin trading (MTS) in {symbol} in the last 30 days.</p>
        ) : (
          <div className="mt-3 space-y-2">
            <div className="flex items-baseline justify-between">
              <span className="text-2xl font-display font-black tabular-nums text-slate-900 dark:text-white">{compact(margin[margin.length - 1].value)}</span>
              {marginChange != null && <span className={`text-xs font-bold tabular-nums ${marginChange >= 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500'}`}>{marginChange > 0 ? '+' : ''}{marginChange.toFixed(0)}% in 30 days</span>}
            </div>
            <Spark data={margin} color="#f59e0b" label={metricName(data.margin?.metric ?? null)} />
            <p className="text-sm text-slate-700 dark:text-slate-200">{marginReading(marginChange)}</p>
            <p className={help}>Margin trading (MTS) lets investors buy shares with money borrowed through their broker. Shown: {metricName(data.margin?.metric ?? null)}.</p>
          </div>
        )}
      </section>

      <section className={card} aria-label="Short selling">
        <h3 className={title}><TrendingDown size={16} className="text-rose-500" /> Short selling</h3>
        {loading ? <Loading /> : !data ? unavailable : !shorts.length ? (
          <p className={`${help} mt-3`}>No short selling reported in {symbol} in the last 30 days.</p>
        ) : (
          <div className="mt-3 space-y-2">
            <div className="flex items-baseline justify-between">
              <span className="text-2xl font-display font-black tabular-nums text-slate-900 dark:text-white">{compact(shorts[shorts.length - 1].value)}</span>
              <span className="text-xs text-slate-500">{shortDay(shorts[shorts.length - 1].date)}</span>
            </div>
            <div className="h-20">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={shorts} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
                  <XAxis dataKey="date" hide /><YAxis hide />
                  <Tooltip formatter={(v: number) => [compact(v), metricName(data.shorts?.metric ?? null)]} labelFormatter={shortDay} contentStyle={{ borderRadius: 12, fontSize: 12 }} />
                  <Bar dataKey="value" fill="#f43f5e" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            {shortReading(shorts) && <p className="text-sm text-slate-700 dark:text-slate-200">{shortReading(shorts)}</p>}
            <p className={help}>Short selling (blank sales) is selling borrowed shares, hoping to buy them back cheaper later. A jump means more traders expect a fall. Shown: {metricName(data.shorts?.metric ?? null)}.</p>
          </div>
        )}
      </section>

      <section className={card} aria-label="After-close trades">
        <h3 className={title}><MoonStar size={16} className="text-indigo-500" /> After-close trades</h3>
        {loading ? <Loading /> : !data ? unavailable : !data.postClose.length ? (
          <p className={`${help} mt-3`}>No trades in {symbol} after the closing bell in the last 30 days.</p>
        ) : (
          <div className="mt-3 space-y-2">
            <div className="max-h-44 overflow-y-auto">
              <table className="w-full text-xs tabular-nums">
                <thead><tr className="text-[10px] uppercase tracking-widest text-slate-400"><th className="text-left font-bold pb-1">Date</th><th className="text-right font-bold pb-1">Shares</th><th className="text-right font-bold pb-1">Price</th></tr></thead>
                <tbody>{data.postClose.map((r, i) => (
                  <tr key={`${r.date}-${i}`} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="py-1.5 text-slate-500 dark:text-slate-400">{shortDay(r.date)}</td>
                    <td className="py-1.5 text-right text-slate-700 dark:text-slate-200">{r.qty.toLocaleString('en-PK')}</td>
                    <td className="py-1.5 text-right font-bold text-slate-900 dark:text-white">{r.price == null ? '—' : r.price.toFixed(2)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <p className={help}>Shares that changed hands at the closing price after the market shut. A big after-close deal can explain why the next day opens with a gap.</p>
          </div>
        )}
      </section>
    </div>
  );
};

const Spark: React.FC<{ data: { date: string; value: number }[]; color: string; label: string }> = ({ data, color, label }) => (
  <div className="h-20">
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
        <XAxis dataKey="date" hide /><YAxis hide domain={['dataMin', 'dataMax']} />
        <Tooltip formatter={(v: number) => [compact(v), label]} labelFormatter={shortDay} contentStyle={{ borderRadius: 12, fontSize: 12 }} />
        <Area dataKey="value" type="monotone" stroke={color} fill={color} fillOpacity={0.15} strokeWidth={2} />
      </AreaChart>
    </ResponsiveContainer>
  </div>
);

const Loading = () => (
  <div className="flex items-center gap-2 text-xs text-slate-400 mt-4"><Loader2 size={14} className="animate-spin" /> Loading from PSX…</div>
);
