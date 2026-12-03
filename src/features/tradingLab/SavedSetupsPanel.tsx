import React,{useState} from 'react';
import type {Bar} from './engine';
import {SETUP_INFO} from './intradaySetups';
import {evaluateSaved,savedSummary,type SavedSetup,type SavedResult} from './savedSetups';

const money=(n:number|null|undefined)=>n==null?'—':n.toLocaleString('en-PK',{minimumFractionDigits:2,maximumFractionDigits:2});
const when=(t:number)=>new Date(t).toLocaleString('en-GB',{timeZone:'Asia/Karachi',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})+' PKT';
const signed=(n:number|null|undefined,suffix='%')=>n==null?'—':`${n>0?'+':''}${n.toFixed(2)}${suffix}`;
const OUTCOME:Record<SavedResult['outcome'],string>={target:'Target reached first',stop:'Stop reached first',locked:'Could not sell: locked at the lower limit',close:'Neither by the close',
  limit:'Reached the upper limit',no_limit:'Did not reach the upper limit',pending:'Still running: check again later',no_data:'No candles after the save time'};

/** "Stop reached first · highest 301.10 (+1.0%), 46% of the way to the target" */
export function maxText(outcome:string,high:number,low:number|null,entry:number,target:number|null){
  const up=(high/entry-1)*100,way=target!=null&&target>entry?Math.max(0,Math.min(100,Math.round((high-entry)/(target-entry)*100))):null;
  const head=outcome==='stop'||outcome==='locked'?'Before the stop: highest':outcome==='target'?'Lowest before the target':'Highest so far';
  if(outcome==='target')return `${head} ${money(low)} (${signed(low!=null?(low/entry-1)*100:null)})`;
  return `${head} ${money(high)} (${signed(up)})${way!=null&&outcome!=='target'?`, ${way}% of the way to the target`:''}`;
}

/** Saved setups and what the stock really did afterwards. Candles come from PSX 5-minute data (about the last month). */
export function SavedSetups({list,onChange,loadCandles,onChoose}:{list:SavedSetup[];onChange:(list:SavedSetup[])=>void;loadCandles?:(symbol:string)=>Promise<{bars:Bar[]}>;onChoose:(symbol:string)=>void}){
  const [busy,setBusy]=useState(''),[error,setError]=useState('');
  const summary=savedSummary(list);

  async function check(items:SavedSetup[]){
    if(!loadCandles||!items.length)return;
    setError('');let next=[...list];const failed:string[]=[];
    // One request per stock, one at a time, so a long list does not flood the data service.
    for(const symbol of [...new Set(items.map(s=>s.symbol))]){
      setBusy(`Checking ${symbol}…`);
      try{
        const {bars}=await loadCandles(symbol);
        next=next.map(s=>{
          if(s.symbol!==symbol||!items.some(i=>i.id===s.id))return s;
          const result=evaluateSaved(s,bars);
          // Candles older than about a month are no longer published: keep an earlier result.
          return result.outcome==='no_data'&&s.result&&s.result.outcome!=='no_data'?s:{...s,result};
        });
      }catch{failed.push(symbol);}
    }
    onChange(next);setBusy('');
    if(failed.length)setError(`Could not load candles for ${failed.join(', ')}. Try again shortly.`);
  }
  const remove=(id:string)=>onChange(list.filter(s=>s.id!==id));
  const clearChecked=()=>onChange(list.filter(s=>!s.result||['pending','no_data'].includes(s.result.outcome)));

  return <div className="lab-saved-setups">
    <h3>Saved setups: what really happened</h3>
    <p className="lab-membership-help">Press <strong>Save</strong> on any setup (or <strong>Save all shown</strong>). Later, even the next day, press <strong>Check what happened</strong>: the app loads the real 5-minute candles after the moment you saved and shows whether the target or the stop came first, the highest and lowest price afterwards, the day’s close and the latest price. Buying is assumed at the next candle’s open; results are after typical PSX charges. Check within about a month, while PSX still publishes those candles. Saved setups are kept with your saved plans and backed up to your Google Drive (when Drive is connected), so they also appear on your other devices.</p>
    {!list.length?<p className="lab-empty">Nothing saved yet.</p>:<>
      <div className="lab-scanner-actions">
        <button className="lab-primary" disabled={!!busy||!loadCandles} onClick={()=>void check(list)}>{busy||`Check what happened (${list.length})`}</button>
        <button disabled={!!busy} onClick={clearChecked}>Remove finished ones</button>
      </div>
      {error&&<p className="lab-warning" role="alert">{error}</p>}
      {summary.checked>0&&<p className="lab-saved-summary"><strong>{summary.checked}</strong> saved trade setups finished: <strong>{summary.target}</strong> reached the target first, <strong>{summary.stop}</strong> hit the stop first, <strong>{summary.close}</strong> reached neither by the close{summary.avgR!=null&&<> · average result <strong className={summary.avgR>=0?'lab-up':'lab-down'}>{signed(summary.avgR,'R')}</strong></>}.</p>}
      <div className="lab-table-wrap"><table><thead><tr><th>Stock</th><th>Setup · saved</th><th>Plan</th><th>What happened</th><th>Since saving</th><th></th></tr></thead><tbody>
        {list.map(s=>{const res=s.result;return <tr key={s.id}>
          <td data-label="Stock"><button className="lab-link" onClick={()=>onChoose(s.symbol)}>{s.symbol}</button><small>{s.name}</small></td>
          <td data-label="Setup · saved"><strong>{SETUP_INFO[s.kind]?.name??s.kind}</strong><small>Found {when(s.at)} at Rs {money(s.price)}</small></td>
          <td data-label="Plan">{s.entry==null?'Watch only':<>{money(s.entry)} / {money(s.stop)} / {money(s.target)}<small>entry / stop / target</small></>}</td>
          <td data-label="What happened">{!res?<span>Not checked yet</span>:<>
            <strong className={res.outcome==='target'||res.outcome==='limit'?'lab-up':res.outcome==='stop'||res.outcome==='locked'?'lab-down':''}>{OUTCOME[res.outcome]}</strong>
            {res.highBeforeExit!=null&&s.entry!=null&&<small><strong>{maxText(res.outcome,res.highBeforeExit,res.lowBeforeExit??null,s.entry,s.target)}</strong></small>}
            {res.exitPrice!=null&&<small>Out at Rs {money(res.exitPrice)}{res.r!=null&&` · ${signed(res.r,'R')} after costs`}</small>}
            {res.highAfter!=null&&<small>High {money(res.highAfter)} · low {money(res.lowAfter)} · close {money(res.dayClose)} ({signed(res.dayChangePct)})</small>}
          </>}</td>
          <td data-label="Since saving">{res?.latest!=null?<><strong className={(res.sinceSavedPct??0)>=0?'lab-up':'lab-down'}>{signed(res.sinceSavedPct)}</strong><small>Rs {money(res.latest)} · {when(res.latestAt!)}</small></>:'—'}{res&&<small>Checked {when(res.checkedAt)}</small>}</td>
          <td className="lab-setup-actions"><button disabled={!!busy||!loadCandles} onClick={()=>void check([s])}>Check</button><button onClick={()=>remove(s.id)}>Remove</button></td>
        </tr>;})}
      </tbody></table></div>
    </>}
  </div>;
}
