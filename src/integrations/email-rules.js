// Deterministic email classification — runs BEFORE any AI. Only messages that
// end up "important" or "review" are ever sent to a model, and only once.
const PROMO = /\b(sale|discount|% off|offer|deal|coupon|promo|limited time|free shipping|black friday|خصم|عرض|تخفيض)\b/i;
const URGENT = /\b(urgent|asap|deadline|due (today|tomorrow)|action required|final notice|interview|exam|عاجل|موعد نهائي|مقابلة)\b/i;
const PHISH = /\b(verify your account|password (expires|reset)|suspended|unusual sign-?in|confirm your (identity|payment)|gift card|wire transfer|crypto wallet)\b/i;
const NOREPLY = /no-?reply|donotreply|notifications?@|mailer-daemon/i;

export function classifyEmail(m, rules) {
  const from = (m.from || '').toLowerCase();
  const text = `${m.subject || ''} ${m.snippet || ''}`;
  const domain = (from.match(/@([^>\s]+)/) || [])[1] || '';
  const labels = m.labels || [];

  if ((rules.blockedSenders || []).some((b) => from.includes(b.toLowerCase()))) return { category: 'spam', confidence: 0.99, rule: 'blocked sender' };
  if ((rules.vipSenders || []).some((v) => from.includes(v.toLowerCase()))) return { category: 'important', confidence: 0.99, rule: 'VIP sender' };
  if (labels.includes('SPAM')) return { category: 'spam', confidence: 0.97, rule: 'provider spam label' };

  // Suspicious: phishing wording, display name / domain mismatch, raw-IP links.
  const display = (m.from || '').split('<')[0].toLowerCase();
  const brandMismatch = /(paypal|apple|microsoft|google|qnb|qiib|ooredoo|vodafone|amazon)/.exec(display);
  if (PHISH.test(text) || /https?:\/\/\d+\.\d+\.\d+\.\d+/.test(m.body || '') || (brandMismatch && !domain.includes(brandMismatch[1])))
    return { category: 'suspicious', confidence: 0.8, rule: 'phishing indicators' };

  if (m.listUnsubscribe || labels.includes('CATEGORY_PROMOTIONS')) return { category: PROMO.test(text) ? 'promo' : 'newsletter', confidence: 0.9, rule: 'bulk mail header' };
  if (labels.includes('CATEGORY_SOCIAL') || labels.includes('CATEGORY_UPDATES')) return { category: 'normal', confidence: 0.8, rule: 'provider category' };
  if (URGENT.test(text)) return { category: 'important', confidence: 0.85, rule: 'urgent keywords' };
  if (/\.edu|lu\.edu\.qa|lusail/i.test(domain)) return { category: 'important', confidence: 0.8, rule: 'university sender' };
  if (NOREPLY.test(from)) return { category: 'normal', confidence: 0.75, rule: 'automated sender' };
  if (labels.includes('IMPORTANT')) return { category: 'important', confidence: 0.75, rule: 'provider important' };
  return { category: 'review', confidence: 0.5, rule: 'no rule matched' };
}

// Deadline detection without AI: dates like "by 12 Dec", "due 2026-12-15", "tomorrow".
export function detectDeadline(text) {
  const t = text || '';
  const iso = t.match(/\b(20\d\d-\d\d-\d\d)\b/);
  if (iso && /due|deadline|by|before|submit|آخر موعد|قبل/i.test(t)) return iso[1];
  if (/\b(due|deadline)\b.{0,20}\btomorrow\b|غدا|بكرة/i.test(t)) return 'tomorrow';
  if (/\b(due|deadline)\b.{0,20}\btoday\b|اليوم/i.test(t)) return 'today';
  return null;
}
