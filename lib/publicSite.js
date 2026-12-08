import { renderHowItWorksBody } from './howItWorks.js';
import { responsiveContents } from './mobileContents.js';
import { publicPages } from '../config/publicPages.js';
import { guidePages, guideHub, guideHubClusters, guideHubStartHere, guideHubToc } from '../config/guidePages.js';
import { editorialPages, toolPages } from '../config/editorialPages.js';
import { SITE_URL, PUBLIC_LINKS, SUPPORT_EMAIL, SUPPORT_PHONE } from '../config/site.js';
import { CORRECTION_LOG, CORRECTIONS_PAGE } from '../config/corrections.js';
import { trackingScriptTags, metaPixelNoscript } from './seoJsonLd.js';
import { videoGuide, renderVideoGuideBody, videoGuideHead, videoGuideJsonLd } from './videoGuide.js';
import { buildGuideArticleJsonLd, buildGuideBreadcrumbJsonLd, buildPageArticleJsonLd, buildPageBreadcrumbJsonLd, faqsForGuide, formatUpdated, guideUpdated, updatedIso, GUIDE_AUTHOR } from './guideSchema.js';

const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const escapeJson = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

export function buildGuideFaqJsonLd(faqs, pageUrl) {
  if (!faqs?.length) return '';
  const block = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map(([question, answer]) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: { '@type': 'Answer', text: answer },
    })),
  };
  if (pageUrl) block.url = pageUrl;
  return `<script type="application/ld+json">${escapeJson(block)}</script>`;
}

function renderGuideBlock(block) {
  if (Array.isArray(block)) {
    return `<ul>${block.map((item) => `<li>${escape(item)}</li>`).join('')}</ul>`;
  }
  if (typeof block === 'string') {
    return `<p>${escape(block)}</p>`;
  }
  if (block && typeof block === 'object') {
    if (block.h3) return `<h3>${escape(block.h3)}</h3>`;
    if (block.figure) {
      const { file, alt, caption } = block.figure;
      const base = `/media/features/${escape(file)}`;
      return `<figure class="guide-figure"><a href="${base}.webp" target="_blank" rel="noopener noreferrer" aria-label="Enlarge: ${escape(alt)} (opens in a new tab)"><img src="${base}-800.webp" srcset="${base}-480.webp 480w, ${base}-800.webp 800w, ${base}-preview.webp 1600w" sizes="(max-width:640px) calc(100vw - 44px), (max-width:1060px) calc(100vw - 308px), 752px" width="1600" height="900" loading="lazy" decoding="async" alt="${escape(alt)}"></a><figcaption>${escape(caption)} Tap to enlarge.</figcaption></figure>`;
    }
    if (block.table?.headers && block.table?.rows) {
      const head = block.table.headers.map((h) => `<th scope="col">${escape(h)}</th>`).join('');
      const body = block.table.rows.map((row) =>
        `<tr>${row.map((cell) => `<td>${escape(cell)}</td>`).join('')}</tr>`).join('');
      return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
    }
    if (Array.isArray(block.links)) {
      return `<ul class="source-list">${block.links.map((l) => {
        const rel = l.external ? ' target="_blank" rel="noopener noreferrer"' : '';
        const note = l.note ? ` — ${escape(l.note)}` : '';
        return `<li><a href="${escape(l.href)}"${rel}>${escape(l.label)}</a>${note}</li>`;
      }).join('')}</ul>`;
    }
  }
  return '';
}

function guideCardHtml(href, title, blurb, featured = false) {
  return `<a href="${escape(href)}" class="${featured ? 'featured' : ''}"><strong>${escape(title)}</strong><span>${escape(blurb)}</span></a>`;
}

