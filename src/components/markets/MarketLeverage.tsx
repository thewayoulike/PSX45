import React, { useEffect, useState } from 'react';
import { fetchMarketActivity, fetchWorkbook, type Leader, type MarketActivityData, type Workbook } from '../../services/pypsxArchive';
import { MobileDataTable } from '../ui/MobileDataTable';

const compact = (n: number) => n.toLocaleString('en-PK', { notation: Math.abs(n) >= 100_000 ? 'compact' : 'standard', maximumFractionDigits: Math.abs(n) >= 100_000 ? 2 : 0 });
const date = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : s;
const metricName = (m: string | null) => m ? m.replace(/_/g, ' ') : 'figure';

/** Markets page: where borrowed money and short sellers are busiest this week. */
export function MarketLeverage({ onOpen }: { onOpen?: (symbol: string) => void }) {
  const [data, setData] = useState<MarketActivityData | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => { fetchMarketActivity().then(d => { setData(d); setLoading(false); }); }, []);

  const list = (rows: Leader[], tone: 'up' | 'down', withChange: boolean) => rows.slice(0, 10).map(r => (
    <button className="mk-list-row" key={r.symbol} onClick={() => onOpen?.(r.symbol)}>
      <span><strong>{r.symbol}</strong>{withChange && r.changePct != null && <small>{r.changePct > 0 ? '+' : ''}{r.changePct.toFixed(0)}% this week</small>}</span>
      <span className="mk-align-right"><strong className={tone}>{compact(r.value)}</strong></span>
    </button>
  ));

  return (
    <section className="mk-panel mk-activity" aria-label="Borrowed money and short selling">
      <div className="mk-section-heading"><div><h2>Borrowed money and short selling</h2><p>Margin trading (MTS) balances and short sales (blank sales) · last 7 days</p></div></div>
      {!data ? <p className="mk-small">{loading ? 'Loading…' : 'This data is temporarily unavailable. Please try again later.'}</p> : (
        <>
          <p className="mk-coverage"><strong>How to read it:</strong> the left list shows the shares people have bought most with money borrowed from their broker. Fast growth there can push prices up, but forced selling can follow a fall. The right list shows the shares most sold short, where traders are betting on a fall.</p>
          <div className="mk-insider-rankings">
            <div><h3 className="up">Most bought with borrowed money</h3>{data.margin?.items.length ? list(data.margin.items, 'up', true) : <p className="mk-small">No margin data this week.</p>}</div>
            <div><h3 className="down">Most sold short</h3>{data.shorts?.items.length ? list(data.shorts.items, 'down', false) : <p className="mk-small">No short sales this week.</p>}</div>
          </div>
          <p className="mk-small">Since {date(data.since)}. Left: {metricName(data.margin?.metric ?? null)} on the latest day. Right: total {metricName(data.shorts?.metric ?? null)}. Source: PSX via pyPSX. Not investment advice.</p>
        </>
      )}
    </section>
  );
}

/** Markets page: the exchange's yearly market statistics, one sheet at a time. */
export function PsxInNumbers() {
  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: 6 }, (_, i) => String(thisYear - 1 - i));
  const [year, setYear] = useState(years[0]);
  const [sheet, setSheet] = useState('');
  const [book, setBook] = useState<Workbook | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState('');

  useEffect(() => {
    if (!open) return;
    let live = true;
    setLoading(true);
    fetchWorkbook(year, sheet).then(b => { if (live) { setBook(b); setLoading(false); } });
    return () => { live = false; };
  }, [year, sheet, open]);

  const words = find.trim().toLowerCase();
  const shown = !book ? [] : words ? book.rows.filter(r => r.some(v => String(v).toLowerCase().includes(words))) : book.rows;
  const cell = (v: string | number) => typeof v === 'number' ? v.toLocaleString('en-PK', { maximumFractionDigits: 2 }) : v;
  return (
    <section className="mk-panel mk-activity" aria-label="PSX in numbers">
      <div className="mk-section-heading"><div><h2>PSX in numbers</h2><p>The exchange's yearly market statistics: turnover, listings, market size and more</p></div></div>
      {!open ? (
        <button className="mk-company" onClick={() => setOpen(true)}>Show the yearly statistics ↓</button>
      ) : (
        <>
          <div className="mk-toolbar">
            <label>Year<select aria-label="Statistics year" value={year} onChange={e => { setYear(e.target.value); setSheet(''); }}>{years.map(y => <option key={y}>{y}</option>)}</select></label>
            {(book?.sheets.length ?? 0) > 1 && <label>Table<select aria-label="Statistics table" value={sheet || book!.sheet} onChange={e => setSheet(e.target.value)}>{book!.sheets.map(s => <option key={s}>{s}</option>)}</select></label>}
            <label>Find<input aria-label="Find in statistics" value={find} onChange={e => setFind(e.target.value)} placeholder="e.g. market capitalisation" /></label>
          </div>
          {loading ? <p className="mk-small">Loading statistics…</p> : !book || !book.rows.length ? <p className="mk-small">No statistics for {year} yet. Try an earlier year.</p> : (
            <>
              <div className="mk-table-wrap" style={{ maxHeight: 520, overflow: 'auto' }}>
                <table className="mk-workbook" aria-label={`PSX statistics ${year}`}>
                  <tbody>{shown.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} style={{ textAlign: typeof v === 'number' ? 'right' : 'left', whiteSpace: typeof v === 'number' ? 'nowrap' : undefined, fontWeight: j === 0 ? 600 : undefined }}>{cell(v)}</td>)}</tr>)}</tbody>
                </table>
              </div>
              <p className="mk-small">{find ? `${shown.length} of ${book.rows.length} rows match "${find}". ` : `${book.rows.length} rows. `}{book.truncated ? 'Very long sheet: the first part is shown. ' : ''}This is the exchange's own {year} statistics sheet ("{book.sheet}"), shown as it is laid out. Source: PSX via pyPSX.</p>
            </>
          )}
        </>
      )}
    </section>
  );
}
