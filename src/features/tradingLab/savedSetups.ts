// Setups the user saves from the Intraday Scan, checked later against what the stock actually did.
import {intradaySegments,pktDay,standardBand,walkTrade,netReturn,DEFAULT_PLAN,type Bar} from './engine';
import {SETUP_KINDS,type SetupKind} from './intradaySetups';

const FIVE=300000;
export type SavedResult={
  checkedAt:number;
  /** What happened from the save time to the end of that day (next day for a strong close). */
  outcome:'target'|'stop'|'close'|'locked'|'limit'|'no_limit'|'pending'|'no_data';
  exitPrice:number|null;r:number|null;
  /** Highest and lowest price from the save time until the stop or target was hit (or the close). */
  highBeforeExit?:number|null;lowBeforeExit?:number|null;
  highAfter:number|null;lowAfter:number|null;dayClose:number|null;dayChangePct:number|null;
  latest:number|null;latestAt:number|null;sinceSavedPct:number|null;
};
export type SavedSetup={id:string;symbol:string;name:string;kind:SetupKind;day:string;at:number;price:number;
  entry:number|null;stop:number|null;target:number|null;note:string;savedAt:number;result?:SavedResult};

// Saved setups live in the Lab record (synced to Google Drive with saved plans). This key is the
// older browser-only copy, moved into the Lab record once and then removed.
const LEGACY_KEY='psx-lab-saved-setups:v1';
export const MAX_SAVED=300;
export const savedId=(s:Pick<SavedSetup,'symbol'|'kind'|'day'>)=>`${s.day}|${s.symbol}|${s.kind}`;
export function readLegacySaved():SavedSetup[]{
  try{const raw=JSON.parse(localStorage.getItem(LEGACY_KEY)||'[]');if(!Array.isArray(raw))return [];
    return raw.flatMap(x=>{try{return [parseSavedSetup(x)];}catch{return [];}});}catch{return [];}
}
export function clearLegacySaved(){try{localStorage.removeItem(LEGACY_KEY);}catch{/* nothing to clear */}}
/** Newest first, at most MAX_SAVED. */
export const trimSaved=(list:SavedSetup[])=>[...list].sort((a,b)=>b.savedAt-a.savedAt||a.id.localeCompare(b.id)).slice(0,MAX_SAVED);
/** Add setups, replacing an earlier save of the same stock, setup and day. */
export function addSaved(list:SavedSetup[],items:Omit<SavedSetup,'id'|'savedAt'>[],now=Date.now()){
  const map=new Map(list.map(s=>[s.id,s]));
  for(const item of items){const id=savedId(item);map.set(id,{...item,id,savedAt:map.get(id)?.savedAt??now});}
  return trimSaved([...map.values()]);
}

const OUTCOMES=new Set(['target','stop','close','locked','limit','no_limit','pending','no_data']);
const isNum=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const bad=():never=>{throw new Error('A saved setup could not be read. Your existing copies have been kept.');};
const level=(v:unknown)=>v==null?null:isNum(v)?v:bad();
/** Strict check for a saved setup from this browser or Google Drive. A broken result is dropped (it can be checked again). */
export function parseSavedSetup(x:any):SavedSetup{
  if(!x||typeof x.id!=='string'||!x.id||typeof x.symbol!=='string'||!/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(x.symbol)||!SETUP_KINDS.includes(x.kind)
    ||typeof x.day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x.day)||!isNum(x.at)||!isNum(x.price)||x.price<=0||!isNum(x.savedAt))bad();
  const r=x.result;
  const result=r&&typeof r==='object'&&OUTCOMES.has(r.outcome)&&isNum(r.checkedAt)?{...r} as SavedResult:undefined;
  return {id:x.id,symbol:x.symbol,name:typeof x.name==='string'?x.name:x.symbol,kind:x.kind,day:x.day,at:x.at,price:x.price,
    entry:level(x.entry),stop:level(x.stop),target:level(x.target),note:typeof x.note==='string'?x.note:'',savedAt:x.savedAt,...(result?{result}:{})};
}
/** Two copies of one saved setup (two devices): keep the one checked most recently. */
export function newerSaved(a:SavedSetup,b:SavedSetup){
  const ca=a.result?.checkedAt??0,cb=b.result?.checkedAt??0;
  if(ca!==cb)return cb>ca?b:a;
  const ja=JSON.stringify(a),jb=JSON.stringify(b);
  return jb.length>ja.length||(jb.length===ja.length&&jb>ja)?b:a;
}

