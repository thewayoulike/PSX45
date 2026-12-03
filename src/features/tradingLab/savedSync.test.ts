import {describe,expect,it} from 'vitest';
import {mergeLabs,parseLab,withSavedSetups,DEFAULT_WATCHLIST,type LabBook} from './storage';
import {addSaved,type SavedSetup} from './savedSetups';

const item=(symbol:string):Omit<SavedSetup,'id'|'savedAt'>=>({symbol,name:symbol,kind:'orb',day:'2026-12-03',at:Date.parse('2026-12-03T10:00:00+05:00'),price:24.25,entry:24.3,stop:24.1,target:24.7,note:''});
const book=(extra:Partial<LabBook>={}):LabBook=>({watchlist:DEFAULT_WATCHLIST,tickets:[],...extra});

describe('saved setups in the Drive-synced Lab record', () => {
  it('older Lab files without saved setups still load unchanged', () => {
    expect(parseLab(book())).toEqual(book());
  });

  it('merges saved setups from two devices', () => {
    const a=book({savedSetups:addSaved([],[item('SSGC')],1)});
    const b=book({savedSetups:addSaved([],[item('OGDC')],2)});
    expect(mergeLabs(a,b).savedSetups!.map(s=>s.symbol).sort()).toEqual(['OGDC','SSGC']);
  });

  it('a removal on one device is not undone by another device’s older copy', () => {
    const both=book({savedSetups:addSaved([],[item('SSGC'),item('OGDC')],1)});
    const phone=withSavedSetups(both,both.savedSetups!.filter(s=>s.symbol!=='SSGC'),5);
    expect(mergeLabs(both,phone).savedSetups!.map(s=>s.symbol)).toEqual(['OGDC']);
  });

  it('saving the same setup again after removing it brings it back', () => {
    const one=book({savedSetups:addSaved([],[item('SSGC')],1)});
    const removed=withSavedSetups(one,[],5);
    const again=withSavedSetups(removed,addSaved(removed.savedSetups||[],[item('SSGC')],9),9);
    expect(mergeLabs(one,removed,again).savedSetups!.map(s=>s.symbol)).toEqual(['SSGC']);
  });

  it('keeps the copy checked most recently', () => {
    const base=addSaved([],[item('SSGC')],1)[0];
    const old={...base,result:{checkedAt:10,outcome:'pending' as const,exitPrice:null,r:null,highAfter:null,lowAfter:null,dayClose:null,dayChangePct:null,latest:null,latestAt:null,sinceSavedPct:null}};
    const fresh={...base,result:{...old.result,checkedAt:20,outcome:'target' as const,exitPrice:24.7,r:1.8}};
    expect(mergeLabs(book({savedSetups:[fresh]}),book({savedSetups:[old]})).savedSetups![0].result!.outcome).toBe('target');
  });

  it('refuses a damaged saved setup instead of silently dropping it', () => {
    expect(()=>parseLab({...book(),savedSetups:[{id:'x'}]})).toThrow(/could not be read/);
  });
});
