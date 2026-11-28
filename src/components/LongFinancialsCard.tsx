import React, { useEffect, useState } from 'react';
import { isFundTicker } from '../utils/fundId';
import { History, Loader2 } from 'lucide-react';
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fetchStockExtras, type LongFinancialRow } from '../services/pypsxArchive';
import { epsGrowth, epsSeries } from '../utils/stockExtras';

/** Yearly earnings from the exchange archive, back to 2008. */
export const LongFinancialsCard: React.FC<{ symbol: string | null }> = ({ symbol }) => {
  const [rows, setRows] = useState<LongFinancialRow[] | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    setRows(null);
    if (!symbol) return;
    setLoading(true);
    fetchStockExtras(symbol).then(x => { if (live) { setRows(x?.financials ?? []); setLoading(false); } });
    return () => { live = false; };
  }, [symbol]);

  if (!symbol || isFundTicker(symbol)) return null;
  const series = rows ? epsSeries(rows) : [];
  const growth = rows ? epsGrowth(rows) : null;
  const chart = series.filter(r => r.eps != null);

  return (
    <section className="rounded-3xl border border-slate-200/60 dark:border-slate-800/60 bg-white dark:bg-slate-900 shadow-card dark:shadow-card-dark p-5 mt-4" aria-label="Earnings since 2008">
      <h3 className="font-display font-black text-lg text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
        <History size={18} className="text-emerald-500" /> Long-run earnings
      </h3>
      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Earnings per share (EPS) each year from the exchange archive, as far back as 2008. Red bars are loss years.</p>
      {loading ? (
        <div className="flex items-center gap-2 text-xs text-slate-400 py-10 justify-center"><Loader2 size={14} className="animate-spin" /> Loading yearly figures…</div>
      ) : chart.length < 2 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400 py-8 text-center">No long-run yearly figures for {symbol} in the exchange archive.</p>
      ) : (
        <>
          {growth && (
            <p className="mt-3 text-sm text-slate-700 dark:text-slate-200">
              EPS grew <b className={growth.pct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>{growth.pct.toFixed(1)}% a year</b> on average from {growth.from} to {growth.to}.
            </p>
          )}
          <div className="h-56 mt-3">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart} margin={{ top: 4, right: 4, bottom: 0, left: -12 }}>
                <XAxis dataKey="year" tick={{ fontSize: 10, fill: 'currentColor' }} className="text-slate-400" tickLine={false} axisLine={false} interval="preserveStartEnd" />
                <YAxis tick={{ fontSize: 10, fill: 'currentColor' }} className="text-slate-400" tickLine={false} axisLine={false} width={44} />
                <Tooltip formatter={(v: number) => [`Rs ${v.toFixed(2)}`, 'EPS']} cursor={{ fillOpacity: 0.08 }} contentStyle={{ borderRadius: 12, fontSize: 12 }} />
                <Bar dataKey="eps" radius={[4, 4, 0, 0]}>
                  {chart.map(r => <Cell key={r.year} fill={(r.eps ?? 0) < 0 ? '#e11d48' : '#10b981'} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-4 max-h-72 overflow-auto">
            <table className="w-full text-xs tabular-nums">
              <thead className="sticky top-0 bg-white dark:bg-slate-900">
                <tr className="text-[10px] uppercase tracking-widest text-slate-400">
                  <th className="text-left font-bold py-1">Year</th>
                  <th className="text-right font-bold py-1">Sales / income</th>
                  <th className="text-right font-bold py-1">Profit after tax</th>
                  <th className="text-right font-bold py-1">EPS (Rs)</th>
                </tr>
              </thead>
              <tbody>
                {rows!.map(r => (
                  <tr key={r.year} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="py-1.5 font-bold text-slate-700 dark:text-slate-200">{r.year}</td>
                    <td className="py-1.5 text-right text-slate-600 dark:text-slate-300">{r.sales !== '-' ? r.sales : r.totalIncome}</td>
                    <td className={`py-1.5 text-right ${r.profitAfterTax.startsWith('-') && r.profitAfterTax !== '-' ? 'text-rose-600 dark:text-rose-400' : 'text-slate-600 dark:text-slate-300'}`}>{r.profitAfterTax}</td>
                    <td className="py-1.5 text-right font-bold text-slate-800 dark:text-slate-100">{r.eps}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[10px] text-slate-400 mt-3">Amounts as the exchange archive reports them. Check against the published accounts before relying on them.</p>
        </>
      )}
    </section>
  );
};
