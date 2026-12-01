import { describe, expect, it } from 'vitest';
import { DOMParser } from 'linkedom';
(globalThis as any).DOMParser = DOMParser;
import { companyInfoIsThin, mergeCompanyProfile, parsePsxCompanyProfile } from './psxCompanyProfile';
import { equitySnapshotFromSections } from './companyInfoParse';

const html = `<html><body><div class="quote__name">Fauji Fertilizer Company Limited</div><div class="quote__sector"><span>FERTILIZER</span></div><div class="section" id="profile"><div class="company__profile"><h1 class="section__title">Company Profile</h1>
<div class="profile__items"><div class="profile__item profile__item--decription"><div class="item__head">BUSINESS DESCRIPTION</div><p>Makes   fertilizers.</p></div>
<div class="profile__item profile__item--people"><div class="item__head">KEY PEOPLE</div><table class="tbl"><tbody><tr><td><strong>A Person</strong></td><td>CEO</td></tr><tr><td><strong>B Person</strong></td><td>Chairperson</td></tr></tbody></table></div></div>
<div class="profile__items"><div class="profile__item"><div class="item__head">ADDRESS</div><p>156 The Mall, Rawalpindi</p><div class="item__head">WEBSITE</div><p> <a href="http://www.ffc.com.pk">www.ffc.com.pk</a></p></div>
<div class="profile__item"><div class="item__head">AUDITOR</div><p>A.F.Ferguson &amp; Co</p><div class="item__head">Fiscal Year End</div><p>December</p></div></div></div></div>
<div class="section companyEquity" id="equity"><h1 class="section__title">Equity Profile</h1><div class="stats"><div class="stats_item"><div class="stats_label">Market Cap (000's)</div><div class="stats_value">825,596,425.87</div></div>
<div class="stats_item"><div class="stats_label">Shares</div><div class="stats_value">1,439,023,262</div></div>
<div class="stats_item"><div class="stats_label">Free Float</div><div class="stats_value">791,462,794</div></div><div class="stats_item"><div class="stats_label">Free Float</div><div class="stats_value">55.00%</div></div></div></div>
<div class="stats"><div class="stats_item"><div class="stats_label">Open</div><div class="stats_value">572.00</div></div></div></body></html>`;

describe('PSX company profile', () => {
  it('reads description, people, address, website and equity', () => {
    const page = parsePsxCompanyProfile(html);
    expect(page.businessDescription).toBe('Makes fertilizers.');
    expect(page.fundamentals[0].items).toEqual([
      { label: 'Company', value: 'Fauji Fertilizer Company Limited' }, { label: 'Sector', value: 'Fertilizer' },
      { label: 'CEO', value: 'A Person' }, { label: 'Chairperson', value: 'B Person' },
      { label: 'Address', value: '156 The Mall, Rawalpindi' }, { label: 'Website', value: 'www.ffc.com.pk' },
      { label: 'Auditor', value: 'A.F.Ferguson & Co' }, { label: 'Fiscal Year End', value: 'December' },
    ]);
    const snap = equitySnapshotFromSections(page.fundamentals);
    expect([snap.shares, snap.freeFloatPct, snap.website]).toEqual(['1,439,023,262', '55.00%', 'www.ffc.com.pk']);
    expect(page.fundamentals[1].items.some(i => i.label === 'Open')).toBe(false);
  });

  it('fills a thin server answer and keeps its sector', () => {
    const server = { symbol: 'FFC', businessDescription: '', fundamentals: [{ category: 'Profile', items: [{ label: 'Sector', value: 'Fertilizer' }] }], latestDividend: null, dividendHistory: [{ exDate: 'x' } as any] };
    expect(companyInfoIsThin(server)).toBe(true);
    const merged = mergeCompanyProfile(server, parsePsxCompanyProfile(html), 'FFC')!;
    expect(merged.businessDescription).toBe('Makes fertilizers.');
    expect(merged.fundamentals[0].items.slice(0, 2)).toEqual([{ label: 'Company', value: 'Fauji Fertilizer Company Limited' }, { label: 'Sector', value: 'Fertilizer' }]);
    expect(merged.fundamentals[0].items.filter(i => i.label === 'Sector')).toHaveLength(1);
    expect(merged.fundamentals.map(s => s.category)).toEqual(['Profile', 'Equity Profile']);
    expect(merged.dividendHistory).toHaveLength(1);
    expect(companyInfoIsThin(merged)).toBe(false);
    expect(mergeCompanyProfile(null, parsePsxCompanyProfile(html), 'FFC')?.symbol).toBe('FFC');
  });
});
