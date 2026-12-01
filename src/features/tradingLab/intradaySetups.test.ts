import {describe,expect,it} from 'vitest';
import {scanSetups,summarizeRecord,mergeRecord,recordOutcomes,formatIntradayForAgent,vwapSeries,recordByScore,gradeAiPicks,type PastOutcome} from './intradaySetups';
import type {Bar} from './engine';

const FIVE=300000;
// Mon–Thu session 09:32–15:30 PKT; first full candle 09:35.
const start=(day:string)=>Date.parse(day+'T09:35:00+05:00');
function session(day:string,closes:number[],volumes?:number[]):Bar[]{
  return closes.map((c,i)=>{const o=i?closes[i-1]:c;return {time:start(day)+i*FIVE,open:o,high:Math.max(o,c)+0.1,low:Math.min(o,c)-0.1,close:c,volume:volumes?.[i]??1000};});
}
const flat=(n:number,p=100)=>Array.from({length:n},()=>p);

describe('intraday setups', () => {
  it('computes the day’s average price', () => {
    const v=vwapSeries([{time:0,open:10,high:10,low:10,close:10,volume:100},{time:1,open:20,high:20,low:20,close:20,volume:300}]);
    expect(v[1]).toBe(17.5);
  });

  it('finds an opening-range breakout and a volume surge, and replays past sessions', () => {
    // Earlier day: breakout that runs to target. Today: a volume surge.
    const before=session('2026-11-24',[100,100.2,100.1,101,101.5,102,103,104,105,106,...flat(60,106)]);
    const vols=flat(71,1000);vols[20]=9000;
    const closes=[106,106,106,...flat(17,106),107,107.2,...flat(49,107.2)];
    const today=session('2026-11-25',closes,vols);
    const now=Date.parse('2026-11-25T12:00:00+05:00');
    const out=scanSetups([...before,...today],now);
    expect(out.past.some(p=>p.k==='orb'&&p.d==='2026-11-24'&&p.o==='target')).toBe(true);
    const surge=out.hits.find(h=>h.kind==='volume_surge');
    expect(surge).toBeTruthy();
    expect(surge!.volumeX).toBeGreaterThanOrEqual(3);
    expect(surge!.stop!).toBeLessThan(surge!.entry!);
    expect(surge!.target!).toBeGreaterThan(surge!.entry!);
  });

  it('flags a stock near the upper limit as watch-only', () => {
    const before=session('2026-11-24',flat(71,100));
    const today=session('2026-11-25',[100,101,102,104,106,107.5,108,108.5,...flat(10,108.5)]);
    const out=scanSetups([...before,...today],Date.parse('2026-11-25T10:40:00+05:00'));
    const near=out.hits.find(h=>h.kind==='near_limit');
    expect(near?.entry).toBeNull();
    expect(near?.note).toMatch(/upper limit of 110/);
  });

  it('builds a record without double counting a re-scanned day', () => {
    const outcomes:PastOutcome[]=[{k:'orb',d:'2026-11-24',o:'target',r:1.9},{k:'orb',d:'2026-11-24',o:'stop',r:-1.1}];
    let stored=mergeRecord({},new Map([['ABC',outcomes]]),'2026-11-25');
    stored=mergeRecord(stored,new Map([['ABC',outcomes]]),'2026-11-25');
    const row=summarizeRecord(recordOutcomes(stored)).find(r=>r.kind==='orb')!;
    expect(row).toMatchObject({signals:2,target:1,stop:1,avgR:0.4,days:1});
  });

  it('scores chart checks and groups the record by score', () => {
    const before=session('2026-11-24',[100,100.2,100.1,101,101.5,102,103,104,105,106,...flat(60,106)]);
    const out=scanSetups(before,Date.parse('2026-11-24T16:00:00+05:00'));
    const orb=out.past.find(p=>p.k==='orb')!;
    expect(orb.s).toBeGreaterThanOrEqual(0);
    expect(orb.s).toBeLessThanOrEqual(5);
    const rows=recordByScore([{k:'orb',d:'d',o:'target',r:2,s:5},{k:'orb',d:'d',o:'stop',r:-1,s:1},{k:'near_limit',d:'d',o:'limit',r:null,s:5}]);
    expect(rows.map(r=>r.signals)).toEqual([1,0,1]);
  });

  it('grades the AI top 3 against other setups the same day', () => {
    const stored=mergeRecord({},new Map([
      ['AAA',[{k:'orb',d:'2026-11-24',o:'target',r:2} as PastOutcome]],
      ['BBB',[{k:'volume_surge',d:'2026-11-24',o:'stop',r:-1} as PastOutcome]],
    ]),'2026-11-25');
    const grade=gradeAiPicks([{day:'2026-11-24',at:'',model:'m',overview:'',picks:[{symbol:'AAA',kind:'orb',rank:1,confidence:'high',reason:'',risk:''}]}],stored);
    expect(grade.days).toBe(1);
    expect(grade.aiTop3).toMatchObject({signals:1,target:1,avgR:2});
    expect(grade.others).toMatchObject({signals:1,stop:1,avgR:-1});
  });

  it('hides percentages for small samples when talking to the assistant', () => {
    const record=summarizeRecord([{k:'orb',d:'2026-11-24',o:'target',r:2}]);
    const out=formatIntradayForAgent({scannedAt:'x',scope:'KSE-100',stocksChecked:1,hits:[],record,recordStocks:1}) as any;
    const orb=out.track_record.find((r:any)=>r.setup==='Opening-range breakout');
    expect(orb.target_first_percent).toBeNull();
    expect(orb.note).toMatch(/too few/);
    expect((formatIntradayForAgent(null) as any).error).toMatch(/No Intraday Scan/);
  });
});
