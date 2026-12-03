import {describe,expect,it,vi,beforeEach} from 'vitest';

const ticks=vi.fn();
vi.mock('../../services/psxData',()=>({fetchOfficialSessionCandles:(...a:unknown[])=>ticks(...a)}));
vi.mock('./labBudget',()=>({takeLabSlot:async()=>{},LAB_SYMBOL:/^[A-Z0-9]{1,12}$/}));
vi.mock('./targetData',()=>({loadTargetContext:async()=>undefined}));

const t0=Date.parse('2026-12-03T09:35:00+05:00');
const bars=[0,1,2].map(i=>({time:t0+i*300000,open:24.2,high:24.3,low:24.1,close:24.25,volume:1000}));

describe('backup 5-minute candles from PSX trades', () => {
  beforeEach(()=>{ticks.mockReset();vi.unstubAllGlobals();});

  it('the scanner falls back when pyPSX fails for a whole batch', async () => {
    ticks.mockResolvedValue(bars);
    vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({error:'Market data is temporarily unavailable.'}),{status:502})));
    const {loadScanBatch}=await import('./scannerData');
    const result=await loadScanBatch(['SSGC','OGDC'],'intraday',new AbortController().signal);
    for(const s of ['SSGC','OGDC']){const v=result.get(s);expect(v).not.toBeInstanceOf(Error);expect((v as any).bars).toHaveLength(3);expect((v as any).source).toMatch(/backup/);}
  });

  it('reports no backup when the trade tape is empty', async () => {
    ticks.mockResolvedValue([]);
    const {sessionBackup}=await import('./sessionBackup');
    expect(await sessionBackup('SSGC')).toBeNull();
  });
});
