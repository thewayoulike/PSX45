import { describe, expect, it } from 'vitest';
import { applySectorList, getSector, sectorDisplayName } from './sectors';

describe('official sector list', () => {
  it('uses the app spelling or Title Case', () => {
    expect(sectorDisplayName('OIL & GAS EXPLORATION COMPANIES')).toBe('Oil & Gas Exploration Companies');
    expect(sectorDisplayName('POWER GENERATION & DISTRIBUTION')).toBe('Power Generation & Distribution');
    expect(sectorDisplayName('NEW SECTOR/OTHERS')).toBe('New Sector/Others');
  });
  it('fills unknown stocks and ignores a short list', () => {
    expect(getSector('ZUMA')).toBe('Other / Misc');
    expect(applySectorList({ ZUMA: 'X' })).toBe(false);
    const map = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`S${i}`, 'CEMENT']));
    expect(applySectorList({ ...map, zuma: 'FOOD & PERSONAL CARE PRODUCTS' })).toBe(true);
    expect(getSector('ZUMA')).toBe('Food & Personal Care Products');
    expect(getSector('S5')).toBe('Cement');
  });
});
