import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, ExternalLink, Loader2, RefreshCw, UserCheck } from 'lucide-react';
import { fetchInsiderFilings } from '../services/financials';
import type { InsiderFiling } from '../utils/insiderFilings';
import { panelKeys, readPanel, savePanel } from '../services/panelCache';
import { PanelRefreshNote } from './PanelRefreshNote';
import { loadMarketData } from '../services/marketOverview';
import { insiderTotals, type InsiderRecord, type InsiderReport } from '../services/marketReports';

const PAGE = 10;
const DAY = 86_400_000;

const money = (n: number) => 'Rs ' + n.toLocaleString('en-PK', { notation: Math.abs(n) >= 1_000_000 ? 'compact' : 'standard', maximumFractionDigits: Math.abs(n) >= 1_000_000 ? 2 : 0 });
const day = (s: string) => new Date(s + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** This company's reported insider deals (who, buy or sell, shares, price, value), from the same report as the Markets page. */
export function insiderRecordsFor(report: InsiderReport | undefined, ticker: string | null): InsiderRecord[] {
  if (!report || !ticker) return [];
  const t = ticker.toUpperCase();
  return report.records.filter(r => r.symbol.toUpperCase() === t).sort((a, b) => b.date.localeCompare(a.date));
}

const pager = (page: number, pages: number, setPage: (n: number) => void) => pages > 1 && (
  <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2 text-xs font-bold text-slate-500">
    <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="px-2.5 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40">Prev</button>
    <span className="tabular-nums">Page {page} of {pages}</span>
    <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)} className="px-2.5 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40">Next</button>
  </div>
);

