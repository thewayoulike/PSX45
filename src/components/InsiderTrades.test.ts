import { describe, expect, it } from 'vitest';
import { insiderRecordsFor } from './InsiderTrades';
import type { InsiderRecord, InsiderReport } from '../services/marketReports';

const rec = (o: Partial<InsiderRecord>): InsiderRecord => ({ id: Math.random().toString(36), symbol: 'TSBL', company: 'T', date: '2026-11-26', person: 'A', role: 'Director', action: 'Buy', shares: 100, price: 2, value: 200, sourceUrl: '', ...o });

describe('insiderRecordsFor', () => {
  it('keeps one company, newest first', () => {
    const report = { records: [rec({ date: '2026-10-01' }), rec({ symbol: 'ZTL' }), rec({ symbol: 'tsbl', date: '2026-11-27' })] } as InsiderReport;
    expect(insiderRecordsFor(report, 'TSBL').map(r => r.date)).toEqual(['2026-11-27', '2026-10-01']);
    expect(insiderRecordsFor(undefined, 'TSBL')).toEqual([]);
  });
});
