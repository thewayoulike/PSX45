import { describe, expect, it } from 'vitest';
import { formatDailyScanForAgent, scanRiskFlags, type DailyScanHit } from './scanBot';

const tgl: DailyScanHit = {
  symbol: 'TGL', current: 194.87, changePct: 4, volume: 371320, verdict: 'STRONG BUY', rsi: 73.7, score: 0.6,
  stop: 185.1, targets: [204.64, 214.41, 224.18], support: 171.5, resistance: 195.4,
  entryLow: 190.5, entryHigh: 194.87, riskPct: 5.01, rewardPct: [5.01, 10.03, 15.04], sma20: 182.42, sma50: 168.48,
  rating: 'STRONG BUY', buys: 18, neutrals: 5, sells: 3, available: 26,
};

describe('scan summary for the assistant', () => {
  it('sends stop loss and every take profit with gain and reward-to-risk', () => {
    const out = formatDailyScanForAgent({ scannedAt: Date.UTC(2026, 11, 1), universe: 'KSE100', mode: 'composite', hits: [tgl], totalScanned: 100 }) as any;
    const hit = out.hits[0];
    expect(hit.stop_loss_pkr).toBe(185.1);
    expect(hit.stop_loss_percent).toBe(-5.01);
    expect(hit.entry_range_pkr).toEqual([190.5, 194.87]);
    expect(hit.take_profits).toEqual([
      { level: 'TP1', price_pkr: 204.64, gain_percent: 5.01, reward_to_risk: 1 },
      { level: 'TP2', price_pkr: 214.41, gain_percent: 10.03, reward_to_risk: 2 },
      { level: 'TP3', price_pkr: 224.18, gain_percent: 15.04, reward_to_risk: 3 },
    ]);
    expect(hit.votes).toEqual({ buy: 18, neutral: 5, sell: 3, available: 26 });
    expect(out.overview).toEqual({ ratings_count: { 'STRONG BUY': 1 }, average_change_today_percent: 4, overbought_count: 1 });
    expect(out.presentation_guide).toMatch(/never support/);
  });

  it('flags overbought, near-resistance and targets beyond resistance', () => {
    const flags = scanRiskFlags(tgl);
    expect(flags.some(f => f.startsWith('RSI 73.7 is overbought'))).toBe(true);
    expect(flags.some(f => f.startsWith('Only 0.3% below resistance'))).toBe(true);
    expect(flags.some(f => f.startsWith('Take profit 1 (204.64) sits above resistance'))).toBe(true);
    expect(scanRiskFlags({ ...tgl, rsi: 55, resistance: 230, targets: [204], sma50: 200, volume: 50_000, changePct: 8 }))
      .toEqual([
        'Price is below its 50-day average (200.00): the longer trend is not up yet',
        'Up 8.0% today, close to the 10% daily limit: chasing a big day is risky',
        'Thin trading (50,000 shares today): orders may fill at worse prices',
      ]);
  });

  it('still works for older saved scans without the new fields', () => {
    const old: DailyScanHit = { symbol: 'X', current: 100, changePct: 1, volume: 1e6, verdict: 'BUY', rsi: 50, score: 0.3, stop: 95, target: 110 };
    const hit = (formatDailyScanForAgent({ scannedAt: 0, universe: 'KSE100', mode: 'composite', hits: [old], totalScanned: 1 }) as any).hits[0];
    expect(hit.stop_loss_percent).toBe(-5);
    expect(hit.take_profits).toEqual([{ level: 'TP1', price_pkr: 110, gain_percent: 10, reward_to_risk: 2 }]);
  });
});
