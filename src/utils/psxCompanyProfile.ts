import type { CompanyFundamentalSection, CompanyInfoData } from '../services/financials';

type Item = { label: string; value: string };

const text = (el: Element | null | undefined) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
const title = (s: string) => s.toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase()).replace(/\bCeo\b/g, 'CEO');

/**
 * Company profile from the PSX company page (dps.psx.com.pk/company/SYMBOL):
 * business description, key people, address, website, registrar, auditor,
 * fiscal year end and the equity figures (market cap, shares, free float).
 */
export function parsePsxCompanyProfile(html: string): Pick<CompanyInfoData, 'businessDescription' | 'fundamentals'> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  let businessDescription = '';
  const profile: Item[] = [];

  for (const head of Array.from(doc.querySelectorAll('#profile .item__head, .company__profile .item__head'))) {
    const label = text(head);
    const body = head.nextElementSibling;
    if (!label || !body) continue;
    const key = label.toUpperCase();
    if (key === 'BUSINESS DESCRIPTION') {
      businessDescription = text(body);
    } else if (key === 'KEY PEOPLE') {
      for (const row of Array.from(body.querySelectorAll('tr'))) {
        const [name, role] = Array.from(row.querySelectorAll('td')).map(td => text(td));
        if (name) profile.push({ label: role || 'Key person', value: name });
      }
    } else {
      const value = text(body);
      if (value) profile.push({ label: title(label), value });
    }
  }

  const equity: Item[] = [];
  const equityRoot = doc.querySelector('#equity, .companyEquity');
  for (const stat of Array.from(equityRoot?.querySelectorAll('.stats_item') || [])) {
    const label = text(stat.querySelector('.stats_label'));
    const value = text(stat.querySelector('.stats_value'));
    if (label && value) equity.push({ label, value });
  }

  // Company name and sector from the quote header, e.g. "Fauji Fertilizer Company Limited" / FERTILIZER.
  const name = text(doc.querySelector('.quote__name'));
  const sector = text(doc.querySelector('.quote__sector'));
  if (sector) profile.unshift({ label: 'Sector', value: title(sector) });
  if (name) profile.unshift({ label: 'Company', value: name });

  const fundamentals: CompanyFundamentalSection[] = [];
  if (profile.length) fundamentals.push({ category: 'Profile', items: profile });
  if (equity.length) fundamentals.push({ category: 'Equity Profile', items: equity });
  return { businessDescription, fundamentals };
}

/** True when the server's company answer is missing the description or the equity figures. */
export function companyInfoIsThin(info: CompanyInfoData | null): boolean {
  if (!info) return true;
  const hasEquity = info.fundamentals?.some(s => s.category === 'Equity Profile' && s.items.length > 0);
  return !info.businessDescription || !hasEquity || !companyName(info);
}

/** The company's full name, when known. */
export function companyName(info: CompanyInfoData | null): string {
  return info?.fundamentals?.flatMap(s => s.items).find(i => i.label === 'Company')?.value || '';
}

/** Fill gaps in the server's company answer from the PSX page, keeping anything the server already had. */
export function mergeCompanyProfile(
  info: CompanyInfoData | null,
  page: Pick<CompanyInfoData, 'businessDescription' | 'fundamentals'> | null,
  symbol: string,
): CompanyInfoData | null {
  if (!page || (!page.businessDescription && !page.fundamentals.length)) return info;
  const base: CompanyInfoData = info ?? { symbol, businessDescription: '', fundamentals: [], latestDividend: null, dividendHistory: [] };
  const sections = new Map(base.fundamentals.map(s => [s.category, { ...s, items: [...s.items] }]));
  for (const section of page.fundamentals) {
    const have = sections.get(section.category);
    if (!have) { sections.set(section.category, section); continue; }
    for (const item of section.items) {
      // One value per single-value label (Company, Sector, Address...); people roles may repeat.
      const same = have.items.find(i => i.label.toLowerCase() === item.label.toLowerCase());
      if (same && (same.value === item.value || ['company', 'sector'].includes(item.label.toLowerCase()))) continue;
      if (item.label === 'Company') have.items.unshift(item); else have.items.push(item);
    }
  }
  return {
    ...base,
    businessDescription: base.businessDescription || page.businessDescription,
    fundamentals: [...sections.values()],
  };
}