const css = `:root{color-scheme:light dark;--bg:#f8fafc;--card:#fff;--text:#0f172a;--muted:#526174;--line:#dfe6ed;--green:#008968;--blue:#007f9c}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.75 system-ui,sans-serif}a{color:var(--blue);text-underline-offset:4px}a:focus-visible,summary:focus-visible{outline:3px solid var(--green);outline-offset:4px}header{background:var(--card);border-bottom:1px solid var(--line);padding:calc(12px + env(safe-area-inset-top)) 20px 12px}header>div{max-width:1060px;margin:auto;display:flex;align-items:center;justify-content:space-between;gap:12px}.brand{display:flex;gap:10px;align-items:center;text-decoration:none;font-size:23px;line-height:1.15;white-space:nowrap}.brand img{width:36px;height:41px}.brand b{color:var(--green)}.brand span{color:var(--blue)}.brand small{display:block;font-size:8px;font-weight:700;letter-spacing:1.3px;margin-top:6px}.brand small i{font-style:normal;color:var(--green)}.dark-logo{display:none}.button{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:10px 18px;background:#009879;color:white;border-radius:12px;text-decoration:none;font-weight:700;line-height:1.5}.secondary{background:var(--card);border:1px solid var(--line);color:var(--text)}nav{display:flex;gap:8px 22px;flex-wrap:wrap}nav a{display:inline-block;padding:9px 0}main{max-width:1060px;margin:auto;padding:46px 22px 72px}.eyebrow{color:var(--green);font-size:12px;font-weight:800;letter-spacing:2px;text-transform:uppercase}h1{font-size:clamp(32px,5vw,52px);line-height:1.15;letter-spacing:-1.4px;margin:14px 0 22px}h2{font-size:21px;line-height:1.35;margin:0 0 12px}h3{font-size:17px;line-height:1.4;margin:20px 0 10px;color:var(--text)}p{margin:0 0 16px}.intro{max-width:720px;color:var(--muted);font-size:19px;line-height:1.65}.layout{display:grid;grid-template-columns:220px minmax(0,1fr);gap:44px;margin-top:44px}.contents{align-self:start;padding:18px;border:1px solid var(--line);border-radius:16px;background:var(--card);font-size:14px}.contents strong{display:block;margin-bottom:10px}.contents a{display:block;padding:6px 0}.sections section{padding:0 0 24px;margin-bottom:28px;border-bottom:1px solid var(--line);scroll-margin-top:20px;overflow-wrap:anywhere}.sections p{color:var(--muted)}.sections ul{margin:0 0 16px;padding-left:1.25rem;color:var(--muted)}.sections li{margin:0 0 8px}.table-wrap{overflow-x:auto;margin:0 0 16px;border:1px solid var(--line);border-radius:12px;background:var(--card)}.sections table{width:100%;border-collapse:collapse;font-size:13px;line-height:1.45}.sections th,.sections td{padding:10px 12px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;color:var(--muted)}.sections th{color:var(--text);font-size:11px;text-transform:uppercase;letter-spacing:.04em;background:var(--bg)}.sections tr:last-child td{border-bottom:0}.source-list a{font-weight:600}.actions{display:flex;flex-wrap:wrap;gap:12px;margin:26px 0}.contact-details{overflow-wrap:anywhere;color:var(--muted)}.guide-toc{display:flex;flex-wrap:wrap;gap:8px 14px;margin:8px 0 0;padding:14px 16px;border:1px solid var(--line);border-radius:14px;background:var(--card)}.guide-toc a{font-size:14px;font-weight:600;text-decoration:none}.guide-toc a:hover{text-decoration:underline}.guide-cluster{margin-top:40px}.guide-cluster>p{color:var(--muted);max-width:720px;margin:0 0 16px}.guide-list{display:grid;gap:14px;margin-top:16px}.guide-list a{display:block;padding:18px 20px;border:1px solid var(--line);border-radius:16px;background:var(--card);text-decoration:none;color:inherit}.guide-list a.featured{border-color:var(--green);box-shadow:0 0 0 1px color-mix(in srgb,var(--green) 35%,transparent)}.guide-list a strong{display:block;color:var(--text);margin-bottom:6px}.guide-list a span{color:var(--muted);font-size:15px}.byline{color:var(--muted);font-size:14px;margin:0 0 18px}.calc{display:grid;gap:12px;max-width:440px;margin:0 0 18px}.calc label{display:grid;gap:4px;font-size:14px;color:var(--text);font-weight:600}.calc input,.calc select{min-height:44px;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--text);font:inherit}.calc button{min-height:44px;border:0;border-radius:12px;background:#009879;color:#fff;font-weight:700;cursor:pointer}footer{background:var(--card);border-top:1px solid var(--line);padding:30px 22px calc(30px + env(safe-area-inset-bottom))}footer>div{max-width:1060px;margin:auto}footer p{font-size:13px;color:var(--muted);margin-top:18px}.skip{position:absolute;left:12px;top:-100px}.skip:focus{top:12px;background:var(--card);padding:12px;z-index:5}@media(max-width:640px){.layout{grid-template-columns:1fr;gap:28px}.contents{display:none}main{padding-top:32px}header{padding-left:14px;padding-right:14px}.brand{font-size:20px}.brand img{width:30px;height:36px}header .button{font-size:14px;padding:10px 14px}}@media(prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#0b1220;--card:#111c2d;--text:#eef5ff;--muted:#a9bbce;--line:#293a50;--green:#34d399;--blue:#31c5e0}:root:not([data-theme="light"]) .light-logo{display:none}:root:not([data-theme="light"]) .dark-logo{display:block}}:root[data-theme="dark"]{--bg:#0b1220;--card:#111c2d;--text:#eef5ff;--muted:#a9bbce;--line:#293a50;--green:#34d399;--blue:#31c5e0}:root[data-theme="dark"] .light-logo{display:none}:root[data-theme="dark"] .dark-logo{display:block}`;

