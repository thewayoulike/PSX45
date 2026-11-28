import React, { useEffect, useState } from 'react';
import { fetchStockExtras, type LongFinancialRow } from '../services/pypsxArchive';
import { epsGrowth, epsSeries } from '../utils/stockExtras';
import { validTicker } from '../utils/fairValue';

interface Props { ticker: string; onUse: (field: 'eps' | 'cagr', value: string) => void }

/** Last reported yearly EPS and its long-run growth from the exchange archive, with one-tap fill. */
export const EpsHistoryHint: React.FC<Props> = ({ ticker, onUse }) => {
  const [rows, setRows] = useState<LongFinancialRow[] | null>(null);
  useEffect(() => {
    let live = true;
    setRows(null);
    if (!validTicker(ticker)) return;
    fetchStockExtras(ticker).then(x => { if (live) setRows(x?.financials ?? []); });
    return () => { live = false; };
  }, [ticker]);

  const latest = rows ? [...epsSeries(rows)].reverse().find(r => r.eps != null) : undefined;
  const growth = rows ? epsGrowth(rows) : null;
  if (!latest && !growth) return null;
  const btn = 'inline-flex min-h-9 items-center rounded-lg border border-emerald-600/40 px-3 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10';
  return (
    <div className="mt-4 rounded-lg bg-slate-50 dark:bg-slate-800 p-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
      <p className="font-semibold text-slate-700 dark:text-slate-200">From the exchange's yearly accounts</p>
      <p className="mt-1">
        {latest && <>EPS for {latest.year}: <b>Rs {latest.eps!.toFixed(2)}</b>. </>}
        {growth && <>EPS grew <b>{growth.pct.toFixed(1)}% a year</b> from {growth.from} to {growth.to}. </>}
        Past growth is no promise of future growth.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {latest && <button type="button" className={btn} onClick={() => onUse('eps', latest.eps!.toFixed(2))}>Use EPS Rs {latest.eps!.toFixed(2)}</button>}
        {growth && <button type="button" className={btn} onClick={() => onUse('cagr', growth.pct.toFixed(1))}>Use growth {growth.pct.toFixed(1)}%</button>}
      </div>
    </div>
  );
};
