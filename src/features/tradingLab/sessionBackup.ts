// Backup when the pyPSX intraday feed is down: today's PSX trades grouped into 5-minute candles,
// the same backup the stock chart uses. Earlier days are not available from this source.
import {fetchOfficialSessionCandles} from '../../services/psxData';
import {parseBars,type Bar} from './engine';

export const BACKUP_SOURCE='PSX trades today (backup feed: earlier days unavailable)';

/** Today's 5-minute candles from PSX trades, or null when there are fewer than 2. */
export async function sessionBackup(symbol:string):Promise<{bars:Bar[];source:string}|null>{
  try{
    const bars=parseBars(await fetchOfficialSessionCandles(symbol,'5m'));
    return bars.length>=2?{bars,source:BACKUP_SOURCE}:null;
  }catch{return null;}
}

/** Run backups a few at a time so a full scan stays inside the proxy's request limit. */
export async function sessionBackups(symbols:string[],signal:AbortSignal,parallel=2){
  const out=new Map<string,{bars:Bar[];source:string}|null>();
  let next=0;
  const worker=async()=>{while(next<symbols.length&&!signal.aborted){const s=symbols[next++];out.set(s,await sessionBackup(s));}};
  await Promise.all(Array.from({length:Math.min(parallel,symbols.length)},worker));
  return out;
}