function shell({ title, description, canonicalPath, currentHref, eyebrow, h1, intro, body, head = '', socialImage = '/preview/dashboard.png', appLink = false, ogType = 'website', seoTitle = '', breadcrumbs = [] }) {
  head += '<style>.guide-figure{margin:24px 0}.guide-figure img{display:block;width:100%;height:auto;border:1px solid var(--line);border-radius:12px}.guide-figure figcaption{margin-top:10px;font-size:14px;color:var(--muted);line-height:1.6}</style>';
  body = body.replace(/<aside class="contents">[\s\S]*?<\/aside>/g, responsiveContents);
  // Every public page gets a breadcrumb trail; guide and market pages already add their own.
  if (canonicalPath !== '/' && !breadcrumbs.length && !head.includes('BreadcrumbList')) {
    // Short navigation labels read better as crumbs than marketing headlines.
    const navLabel = PUBLIC_LINKS.find(([, href]) => href === canonicalPath)?.[0];
    head += buildPageBreadcrumbJsonLd({ h1: navLabel || h1, title }, canonicalPath);
  }
  head += '<link rel="stylesheet" href="/mobile-reading.css">';
  const breadcrumbNav = breadcrumbs.length ? `<nav class="page-breadcrumbs" aria-label="Breadcrumb"><ol>${breadcrumbs.map((crumb, index) => `<li>${index ? '<span aria-hidden="true">›</span>' : ''}${index === breadcrumbs.length - 1 ? `<span aria-current="page">${escape(crumb.name)}</span>` : `<a href="${escape(crumb.path)}">${escape(crumb.name)}</a>`}</li>`).join('')}</ol></nav>` : '';
  if (breadcrumbs.length) {
    // Ship navigation and its small styles together, even with an older cached guide stylesheet.
    head += `<style>.page-breadcrumbs{margin:0 0 20px;color:var(--muted);font-size:14px;line-height:1.5}.page-breadcrumbs ol{display:flex;flex-wrap:wrap;gap:0 10px;list-style:none;margin:0;padding:0}.page-breadcrumbs li{display:flex;align-items:center;gap:10px;min-height:44px}.page-breadcrumbs a{display:inline-flex;align-items:center;min-height:44px}.page-breadcrumbs a:focus-visible{outline:2px solid var(--green);outline-offset:4px;border-radius:3px}.page-breadcrumbs [aria-current="page"]{color:var(--text);font-weight:600}</style><script type="application/ld+json">${escapeJson({
      '@context': 'https://schema.org', '@type': 'BreadcrumbList',
      itemListElement: breadcrumbs.map((crumb, index) => ({
        '@type': 'ListItem', position: index + 1,
        name: crumb.name, item: `${SITE_URL}${crumb.path}`,
      })),
    })}</script>`;
  }
  const pageTitle = seoTitle || (title.includes('PSX Tracker') ? title : `${title} | PSX Tracker`);
  const links = PUBLIC_LINKS.map(([label, href]) =>
    `<a href="${href}"${href === currentHref ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${escape(pageTitle)}</title><meta name="description" content="${escape(description)}"><meta name="robots" content="index, follow"><link rel="canonical" href="${SITE_URL}${canonicalPath}"><meta property="og:type" content="${ogType}"><meta property="og:title" content="${escape(pageTitle)}"><meta property="og:description" content="${escape(description)}"><meta property="og:url" content="${SITE_URL}${canonicalPath}"><meta property="og:image" content="${SITE_URL}${socialImage}"><meta name="twitter:card" content="summary_large_image"><link rel="icon" href="/favicon-premium.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-premium.png">${trackingScriptTags()}<script src="/performance-v1.js" defer></script><script src="/site-theme.js"></script><style>${css}</style>${head}</head><body>${metaPixelNoscript()}<a class="skip" href="#main">Skip to content</a><header><div><a class="brand" href="/" aria-label="PSX Tracker home"><img class="light-logo" src="/brand/premium-badge.svg" alt="" width="36" height="41"><img class="dark-logo" src="/brand/premium-badge-dark.svg" alt="" width="36" height="41"><span><b>PSX</b> Tracker<small>KNOW MORE. <i>EARN MORE.</i></small></span></a><a class="button" href="${appLink ? '/holdings' : '/login'}">${appLink ? 'Open app' : 'Log in'}</a></div></header><main id="main">${breadcrumbNav}<p class="eyebrow">${escape(eyebrow)}</p><h1>${escape(h1)}</h1><p class="intro">${escape(intro)}</p>${body}</main><footer><div><nav aria-label="Footer">${links}<a href="/">Features & pricing</a><a href="/suggestions">Suggestions</a></nav><p>Independent portfolio and research tools. Market data and calculations may contain errors. Not investment advice.</p><p>© ${new Date().getFullYear()} PSX Tracker</p></div></footer></body></html>`;
}

function labeled(label, text) {
  const escaped = escape(text);
  const head = escape(label);
  if (!escaped.startsWith(head)) return `<p>${escaped}</p>`;
  return `<p><strong class="policy-label">${head}</strong>${escaped.slice(head.length)}</p>`;
}

function linkLabel(href) {
  let host = '';
  try { host = new URL(href).hostname.replace(/^www\./, ''); } catch { return href; }
  if (host.endsWith('facebook.com')) return 'Facebook';
  if (host.endsWith('youtube.com') || host === 'youtu.be') return 'YouTube';
  if (host.endsWith('tiktok.com')) return 'TikTok';
  return host;
}

function linkify(value) {
  return String(value).split(/(https?:\/\/[^\s]+)/g).map((part, index) => {
    if (index % 2 === 0) return escape(part);
    let url = part;
    let trail = '';
    while (/[),.;]$/.test(url)) {
      trail = url.slice(-1) + trail;
      url = url.slice(0, -1);
    }
    return `<a href="${escape(url)}">${escape(url)}</a>${escape(trail)}`;
  }).join('');
}

