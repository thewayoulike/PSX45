import {describe,expect,it} from 'vitest';
import {evaluateSaved,addSaved,savedSummary,type SavedSetup} from './savedSetups';
import {maxText} from './SavedSetupsPanel';
import type {Bar} from './engine';

const FIVE=300000,start=(day:string)=>Date.parse(day+'T09:35:00+05:00');
const bars=(day:string,closes:number[],spread=0.1):Bar[]=>closes.map((c,i)=>{const o=i?closes[i-1]:c;return {time:start(day)+i*FIVE,open:o,high:Math.max(o,c)+spread,low:Math.min(o,c)-spread,close:c,volume:1000};});
const flat=(n:number,p:number)=>Array.from({length:n},()=>p);
const base:SavedSetup={id:'x',symbol:'ABC',name:'ABC Ltd',kind:'orb',day:'2026-11-25',at:start('2026-11-25')+5*FIVE,price:100,entry:100,stop:98,target:104,note:'',savedAt:0};

describe('saved setups', () => {
  it('reports the stop first and the highest price reached before it', () => {
    const prev=bars('2026-11-24',flat(71,99));
    const day=bars('2026-11-25',[99,99.5,100,100,100,100,101,102.5,101,99,97.5,...flat(60,97.5)]);
    const res=evaluateSaved(base,[...prev,...day],Date.parse('2026-11-25T16:00:00+05:00'));
    expect(res.outcome).toBe('stop');
    expect(res.highBeforeExit).toBeCloseTo(102.6,5);
    expect(res.r!).toBeLessThan(-1);
    expect(maxText('stop',102.6,97.4,100,104)).toBe('Before the stop: highest 102.60 (+2.60%), 65% of the way to the target');
  });

  it('waits while the session is still running', () => {
    const day=bars('2026-11-25',[99,99.5,100,100,100,100,100.5,101]);
    expect(evaluateSaved(base,day,Date.parse('2026-11-25T10:30:00+05:00')).outcome).toBe('pending');
  });

  it('replaces a repeat save and totals finished trades', () => {
    let list=addSaved([],[{...base}],1);
    list=addSaved(list,[{...base,price:101}],2);
    expect(list).toHaveLength(1);
    expect(list[0].price).toBe(101);
    const done=[{...list[0],result:{checkedAt:0,outcome:'target' as const,exitPrice:104,r:1.8,highAfter:105,lowAfter:99,dayClose:104,dayChangePct:3,latest:104,latestAt:0,sinceSavedPct:3}}];
    expect(savedSummary(done)).toMatchObject({checked:1,target:1,avgR:1.8});
  });
});
