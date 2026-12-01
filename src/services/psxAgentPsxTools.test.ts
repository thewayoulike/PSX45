import { describe, expect, it, vi } from 'vitest';

vi.mock('./financials', () => ({
  fetchCompanyInfo: async (s: string) => s === 'TGL' ? {
    symbol: 'TGL', businessDescription: 'Makes glass.', latestDividend: null, dividendHistory: [{ exDividendDate: '2026-10-01', cashAmount: '3', recordDate: '', payDate: '' }],
    fundamentals: [{ category: 'Profile', items: [{ label: 'Company', value: 'Tariq Glass Industries Limited' }, { label: 'CEO', value: 'A Person' }] }],
  } : null,
  fetchCompanyAnnouncements: async () => [{ date: 'Oct 29, 2026', kind: 'Result', title: 'Quarterly results', pdfUrl: 'https://dps.psx.com.pk/x.pdf' }],
  fetchBoardMeetings: async () => [],
}));
vi.mock('./pypsxArchive', () => ({
  fetchStockExtras: async () => ({ circuit: { date: '2026-11-28', lower: 180, upper: 220, close: 200, basis: 'rule' }, risk: null, financials: [] }),
  fetchMarketDepth: async () => null, fetchFutures: async () => null, fetchStockActivity: async () => null,
  fetchBlockTrades: async () => [], fetchMarketActivity: async () => null, fetchCorporateActions: async () => ({}), searchFilings: async () => [],
}));
vi.mock('./marketOverview', () => ({ loadMarketData: async () => { throw new Error('offline'); } }));

const { executePsxTool, psxToolDeclarations, PSX_TOOL_LABELS, matchCompanies, stockOverview } = await import('./psxAgentPsxTools');

const stock = (symbol: string, name: string, extra: object = {}) => ({ symbol, name, sector: 'Glass & Ceramics', indices: ['ALLSHR', 'KMIALLSHR'], price: 200, change: 2, marketCap: 1e10, freeFloatCap: 4e9, volume: 3e5, high: 205, low: 195, previous: 196, pe: 8.5, dividendYield: 6.2, changeYear: 40, avgVolume30: 2e5, ...extra });

describe('assistant PSX tools', () => {
  it('declares a label for every tool', () => {
    expect(psxToolDeclarations.map(d => d.name).sort()).toEqual(Object.keys(PSX_TOOL_LABELS).sort());
  });

  it('answers the company name', async () => {
    const out = await executePsxTool('get_company_profile', { symbol: 'tgl' });
    expect(out.company_name).toBe('Tariq Glass Industries Limited');
    expect(out.business_description).toBe('Makes glass.');
    expect(out.recent_dividends).toHaveLength(1);
    expect((await executePsxTool('get_company_profile', { symbol: 'NOPE1' })).error).toMatch(/No company profile/);
    expect((await executePsxTool('get_company_profile', { symbol: '' })).error).toMatch(/valid PSX ticker/);
  });

  it('gives price limits against the live price and handles missing feeds', async () => {
    const out = await executePsxTool('get_stock_trading_data', { symbol: 'TGL' }, () => 210);
    expect(out.price_limits).toMatchObject({ lower_pkr: 180, upper_pkr: 220, room_to_rise_percent: 4.76 });
    expect(out.futures).toBe('No futures contracts for this stock');
    expect((await executePsxTool('get_insider_trades', {})).error).toMatch(/unavailable/);
  });

  it('lists index members and sector peers', async () => {
    const kse = await executePsxTool('get_index_and_sector', { index: 'KSE-100' });
    expect(kse.members).toBeGreaterThan(50);
    const ogdc = await executePsxTool('get_index_and_sector', { symbol: 'OGDC' });
    expect(ogdc.kse100).toBe(true);
    expect(ogdc.sector_peers).toContain('PPL');
    expect(await executePsxTool('not_a_tool', {})).toBeUndefined();
  });
});

describe('company search and overview', () => {
  const list = [stock('TGL', 'Tariq Glass Industries Limited'), stock('GHGL', 'Ghani Glass Limited', { marketCap: 2e10 }), stock('FFC', 'Fauji Fertilizer Company Limited')];
  it('finds a ticker from part of the name', () => {
    expect(matchCompanies(list as any, 'tariq glass').matches.map(m => m.symbol)).toEqual(['TGL']);
    expect(matchCompanies(list as any, 'glass').matches.map(m => m.symbol)).toEqual(['GHGL', 'TGL']);
    expect(matchCompanies(list as any, 'ffc').matches[0].symbol).toBe('FFC');
    expect(matchCompanies(list as any, 'zzz').note).toMatch(/No listed company/);
  });
  it('works out returns, the 52-week range and Shariah status', () => {
    const day = 86400000, end = Date.UTC(2026, 10, 28);
    const hist = Array.from({ length: 400 }, (_, i) => ({ time: end - (399 - i) * day, price: 100 + i * 0.25 }));
    const o = stockOverview(list[0] as any, hist);
    expect(o.name).toBe('Tariq Glass Industries Limited');
    expect(o.shariah_compliant).toBe(true);
    expect(o.pe_ratio).toBe(8.5);
    expect(o.week52_high_pkr).toBe(199.75);
    expect(o.returns_percent['1m']).toBeCloseTo(((199.75 / (199.75 - 30 * 0.25)) - 1) * 100, 1);
    expect(stockOverview({ ...list[2], symbol: 'XYZ', indices: ['KSE100'] } as any, []).shariah_compliant).toBe(false);
  });
});
