// More intraday setups for the scanner, each with a checkable track record.
// Every setup is a rule on completed 5-minute candles. Past sessions are replayed
// with the same fill rules as Replay: entry at the next candle's open, stop checked
// before target, flat 5 minutes before the session ends, PSX charges included.
import {intradaySegments,openingRange,pktDay,standardBand,walkTrade,netReturn,DEFAULT_PLAN,type Bar,type Segment,type DailyBand} from './engine';

const FIVE=300000;
export type SetupKind='orb'|'volume_surge'|'vwap_reclaim'|'pullback'|'near_limit'|'strong_close';
export const SETUP_KINDS:SetupKind[]=['orb','volume_surge','vwap_reclaim','pullback','near_limit','strong_close'];

/** Plain names and one-line explanations shown in the app and given to the assistant. */
export const SETUP_INFO:Record<SetupKind,{name:string;plain:string;watch?:boolean}>={
  orb:{name:'Opening-range breakout',plain:'A 5-minute candle closed above the high of the first 15 minutes. Stop: the low of those 15 minutes.'},
  volume_surge:{name:'Volume surge',plain:'A rising candle traded at least 3 times the usual volume for that time of day and closed above the day’s average price. Stop: below that candle.'},
  vwap_reclaim:{name:'Back above average price',plain:'After trading below the day’s average traded price (VWAP) for at least 15 minutes, a candle closed back above it. Stop: the lowest point of the last 30 minutes.'},
  pullback:{name:'Pullback after a strong open',plain:'The stock rose at least 2% early, eased back while holding above the day’s average price, then a candle closed above the one before it. Stop: the low of the pullback.'},
  near_limit:{name:'Near the upper limit',plain:'Trading within 3% of today’s upper price limit (10% or Rs 1 above yesterday’s close). A watch, not a buy signal: at the limit, sellers can disappear and buyers queue.',watch:true},
  strong_close:{name:'Strong close (buy today, sell tomorrow)',plain:'Up at least 2% on the day and closing in the top fifth of the day’s range. Tested by buying at the close and selling during the next day: stop 2% below, target 3% above.'},
};

/** A setup found in the latest session. Prices in PKR; times are candle-close times. */
export type SetupHit={kind:SetupKind;at:number;day:string;price:number;entry:number|null;stop:number|null;target:number|null;
  status:'open'|'target'|'stop'|'closed'|'limit'|'watching'|'pending';note:string;volumeX?:number|null;tech?:Technicals;
  /** Highest and lowest price after the setup candle, up to the stop or target if one was hit (else up to the last candle). */
  maxHigh?:number|null;minLow?:number|null};
/** Chart readings when a setup was found, and how many of five checks pass. */
export type Technicals={rsi:number|null;vsVwapPct:number|null;aboveEma20:boolean|null;dayChangePct:number|null;roomToLimitPct:number|null;score:number;checks:string[]};
/** Outcome codes kept short: they are stored for every scanned stock and day. s = chart checks passed. */
export type PastOutcome={k:SetupKind;d:string;o:'target'|'stop'|'close'|'locked'|'limit'|'no_limit';r:number|null;s?:number};
export type SetupScan={hits:SetupHit[];past:PastOutcome[]};

type Signal={kind:SetupKind;index:number;stop:number;note:string;volumeX?:number|null};
const r2=(n:number)=>Math.round(n*100)/100;

/** Day's average traded price (VWAP) after each candle; null where volume is missing. */
export function vwapSeries(bars:Bar[]):(number|null)[]{
  let pv=0,v=0,ok=true;
  return bars.map(b=>{
    if(b.volume==null)ok=false;
    if(!ok)return null;
    pv+=(b.high+b.low+b.close)/3*b.volume!;v+=b.volume!;
    return v>0?pv/v:null;
  });
}

