import { describe, expect, it } from 'vitest';
import { scanTableText, symbolCopyText, type CopyRow } from './scanCopy';

const tgl: CopyRow = {
  symbol: 'TGL', price: 194.87, changePct: 4, rsi: 73.72, sma20: 182.42, sma50: 168.48, signal: 'Strong Buy',
  votes: { buys: 18, neutrals: 5, sells: 3, available: 26, total: 26 },
  plan: { entryLow: 190.5, entryHigh: 194.87, stop: 185.1, targets: [204.64, 214.41, 224.18], riskPct: 5.01, rewardPct: [5.01, 10.03, 15.04], support: 171.5, resistance: 195.4 },
};

describe('scan copy', () => {
  it('adds entry, stop loss and three take profits to the table', () => {
    const [head, row, last] = scanTableText([tgl, { ...tgl, symbol: 'X', plan: null }], false).split('\n');
    expect(head.split('\t')).toEqual(['SYMBOL', 'PRICE', 'CHG %', 'SMA20', 'SMA50', 'RSI14', 'ENTRY', 'SL', 'TP1', 'TP2', 'TP3', 'SUPPORT', 'RESISTANCE', 'SIGNAL']);
    expect(row.split('\t')).toEqual(['TGL', '194.87', '4.00', '182.42', '168.48', '73.7', '190.50-194.87', '185.10', '204.64', '214.41', '224.18', '171.50', '195.40', 'Strong Buy']);
    expect(last.split('\t').slice(6, 11)).toEqual(['', '', '', '', '']);
  });

  it('keeps the RSI columns in RSI mode', () => {
    const [head, row] = scanTableText([{ ...tgl, signal: 'RSI_OVERSOLD', backtest: { winRate: 62.5, trades: 8 } }], true).split('\n');
    expect(head).toContain('1Y_WIN%\t1Y_TRADES\tSIGNAL');
    expect(head).not.toContain('SMA20');
    expect(row.endsWith('62.5\t8\tRSI_OVERSOLD')).toBe(true);
  });

  it('formats one symbol as a readable note', () => {
    const text = symbolCopyText(tgl, '1 Dec 2026, 15:52');
    expect(text).toContain('TGL · STRONG BUY');
    expect(text).toContain('Price: Rs 194.87 (+4.00%)');
    expect(text).toContain('Stop loss (SL): 185.10 (−5.01%)');
    expect(text).toContain('Take profit 3 (TP3): 224.18 (+15.04%)');
    expect(text).toContain('Signals: 18 Buy · 5 Neutral · 3 Sell (26/26 available)');
    expect(text).toContain('Scanned 1 Dec 2026, 15:52 · PSX Tracker');
    expect(symbolCopyText({ ...tgl, plan: null })).toContain('Trade levels: not available');
  });
});