const r2=(n:number)=>Math.round(n*100)/100;
/**
 * Check a saved setup against real 5-minute candles. Trade setups are bought at the open of the
 * candle after the save time and followed to the end of that day (the next day for a strong close),
 * stop checked before target, after PSX charges. A watch-only setup reports whether the upper limit was hit.
 */
export function evaluateSaved(s:SavedSetup,bars:Bar[],now=Date.now()):SavedResult{
  const segments=intradaySegments(bars,now);
  const days=[...new Set(segments.map(x=>x.day))];
  const testDay=s.kind==='strong_close'?days.find(d=>d>s.day):s.day;
  const dayBars=testDay?segments.filter(x=>x.day===testDay).flatMap(x=>x.bars):[];
  const after=s.kind==='strong_close'?dayBars:dayBars.filter(b=>b.time>=s.at);
  const last=segments.flatMap(x=>x.bars).filter(b=>b.time>=s.at).at(-1)??null;
  const base={checkedAt:now,latest:last?.close??null,latestAt:last?last.time+FIVE:null,sinceSavedPct:last?r2((last.close/s.price-1)*100):null};
  if(!after.length){
    const waiting=s.kind==='strong_close'?!testDay:now<s.at+FIVE*2||pktDay(now)===s.day;
    return {...base,outcome:waiting?'pending':'no_data',exitPrice:null,r:null,highAfter:null,lowAfter:null,dayClose:null,dayChangePct:null};
  }
  const highAfter=Math.max(...after.map(b=>b.high)),lowAfter=Math.min(...after.map(b=>b.low)),dayClose=after.at(-1)!.close;
  const dayEnded=segments.filter(x=>x.day===testDay).every(x=>x.end<=now);
  const common={...base,highAfter,lowAfter,dayClose,dayChangePct:r2((dayClose/s.price-1)*100)};
  // Previous close for the price band: the last candle before the test day.
  const prior=bars.filter(b=>pktDay(b.time)<testDay!).at(-1)?.close;
  const band=prior?standardBand(prior):null;
  if(s.entry==null||s.stop==null||s.target==null){
    const hit=band?highAfter>=band.upper-0.005:false;
    return {...common,outcome:hit?'limit':dayEnded?'no_limit':'pending',exitPrice:null,r:null};
  }
  const result=walkTrade(after,s.entry,s.stop,s.target,band);
  const finished=result.outcome==='target'||result.outcome==='stop'||dayEnded;
  const upto=after.filter(b=>result.outcome==='target'||result.outcome==='stop'?b.time<=result.time:true);
  return {...common,highBeforeExit:upto.length?Math.max(...upto.map(b=>b.high)):null,lowBeforeExit:upto.length?Math.min(...upto.map(b=>b.low)):null,outcome:finished?result.outcome:'pending',exitPrice:finished?r2(result.exit):null,
    r:finished&&s.entry>s.stop?r2(netReturn(s.entry,result.exit,DEFAULT_PLAN.feePct,DEFAULT_PLAN.slipPct)/(s.entry-s.stop)):null};
}

/** Totals for the saved setups that have a result. */
export function savedSummary(list:SavedSetup[]){
  const done=list.filter(s=>s.result&&!['pending','no_data'].includes(s.result.outcome)&&s.entry!=null);
  const rs=done.map(s=>s.result!.r).filter((r):r is number=>r!=null);
  return {checked:done.length,target:done.filter(s=>s.result!.outcome==='target').length,stop:done.filter(s=>['stop','locked'].includes(s.result!.outcome)).length,
    close:done.filter(s=>s.result!.outcome==='close').length,avgR:rs.length?r2(rs.reduce((a,b)=>a+b,0)/rs.length):null};
}