/** Usual volume at each time of day, from earlier sessions of the same kind (Mon–Thu or Friday morning/afternoon). */
function slotAverages(history:Segment[]){
  const slots=new Map<number,number[]>();
  for(const s of history)for(const b of s.bars){if(b.volume==null||b.volume<=0)continue;const k=b.time-s.start;(slots.get(k)||slots.set(k,[]).get(k)!).push(b.volume);}
  return (offset:number)=>{const v=slots.get(offset);return v&&v.length>=3?v.reduce((a,b)=>a+b,0)/v.length:null;};
}

function rsi14(closes:number[]){
  if(closes.length<15)return null;
  let gain=0,loss=0;
  for(let i=1;i<=14;i++){const d=closes[i]-closes[i-1];gain+=Math.max(d,0)/14;loss+=Math.max(-d,0)/14;}
  for(let i=15;i<closes.length;i++){const d=closes[i]-closes[i-1];gain=(gain*13+Math.max(d,0))/14;loss=(loss*13+Math.max(-d,0))/14;}
  return !loss?(!gain?50:100):100-100/(1+gain/loss);
}
function ema(values:number[],period:number){
  if(values.length<period)return null;
  const k=2/(period+1);let e=values.slice(0,period).reduce((a,b)=>a+b,0)/period;
  for(let i=period;i<values.length;i++)e=values[i]*k+e*(1-k);
  return e;
}
/**
 * Five chart checks at the signal candle, using only candles up to it (earlier days count for RSI and EMA):
 * RSI 50-75 (momentum, not stretched), above the day's average price, above the 20-candle EMA,
 * volume at least 1.5x usual, and at least 3% of room below the upper limit.
 */
export function technicalsAt(all:Bar[],s:Segment,index:number,prevClose:number|null,volumeX:number|null=null):Technicals{
  const bar=s.bars[index],closes=all.filter(b=>b.time<=bar.time).slice(-60).map(b=>b.close);
  const rsi=rsi14(closes),e20=ema(closes,20),vw=vwapSeries(s.bars)[index],band=prevClose?standardBand(prevClose):null;
  const t:Technicals={rsi:rsi==null?null:r2(rsi),vsVwapPct:vw?r2((bar.close/vw-1)*100):null,aboveEma20:e20==null?null:bar.close>e20,
    dayChangePct:prevClose?r2((bar.close/prevClose-1)*100):null,roomToLimitPct:band?r2((band.upper/bar.close-1)*100):null,score:0,checks:[]};
  if(volumeX==null&&bar.volume!=null){
    const earlier=s.bars.slice(0,index).map(b=>b.volume).filter((v):v is number=>v!=null);
    if(earlier.length>=3)volumeX=bar.volume/(earlier.reduce((a,b)=>a+b,0)/earlier.length);
  }
  const pass=(ok:boolean,text:string)=>{if(ok){t.score++;t.checks.push(text);}};
  pass(t.rsi!=null&&t.rsi>=50&&t.rsi<=75,'RSI 50–75');
  pass(t.vsVwapPct!=null&&t.vsVwapPct>0,'above day’s average price');
  pass(t.aboveEma20===true,'above 20-candle average');
  pass(volumeX!=null&&volumeX>=1.5,'volume 1.5× usual or more');
  pass(t.roomToLimitPct!=null&&t.roomToLimitPct>=3,'3%+ room below upper limit');
  return t;
}

