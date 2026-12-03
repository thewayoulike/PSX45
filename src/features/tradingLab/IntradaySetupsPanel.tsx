import React,{useEffect,useMemo,useRef,useState} from 'react';
import type {ScanRow} from './scanner';
import {pktDay} from './engine';
import type {Bar} from './engine';
import {SavedSetups,maxText} from './SavedSetupsPanel';
import {addSaved,savedId,type SavedSetup} from './savedSetups';
import {matchesResultGroup,RESULT_GROUPS,type ResultGroup} from './resultGroups';
import {getGeminiConfig} from '../../services/geminiConfig';
import {getGroqApiKey,getDeepSeekApiKey,chromeAiStatus} from '../../services/aiBackup';
import {SETUP_INFO,SETUP_KINDS,MIN_SIGNALS,summarizeRecord,recordByScore,readRecord,mergeRecord,saveRecord,recordOutcomes,recordStocks,
  saveIntradaySummary,formatIntradayForAgent,readAiRankings,saveAiRanking,gradeAiPicks,
  type SetupKind,type SetupHit,type PastOutcome,type AiRanking,type IntradaySummary} from './intradaySetups';

const money=(n:number|null|undefined)=>n==null?'—':n.toLocaleString('en-PK',{minimumFractionDigits:2,maximumFractionDigits:2});
const time=(t:number)=>new Date(t).toLocaleTimeString('en-GB',{timeZone:'Asia/Karachi',hour:'2-digit',minute:'2-digit'});
const pct=(a:number,b:number)=>`${Math.round(a/b*100)}%`;
const rText=(r:number|null)=>r==null?'—':`${r>0?'+':''}${r.toFixed(2)}R`;
const STATUS:Record<SetupHit['status'],string>={open:'Between stop and target',target:'Target reached first',stop:'Stop reached first',closed:'Session ended between levels',limit:'Reached the upper limit',watching:'Watching',pending:'Waiting for the next candle / day'};
const LIVE=new Set<SetupHit['status']>(['open','watching','pending']);

type Hit=SetupHit&{symbol:string;name:string;sector:string;source:string};
const PROGRESS:Record<string,SetupHit['status']>={active:'open',faded:'open',unknown:'open',target:'target',stop:'stop',ambiguous:'stop',closed:'closed'};
const when=(t:number)=>new Date(t).toLocaleString('en-GB',{timeZone:'Asia/Karachi',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})+' PKT';
/** One stock's setups. A breakout uses the main scanner's levels: its target also respects resistance and the usual daily range. */
function rowHits(r:ScanRow):Hit[]{
  return (r.setups?.hits||[]).map(h=>{
    const base={...h,symbol:r.symbol,name:r.name,sector:r.sector,source:`${SETUP_INFO[h.kind].name} · Intraday Scan · ${when(h.at)}`};
    const e=r.entry;
    if(h.kind!=='orb'||!e?.levels||!e.check?.trigger)return base;
    return {...base,entry:e.levels.entry,stop:e.levels.stop,target:e.levels.target,status:e.progress?PROGRESS[e.progress.state]??base.status:base.status,
      note:e.targetReview?.reason?`${h.note} Target: ${e.targetReview.reason}`:h.note};
  });
}
/** Still-live setups first, then by chart checks passed, then newest. */
const byQuality=(a:Hit,b:Hit)=>Number(LIVE.has(b.status))-Number(LIVE.has(a.status))||(b.tech?.score??0)-(a.tech?.score??0)||b.at-a.at;

/**
 * More intraday setups from the same scan, each with its own track record, chart checks,
 * an AI ranking that is itself graded, and AI summaries through the assistant.
 */
