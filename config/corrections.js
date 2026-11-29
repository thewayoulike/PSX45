/**
 * Public corrections log for https://www.psx-tracker.com/corrections.
 *
 * To add an entry, append one object to CORRECTION_LOG and set
 * PAGE_UPDATED['/corrections'] in config/pageUpdated.js to the day you
 * publish it (Asia/Karachi). Copy the wording from the correction note.
 * Do not invent dates, figures, posts, or links.
 *
 * date: original post date in Asia/Karachi, YYYY-MM-DD.
 * post: what was published. Keep every URL in the sentence.
 * wrong: what was wrong.
 * fixed: what was fixed.
 * links: only URLs already written in post. Use [] when no URL was kept,
 * and say that in post.
 *
 * {
 *   date: 'YYYY-MM-DD',
 *   post: 'Facebook photo https://www.facebook.com/... ; YouTube https://www.youtube.com/...',
 *   wrong: 'The post missed a material fact.',
 *   fixed: 'A correction line was added to the caption.',
 *   links: ['https://www.facebook.com/...', 'https://www.youtube.com/...'],
 * }
 */
export const CORRECTION_LOG = [
  {
    date: '2026-11-27',
    post: 'Facebook photo https://www.facebook.com/photo/?fbid=122131512399481440 ; Chenab (CHBL) upper-circuit reel posted the same evening (Facebook around 11:26 PM PKT; YouTube https://www.youtube.com/shorts/8-ermN1EH2I ; TikTok https://www.tiktok.com/@psxtracker/video/7712900846576536850). The Facebook reel URL was not kept in the posting log.',
    wrong: 'The Q1 FY27 results post and the upper-circuit reel described Chenab Limited\'s swing to a profit and the Rs9.84 close, but they did not say that PSX had already placed CHBL in the Non-Compliant (Defaulter) Segment from 22 October 2026, with a Risk Warning Alert, after unpaid listing and SECP supervisory fees. That is a material risk fact.',
    fixed: 'A defaulter warning was added to the captions (English and Urdu), stating the Non-Compliant Segment placement, the Risk Warning Alert, the reason, and that the shares are not allowed in margin financing or securities lending. Going forward, every post is run through an automatic defaulter / non-compliant check before it is published.',
    links: [
      'https://www.facebook.com/photo/?fbid=122131512399481440',
      'https://www.youtube.com/shorts/8-ermN1EH2I',
      'https://www.tiktok.com/@psxtracker/video/7712900846576536850',
    ],
  },
];

export const CORRECTIONS_PAGE = {
  title: 'Corrections',
  description: 'How PSX Tracker corrects a published error within 2 hours, and the public log of what was wrong and what was fixed.',
  eyebrow: 'Public record',
  intro: 'We correct mistakes in public. We do not hide them. We aim to fix every error within 2 hours of finding it. Each entry below is a factual error that reached a published post, and how it was fixed. Styling-only changes (for example Facebook turning `8)` into an emoji) are not listed.',
  lead: 'This is the public corrections page for PSX Tracker (psx-tracker.com/corrections).',
  dateNote: 'Date is the date of the original post, in Asia/Karachi (Pakistan Standard Time).',
  small: 'Small error (a typo, or a wrong figure that does not change the point of the post): we edit the caption and add a line at the top:',
  smallLine: '✏️ Corrected [date]: X was Y.',
  material: 'Material error (a wrong figure that changes the point of the post, or a missing risk such as defaulter / non-compliant status): we edit the caption on Facebook and YouTube and put a correction line at the top. TikTok captions cannot be edited, so if the error is serious we delete the video and re-post the corrected version. Facebook and YouTube Reels also cannot be replaced, so we re-post a fixed version when needed.',
  wrongNews: 'Wrong news: we post a short correction in the same place, the same day.',
  sourceNote: 'The on-box log that feeds this page is `/workspace/psx-safety/corrections.md`. Routines append a row with `corrections.py` after a live fix (see the toolkit README). This page should be updated from that log.',
  disclaimer: 'PSX Tracker is not a broker and not an SECP-registered research analyst. Nothing here is a buy, sell or hold recommendation.',
  about: 'PSX Tracker shares market data, company results and education about the Pakistan Stock Exchange. We are not a broker and not an SECP-registered research analyst. Nothing here is a buy, sell or hold recommendation. Figures come from PSX filings and the named sources. Check them yourself before you invest. We never ask for money or sell tips in DMs or WhatsApp groups.',
  urdu: 'پی ایس ایکس ٹریکر صرف مارکیٹ کا ڈیٹا، کمپنیوں کے نتائج اور تعلیمی معلومات دیتا ہے۔ ہم بروکر یا SECP رجسٹرڈ ریسرچ اینالسٹ نہیں ہیں۔ یہاں کوئی خرید یا فروخت کا مشورہ نہیں۔ ہم کبھی DM یا واٹس ایپ گروپ میں پیسے یا ٹپس نہیں مانگتے۔',
};