/** Trade setups on one session's completed candles: the first match of each kind. */
export function findSignals(s:Segment,history:Segment[]):Signal[]{
  const bars=s.bars,out:Signal[]=[],vwap=vwapSeries(bars),usual=slotAverages(history);
  if(bars.length<4)return out;
  const lastEntry=s.end-30*60000; // no new entries in the last 30 minutes
  const found=new Set<SetupKind>(),add=(x:Signal)=>{if(!found.has(x.kind)&&bars[x.index].close>x.stop){found.add(x.kind);out.push(x);}};

  const range=openingRange(s);
  if(range?.trigger&&range.trigger.time+FIVE<=Math.min(lastEntry,range.rangeEnd+90*60000))add({kind:'orb',index:range.index,stop:range.low,note:`Closed at ${r2(range.trigger.close)} above the first 15 minutes’ high of ${r2(range.high)}.`});

  const open=bars[0].open;let peak=bars[0].high,peakAt=0,dipLow=Infinity,dipped=false;
  for(let i=1;i<bars.length;i++){
    const b=bars[i],prev=bars[i-1];
    if(b.time+FIVE>lastEntry)break;
    const avg=vwap[i];
    // Volume surge: rising candle, at least 3× the usual volume for this time (or this session's average so far).
    if(i>=3&&b.volume!=null&&avg!=null){
      const sameTime=usual(b.time-s.start),earlier=bars.slice(0,i).map(x=>x.volume).filter((v):v is number=>v!=null);
      const base=sameTime??(earlier.length>=6?earlier.reduce((a,c)=>a+c,0)/earlier.length:null);
      const upperHalf=b.high===b.low||(b.close-b.low)/(b.high-b.low)>=0.5;
      if(base&&b.volume>=3*base&&b.close>b.open&&b.close>prev.close&&upperHalf&&b.close>avg)
        add({kind:'volume_surge',index:i,stop:Math.min(b.low,prev.low)-0.01,volumeX:r2(b.volume/base),note:`Traded ${(b.volume/base).toFixed(1)}× the usual ${sameTime?'volume for this time of day':'volume so far today'} on a rising candle.`});
    }
    // Back above the day's average price after at least 3 candles below it.
    if(i>=6&&avg!=null&&[1,2,3].every(k=>vwap[i-k]!=null&&bars[i-k].close<vwap[i-k]!)&&b.close>avg&&b.close>b.open)
      add({kind:'vwap_reclaim',index:i,stop:Math.min(...bars.slice(i-5,i+1).map(x=>x.low))-0.01,note:`Closed at ${r2(b.close)}, back above the day’s average price of ${r2(avg)}.`});
    // Pullback after a strong open: +2% from the open within the first hour, a dip of 0.75%+ that holds above VWAP, then a higher close.
    if(b.high>peak){peak=b.high;peakAt=i;dipLow=Infinity;dipped=false;continue;}
    const strong=peak>=open*1.02&&peakAt<=12;
    if(strong&&i>peakAt){
      dipLow=Math.min(dipLow,b.low);
      if(dipLow<=peak*0.9925)dipped=true;
      if(dipped&&avg!=null&&dipLow>=avg*0.995&&b.close>prev.high&&b.close<peak)
        add({kind:'pullback',index:i,stop:dipLow-0.01,note:`Rose to ${r2(peak)} (${((peak/open-1)*100).toFixed(1)}% above the open), eased to ${r2(dipLow)} and turned up again.`});
    }
  }
  return out.sort((a,b)=>a.index-b.index);
}

/** Previous trading day's last close in the candles (an estimate of PSX's official close). */
function previousClose(bars:Bar[],day:string){
  for(let i=bars.length-1;i>=0;i--)if(pktDay(bars[i].time)<day)return bars[i].close;
  return null;
}

/** Walk a signal from the next candle's open to 5 minutes before the session ends. */
export function playSignal(s:Segment,sig:Signal,band:DailyBand|null,targetR=2){
  const fillBar=s.bars[sig.index+1];
  if(!fillBar)return null;
  const entry=fillBar.open,risk=entry-sig.stop;
  if(risk<=0)return null;
  let target=r2(entry+risk*targetR);
  if(band&&target>band.upper)target=band.upper;
  if(target<=entry)return null;
  const flat=s.end-5*60000,path=s.bars.slice(sig.index+1).filter(b=>b.time+FIVE<=flat);
  if(!path.length)return null;
  const result=walkTrade(path,entry,sig.stop,target,band);
  return {entry,stop:sig.stop,target,...result,r:netReturn(entry,result.exit,DEFAULT_PLAN.feePct,DEFAULT_PLAN.slipPct)/risk};
}

/** Day-level figures across all of a day's sessions. */
function dayStats(segments:Segment[],day:string){
  const bars=segments.filter(s=>s.day===day).flatMap(s=>s.bars);
  if(!bars.length)return null;
  return {high:Math.max(...bars.map(b=>b.high)),low:Math.min(...bars.map(b=>b.low)),close:bars.at(-1)!.close,time:bars.at(-1)!.time};
}

