import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolvePublicHtml, renderCorrectionTable } from './publicSite.js';
import { CORRECTION_LOG } from '../config/corrections.js';
import { PUBLIC_LINKS } from '../config/site.js';
import { buildSitemapXml } from './sitemap.js';
import { PUBLIC_PAGE } from '../src/utils/swRecovery.js';

function visible(html: string) {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ');
}

const CHBL_WRONG = 'The Q1 FY27 results post and the upper-circuit reel described Chenab Limited\'s swing to a profit and the Rs9.84 close, but they did not say that PSX had already placed CHBL in the Non-Compliant (Defaulter) Segment from 22 October 2026, with a Risk Warning Alert, after unpaid listing and SECP supervisory fees. That is a material risk fact.';
const CHBL_FIXED = 'A defaulter warning was added to the captions (English and Urdu), stating the Non-Compliant Segment placement, the Risk Warning Alert, the reason, and that the shares are not allowed in margin financing or securities lending. Going forward, every post is run through an automatic defaulter / non-compliant check before it is published.';
const FACEBOOK = 'https://www.facebook.com/photo/?fbid=122131512399481440';
const YOUTUBE = 'https://www.youtube.com/shorts/8-ermN1EH2I';
const TIKTOK = 'https://www.tiktok.com/@psxtracker/video/7712900846576536850';

it('renders one corrections-log row per entry, with its links in their own column', () => {
  const html = renderCorrectionTable([
    { date: '2026-01-02', post: 'Alpha post', wrong: 'Alpha wrong', fixed: 'Alpha fixed', links: ['https://example.com/a'] },
    { date: '2026-01-03', post: 'Beta post https://example.com/b', wrong: 'Beta wrong', fixed: 'Beta fixed', links: ['https://example.com/b'] },
  ]);
  expect(html).toContain('<th scope="col">Date</th>');
  expect(html).toContain('<th scope="col">Post</th>');
  expect(html).toContain('<th scope="col">What was wrong</th>');
  expect(html).toContain('<th scope="col">What was fixed</th>');
  expect(html).toContain('<th scope="col">Link</th>');
  expect(html).toContain('>2026-01-02<');
  expect(html).toContain('Alpha wrong');
  expect(html).toContain('href="https://example.com/a"');
  expect(html).toContain('href="https://example.com/b"');
  expect(html.match(/<tbody>[\s\S]*<\/tbody>/)?.[0].match(/<tr/g)).toHaveLength(2);
});

it('publishes the indexable corrections page from the public log, without extra entries', () => {
  expect(CORRECTION_LOG.map((entry) => entry.date)).toEqual(['2026-11-27']);
  const page = resolvePublicHtml('/corrections') || '';
  const text = visible(page);
  expect(page).toContain('<title>Corrections | PSX Tracker</title>');
  expect(page).toContain('<meta name="description" content="');
  expect(page).toContain('<meta name="robots" content="index, follow">');
  expect(page).toContain('<link rel="canonical" href="https://www.psx-tracker.com/corrections">');
  expect(text).toContain('We aim to fix every error within 2 hours of finding it.');
  expect(text).toContain('✏️ Corrected [date]: X was Y.');
  expect(text).toContain('TikTok captions cannot be edited');
  expect(text).toContain('PSX Tracker is not a broker and not an SECP-registered research analyst. Nothing here is a buy, sell or hold recommendation.');
  expect(page).toContain('lang="ur"');
  expect(page).toContain('dir="rtl"');
  expect(text).toContain('پی ایس ایکس ٹریکر صرف مارکیٹ کا ڈیٹا، کمپنیوں کے نتائج اور تعلیمی معلومات دیتا ہے۔');
  expect(text).toContain(CHBL_WRONG);
  expect(text).toContain(CHBL_FIXED);
  expect(page).toContain(`href="${FACEBOOK}"`);
  expect(page).toContain(`href="${YOUTUBE}"`);
  expect(page).toContain(`href="${TIKTOK}"`);
  expect(text).toContain('The Facebook reel URL was not kept in the posting log.');
  expect(page).not.toContain('orig_post.txt');
  expect(page).not.toContain('psx-reels');
  const rows = page.match(/<tbody>[\s\S]*?<\/tbody>/)?.[0].match(/<tr/g) || [];
  expect(rows).toHaveLength(1);
  expect(page).toContain('href="/corrections" aria-current="page"');
});

it('lists Corrections with the other legal pages and keeps the route crawlable', () => {
  expect(PUBLIC_LINKS).toContainEqual(['Corrections', '/corrections']);
  expect(readFileSync('index.html', 'utf8')).toContain('href="/corrections">Corrections');
  expect(readFileSync('src/index.html', 'utf8')).toBe(readFileSync('index.html', 'utf8'));
  expect(buildSitemapXml()).toContain('<loc>https://www.psx-tracker.com/corrections</loc>');
  expect(PUBLIC_PAGE.test('/corrections')).toBe(true);
  expect(PUBLIC_PAGE.test('/corrections.html')).toBe(true);
  expect(PUBLIC_PAGE.test('/holdings')).toBe(false);
});
