import React, { useEffect, useMemo, useState } from 'react';
import { MobileDataTable } from '../ui/MobileDataTable';
import { MarketPagination, useMarketPagination } from './MarketPagination';
import { fetchBlockTrades, type BlockTrade } from '../../services/pypsxArchive';
import { blockTotals } from '../../utils/stockExtras';

const money = (n: number) => 'Rs ' + n.toLocaleString('en-PK', { notation: Math.abs(n) >= 1_000_000 ? 'compact' : 'standard', maximumFractionDigits: Math.abs(n) >= 1_000_000 ? 2 : 0 });
const date = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : s;

/** Big negotiated deals across PSX in the last 30 days, ranked by company. */
export function BlockTrades() {
  const [rows, setRows] = useState<BlockTrade[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [symbol, setSymbol] = useState('');
  useEffect(() => { fetchBlockTrades().then(r => { setRows(r); setLoading(false); }); }, []);

  const shown = useMemo(() => (rows || []).filter(r => !symbol || r.symbol === symbol), [rows, symbol]);
  const totals = blockTotals(shown);
  const top = useMemo(() => {
    const by = new Map<string, { symbol: string; value: number; count: number }>();
    for (const r of rows || []) {
      const g = by.get(r.symbol) || { symbol: r.symbol, value: 0, count: 0 };
      g.value += r.value ?? 0; g.count++;
      by.set(r.symbol, g);
    }
    return [...by.values()].sort((a, b) => b.value - a.value).slice(0, 6);
  }, [rows]);
  const pages = useMarketPagination(shown, symbol);

  return (
    <section className="mk-panel mk-activity" aria-label="Big deals (block trades)">
      <div className="mk-section-heading"><div><h2>Big deals (block trades)</h2><p>Large blocks of shares sold in one negotiated deal, outside normal trading · last 30 days</p></div></div>
      {!rows ? (
        <p className="mk-small">{loading ? 'Loading block trades…' : 'Block trades are temporarily unavailable. Please try again later.'}</p>
      ) : !rows.length ? (
        <p className="mk-small">No block trades were reported in the last 30 days.</p>
      ) : (
        <>
          <p className="mk-coverage"><strong>What this means:</strong> a block trade is usually a big investor, fund or sponsor buying or selling a large stake in one go. Each deal has a buyer and a seller, so it isn't buying or selling on its own; a sudden run of deals in one company is worth a look.</p>
          <div className="mk-insider-summary"><strong>{totals.count} deal{totals.count === 1 ? '' : 's'}</strong><span>worth</span><strong>{money(totals.value)}</strong>{symbol && <><span>in</span><strong>{symbol}</strong><button className="mk-company" onClick={() => setSymbol('')}>Show all</button></>}</div>
          {!symbol && (
            <div className="mk-insider-rankings"><div><h3>Most traded in big deals</h3>{top.map(r => (
              <button className="mk-list-row" key={r.symbol} onClick={() => setSymbol(r.symbol)}>
                <span><strong>{r.symbol}</strong><small>{r.count} deal{r.count === 1 ? '' : 's'}</small></span>
                <span className="mk-align-right"><strong>{money(r.value)}</strong></span>
              </button>
            ))}</div></div>
          )}
          <MarketPagination pagination={pages} label="Block trades" position="top" />
          <div className="mk-table-wrap">
            <MobileDataTable summaryColumns={[1, 4]} aria-label="Block trades">
              <thead><tr><th>Date</th><th>Company</th><th>Shares</th><th>Price · PKR</th><th>Value · PKR</th></tr></thead>
              <tbody>{pages.rows.map((r, i) => (
                <tr key={`${r.date}-${r.symbol}-${i}`}>
                  <td>{date(r.date)}</td>
                  <td><button className="mk-company" onClick={() => setSymbol(r.symbol)}>{r.symbol}</button></td>
                  <td>{r.qty.toLocaleString('en-PK')}</td>
                  <td>{r.price == null ? '—' : r.price.toLocaleString('en-PK', { minimumFractionDigits: 2 })}</td>
                  <td>{r.value == null ? '—' : money(r.value)}</td>
                </tr>
              ))}</tbody>
            </MobileDataTable>
          </div>
          <MarketPagination pagination={pages} label="Block trades" position="bottom" />
          <p className="mk-small">Source: PSX via pyPSX. Value = shares × deal price. Not investment advice.</p>
        </>
      )}
    </section>
  );
}