/**
 * Setups in the latest session plus what happened to every setup in the earlier
 * sessions of the same candles (about a week for a scan).
 */
export function scanSetups(bars:Bar[],now=Date.now()):SetupScan{
  const segments=intradaySegments(bars,now),hits:SetupHit[]=[],past:PastOutcome[]=[];
  if(!segments.length)return {hits,past};
  const latest=segments.at(-1)!,today=pktDay(now);
  const days=[...new Set(segments.map(s=>s.day))];

  for(const s of segments){
    const history=segments.filter(x=>x.family===s.family&&x.day<s.day).slice(-10);
    const prev=previousClose(bars,s.day),band=prev?standardBand(prev):null;
    const ended=s.end<=now,isLatest=s===latest;
    for(const sig of findSignals(s,history)){
      const play=playSignal(s,sig,band),tech=technicalsAt(bars,s,sig.index,prev,sig.volumeX??null);
      if(ended&&play)past.push({k:sig.kind,d:s.day,o:play.outcome,r:r2(play.r),s:tech.score});
      if(isLatest&&s.day===today){
        const b=s.bars[sig.index],status=!play?'pending':play.outcome==='target'?'target':play.outcome==='stop'?'stop':ended?'closed':'open';
        const exitAt=play&&(play.outcome==='target'||play.outcome==='stop')?play.time:Infinity,later=s.bars.slice(sig.index+1).filter(x=>x.time<=exitAt);
        hits.push({kind:sig.kind,at:b.time+FIVE,day:s.day,price:b.close,entry:play?.entry??b.close,stop:sig.stop,target:play?.target??null,status,note:sig.note,volumeX:sig.volumeX,tech,
          maxHigh:later.length?Math.max(...later.map(x=>x.high)):null,minLow:later.length?Math.min(...later.map(x=>x.low)):null});
      }
    }
    // Near the upper limit: first close within 3% of it (not already at it).
    if(band){
      const i=s.bars.findIndex(b=>b.close>=band.upper*0.97&&b.close<band.upper-0.005);
      if(i>=0){
        const reached=s.bars.slice(i+1).some(b=>b.high>=band.upper-0.005);
        if(ended)past.push({k:'near_limit',d:s.day,o:reached?'limit':'no_limit',r:null});
        if(s===latest&&s.day===today){const b=s.bars[i],later=s.bars.slice(i+1);hits.push({kind:'near_limit',at:b.time+FIVE,day:s.day,price:b.close,entry:null,stop:null,target:null,status:reached?'limit':'watching',maxHigh:later.length?Math.max(...later.map(x=>x.high)):null,minLow:later.length?Math.min(...later.map(x=>x.low)):null,note:`Closed at ${r2(b.close)}, ${((band.upper/b.close-1)*100).toFixed(1)}% below the upper limit of ${band.upper}.`});}
      }
    }
  }

  // Strong close: judged on each day's final close, tested on the next day's candles.
  for(let n=0;n<days.length;n++){
    const day=days[n],stats=dayStats(segments,day),prev=previousClose(bars,day);
    const lastSession=segments.filter(s=>s.day===day).at(-1)!;
    if(!stats||!prev||lastSession.end-now>15*60000)continue; // only in the last 15 minutes or after the close
    const up=stats.close/prev-1,place=stats.high===stats.low?1:(stats.close-stats.low)/(stats.high-stats.low);
    if(up<0.02||place<0.8)continue;
    const entry=stats.close,stop=r2(entry*0.98),band=standardBand(entry),target=Math.min(r2(entry*1.03),band.upper);
    const next=days[n+1];
    if(next){
      const nextBars=segments.filter(s=>s.day===next).flatMap(s=>s.bars);
      if(nextBars.length&&segments.filter(s=>s.day===next).every(s=>s.end<=now)){
        const result=walkTrade(nextBars,entry,stop,target,band);
        past.push({k:'strong_close',d:day,o:result.outcome,r:r2(netReturn(entry,result.exit,DEFAULT_PLAN.feePct,DEFAULT_PLAN.slipPct)/(entry-stop))});
      }
    }else if(day===today){
      hits.push({kind:'strong_close',at:stats.time+FIVE,day,price:entry,entry,stop,target,status:'pending',note:`Up ${(up*100).toFixed(1)}% today and closing in the top ${Math.max(1,Math.round((1-place)*100))}% of the day’s range. Results are known after tomorrow’s session.`});
    }
  }
  return {hits:hits.sort((a,b)=>b.at-a.at),past};
}

