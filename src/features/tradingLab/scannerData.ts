import {adjustBars,type AdjustmentFactors} from '../../utils/priceAdjustment';
import {adjustmentEventsFor,loadAdjustmentFactors} from '../../services/pypsxArchive';
import {marketTableMarkup,marketNumber} from '../../services/marketOverview';
import {SECTOR_CODE_MAP} from '../../services/sectors';
import {parseBars} from './engine';
import {normalizeUniverse,intradayScan,ScanFeedError,type MarketUniverse,type ScanKind} from './scanner';
import {DEFAULT_RULES,type Rules} from './workflow';
import type {CandleSet} from './data';
import {loadTargetContext} from './targetData';
import {takeLabSlot,LAB_SYMBOL} from './labBudget';
import {sessionBackup,sessionBackups} from './sessionBackup';

async function request(url:string,signal?:AbortSignal){
  const controller=new AbortController(),abort=()=>controller.abort();
  if(signal?.aborted)controller.abort();
  signal?.addEventListener('abort',abort,{once:true});
  // The production gateway allows 35 seconds for its worker; do not abandon it
  // at 25 seconds and start more requests while it still occupies a server slot.
  const timer=setTimeout(abort,45000);
  try{
    await takeLabSlot(controller.signal);
    if(controller.signal.aborted)throw new DOMException('Scan cancelled','AbortError');
    const response=await fetch(url,{signal:controller.signal});
    if(!response.ok){
      const retry=response.headers.get('Retry-After');
      const parsed=retry?(/^\d+$/.test(retry.trim())?Date.now()+Number(retry)*1000:Date.parse(retry)):0;
      const retryAt=Number.isFinite(parsed)&&parsed>Date.now()?parsed:0;
      throw new ScanFeedError(`Market feed unavailable (${response.status}).`,response.status,retryAt);
    }
    return await response.text();
  }catch(e){
    if(signal?.aborted)throw new DOMException('Scan cancelled','AbortError');
    if(e instanceof ScanFeedError)throw e;
    throw new ScanFeedError('Market feed timed out or could not be reached.');
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}

export function parseMarketUniverse(html:string):MarketUniverse['stocks']{
  const template=document.createElement('template');
  template.innerHTML=marketTableMarkup(html); // Inert, sanitized table data only.
  const stocks:MarketUniverse['stocks']=[];
  for(const table of Array.from(template.content.querySelectorAll('table'))){
    const headers=Array.from(table.querySelectorAll('thead th')).map(th=>th.getAttribute('data-name'));
    const symbolIndex=headers.indexOf('symbol');if(symbolIndex<0)continue;
    for(const tr of Array.from(table.querySelectorAll('tbody tr'))){
      const cells=Array.from(tr.querySelectorAll('td'));
      const value=(key:string)=>{const cell=cells[headers.indexOf(key)];return (cell?.getAttribute('data-order')??cell?.textContent??'').trim();};
      stocks.push({price:marketNumber(value('close')),symbol:value('symbol'),name:cells[symbolIndex]?.querySelector('a')?.getAttribute('data-title')||value('symbol'),sector:SECTOR_CODE_MAP[value('sector')]||value('sector')||'Unclassified',volume:marketNumber(value('volume')),listedIn:value('listed')});
    }
  }
  // Keep zero-volume and unpriced listings too; history availability is assessed per stock.
  return normalizeUniverse(stocks);
}

// Market Watch is shared by scans, watchlist tags and Research's sector lookup: fetch it once per 5 minutes.
let universeCache:{expires:number;value:Promise<MarketUniverse>}|null=null;
export function loadMarketUniverse(signal?:AbortSignal):Promise<MarketUniverse>{
  if(universeCache&&universeCache.expires>Date.now())return universeCache.value;
  const value=(async()=>{
    const html=await request('/api/proxy?url='+encodeURIComponent('https://dps.psx.com.pk/market-watch'),signal);
    const stocks=parseMarketUniverse(html);
    if(!stocks.length)throw new Error('PSX Market Watch did not return a usable stock list. Retry the market scan.');
    return {stocks,retrievedAt:new Date().toISOString(),source:'PSX Market Watch'};
  })();
  universeCache={expires:Date.now()+300000,value};
  value.catch(()=>{if(universeCache?.value===value)universeCache=null;});
  return value;
}

// A bounded cache avoids retaining years of candles for the entire exchange on mobile.
const cache=new Map<string,{expires:number;value:CandleSet}>();
export async function loadScanCandles(symbol:string,kind:ScanKind,signal:AbortSignal,rules:Rules=DEFAULT_RULES):Promise<CandleSet>{
  if(!LAB_SYMBOL.test(symbol))throw new Error('Invalid PSX symbol.');
  if(signal.aborted)throw new DOMException('Scan cancelled','AbortError');
  const key=kind+':'+symbol,existing=cache.get(key);
  if(existing&&existing.expires>Date.now())return withTargetContext(existing.value,kind,signal,rules);
  const url=kind==='daily'?`/api/proxy?ohlc=${encodeURIComponent(symbol)}`:`/api/pypsx?mode=intraday&symbol=${encodeURIComponent(symbol)}&interval=5m&period=5d`;
  let raw:any;try{raw=JSON.parse(await request(url,signal));}catch(e){if(signal.aborted||kind==='daily'){if(e instanceof SyntaxError)throw new ScanFeedError('Market feed returned an unreadable response.');throw e;}raw={error:true};}
  // pyPSX down: use today's PSX trades instead (same backup as the stock chart).
  if(kind==='intraday'&&(!raw||typeof raw!=='object'||raw.error)){const backup=await sessionBackup(symbol);if(backup)raw={symbol,...backup};}
  if(!raw||typeof raw!=='object')throw new ScanFeedError('Market feed returned an unreadable response.');
  if(raw?.error)throw new ScanFeedError('Market feed is temporarily unavailable.');
  if(raw.symbol&&raw.symbol!==symbol)throw new Error('The feed returned a different stock.');
  const rawBars=parseBars(raw.bars);if(!rawBars.length)throw new Error('No usable candle history returned.');
  // Daily signals use split- and bonus-adjusted prices so an ex-date is not read as a crash.
  const bars=kind==='daily'?adjustBars(rawBars,await adjustmentEventsFor(symbol)):rawBars;
  if(signal.aborted)throw new DOMException('Scan cancelled','AbortError');
  const value={symbol,bars,source:String(raw.source||'PSX market feed'),retrievedAt:new Date().toISOString()};
  cache.delete(key);cache.set(key,{expires:Date.now()+(kind==='daily'?300000:30000),value});
  while(cache.size>80)cache.delete(cache.keys().next().value!);
  return withTargetContext(value,kind,signal,rules);
}

const parseScanPayload=(symbol:string,raw:any):CandleSet=>{
  if(!raw||typeof raw!=='object')throw new Error('Market feed returned an unreadable response.');
  if(raw.error)throw new Error('History unavailable for this stock.');
  if(raw.symbol&&raw.symbol!==symbol)throw new Error('The feed returned a different stock.');
  const bars=parseBars(raw.bars);if(!bars.length)throw new Error('No usable candle history returned.');
  return {symbol,bars,source:String(raw.source||'PSX market feed'),retrievedAt:new Date().toISOString()};
};
// Intraday batches share one 35 s server worker; daily batches fetch PSX 4 at a time.
export const SCAN_BATCH={daily:12,intraday:6} as const;

/** One request for a group of stocks. Per-stock failures stay with that stock. */
export async function loadScanBatch(symbols:string[],kind:ScanKind,signal:AbortSignal,rules:Rules=DEFAULT_RULES):Promise<Map<string,CandleSet|Error>>{
  const result=new Map<string,CandleSet|Error>(),missing:string[]=[];
  for(const symbol of symbols){
    if(!LAB_SYMBOL.test(symbol)){result.set(symbol,new Error('Invalid PSX symbol.'));continue;}
    const cached=cache.get(kind+':'+symbol);
    if(cached&&cached.expires>Date.now())result.set(symbol,cached.value);else missing.push(symbol);
  }
  if(missing.length){
    const list=encodeURIComponent(missing.join(','));
    const url=kind==='daily'?`/api/proxy?ohlcBatch=${list}`:`/api/pypsx?mode=intraday&symbols=${list}&interval=5m&period=5d`;
    let raw:any;try{raw=JSON.parse(await request(url,signal));}catch(e){if(signal.aborted||kind==='daily'){if(e instanceof SyntaxError)throw new ScanFeedError('Market feed returned an unreadable response.');throw e;}raw=null;}
    if(kind==='intraday'){
      // pyPSX down (whole batch or some stocks): fill the gaps from today's PSX trades.
      const batch:Record<string,any>={...(raw&&typeof raw.batch==='object'&&raw.batch?raw.batch:{})};
      const failed=missing.filter(s=>{const x=batch[s];return !x||typeof x!=='object'||x.error||!Array.isArray(x.bars)||!x.bars.length;});
      if(failed.length){const backups=await sessionBackups(failed,signal);for(const [s,b] of backups)if(b)batch[s]={symbol:s,...b};}
      if(signal.aborted)throw new DOMException('Scan cancelled','AbortError');
      raw={batch};
    }
    if(!raw||typeof raw.batch!=='object'||!raw.batch)throw new ScanFeedError(raw?.error?'Market feed is temporarily unavailable.':'Market feed returned an unreadable response.');
    const factors=kind==='daily'?await loadAdjustmentFactors().catch(()=>({} as AdjustmentFactors)):{} as AdjustmentFactors;
    for(const symbol of missing){
      try{
        const parsed=parseScanPayload(symbol,raw.batch[symbol]);
        const value=kind==='daily'?{...parsed,bars:adjustBars(parsed.bars,factors[symbol])}:parsed;
        cache.delete(kind+':'+symbol);cache.set(kind+':'+symbol,{expires:Date.now()+(kind==='daily'?300000:30000),value});
        result.set(symbol,value);
      }catch(e){result.set(symbol,e instanceof Error?e:new Error('History unavailable.'));}
    }
    while(cache.size>80)cache.delete(cache.keys().next().value!);
  }
  if(signal.aborted)throw new DOMException('Scan cancelled','AbortError');
  // Target context only for real breakouts, one paced request each.
  for(const [symbol,value] of result){
    if(value instanceof Error)continue;
    try{result.set(symbol,await withTargetContext(value,kind,signal,rules));}catch(e){if(signal.aborted)throw e;}
  }
  return result;
}

async function withTargetContext(value:CandleSet,kind:ScanKind,signal:AbortSignal,rules:Rules):Promise<CandleSet>{
  // Most stocks have no confirmed entry. Daily history and a company quote are
  // only needed once a real breakout needs exit levels, reducing full-scan load.
  if(kind!=='intraday'||!intradayScan(value.bars,rules).check?.trigger)return value;
  const targetContext=await loadTargetContext(value.symbol,signal);
  if(signal.aborted)throw new DOMException('Scan cancelled','AbortError');
  return {...value,targetContext};
}