/** Share dealings by the company's own people, as filed with PSX. */
export const InsiderTrades: React.FC<{ ticker: string | null }> = ({ ticker }) => {
  const saved = ticker ? readPanel<InsiderFiling[]>(panelKeys.insiders(ticker)) : null;
  const [rows, setRows] = useState<InsiderFiling[]>(() => saved?.data || []);
  const [known, setKnown] = useState(() => saved != null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(1);
  const [report, setReport] = useState<InsiderReport>();
  const [reportLoading, setReportLoading] = useState(true);
  const [dealPage, setDealPage] = useState(1);

  const load = async (force = false) => {
    if (!ticker) return;
    const cached = readPanel<InsiderFiling[]>(panelKeys.insiders(ticker));
    setRows(cached?.data || []);
    setKnown(cached != null);
    setPage(1);
    setDealPage(1);
    setLoading(true);
    setFailed(false);
    setReportLoading(true);
    loadMarketData('insiders', force)
      .then(r => setReport(r.data as InsiderReport))
      .catch(() => { /* keep any earlier report */ })
      .finally(() => setReportLoading(false));
    const next = await fetchInsiderFilings(ticker);
    if (next) {
      setRows(next);
      setKnown(true);
      savePanel(panelKeys.insiders(ticker), next);
    } else setFailed(true);
    setLoading(false);
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticker]);

  const deals = useMemo(() => insiderRecordsFor(report, ticker), [report, ticker]);
  const totals = useMemo(() => insiderTotals(deals), [deals]);
  const net = totals.buy - totals.sell;
  const dealPages = Math.max(1, Math.ceil(deals.length / PAGE));
  const dealsShown = deals.slice((dealPage - 1) * PAGE, dealPage * PAGE);

  const recent = rows.filter((r) => r.ts > 0 && Date.now() - r.ts <= 90 * DAY).length;
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const shown = rows.slice((page - 1) * PAGE, page * PAGE);

  const filingsList = (
    <>
      <div className="px-5 py-3 text-xs font-semibold text-slate-500 dark:text-slate-400">
        {recent > 0 ? `${recent} filing${recent === 1 ? '' : 's'} in the last 3 months` : 'No filings in the last 3 months'} · {rows.length} shown on PSX
      </div>
      <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
        {shown.map((r, i) => (
          <div key={`${r.url}-${i}`} className="py-3 px-5 flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-[11px] text-slate-400 font-semibold flex items-center gap-1 mb-0.5"><CalendarDays size={11} /> {r.date || '—'}</div>
              <p className="text-sm text-slate-700 dark:text-slate-200 leading-snug">{r.title}</p>
            </div>
            {r.url && (
              <a href={r.url} target="_blank" rel="noopener noreferrer"
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-500/10">
                Open <ExternalLink size={12} />
              </a>
            )}
          </div>
        ))}
      </div>
      {pager(page, pages, setPage)}
    </>
  );

  return (
    <div className="rounded-3xl border border-slate-200/60 dark:border-slate-800/60 bg-white dark:bg-slate-900 shadow-card dark:shadow-card-dark overflow-hidden">
      <div className="p-5 border-b border-slate-200/60 dark:border-slate-800 flex items-center justify-between gap-3">
        <h3 className="font-display font-black text-lg text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
          <UserCheck size={18} className="text-indigo-500" /> Insider Trades
        </h3>
        <div className="flex items-center gap-2">
          <PanelRefreshNote updating={loading && known} failed={failed && known && !loading} />
          <button type="button" onClick={() => load(true)} disabled={loading} title="Refresh"
            className="p-2 rounded-lg text-slate-400 hover:text-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-500/10 transition-colors disabled:opacity-40">
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      <div className="px-5 py-4 bg-indigo-50/50 dark:bg-indigo-500/5 border-b border-slate-100 dark:border-slate-800 text-[13px] text-slate-600 dark:text-slate-300 leading-relaxed space-y-1.5">
        <p><span className="font-bold text-slate-800 dark:text-slate-100">What this is:</span> the company's directors, CEO, senior staff, their husbands or wives, and its big shareholders must tell PSX each time they buy or sell this company's shares.</p>
        <p><span className="font-bold text-slate-800 dark:text-slate-100">How to read it:</span> each deal shows who traded, buy or sell, how many shares, the price and the total value. Several insiders buying is often read as a good sign; several selling is worth a closer look. It is one clue, not a reason to buy or sell on its own.</p>
      </div>

      {/* Reported deals with values */}
      {reportLoading && !report ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-400"><Loader2 size={14} className="animate-spin" /> Loading reported deals…</div>
      ) : deals.length > 0 ? (
        <>
          <div className="grid grid-cols-3 gap-2 px-5 pt-4">
            <div className="rounded-2xl bg-emerald-50 dark:bg-emerald-500/10 p-3">
              <div className="text-[10px] font-bold uppercase tracking-widest text-emerald-700 dark:text-emerald-400">Bought</div>
              <div className="text-base sm:text-lg font-black tabular-nums text-emerald-700 dark:text-emerald-300">{money(totals.buy)}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">{totals.buyCount} deal{totals.buyCount === 1 ? '' : 's'}</div>
            </div>
            <div className="rounded-2xl bg-rose-50 dark:bg-rose-500/10 p-3">
              <div className="text-[10px] font-bold uppercase tracking-widest text-rose-700 dark:text-rose-400">Sold</div>
              <div className="text-base sm:text-lg font-black tabular-nums text-rose-700 dark:text-rose-300">{money(totals.sell)}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">{totals.sellCount} deal{totals.sellCount === 1 ? '' : 's'}</div>
            </div>
            <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3">
              <div className="text-[10px] font-bold uppercase tracking-widest text-slate-500 dark:text-slate-400">Net</div>
              <div className={`text-base sm:text-lg font-black tabular-nums ${net >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>{money(Math.abs(net))}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">{net >= 0 ? 'more bought' : 'more sold'}</div>
            </div>
          </div>
          <div className="overflow-x-auto mt-3">
            <table className="w-full text-sm min-w-[640px]">
              <thead>
                <tr className="text-[10px] uppercase tracking-widest text-slate-400 border-b border-slate-100 dark:border-slate-800">
                  <th className="text-left font-bold px-5 py-2">Date</th>
                  <th className="text-left font-bold py-2">Person / role</th>
                  <th className="text-left font-bold py-2">Action</th>
                  <th className="text-right font-bold py-2">Shares</th>
                  <th className="text-right font-bold py-2">Price</th>
                  <th className="text-right font-bold py-2">Value</th>
                  <th className="text-right font-bold px-5 py-2">Filing</th>
                </tr>
              </thead>
              <tbody>
                {dealsShown.map(r => {
                  const act = r.action.toLowerCase();
                  return (
                    <tr key={r.id} className="border-b border-slate-50 dark:border-slate-800/60">
                      <td className="px-5 py-2.5 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">{day(r.date)}</td>
                      <td className="py-2.5 pr-3">
                        <div className="text-slate-800 dark:text-slate-100 font-semibold leading-tight">{r.person}</div>
                        {r.role && <div className="text-[11px] text-slate-400">{r.role}</div>}
                      </td>
                      <td className="py-2.5">
                        <span className={`text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full ${act === 'buy' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400' : act === 'sell' ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-400' : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'}`}>{r.action}</span>
                      </td>
                      <td className="py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-200">{r.shares.toLocaleString('en-PK')}</td>
                      <td className="py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-200">{r.price > 0 ? r.price.toLocaleString('en-PK', { minimumFractionDigits: 2 }) : '—'}</td>
                      <td className="py-2.5 text-right tabular-nums font-bold text-slate-900 dark:text-white">{r.value == null ? '—' : money(r.value)}</td>
                      <td className="px-5 py-2.5 text-right">
                        {r.sourceUrl && <a href={r.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline">View <ExternalLink size={11} /></a>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {pager(dealPage, dealPages, setDealPage)}
          <p className="px-5 py-2 text-[11px] text-slate-400">Value = shares × reported price. Gifts, transfers and deals with no price are left out of the totals. This history is partial, so older or unread filings are listed below.</p>
          <details className="border-t border-slate-100 dark:border-slate-800">
            <summary className="px-5 py-3 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer">All PSX disclosure filings ({rows.length})</summary>
            {filingsList}
          </details>
        </>
      ) : null}

      {/* Plain filing list when no priced deals are known for this company */}
      {deals.length === 0 && !(reportLoading && !report) && (
        loading && !known ? (
          <div className="flex flex-col items-center justify-center py-14 text-slate-400">
            <Loader2 size={22} className="animate-spin mb-2" />
            <span className="text-xs font-medium">Loading PSX filings for {ticker}…</span>
          </div>
        ) : rows.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-12">
            {failed ? 'Could not reach PSX right now. Try refresh in a moment.' : `No recent insider filings on PSX for ${ticker}.`}
          </p>
        ) : (
          <>
            <p className="px-5 pt-3 text-[11px] text-slate-400">Values aren't read out for these filings yet. Tap Open to see the deal.</p>
            {filingsList}
          </>
        )
      )}
      <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 text-[10px] text-slate-400">Source: PSX company page (dps.psx.com.pk) and the SCS Trade insider report. Not investment advice.</div>
    </div>
  );
};