/* ---------- Track record ---------- */

export type RecordRow={kind:SetupKind;signals:number;target:number;stop:number;other:number;avgR:number|null;days:number;firstDay:string;lastDay:string};
/** Below this many signals no percentage is shown: too few to mean anything. */
export const MIN_SIGNALS=20;

export function summarizeRecord(outcomes:PastOutcome[]):RecordRow[]{
  return SETUP_KINDS.map(kind=>{
    const list=outcomes.filter(o=>o.k===kind),rs=list.map(o=>o.r).filter((r):r is number=>r!=null),days=[...new Set(list.map(o=>o.d))].sort();
    const hit=kind==='near_limit'?'limit':'target';
    return {kind,signals:list.length,target:list.filter(o=>o.o===hit).length,stop:list.filter(o=>o.o==='stop'||o.o==='locked').length,
      other:list.filter(o=>o.o==='close'||o.o==='no_limit').length,avgR:rs.length?r2(rs.reduce((a,b)=>a+b,0)/rs.length):null,
      days:days.length,firstDay:days[0]||'',lastDay:days.at(-1)||''};
  });
}

/** Trade setups grouped by chart checks passed: does a higher score really do better? */
export type ScoreRow={band:string;signals:number;target:number;stop:number;avgR:number|null};
export function recordByScore(outcomes:PastOutcome[]):ScoreRow[]{
  const trades=outcomes.filter(o=>o.s!=null&&o.k!=='near_limit');
  return ([['4–5 checks',4,5],['3 checks',3,3],['0–2 checks',0,2]] as const).map(([band,lo,hi])=>{
    const list=trades.filter(o=>o.s!>=lo&&o.s!<=hi),rs=list.map(o=>o.r).filter((r):r is number=>r!=null);
    return {band,signals:list.length,target:list.filter(o=>o.o==='target').length,stop:list.filter(o=>o.o==='stop'||o.o==='locked').length,avgR:rs.length?r2(rs.reduce((a,b)=>a+b,0)/rs.length):null};
  });
}

/* Stored record: day → symbol → outcomes. Grows with every scan, kept for 90 days. */
const RECORD_KEY='psx-lab-setup-record:v1',KEEP_DAYS=90;
type Stored=Record<string,Record<string,([number,number,number|null]|[number,number,number|null,number])[]>>;
const OUTCOME_CODES:PastOutcome['o'][]=['target','stop','close','locked','limit','no_limit'];

