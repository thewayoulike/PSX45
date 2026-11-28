import React, { useEffect, useState } from 'react';
import { isFundTicker } from '../utils/fundId';
import { FileText, Loader2, Search } from 'lucide-react';
import { searchFilings, type FilingItem } from '../services/pypsxArchive';

const QUICK = ['dividend', 'bonus', 'right', 'result', 'board meeting', 'AGM'];

/** Search every PSX filing for one company, back to 2004. */
export const FilingsSearch: React.FC<{ symbol: string | null }> = ({ symbol }) => {
  const [words, setWords] = useState('');
  const [query, setQuery] = useState<string | null>(null);
  const [items, setItems] = useState<FilingItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => { setWords(''); setQuery(null); setItems(null); setFailed(false); }, [symbol]);

  const run = async (text: string) => {
    if (!symbol) return;
    const clean = text.replace(/[^\w .&%/-]/g, '').trim().slice(0, 40);
    setWords(clean);
    setQuery(clean);
    setLoading(true);
    setFailed(false);
    const found = await searchFilings(symbol, clean);
    setItems(found ?? []);
    setFailed(found == null);
    setLoading(false);
  };

  if (!symbol || isFundTicker(symbol)) return null;
  return (
    <section className="rounded-3xl border border-slate-200/60 dark:border-slate-800/60 bg-white dark:bg-slate-900 shadow-card dark:shadow-card-dark overflow-hidden" aria-label="Search all filings">
      <div className="p-5 border-b border-slate-200/60 dark:border-slate-800 space-y-3">
        <div>
          <h3 className="font-display font-black text-lg text-slate-900 dark:text-white tracking-tight flex items-center gap-2"><Search size={18} className="text-indigo-500" /> Search all filings since 2004</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Type a word like "dividend" or pick one below to find every matching PSX notice from {symbol}. Leave it empty and press Search for the latest 60.</p>
        </div>
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void run(words); }}>
          <input value={words} onChange={e => setWords(e.target.value)} maxLength={40} placeholder="e.g. dividend" aria-label="Words to search for"
            className="flex-1 min-w-0 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          <button type="submit" disabled={loading} className="rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold px-4 disabled:opacity-50">Search</button>
        </form>
        <div className="flex flex-wrap gap-1.5">
          {QUICK.map(q => (
            <button key={q} type="button" onClick={() => void run(q)} disabled={loading}
              className={`text-[11px] font-bold px-2.5 py-1 rounded-full border transition-colors ${query === q ? 'bg-indigo-600 text-white border-indigo-600' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-indigo-400'}`}>
              {q}
            </button>
          ))}
        </div>
      </div>
      {loading ? (
        <div className="flex items-center justify-center gap-2 text-xs text-slate-400 py-10"><Loader2 size={14} className="animate-spin" /> Searching PSX filings…</div>
      ) : query === null ? null : failed ? (
        <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-8">The filings archive isn't reachable right now. Try again in a minute.</p>
      ) : !items?.length ? (
        <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-8">No filings from {symbol} match "{query}".</p>
      ) : (
        <>
          <p className="px-5 pt-3 text-[11px] font-bold text-slate-400">{items.length} filing{items.length === 1 ? '' : 's'}{query ? ` mentioning "${query}"` : ''}, newest first{items.length >= 60 ? ' (first 60 shown)' : ''}</p>
          <div className="divide-y divide-slate-50 dark:divide-slate-800/60 max-h-[28rem] overflow-y-auto">
            {items.map((f, i) => (
              <div key={`${f.date}-${i}`} className="py-3 px-5 flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 mb-0.5 flex-wrap text-[10px] text-slate-400 font-semibold">
                    <span className="tabular-nums">{f.date}{f.time ? ` · ${f.time}` : ''}</span>
                    {f.category && <span className="uppercase tracking-widest px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700">{f.category}</span>}
                  </div>
                  <p className="text-sm text-slate-700 dark:text-slate-200 leading-snug">{f.title}</p>
                </div>
                {f.link && (
                  <a href={f.link} target="_blank" rel="noopener noreferrer" className="shrink-0 p-2 rounded-lg text-slate-400 hover:text-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-500/10" title="Open the filing" aria-label="Open the filing">
                    <FileText size={16} />
                  </a>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
};
