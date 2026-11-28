import React, { useEffect, useState } from 'react';
import { Handshake, Loader2, TrendingUp } from 'lucide-react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { isFundTicker } from '../utils/fundId';
import { fetchBlockTrades, fetchFutures, type BlockTrade, type FuturesData } from '../services/pypsxArchive';
import { blockTotals, futuresPremium, futuresReading, openInterestChange } from '../utils/stockExtras';

const card = 'rounded-3xl border border-slate-200/60 dark:border-slate-800/60 bg-white dark:bg-slate-900 shadow-card dark:shadow-card-dark p-5';
const title = 'font-display font-black text-base text-slate-900 dark:text-white tracking-tight flex items-center gap-2';
const help = 'text-xs leading-relaxed text-slate-500 dark:text-slate-400';
const money = (n: number) => 'Rs ' + n.toLocaleString('en-PK', { notation: Math.abs(n) >= 1_000_000 ? 'compact' : 'standard', maximumFractionDigits: Math.abs(n) >= 1_000_000 ? 2 : 0 });
const signed = (n: number, digits = 2) => `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`;
const shortDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : s;

/** Stock page: futures prices and open bets, and this company's big negotiated deals. */
export const StockFuturesBlocks: React.FC<{ symbol: string | null; price?: number }> = ({ symbol, price = 0 }) => {
  const [futures, setFutures] = useState<FuturesData | null>(null);
  const [futuresLoading, setFuturesLoading] = useState(true);
  const [blocks, setBlocks] = useState<BlockTrade[] | null>(null);
  const [blocksLoading, setBlocksLoading] = useState(true);

  useEffect(() => {
    let live = true;
    setFutures(null); setBlocks(null);
    if (!symbol || isFundTicker(symbol)) return;
    setFuturesLoading(true); setBlocksLoading(true);
    fetchFutures(symbol).then(f => { if (live) { setFutures(f); setFuturesLoading(false); } });
    fetchBlockTrades().then(all => {
      if (!live) return;
      const t = symbol.toUpperCase();
      setBlocks(all ? all.filter(r => r.symbol === t) : null);
      setBlocksLoading(false);
    });
    return () => { live = false; };
  }, [symbol]);

  if (!symbol || isFundTicker(symbol)) return null;
  const near = futures?.contracts[0];
  const premium = near ? futuresPremium(near.price, price) : null;
  const oiChange = futures ? openInterestChange(futures.oi) : null;
  const reading = futuresReading(premium, oiChange);
  const hasFutures = !!futures && (futures.contracts.length > 0 || futures.oi.length > 0);
  const totals = blocks ? blockTotals(blocks) : null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
      {/* Futures */}
      <section className={card} aria-label="Futures">
        <h3 className={title}><TrendingUp size={16} className="text-sky-500" /> Futures</h3>
        {futuresLoading ? <Loading /> : !hasFutures ? (
          <p className={`${help} mt-3`}>{futures ? `${symbol} has no futures contracts trading on PSX.` : 'Futures data isn\'t available right now.'} Only bigger, busier stocks have futures.</p>
        ) : (
          <div className="mt-3 space-y-3">
            {futures!.contracts.length > 0 && (
              <table className="w-full text-xs tabular-nums">
                <thead><tr className="text-[10px] uppercase tracking-widest text-slate-400"><th className="text-left font-bold pb-1">Contract</th><th className="text-right font-bold pb-1">Price</th><th className="text-right font-bold pb-1">vs share</th></tr></thead>
                <tbody>{futures!.contracts.map(c => {
                  const p = futuresPremium(c.price, price);
                  return (
                    <tr key={c.contract || c.date} className="border-t border-slate-100 dark:border-slate-800">
                      <td className="py-1.5 font-bold text-slate-700 dark:text-slate-200">{c.contract || 'Nearest'}</td>
                      <td className="py-1.5 text-right text-slate-700 dark:text-slate-200">Rs {c.price.toFixed(2)}</td>
                      <td className={`py-1.5 text-right font-bold ${p == null ? 'text-slate-400' : p >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>{p == null ? '—' : signed(p)}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            )}
            {futures!.oi.length > 1 && (
              <div>
                <div className="flex items-baseline justify-between text-xs">
                  <span className="font-bold text-slate-600 dark:text-slate-300">Open bets (open interest)</span>
                  {oiChange != null && <span className={`font-bold tabular-nums ${oiChange >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>{signed(oiChange, 0)} in 30 days</span>}
                </div>
                <div className="h-24 mt-1">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={futures!.oi} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
                      <XAxis dataKey="date" hide />
                      <YAxis hide domain={['dataMin', 'dataMax']} />
                      <Tooltip formatter={(v: number) => [v.toLocaleString('en-PK'), 'Open contracts']} labelFormatter={shortDay} contentStyle={{ borderRadius: 12, fontSize: 12 }} />
                      <Area dataKey="oi" type="monotone" stroke="#0ea5e9" fill="#0ea5e9" fillOpacity={0.15} strokeWidth={2} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
            {reading && <p className="text-sm text-slate-700 dark:text-slate-200">{reading}</p>}
            <p className={help}>A future is a bet on the share's price on a set date. When futures cost more than the share, traders expect it to rise; open interest is how many of those bets are still open. Set for {futures!.date || 'the latest session'}.</p>
          </div>
        )}
      </section>

      {/* Big deals for this stock */}
      <section className={card} aria-label="Big deals (block trades)">
        <h3 className={title}><Handshake size={16} className="text-violet-500" /> Big deals (block trades)</h3>
        {blocksLoading ? <Loading /> : blocks == null ? (
          <p className={`${help} mt-3`}>Block trades aren't available right now.</p>
        ) : !blocks.length ? (
          <p className={`${help} mt-3`}>No big negotiated deals in {symbol} in the last 30 days.</p>
        ) : (
          <div className="mt-3 space-y-3">
            <p className="text-sm text-slate-700 dark:text-slate-200"><b>{totals!.count} deal{totals!.count === 1 ? '' : 's'}</b> worth <b>{money(totals!.value)}</b> in the last 30 days.</p>
            <div className="max-h-52 overflow-y-auto">
              <table className="w-full text-xs tabular-nums">
                <thead><tr className="text-[10px] uppercase tracking-widest text-slate-400"><th className="text-left font-bold pb-1">Date</th><th className="text-right font-bold pb-1">Shares</th><th className="text-right font-bold pb-1">Price</th><th className="text-right font-bold pb-1">Value</th></tr></thead>
                <tbody>{blocks.map((r, i) => {
                  const gap = r.price != null && price > 0 ? ((r.price - price) / price) * 100 : null;
                  return (
                    <tr key={`${r.date}-${i}`} className="border-t border-slate-100 dark:border-slate-800">
                      <td className="py-1.5 text-slate-500 dark:text-slate-400">{shortDay(r.date)}</td>
                      <td className="py-1.5 text-right text-slate-700 dark:text-slate-200">{r.qty.toLocaleString('en-PK')}</td>
                      <td className="py-1.5 text-right text-slate-700 dark:text-slate-200" title={gap == null ? undefined : `${signed(gap, 1)} vs today's price`}>{r.price == null ? '—' : r.price.toFixed(2)}</td>
                      <td className="py-1.5 text-right font-bold text-slate-900 dark:text-white">{r.value == null ? '—' : money(r.value)}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
            <p className={help}>A big investor, fund or sponsor bought or sold a large stake in one negotiated deal. Every deal has a buyer and a seller, so it isn't a buy or sell signal by itself. A deal price well below today's price can mean a seller was in a hurry.</p>
          </div>
        )}
      </section>
    </div>
  );
};

const Loading = () => (
  <div className="flex items-center gap-2 text-xs text-slate-400 mt-4"><Loader2 size={14} className="animate-spin" /> Loading from PSX…</div>
);