export function readRecord():Stored{
  try{const raw=JSON.parse(localStorage.getItem(RECORD_KEY)||'{}');return raw&&typeof raw==='object'?raw:{};}catch{return {};}
}
/** Add one scan's past outcomes. A stock's day is replaced, never double-counted. */
export function mergeRecord(stored:Stored,bySymbol:Map<string,PastOutcome[]>,today=pktDay(Date.now())):Stored{
  const next:Stored={...stored};
  for(const [symbol,list] of bySymbol){
    const byDay=new Map<string,PastOutcome[]>();
    for(const o of list)(byDay.get(o.d)||byDay.set(o.d,[]).get(o.d)!).push(o);
    for(const [day,items] of byDay)next[day]={...next[day],[symbol]:items.map(o=>o.s==null?[SETUP_KINDS.indexOf(o.k),OUTCOME_CODES.indexOf(o.o),o.r] as [number,number,number|null]:[SETUP_KINDS.indexOf(o.k),OUTCOME_CODES.indexOf(o.o),o.r,o.s] as [number,number,number|null,number])};
  }
  const cutoff=new Date(Date.parse(today)-KEEP_DAYS*86400000).toISOString().slice(0,10);
  for(const day of Object.keys(next))if(day<cutoff)delete next[day];
  return next;
}
export function saveRecord(stored:Stored){try{localStorage.setItem(RECORD_KEY,JSON.stringify(stored));}catch{/* storage full or blocked: the record stays for this visit */}}
export function recordOutcomes(stored:Stored):PastOutcome[]{
  const out:PastOutcome[]=[];
  for(const [d,symbols] of Object.entries(stored))for(const items of Object.values(symbols||{}))for(const [k,o,r,sc] of (items||[]) as [number,number,number|null,number?][]){
    if(SETUP_KINDS[k]&&OUTCOME_CODES[o])out.push({k:SETUP_KINDS[k],d,o:OUTCOME_CODES[o],r:typeof r==='number'?r:null,...(typeof sc==='number'?{s:sc}:{})});
  }
  return out;
}
export const recordStocks=(stored:Stored)=>new Set(Object.values(stored).flatMap(s=>Object.keys(s||{}))).size;

/* ---------- AI ranking and its own track record ---------- */

export type AiPick={symbol:string;kind:SetupKind;rank:number;confidence:'high'|'medium'|'low';reason:string;risk:string};
export type AiRanking={day:string;at:string;model:string;overview:string;picks:AiPick[]};
const PICKS_KEY='psx-lab-ai-picks:v1';
export function readAiRankings():AiRanking[]{try{const raw=JSON.parse(localStorage.getItem(PICKS_KEY)||'[]');return Array.isArray(raw)?raw:[];}catch{return [];}}
/** The latest ranking of each day is kept (90 days) and graded later. */
export function saveAiRanking(r:AiRanking){
  const all=[...readAiRankings().filter(x=>x.day!==r.day),r].sort((a,b)=>a.day.localeCompare(b.day)).slice(-90);
  try{localStorage.setItem(PICKS_KEY,JSON.stringify(all));}catch{/* optional */}
  return all;
}
/**
 * How the AI's top 3 intraday picks did against every other same-day trade setup.
 * Outcomes come from the stored record, so a day is graded once a later scan has replayed it.
 */
export function gradeAiPicks(rankings:AiRanking[],stored:Stored){
  const top={signals:0,target:0,stop:0,sumR:0},rest={signals:0,target:0,stop:0,sumR:0};
  let days=0;
  for(const ranking of rankings){
    const day=stored[ranking.day];if(!day)continue;
    const chosen=new Set(ranking.picks.filter(p=>p.kind!=='near_limit'&&p.kind!=='strong_close').sort((a,b)=>a.rank-b.rank).slice(0,3).map(p=>p.symbol+'|'+p.kind));
    let graded=false;
    for(const [symbol,items] of Object.entries(day))for(const [k,o,r] of items){
      const kind=SETUP_KINDS[k],outcome=OUTCOME_CODES[o];
      if(!kind||kind==='near_limit'||kind==='strong_close'||typeof r!=='number')continue;
      const bucket=chosen.has(symbol+'|'+kind)?top:rest;
      if(bucket===top)graded=true;
      bucket.signals++;bucket.sumR+=r;if(outcome==='target')bucket.target++;if(outcome==='stop'||outcome==='locked')bucket.stop++;
    }
    if(graded)days++;
  }
  const view=(b:typeof top)=>({signals:b.signals,target:b.target,stop:b.stop,avgR:b.signals?r2(b.sumR/b.signals):null});
  return {days,aiTop3:view(top),others:view(rest)};
}

/* ---------- Saved for the assistant ---------- */

const AI_KEY='psx-lab-intraday-setups:v1';
export type IntradaySummary={scannedAt:string;scope:string;stocksChecked:number;hits:(SetupHit&{symbol:string;name:string;sector:string})[];record:RecordRow[];recordStocks:number;byScore?:ScoreRow[]};
export function saveIntradaySummary(s:IntradaySummary){try{localStorage.setItem(AI_KEY,JSON.stringify(s));}catch{/* optional */}}
export function loadIntradaySummary():IntradaySummary|null{
  try{const raw=JSON.parse(localStorage.getItem(AI_KEY)||'null');return raw&&Array.isArray(raw.hits)?raw:null;}catch{return null;}
}