export function IntradaySetupsPanel({rows,busy,scope,onChoose,onAsk,onTest,heldSymbols=new Set<string>(),holdingsLabel='Selected portfolio',loadCandles,saved:savedList=[],onSaved}:{saved?:SavedSetup[];onSaved?:(list:SavedSetup[])=>void;rows:ScanRow[];busy:boolean;scope:string;onChoose:(symbol:string)=>void;onAsk?:(prompt:string)=>void;
  onTest?:(row:ScanRow,hit:Hit)=>void;heldSymbols?:ReadonlySet<string>;holdingsLabel?:string;loadCandles?:(symbol:string)=>Promise<{bars:Bar[]}>}){
  const setSavedList=(list:SavedSetup[])=>onSaved?.(list);
  const savedIds=new Set(savedList.map(x=>x.id));
  const save=(items:Hit[])=>setSavedList(addSaved(savedList,items.map(h=>({symbol:h.symbol,name:h.name,kind:h.kind,day:h.day,at:h.at,price:h.price,entry:h.entry,stop:h.stop,target:h.target,note:h.note}))));
  const [sector,setSector]=useState(''),[group,setGroup]=useState<ResultGroup>(''),[liveOnly,setLiveOnly]=useState(false);
  const rowBySymbol=useMemo(()=>new Map(rows.map(r=>[r.symbol,r])),[rows]);
  const [kind,setKind]=useState<SetupKind|''>('');
  const [stored,setStored]=useState(readRecord);
  const [rankings,setRankings]=useState(readAiRankings);
  const [ranking,setRanking]=useState<AiRanking|null>(()=>readAiRankings().find(r=>r.day===pktDay(Date.now()))??null);
  const [ranking_busy,setRankingBusy]=useState(false),[rankError,setRankError]=useState(''),[rankNote,setRankNote]=useState('');
  // Any AI will do: the user's Gemini, Groq or OpenRouter (DeepSeek) key, or Chrome's built-in AI on this computer.
  const [aiReady,setAiReady]=useState(()=>!!getGeminiConfig().key||!!getGroqApiKey()||!!getDeepSeekApiKey());
  useEffect(()=>{if(!aiReady)void chromeAiStatus().then(s=>{if(s!=='no')setAiReady(true);});},[aiReady]);
  const saved=useRef('');

  const hits=useMemo<Hit[]>(()=>rows.flatMap(rowHits).sort(byQuality),[rows]);
  const scanOutcomes=useMemo(()=>new Map(rows.filter(r=>r.setups?.past.length).map(r=>[r.symbol,r.setups!.past] as [string,PastOutcome[]])),[rows]);
  const outcomes=useMemo(()=>recordOutcomes(stored),[stored]);
  const record=useMemo(()=>summarizeRecord(outcomes),[outcomes]);
  const byScore=useMemo(()=>recordByScore(outcomes),[outcomes]);
  const aiGrade=useMemo(()=>gradeAiPicks(rankings,stored),[rankings,stored]);
  const summary=():IntradaySummary=>({scannedAt:new Date(Math.max(...rows.map(r=>r.checkedAt))).toISOString(),scope,stocksChecked:rows.filter(r=>!r.error).length,hits,record,recordStocks:recordStocks(stored),byScore});

  // When a scan finishes: add its past outcomes to the stored record and save a copy for the assistant.
  useEffect(()=>{
    if(busy||!rows.length)return;
    const key=rows.map(r=>r.symbol+r.checkedAt).join();
    if(saved.current===key)return;saved.current=key;
    const next=mergeRecord(stored,scanOutcomes);saveRecord(next);setStored(next);
    const all=recordOutcomes(next);
    saveIntradaySummary({scannedAt:new Date(Math.max(...rows.map(r=>r.checkedAt))).toISOString(),scope,stocksChecked:rows.filter(r=>!r.error).length,
      hits,record:summarizeRecord(all),recordStocks:recordStocks(next),byScore:recordByScore(all)});
  },[busy,rows]); // eslint-disable-line react-hooks/exhaustive-deps

  async function rankWithAi(){
    setRankingBusy(true);setRankError('');setRankNote('');
    try{
      const {rankIntradaySetups}=await import('../../services/gemini');
      const result=await rankIntradaySetups(formatIntradayForAgent(summary()));
      // Keep only picks that match a real setup from this scan.
      const real=new Set(hits.map(h=>h.symbol+'|'+h.kind));
      const picks=result.picks.filter(p=>real.has(String(p.symbol).toUpperCase()+'|'+p.kind)).map(p=>({...p,symbol:String(p.symbol).toUpperCase(),kind:p.kind as SetupKind}))
        .sort((a,b)=>a.rank-b.rank).map((p,i)=>({...p,rank:i+1}));
      if(!picks.length)throw new Error('The AI did not return any setups from this scan. Try again.');
      const next:AiRanking={day:pktDay(Date.now()),at:new Date().toISOString(),model:result.model,overview:result.overview,picks};
      setRanking(next);setRankings(saveAiRanking(next));setRankNote(result.note||'');
    }catch(e){setRankError(e instanceof Error?e.message:'AI ranking failed.');}
    finally{setRankingBusy(false);}
  }

  const byKind=new Map(record.map(r=>[r.kind,r]));
  const aiRank=new Map((ranking?.day===pktDay(Date.now())?ranking.picks:[]).map(p=>[p.symbol+'|'+p.kind,p]));
  const sectors=[...new Set(hits.map(h=>h.sector))].sort();
  const filtered=hits.filter(h=>(!kind||h.kind===kind)&&(!sector||h.sector===sector)&&(!liveOnly||LIVE.has(h.status))&&(!group||matchesResultGroup(rowBySymbol.get(h.symbol)!,group,heldSymbols))).sort((a,b)=>(aiRank.get(a.symbol+'|'+a.kind)?.rank??99)-(aiRank.get(b.symbol+'|'+b.kind)?.rank??99)||byQuality(a,b));
  const counts=new Map(SETUP_KINDS.map(k=>[k,hits.filter(h=>h.kind===k).length]));
  const stocks=recordStocks(stored),hasKey=aiReady||!!getGeminiConfig().key||!!getGroqApiKey()||!!getDeepSeekApiKey();
  if(!rows.length)return null;

  const summaryPrompt=`Summarize my latest Intraday Scan in Intraday Trading Lab (${scope}) using get_intraday_setups. Start with the track record: which setup types have reached their target first most often, with the number of past signals, which have been weak or have too few signals to judge, and whether setups passing more chart checks have done better. Then pick the 3–6 best current setups, favouring setup types with a good record, more chart checks passed, rising volume and room below the upper limit. For each give: symbol, setup, time found, entry, stop with %, target with %, chart checks passed, why it qualified and its risks. Finish with a short table and what to watch for the rest of the session. Use the levels exactly as given and never promise a result.`;
  const askOne=(h:Hit)=>`Look at ${h.symbol} (${h.name}): my Intraday Scan found a "${SETUP_INFO[h.kind].name}" setup at ${time(h.at)} PKT at Rs ${money(h.price)}${h.entry!=null?`, entry ${money(h.entry)}, stop ${money(h.stop)}, target ${money(h.target)}`:''}${h.tech?`, passing ${h.tech.score} of 5 chart checks (${h.tech.checks.join(', ')||'none'})`:''}. Use get_intraday_setups for this setup type's track record, get_technical_analysis, get_stock_overview and get_stock_trading_data for ${h.symbol}, and recent announcements. Tell me in plain words what supports the setup, what argues against it (limits, volume, news, the setup's record) and what would cancel it. Do not tell me to buy or sell.`;

  return <section className="lab-panel lab-setups" aria-label="Intraday Scan">
    <div className="lab-panel-heading"><div><span className="lab-eyebrow">AI · RANKED AND TESTED</span><h2>Intraday Scan</h2>
      <p>Besides the opening-range breakout, the scan looks for a volume surge, a move back above the day’s average price, a pullback after a strong open, stocks near the upper limit, and strong closes for next-day trades. Each setup gets five chart checks, the AI can rank them, and every past signal is replayed so you can see what actually worked.</p></div>
      <div className="lab-setup-ai-buttons">
        <button className="lab-primary" disabled={busy||ranking_busy||!hits.length||!hasKey} onClick={()=>void rankWithAi()} title={hasKey?'':'Add a free Gemini, Groq or OpenRouter key in Settings → API Keys'}>{ranking_busy?'AI is ranking…':'✨ Rank with AI'}</button>
        {onAsk&&<button disabled={busy} onClick={()=>onAsk(summaryPrompt)}>Summarize with AI</button>}
      </div></div>
    {!hasKey&&<p className="lab-membership-help">AI ranking needs an AI: add a free Gemini key (main), or a Groq or OpenRouter key as a free backup, in Settings → API Keys, or open the app in Chrome on a computer to use Chrome’s built-in AI. Everything else here works without it.</p>}
    {rankError&&<p className="lab-warning" role="alert">{rankError}</p>}
    {rankNote&&<p className="lab-membership-help">{rankNote}</p>}

    <details className="lab-advanced"><summary>How to use this</summary>
      <ol>
        <li>Run an intraday scan above (KSE-100 is a good start). Setups appear below as stocks are checked.</li>
        <li>Press <strong>Rank with AI</strong>. The AI reads each setup’s chart checks, the setup type’s past record and the stop and target, and puts the best ones at the top with a reason and a risk for each.</li>
        <li>Check the <strong>track record</strong>. It shows how often each pattern reached its target before its stop in past sessions, after trading costs. Trust a pattern only with at least {MIN_SIGNALS} past signals and a positive average result.</li>
        <li><strong>Did the AI help?</strong> The app keeps the AI’s top 3 picks each day and later compares them with every other setup that day. If they don’t do better over a few weeks, rely on the record instead.</li>
        <li>Use <strong>Ask AI</strong> on one stock for a closer look with its chart, news and price limits, or tap the symbol to open its chart.</li>
        <li>Press <strong>Save</strong> on a setup (or <strong>Save all shown</strong>). Later, under <strong>Saved setups</strong>, press <strong>Check what happened</strong> to see whether the target or stop came first and the highest price it reached.</li>
        <li>Press <strong>Test this setup</strong> to open its entry, stop and target in Trade plan, then check it in Replay or send it to Practice Trading.</li>
        <li>The full opening-range table, with its own filters and 3 checks, is folded below this section under <strong>Opening-range breakout details</strong>.</li>
      </ol>
      <p><strong>The five chart checks:</strong> RSI on 5-minute candles between 50 and 75 (rising, not stretched) · price above the day’s average traded price · price above its 20-candle average · volume at least 1.5× usual · at least 3% of room below the upper limit.</p>
      <p>The record is saved in this browser and grows with every scan (each scan adds about a week of past sessions for the stocks it checks). It is past behaviour, not a forecast.</p>
      {Object.values(SETUP_INFO).map(i=><p key={i.name}><strong>{i.name}:</strong> {i.plain}</p>)}
    </details>

    {ranking&&ranking.day===pktDay(Date.now())&&<div className="lab-ai-ranking">
      <h3>AI ranking <small>{time(Date.parse(ranking.at))} PKT · {ranking.model}</small></h3>
      <p>{ranking.overview}</p>
      <ol>{ranking.picks.map(p=><li key={p.symbol+p.kind}><button className="lab-link" onClick={()=>onChoose(p.symbol)}>{p.symbol}</button> · {SETUP_INFO[p.kind]?.name??p.kind} <span className={'lab-ai-conf lab-ai-conf-'+p.confidence}>{p.confidence}</span><small><strong>For:</strong> {p.reason}</small><small><strong>Against:</strong> {p.risk}</small></li>)}</ol>
      <small>The AI ranks the rule-based setups; it does not see live prices after the scan or any news not in the data. Not a buy or sell call.</small>
    </div>}

    <h3>Found today {busy&&<small>(scan still running)</small>}</h3>
    <div className="lab-setup-filters" role="group" aria-label="Filter by setup">
      <button aria-pressed={kind===''} onClick={()=>setKind('')}>All ({hits.length})</button>
      {SETUP_KINDS.map(k=><button key={k} aria-pressed={kind===k} disabled={!counts.get(k)} onClick={()=>setKind(k)}>{SETUP_INFO[k].name} ({counts.get(k)})</button>)}
    </div>
    <div className="lab-setup-more-filters">
      <label className="lab-field"><span>Sector</span><select value={sector} onChange={e=>setSector(e.target.value)}><option value="">All sectors</option>{sectors.map(x=><option key={x}>{x}</option>)}</select></label>
      <label className="lab-field"><span>Index / holdings</span><select value={group} onChange={e=>setGroup(e.target.value as ResultGroup)}><option value="">All stocks</option>{RESULT_GROUPS.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>{group==='HOLDINGS'&&!heldSymbols.size&&<small>No stock holdings in {holdingsLabel.toLowerCase()}.</small>}</label>
      <label className="lab-check"><input type="checkbox" checked={liveOnly} onChange={e=>setLiveOnly(e.target.checked)}/> Still open only (hide setups whose stop or target was already reached)</label>
    </div>
    {filtered.length>0&&<div className="lab-scanner-actions"><button onClick={()=>save(filtered.slice(0,60))}>Save all shown ({Math.min(filtered.length,60)}) to check later</button></div>}
    {!filtered.length?<p className="lab-empty">{busy?'Checking stocks…':'No setups in today’s session for the stocks checked. Outside market hours the latest session is shown only on its own day.'}</p>:
    <div className="lab-table-wrap"><table><thead><tr><th>Stock</th><th>Setup</th><th>Chart checks</th><th>Found</th><th>Entry / stop / target</th><th>Status when checked</th><th></th></tr></thead><tbody>
      {filtered.slice(0,60).map(h=>{const rec=byKind.get(h.kind),risk=h.entry!=null&&h.stop!=null?(h.entry-h.stop)/h.entry*100:null,ai=aiRank.get(h.symbol+'|'+h.kind);return <tr key={h.symbol+h.kind}>
        <td data-label="Stock">{ai&&<span className="lab-ai-rank" title="AI rank">#{ai.rank}</span>}<button className="lab-link" onClick={()=>onChoose(h.symbol)}>{h.symbol}</button><small>{h.name}</small></td>
        <td data-label="Setup"><strong>{SETUP_INFO[h.kind].name}</strong><small>{h.note}</small>{rec&&rec.signals>=MIN_SIGNALS&&<small>Past record: target first {pct(rec.target,rec.signals)} of {rec.signals}</small>}</td>
        <td data-label="Chart checks">{h.tech?<><strong>{h.tech.score} of 5</strong><small>{h.tech.checks.join(' · ')||'None passed'}</small>{h.tech.rsi!=null&&<small>RSI {h.tech.rsi.toFixed(0)}</small>}</>:'—'}</td>
        <td data-label="Found" className="lab-nowrap">{time(h.at)} PKT<small>Rs {money(h.price)}</small></td>
        <td data-label="Entry / stop / target">{h.entry==null?<span>Watch only</span>:<>{money(h.entry)} / {money(h.stop)} / {money(h.target)}{risk!=null&&h.target!=null&&<small>Risk {risk.toFixed(1)}% · target +{((h.target/h.entry-1)*100).toFixed(1)}%</small>}</>}</td>
        <td data-label="Status">{STATUS[h.status]}{h.maxHigh!=null&&(h.entry!=null?<small><strong>{maxText(h.status,h.maxHigh,h.minLow??null,h.entry,h.target)}</strong></small>:<small>Highest so far {money(h.maxHigh)}</small>)}</td>
        <td className="lab-setup-actions">{onTest&&h.entry!=null&&h.target!=null&&<button onClick={()=>onTest(rowBySymbol.get(h.symbol)!,h)}>Test this setup</button>}{onAsk&&<button onClick={()=>onAsk(askOne(h))}>Ask AI</button>}<button aria-pressed={savedIds.has(savedId(h))} onClick={()=>save([h])}>{savedIds.has(savedId(h))?'Saved ✓':'Save'}</button></td>
      </tr>;})}
    </tbody></table></div>}

    <SavedSetups list={savedList} onChange={setSavedList} loadCandles={loadCandles} onChoose={onChoose}/>

    <h3>Track record</h3>
    <p className="lab-membership-help">{stocks?`${stocks} stocks, ${record.reduce((n,r)=>Math.max(n,r.days),0)} trading days so far.`:'No past sessions recorded yet. Finish a scan to start.'} Replayed on 5-minute candles: buy at the next candle’s open, stop checked before target, sold 5 minutes before the session ends if neither is hit, after typical PSX charges (0.15% commission, tax, CDC and exchange fees, 0.01% slippage). Capital gains tax is not included. R = the amount risked to the stop.</p>
    <div className="lab-table-wrap"><table><thead><tr><th>Setup</th><th>Past signals</th><th>Target first</th><th>Stop first</th><th>Neither by close</th><th>Average result</th></tr></thead><tbody>
      {record.map(r=>{const enough=r.signals>=MIN_SIGNALS,watch=r.kind==='near_limit';return <tr key={r.kind}>
        <td data-label="Setup"><strong>{SETUP_INFO[r.kind].name}</strong>{r.firstDay&&<small>{r.firstDay} to {r.lastDay}</small>}</td>
        <td data-label="Past signals">{r.signals}{!enough&&r.signals>0&&<small>Too few to judge</small>}</td>
        <td data-label={watch?'Reached the limit':'Target first'}>{enough?pct(r.target,r.signals):'—'}{watch&&<small>Reached the upper limit</small>}</td>
        <td data-label="Stop first">{watch?'—':enough?pct(r.stop,r.signals):'—'}</td>
        <td data-label="Neither by close">{enough?pct(r.other,r.signals):'—'}</td>
        <td data-label="Average result" className={r.avgR!=null&&enough&&!watch?(r.avgR>=0?'lab-up':'lab-down'):''}>{watch||!enough?'—':rText(r.avgR)}</td>
      </tr>;})}
    </tbody></table></div>

    <h3>Do more chart checks help?</h3>
    <div className="lab-table-wrap"><table><thead><tr><th>Chart checks passed</th><th>Past signals</th><th>Target first</th><th>Stop first</th><th>Average result</th></tr></thead><tbody>
      {byScore.map(b=>{const enough=b.signals>=MIN_SIGNALS;return <tr key={b.band}><td data-label="Checks"><strong>{b.band}</strong></td><td data-label="Past signals">{b.signals}</td><td data-label="Target first">{enough?pct(b.target,b.signals):'—'}</td><td data-label="Stop first">{enough?pct(b.stop,b.signals):'—'}</td><td data-label="Average result" className={enough&&b.avgR!=null?(b.avgR>=0?'lab-up':'lab-down'):''}>{enough?rText(b.avgR):'—'}</td></tr>;})}
    </tbody></table></div>

    <h3>Did the AI ranking help?</h3>
    {aiGrade.days===0?<p className="lab-membership-help">Not graded yet. Rank with AI during a session; the next scan after that session ends will grade its top 3 picks against the other setups of that day.</p>:
    <div className="lab-table-wrap"><table><thead><tr><th>Group</th><th>Setups</th><th>Target first</th><th>Stop first</th><th>Average result</th></tr></thead><tbody>
      {([['AI top 3 picks',aiGrade.aiTop3],['All other setups',aiGrade.others]] as const).map(([label,g])=><tr key={label}><td data-label="Group"><strong>{label}</strong></td><td data-label="Setups">{g.signals}</td><td data-label="Target first">{g.signals?pct(g.target,g.signals):'—'}</td><td data-label="Stop first">{g.signals?pct(g.stop,g.signals):'—'}</td><td data-label="Average result" className={g.avgR!=null?(g.avgR>=0?'lab-up':'lab-down'):''}>{rText(g.avgR)}</td></tr>)}
    </tbody></table><small>{aiGrade.days} graded {aiGrade.days===1?'day':'days'}. {aiGrade.aiTop3.signals<MIN_SIGNALS?`Too early to judge: fewer than ${MIN_SIGNALS} AI picks graded.`:'Compare the average result: if the AI picks are not clearly better, rely on the track record instead.'}</small></div>}

    <p className="lab-warning">A setup is a pattern to study, not a buy call. Prices near the upper limit can lock, news can override any pattern, and a scan is a snapshot: re-scan or open the chart before acting.</p>
  </section>;
}