export function renderCorrectionTable(entries) {
  const headers = ['Date', 'Post', 'What was wrong', 'What was fixed', 'Link'];
  const head = headers.map((label) => `<th scope="col">${label}</th>`).join('');
  const body = entries.map((entry) => {
    const links = (entry.links || []).map((href) => `<li><a href="${escape(href)}" title="${escape(href)}">${escape(linkLabel(href))}</a></li>`).join('');
    const linkList = links ? `<ul class="correction-links">${links}</ul>` : '';
    const cells = [
      ['Date', escape(entry.date)],
      ['Post', linkify(entry.post)],
      ['What was wrong', linkify(entry.wrong)],
      ['What was fixed', linkify(entry.fixed)],
      ['Link', linkList],
    ];
    return `<tr>${cells.map(([label, html]) => `<td data-label="${escape(label)}">${html}</td>`).join('')}</tr>`;
  }).join('');
  return `<div class="table-wrap"><table class="correction-log"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

const correctionsHead = `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Nastaliq+Urdu:wght@400;700&amp;display=swap"><style>
@font-face{font-family:Inter;font-style:normal;font-weight:300 800;font-display:swap;src:url(/fonts/inter-latin-v1.woff2) format("woff2")}
@font-face{font-family:"Plus Jakarta Sans";font-style:normal;font-weight:400 800;font-display:swap;src:url(/fonts/plus-jakarta-latin-v1.woff2) format("woff2")}
body{background:#FFFCF3;font-family:Inter,system-ui,sans-serif}
h1,h2{font-family:"Plus Jakarta Sans",Inter,sans-serif}
:root{--bg:#FFFCF3;--green:#059669}
.button{background:#059669}
.eyebrow,.brand b,.brand small i{color:#059669}
.policy-label{color:#059669}
blockquote{margin:0 0 16px;padding:12px 16px;border-left:4px solid #C4A03D;background:#fff;color:var(--text)}
.disclaimer{margin:28px 0;padding:18px 20px;border:1px solid #C4A03D;border-radius:16px;background:#fff}
.disclaimer p,.sections blockquote p{color:var(--text)}
.disclaimer p:last-child{margin-bottom:0}
.urdu{font-family:"Noto Nastaliq Urdu","Noto Naskh Arabic",serif;font-size:1.2rem;line-height:2.15}
.correction-log{width:100%;min-width:880px;table-layout:fixed}
.correction-log td:first-child,.correction-log th:first-child{white-space:nowrap;width:7.5rem}
.correction-log td:nth-child(5),.correction-log th:nth-child(5){width:9rem}
.correction-links{margin:0;padding-left:1.1rem}
.correction-links a{white-space:nowrap}
.correction-log td:nth-child(2) a,.correction-log td:nth-child(3) a,.correction-log td:nth-child(4) a{overflow-wrap:anywhere}
@media(max-width:720px){
.correction-log thead{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.correction-log{min-width:0}
.correction-log,.correction-log tbody,.correction-log tr,.correction-log td{display:block;width:100%}
.correction-log tr{padding:8px 0;border-bottom:1px solid var(--line)}
.correction-log td{border:0}
.correction-log td::before{content:attr(data-label);display:block;margin-bottom:2px;color:#059669;font-size:11px;font-weight:800;letter-spacing:.04em;text-transform:uppercase}
}
@media(prefers-color-scheme:dark){:root:not([data-theme="light"]) body{background:#0b1220}:root:not([data-theme="light"]) .disclaimer,:root:not([data-theme="light"]) blockquote{background:#111c2d;color:var(--text)}}
:root[data-theme="dark"] body{background:#0b1220}
:root[data-theme="dark"] .disclaimer,:root[data-theme="dark"] blockquote{background:#111c2d}
</style>`;

export function renderCorrectionsPage() {
  const page = CORRECTIONS_PAGE;
  const body = `<p>${escape(page.intro)}</p><p>${escape(page.dateNote)}</p><div class="sections"><section id="how-we-correct"><h2>How we correct a post</h2>${labeled('Small error', page.small)}<blockquote><p>${escape(page.smallLine)}</p></blockquote>${labeled('Material error', page.material)}${labeled('Wrong news', page.wrongNews)}<p>${escape(page.sourceNote)}</p><p>If you spot an error, please tell us on the <a href="https://www.facebook.com/psxtracker" target="_blank" rel="noopener noreferrer">PSX Tracker Facebook page</a> or write to us via the <a href="/contact">site contact page</a>.</p></section><aside class="disclaimer"><p>${escape(page.disclaimer)}</p><p>${escape(page.about)}</p><p class="urdu" lang="ur" dir="rtl">${escape(page.urdu)}</p></aside><section id="log"><h2>Log</h2>${renderCorrectionTable(CORRECTION_LOG)}</section></div>`;
  return shell({
    title: page.title,
    description: page.description,
    canonicalPath: '/corrections',
    currentHref: '/corrections',
    eyebrow: page.eyebrow,
    h1: page.title,
    intro: page.lead,
    body,
    head: correctionsHead,
  });
}

export function renderPublicPage(slug) {
  const page = publicPages[slug];
  if (!page) throw new Error('Unknown public page');
  const body = `${page.actions ? `<div class="actions">${page.actions.map(([label, href]) => `<a class="button" href="${escape(href)}"${href.startsWith('https:') ? ' target="_blank" rel="noopener noreferrer"' : ''}>${escape(label)}</a>`).join('')}<a class="button secondary" href="/suggestions">Share a suggestion</a></div><p class="contact-details">${SUPPORT_EMAIL}<br>${SUPPORT_PHONE}</p>` : ''}<div class="layout"><aside class="contents"><strong>On this page</strong>${page.sections.map(([h], i) => `<a href="#section-${i + 1}">${escape(h)}</a>`).join('')}</aside><div class="sections">${page.sections.map(([h, p], i) => `<section id="section-${i + 1}"><h2>${escape(h)}</h2><p>${escape(p)}</p></section>`).join('')}<a href="/contact">Need help? Contact support →</a></div></div>`;
  return shell({
    title: page.title,
    description: page.description,
    canonicalPath: `/${slug}`,
    currentHref: `/${slug}`,
    eyebrow: page.eyebrow,
    h1: page.title,
    intro: page.intro,
    body,
  });
}

export function renderGuideHub() {
  const toc = `<nav class="guide-toc" aria-label="On this page">${guideHubToc.map((t) =>
    `<a href="#${escape(t.id)}">${escape(t.label)}</a>`).join('')}</nav>`;
  const startCards = guideHubStartHere.map((c) => guideCardHtml(c.href, c.title, c.blurb, !!c.featured)).join('');
  const clusters = guideHubClusters.map((cluster) => {
    const featured = [];
    const rest = [];
    for (const card of cluster.cards) {
      const page = guidePages[card.slug];
      if (!page) throw new Error(`Unknown hub guide slug: ${card.slug}`);
      const html = guideCardHtml(`/guides/${card.slug}`, page.title, card.blurb || page.blurb, !!card.featured);
      (card.featured ? featured : rest).push(html);
    }
    const list = [...featured, ...rest].join('');
    return `<section class="guide-cluster" id="${escape(cluster.id)}"><h2>${escape(cluster.heading)}</h2>${cluster.intro ? `<p>${escape(cluster.intro)}</p>` : ''}<div class="guide-list">${list}</div></section>`;
  }).join('');
  const body = `<div class="actions"><a class="button" href="/login">Start free</a><a class="button secondary" href="/about">About PSX Tracker</a></div>${toc}<section class="guide-cluster" id="start-here"><h2>Start here</h2><p>Begin with the video walkthrough. Use the feature guide when you need a screenshot-level reference for a specific screen.</p><div class="guide-list">${startCards}</div></section>${clusters}`;
  return shell({
    title: guideHub.pageTitle || guideHub.title,
    description: guideHub.description,
    canonicalPath: '/guides',
    currentHref: '/guides',
    eyebrow: guideHub.eyebrow,
    h1: guideHub.title,
    intro: guideHub.intro,
    body,
  });
}

export function renderGuidePage(slug) {
  const page = guidePages[slug];
  if (!page) throw new Error('Unknown guide page');
  const related = (page.related || [])
    .filter((id) => guidePages[id])
    .map((id) => `<a href="/guides/${id}">${escape(guidePages[id].title)}</a>`)
    .join(' · ');
  const howToUseLink = `<a href="/how-it-works">How PSX Tracker works: video and feature guide</a>`;
  const sectionHtml = page.sections.map((section, i) => {
    const [h, ...blocks] = section;
    const body = blocks.map((block) => renderGuideBlock(block)).join('');
    return `<section id="section-${i + 1}"><h2>${escape(h)}</h2>${body}</section>`;
  }).join('');
  const faqs = faqsForGuide(slug, page.faqs);
  const faqHtml = faqs.length
    ? `<section id="faq"><h2>Common questions</h2>${faqs.map(([q, a]) => `<h3>${escape(q)}</h3><p>${escape(a)}</p>`).join('')}</section>`
    : '';
  const byline = `<p class="byline">By ${escape(GUIDE_AUTHOR)} · Updated ${escape(formatUpdated(guideUpdated(slug)))} · <a href="/about#section-5">How our guides are prepared</a></p>`;
  const body = `${byline}<div class="actions"><a class="button" href="/login">Start free</a><a class="button secondary" href="/guides">All guides</a></div><div class="layout"><aside class="contents"><strong>On this page</strong>${page.sections.map(([h], i) => `<a href="#section-${i + 1}">${escape(h)}</a>`).join('')}</aside><div class="sections">${sectionHtml}${faqHtml}${related ? `<section><h2>Related guides</h2><p>${related}${related ? ' · ' : ''}${howToUseLink}</p></section>` : ''}<a href="/contact">Need help? Contact support →</a></div></div>`;
  const head = `${buildGuideArticleJsonLd(page, slug)}${buildGuideBreadcrumbJsonLd(page, slug)}${buildGuideFaqJsonLd(faqs, `${SITE_URL}/guides/${slug}`)}`;
  return shell({
    title: page.title,
    description: page.description,
    seoTitle: page.seoTitle || '',
    ogType: 'article',
    canonicalPath: `/guides/${slug}`,
    socialImage: page.image || '/preview/dashboard.png',
    currentHref: '/guides',
    eyebrow: 'PSX Tracker guide',
    h1: page.title,
    intro: page.intro,
    body,
    head,
  });
}

function toolForm(id) {
  const input = (name, label, required = true) =>
    `<label>${escape(label)}<input name="${name}" type="number" inputmode="decimal" step="any"${required ? ' required' : ''}></label>`;
  const fields = {
    'capital-gains': [
      input('quantity', 'Quantity'),
      input('buyPrice', 'Buy price'),
      input('sellPrice', 'Sell price'),
      input('buyFees', 'Buy fees (Rs)', false),
      input('sellFees', 'Sell fees (Rs)', false),
      `<label>Buy date<input name="acquired" type="date" required></label>`,
      `<label>Sell date<input name="sold" type="date" required></label>`,
      `<label>Your status<select name="onAtl"><option value="yes">On the Active Taxpayers List (filer)</option><option value="no">Not on the Active Taxpayers List (non-filer)</option></select></label>`,
    ],
    'fifo-vs-average': [
      input('q1', 'First lot quantity'),
      input('p1', 'First lot price'),
      input('q2', 'Second lot quantity'),
      input('p2', 'Second lot price'),
      input('sellQty', 'Shares sold'),
      input('sellPrice', 'Sale price'),
    ],
    'dividend-yield': [
      input('dividend', 'Annual cash dividend per share'),
      input('price', 'Price per share'),
    ],
    'trade-costs': [
      input('value', 'Trade value (Rs)'),
      input('commissionPct', 'Commission %'),
      input('salesTaxPct', 'Tax on commission %'),
      input('cdc', 'CDC amount (Rs)'),
    ],
    sip: [
      input('monthly', 'Monthly amount (Rs)'),
      input('annualReturnPct', 'Assumed annual return %'),
      input('years', 'Years'),
      input('initial', 'Amount you already have (Rs)', false),
    ],
    zakat: [
      input('cash', 'Cash and bank balances (Rs)', false),
      input('goldGrams', 'Gold you hold (grams)', false),
      input('goldPrice', 'Gold price per gram (Rs)', false),
      input('silverGrams', 'Silver you hold (grams)', false),
      input('silverPrice', 'Silver price per gram (Rs)', false),
      input('investments', 'Shares and funds you are treating as zakatable (Rs)', false),
      input('debts', 'Debts you are deducting (Rs)', false),
      `<label>Nisab measure<select name="nisabMetal"><option value="silver">Silver nisab (612.36 grams)</option><option value="gold">Gold nisab (87.48 grams)</option></select></label>`,
    ],
  };
  const inputs = (fields[id] || []).join('');
  return `<form id="${id}" class="calc">${inputs}<button type="submit">Calculate</button></form><p id="${id}-out" role="status"></p>`;
}

export function renderEditorialPage(pathname) {
  const page = editorialPages[pathname] || toolPages[pathname];
  if (!page) throw new Error(`Unknown public resource: ${pathname}`);
  const sectionHtml = page.sections.map((section, i) => {
    const [h, ...blocks] = section;
    const body = blocks.map((block) => renderGuideBlock(block)).join('');
    return `<section id="section-${i + 1}"><h2>${escape(h)}</h2>${body}</section>`;
  }).join('');
  const faqs = page.faqs || [];
  const faqHtml = faqs.length
    ? `<section id="faq"><h2>Common questions</h2>${faqs.map(([q, a]) => `<h3>${escape(q)}</h3><p>${escape(a)}</p>`).join('')}</section>`
    : '';
  const parent = pathname.startsWith('/tools') ? '/tools' : '/markets';
  const parentLabel = pathname.startsWith('/tools') ? 'All tools' : 'All markets';
  const byline = `<p class="byline">By ${escape(GUIDE_AUTHOR)} · Updated ${escape(formatUpdated(updatedIso(pathname)))} · <a href="/about#section-5">How our guides are prepared</a></p>`;
  const scope = page.form === 'capital-gains' ? '<p class="byline"><strong>Schedule: Finance Act 2025.</strong> Later amendments have not been verified here. Treat the tax output as an illustration; confirm the applicable rules with NCCPL.</p>' : '';
  const form = page.form ? scope + toolForm(page.form) : '';
  const body = `${byline}<div class="actions"><a class="button" href="/login">Start free</a><a class="button secondary" href="${parent}">${parentLabel}</a></div><div class="layout"><aside class="contents"><strong>On this page</strong>${page.sections.map(([h], i) => `<a href="#section-${i + 1}">${escape(h)}</a>`).join('')}</aside><div class="sections">${form}${sectionHtml}${faqHtml}<a href="/guides">Read the guides →</a></div></div>`;
  const head = `${buildPageArticleJsonLd(page, pathname)}${buildPageBreadcrumbJsonLd(page, pathname)}${buildGuideFaqJsonLd(faqs, `${SITE_URL}${pathname}`)}${page.form ? '<script type="module" src="/calculators.js"></script>' : ''}`;
  return shell({
    title: page.h1,
    seoTitle: page.seoTitle || '',
    description: page.description,
    ogType: 'article',
    canonicalPath: pathname,
    currentHref: parent,
    eyebrow: page.eyebrow,
    h1: page.h1,
    intro: page.intro,
    body,
    head,
  });
}

export function renderHowItWorks() {
  const breadcrumbs = [
    { name: 'Home', path: '/' },
    { name: 'Guides', path: '/guides' },
    { name: 'How it works', path: '/how-it-works' },
  ];
  return shell({
    title: 'How it works: video and feature guide',
    description: 'Learn to use PSX Tracker with a video and illustrated guide to portfolios, broker setup, AI imports, Drive backup, charts, reports and research tools.',
    canonicalPath: '/how-it-works', currentHref: '/how-it-works',
    eyebrow: 'Explore PSX Tracker', h1: 'How it works',
    intro: 'Watch the walkthrough, then explore the written feature guide at your own pace.',
    breadcrumbs,
    body: renderHowItWorksBody(),
    head: `<link rel="preload" as="image" href="${videoGuide.poster}" fetchpriority="high"><link rel="stylesheet" href="/feature-guide.css">${videoGuideJsonLd({ pagePath: '/how-it-works', anchor: 'guide-video', includeChapters: false })}`,
    socialImage: videoGuide.poster, appLink: true,
  });
}

export function renderVideoGuide() {
  return shell({
    title: videoGuide.title,
    description: videoGuide.description,
    canonicalPath: '/how-to-use',
    currentHref: '/how-to-use',
    eyebrow: 'Your first portfolio',
    h1: 'A little guidance. A clearer portfolio.',
    intro: 'Follow the clicks from creating a portfolio to reviewing your first trade. Watch from the start, or jump to the step you need.',
    body: renderVideoGuideBody(),
    appLink: true,
    head: videoGuideHead(),
    socialImage: videoGuide.poster,
  });
}

export function resolvePublicHtml(pathname) {
  const path = String(pathname || '').split('?')[0].replace(/^\/|\/$/g, '');
  if (!path) return null;
  if (path === 'corrections') return renderCorrectionsPage();
  if (path === 'how-it-works') return renderHowItWorks();
  if (path === 'how-to-use') return renderVideoGuide();
  if (path === 'guides') return renderGuideHub();
  if (editorialPages[`/${path}`] || toolPages[`/${path}`]) return renderEditorialPage(`/${path}`);
  if (path.startsWith('guides/')) {
    const slug = path.slice('guides/'.length);
    if (Object.hasOwn(guidePages, slug)) return renderGuidePage(slug);
    return null;
  }
  if (Object.hasOwn(publicPages, path)) return renderPublicPage(path);
  return null;
}