const pct=(a:number,b:number)=>b?Math.round(a/b*1000)/10:null;
/** What the assistant reads: setups with levels and each setup type's own track record. */
export function formatIntradayForAgent(s:IntradaySummary|null){
  if(!s)return {error:'No Intraday Scan saved yet. Ask the user to run a scan in Intraday Trading Lab → Scanner.'};
  const record=s.record.map(r=>({setup:SETUP_INFO[r.kind].name,signals:r.signals,
    [r.kind==='near_limit'?'reached_upper_limit_percent':'target_first_percent']:r.signals>=MIN_SIGNALS?pct(r.target,r.signals):null,
    stop_first_percent:r.kind==='near_limit'?undefined:r.signals>=MIN_SIGNALS?pct(r.stop,r.signals):null,
    average_result_R_after_costs:r.signals>=MIN_SIGNALS?r.avgR:null,
    note:r.signals<MIN_SIGNALS?`Only ${r.signals} past signals: too few for a percentage.`:undefined,
    period:r.firstDay?`${r.firstDay} to ${r.lastDay} (${r.days} trading days)`:undefined}));
  const quality=new Map(s.record.map(r=>[r.kind,r]));
  return {
    scanned_at:s.scannedAt,scope:s.scope,stocks_checked:s.stocksChecked,
    how_tested:'Past setups were replayed on 5-minute candles: buy at the next candle’s open, stop checked before target, sold 5 minutes before the session ends if neither is hit, after commission, sales tax, CDC and exchange fees. Strong close is tested on the next day. Results are past behaviour, not a forecast.',
    setup_definitions:Object.fromEntries(SETUP_KINDS.map(k=>[SETUP_INFO[k].name,SETUP_INFO[k].plain])),
    track_record:record,
    record_by_chart_checks:(s.byScore||[]).map(b=>({chart_checks_passed:b.band,signals:b.signals,target_first_percent:b.signals>=MIN_SIGNALS?pct(b.target,b.signals):null,average_result_R:b.signals>=MIN_SIGNALS?b.avgR:null})),
    setups_today:s.hits.slice(0,40).map(h=>{
      const risk=h.entry!=null&&h.stop!=null?h.entry-h.stop:null,rec=quality.get(h.kind);
      return {symbol:h.symbol,company:h.name,sector:h.sector,setup:SETUP_INFO[h.kind].name,setup_key:h.kind,found_at_pkt:new Date(h.at).toLocaleTimeString('en-GB',{timeZone:'Asia/Karachi',hour:'2-digit',minute:'2-digit'}),
        price_pkr:h.price,entry_pkr:h.entry,stop_pkr:h.stop,stop_percent:risk!=null&&h.entry?r2(-risk/h.entry*100):null,
        target_pkr:h.target,target_percent:h.target!=null&&h.entry?r2((h.target/h.entry-1)*100):null,
        status_when_scanned:h.status,why:h.note,volume_vs_usual:h.volumeX??undefined,
        chart_checks:h.tech?{passed_of_5:h.tech.score,passed:h.tech.checks,rsi_5m:h.tech.rsi,vs_day_average_price_percent:h.tech.vsVwapPct,above_20_candle_average:h.tech.aboveEma20,day_change_percent:h.tech.dayChangePct,room_to_upper_limit_percent:h.tech.roomToLimitPct}:undefined,
        this_setup_past_target_first_percent:rec&&rec.signals>=MIN_SIGNALS?pct(rec.target,rec.signals):null};
    }),
    presentation_guide:'Start with the track record (which setup types have worked, with sample sizes), then the best current setups with entry, stop, target and percent, then warnings: near the upper limit, late in the session, thin volume, setups whose record is weak or too small. Never promise an outcome.',
  };
}
