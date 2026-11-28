import React, { useCallback, useEffect, useState } from 'react';
import { isFundTicker } from '../utils/fundId';
import { Gauge, Loader2, RefreshCw, ShieldAlert, Scale } from 'lucide-react';
import { fetchMarketDepth, fetchStockExtras, type MarketDepth, type StockExtras } from '../services/pypsxArchive';
import { depthSummary, haircutLabel, limitPosition } from '../utils/stockExtras';

interface Props { symbol: string | null; price?: number }

const card = 'rounded-3xl border border-slate-200/60 dark:border-slate-800/60 bg-white dark:bg-slate-900 shadow-card dark:shadow-card-dark p-5';
const title = 'font-display font-black text-base text-slate-900 dark:text-white tracking-tight flex items-center gap-2';
const help = 'text-xs leading-relaxed text-slate-500 dark:text-slate-400';
const rs = (n: number) => `Rs ${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const qty = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 0 });
const pct = (n: number) => `${n.toFixed(1)}%`;

/** Exchange data for one stock: today's price limits, the live order book and the risk haircut. */
export const StockTradingPanel: React.FC<Props> = ({ symbol, price = 0 }) => {
  const [extras, setExtras] = useState<StockExtras | null>(null);
  const [extrasState, setExtrasState] = useState<'loading' | 'done' | 'failed'>('loading');
  const [depth, setDepth] = useState<MarketDepth | null>(null);
  const [depthState, setDepthState] = useState<'loading' | 'done' | 'failed'>('loading');

  const loadDepth = useCallback(async () => {
    if (!symbol) return;
    setDepthState('loading');
    const next = await fetchMarketDepth(symbol);
    setDepth(next);
    setDepthState(next ? 'done' : 'failed');
  }, [symbol]);

  useEffect(() => {
    let live = true;
    setExtras(null);
    setDepth(null);
    if (!symbol) return;
    setExtrasState('loading');
    fetchStockExtras(symbol).then(next => {
      if (!live) return;
      setExtras(next);
      setExtrasState(next ? 'done' : 'failed');
    });
    void loadDepth();
    return () => { live = false; };
  }, [symbol, loadDepth]);

  if (!symbol || isFundTicker(symbol)) return null;
  const circuit = extras?.circuit;
  const where = circuit ? limitPosition(price, circuit.lower, circuit.upper) : null;
  const risk = extras?.risk?.latest;
  const book = depth ? depthSummary(depth.bids, depth.asks) : null;
  const rows = depth ? Math.min(5, Math.max(depth.bids.length, depth.asks.length)) : 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
      {/* Daily price limits */}
      <section className={card} aria-label="Today's price limits">
        <h3 className={title}><Gauge size={16} className="text-indigo-500" /> Today's price limits</h3>
        {extrasState === 'loading' ? <Loading /> : !circuit ? (
          <p className={`${help} mt-3`}>Price limits for {symbol} aren't available right now.</p>
        ) : (
          <div className="mt-3 space-y-3">
            <div className="flex justify-between text-xs font-bold tabular-nums">
              <span className="text-rose-600 dark:text-rose-400">Lower {rs(circuit.lower)}</span>
              <span className="text-emerald-600 dark:text-emerald-400">Upper {rs(circuit.upper)}</span>
            </div>
            <div className="relative h-2.5 rounded-full bg-gradient-to-r from-rose-200 via-slate-200 to-emerald-200 dark:from-rose-500/30 dark:via-slate-700 dark:to-emerald-500/30">
              {where && (
                <div className="absolute -top-1 w-1.5 h-[18px] rounded-full bg-slate-900 dark:bg-white shadow" style={{ left: `calc(${(where.position * 100).toFixed(1)}% - 3px)` }} title={`Now ${rs(price)}`} />
              )}
            </div>
            {where ? (
              <p className="text-sm text-slate-700 dark:text-slate-200">
                Now {rs(price)}: <b>{pct(where.toUpperPct)}</b> room to rise, <b>{pct(where.toLowerPct)}</b> room to fall today.
              </p>
            ) : <p className={help}>Live price not loaded yet.</p>}
            {where?.nearUpper && <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Close to the upper limit. If it locks there, buyers may not get shares until tomorrow.</p>}
            {where?.nearLower && <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Close to the lower limit. If it locks there, a sell order may not fill until tomorrow.</p>}
            <p className={help}>
              PSX lets a share move at most 10% (or Rs 1, whichever is bigger) from yesterday's close{circuit.close ? ` of ${rs(circuit.close)}` : ''}. {circuit.basis === 'rule' ? 'Worked out from that rule' : 'Exchange limits'} for {circuit.date || 'the latest session'}.
            </p>
          </div>
        )}
      </section>

      {/* Order book */}
      <section className={card} aria-label="Order book">
        <div className="flex items-center justify-between gap-2">
          <h3 className={title}><Scale size={16} className="text-emerald-500" /> Buyers vs sellers</h3>
          <button type="button" onClick={loadDepth} disabled={depthState === 'loading'} className="p-2 rounded-lg text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 disabled:opacity-40" title="Refresh the order book" aria-label="Refresh the order book">
            <RefreshCw size={14} className={depthState === 'loading' ? 'animate-spin' : ''} />
          </button>
        </div>
        {depthState === 'loading' && !depth ? <Loading /> : !book || book.buyPct == null ? (
          <p className={`${help} mt-3`}>No orders waiting right now. The order book fills during market hours.</p>
        ) : (
          <div className="mt-3 space-y-3">
            <div>
              <div className="flex h-2.5 rounded-full overflow-hidden" role="img" aria-label={`${book.buyPct.toFixed(0)}% of waiting shares are buy orders`}>
                <div className="bg-emerald-500" style={{ width: `${book.buyPct}%` }} />
                <div className="bg-rose-500 flex-1" />
              </div>
              <div className="flex justify-between text-xs font-bold mt-1.5 tabular-nums">
                <span className="text-emerald-600 dark:text-emerald-400">Buyers {book.buyPct.toFixed(0)}% · {qty(book.buyQty)}</span>
                <span className="text-rose-600 dark:text-rose-400">{qty(book.sellQty)} · {(100 - book.buyPct).toFixed(0)}% Sellers</span>
              </div>
            </div>
            <table className="w-full text-xs tabular-nums">
              <thead><tr className="text-[10px] uppercase tracking-widest text-slate-400"><th className="text-left font-bold pb-1">Buy qty</th><th className="text-left font-bold pb-1">Bid</th><th className="text-right font-bold pb-1">Ask</th><th className="text-right font-bold pb-1">Sell qty</th></tr></thead>
              <tbody>
                {Array.from({ length: rows }, (_, i) => {
                  const b = depth!.bids[i], a = depth!.asks[i];
                  return (
                    <tr key={i} className="border-t border-slate-100 dark:border-slate-800">
                      <td className="py-1 text-slate-600 dark:text-slate-300">{b ? qty(b.qty) : ''}</td>
                      <td className="py-1 font-bold text-emerald-600 dark:text-emerald-400">{b ? b.price.toFixed(2) : ''}</td>
                      <td className="py-1 text-right font-bold text-rose-600 dark:text-rose-400">{a ? a.price.toFixed(2) : ''}</td>
                      <td className="py-1 text-right text-slate-600 dark:text-slate-300">{a ? qty(a.qty) : ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {book.spread != null && <p className={help}>Gap between best buy and sell price: Rs {book.spread.toFixed(2)} ({book.spreadPct!.toFixed(2)}%).</p>}
            <p className={help}>Shares people are waiting to buy and sell at each price. It changes every few seconds, so tap refresh for the latest.</p>
          </div>
        )}
      </section>

      {/* Risk haircut */}
      <section className={card} aria-label="Exchange risk haircut">
        <h3 className={title}><ShieldAlert size={16} className="text-amber-500" /> Exchange risk rating</h3>
        {extrasState === 'loading' ? <Loading /> : !risk ? (
          <p className={`${help} mt-3`}>The exchange's risk figures for {symbol} aren't available right now.</p>
        ) : (
          <div className="mt-3 space-y-3">
            <div className="flex items-baseline gap-3">
              <span className="text-3xl font-display font-black tabular-nums text-slate-900 dark:text-white">{risk.haircut != null ? pct(risk.haircut) : risk.var != null ? pct(risk.var) : '-'}</span>
              {haircutLabel(risk.haircut ?? risk.var) && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300">{haircutLabel(risk.haircut ?? risk.var)}</span>}
            </div>
            {risk.haircut != null && risk.var != null && <p className="text-sm text-slate-700 dark:text-slate-200">Daily swing estimate (VaR): <b>{pct(risk.var)}</b></p>}
            <p className={help}>
              The haircut is how much the exchange knocks off this share's value when it's used as security for a loan. Higher means the exchange sees it as more jumpy. Set for {risk.date || 'the latest session'}.
            </p>
          </div>
        )}
      </section>
    </div>
  );
};

const Loading = () => (
  <div className="flex items-center gap-2 text-xs text-slate-400 mt-4"><Loader2 size={14} className="animate-spin" /> Loading from PSX…</div>
);
