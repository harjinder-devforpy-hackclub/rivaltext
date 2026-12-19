import { clean, clip } from '../prompts';
import { brand } from '../utils/domain';
import { vulnerabilityFor } from './vulnerability';

export const labels = {
  pricing: 'Pricing',
  seo: 'Search',
  ads: 'Meta ads',
  reddit: 'Reddit',
  jobs: 'Hiring',
} as const;
export type Signal = keyof typeof labels;
export const names = Object.keys(labels) as Signal[];
export type Facts = Record<Signal, string>;

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
function key(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '');
}
function compact(value: number): string {
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: value >= 100000 ? 0 : 1 }).format(value);
}
function usd(value: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 }).format(value);
}
function oneLine(value: string, limit = 150): string {
  return clip(clean(value, limit * 2).replace(/\s+/g, ' ').trim(), limit);
}
function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function priceText(symbol: string, value: number, period: string | undefined): string {
  const currency = symbol === 'USD' || symbol === 'US$' ? '$' : symbol;
  const amount = Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0$/, '');
  const suffix = period === 'year' || period === 'yr' ? '/yr' : period === 'month' || period === 'mo' ? '/mo' : '';
  return `${currency}${amount}${suffix}`;
}

export function pricingFact(raw: unknown): string {
  const outer = record(raw);
  const data = record(outer?.data) ?? outer;
  const markdown = text(data?.markdown);
  if (!markdown.trim()) return 'No pricing content returned.';

  const lines = markdown.split(/\r?\n/);
  const plans: { name: string; price: string; promo?: string }[] = [];
  const badHeading = /^(?:step\b|why\b|faq\b|frequently\b|how\b|what\b|where\b|when\b|who\b|example\b|sample\b|testimonial\b|case study\b|payout\b|earn\b|income\b|about\b|contact\b|support\b)|\?\s*$/i;
  const payout = /\b(?:payout|earn|income|reward|commission|per task|balance|example|testimonial)\b/i;
  let heading = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    const headingMatch = line.match(/^(?:[-*]\s+)?#{2,4}\s+(.+)/);
    if (headingMatch) {
      heading = headingMatch[1]!.replace(/[*_`]/g, '').trim();
      continue;
    }
    if (line.startsWith('|')) continue;
    if (!heading || /free|compare|pricing/i.test(heading)) continue;
    if (badHeading.test(heading)) continue;
    const near = lines.slice(i, i + 5).join(' ');
    if (/enterprise/i.test(heading) && /contact|custom|sales|talk to/i.test(`${line} ${near}`)) {
      if (!plans.some(plan => plan.name.toLowerCase() === heading.toLowerCase())) plans.push({ name: heading, price: 'custom' });
      continue;
    }
    if (payout.test(`${heading} ${line}`)) continue;

    const matches = [...line.matchAll(/(USD|US\$|\$|€|£)\s?(\d[\d,]*(?:\.\d+)?)/gi)];
    if (!matches.length) continue;
    const amounts = matches.map((match, index) => {
      const start = (match.index ?? 0) + match[0].length;
      const end = index + 1 < matches.length ? (matches[index + 1]!.index ?? line.length) : line.length;
      const tail = line.slice(start, Math.min(end, start + 30));
      const period = tail.match(/^\s*(?:\/|per\s*)(month|mo|year|yr)/i)?.[1]?.toLowerCase();
      return { symbol: match[1]!, value: Number(match[2]!.replace(/,/g, '')), period };
    });
    const base = amounts[0]!;
    const period = amounts.find(amount => amount.period)?.period;
    if (!period) continue;
    const context = lines.slice(i, i + 25).join(' ');
    const promo = amounts.slice(1).find(amount => amount.value < base.value && amount.period && /first month/i.test(context));
    const name = heading.replace(/\s+/g, ' ').trim();
    if (!plans.some(plan => plan.name.toLowerCase() === name.toLowerCase())) {
      plans.push({
        name,
        price: priceText(base.symbol, base.value, period),
        promo: promo ? priceText(promo.symbol, promo.value, promo.period) : undefined,
      });
    }
  }

  const flat = markdown
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const freeMatch = flat.match(/\bfree\s+(?:plan|tier|forever|account|up to)\b|\b(?:plan|tier)\s+(?:is\s+)?free\b/i);
  const freeIndex = freeMatch?.index ?? -1;
  let free = '';
  if (freeIndex >= 0) {
    const window = flat.slice(Math.max(0, freeIndex - 40), freeIndex + 280);
    const profiles = window.match(/(?:up to|includes?|for)\s+([\d,]+)\s+(active profiles|profiles|contacts|subscribers|users)/i);
    const emails = window.match(/([\d,]+)\s+(emails?|sends?|messages?)\s+(?:per|\/)\s*(month|mo)/i);
    const parts: string[] = [];
    if (profiles) parts.push(`up to ${profiles[1]} ${profiles[2]}`);
    if (emails) parts.push(`${emails[1]} ${emails[2]}/mo`);
    free = parts.length ? `Free ${parts.join(', ')}` : 'Free tier shown';
  }

  const paid = plans.slice(0, 3).map(plan => `${plan.name} ${plan.price}${plan.promo ? ` (${plan.promo} first month)` : ''}`).join('; ');
  if (!free && !paid) {
    const fallback = unique([...flat.matchAll(/(USD|US\$|\$|€|£)\s?(\d[\d,]*(?:\.\d+)?)\s*(?:\/|per\s*)(month|mo|year|yr)/gi)]
      .filter(match => {
        const index = match.index ?? 0;
        const around = flat.slice(Math.max(0, index - 80), index + match[0].length + 80);
        return !payout.test(around) && !/\bstep\s*\d/i.test(around) && !/why choose/i.test(around);
      })
      .map(match => priceText(match[1]!, Number(match[2]!.replace(/,/g, '')), match[3]!.toLowerCase()))).slice(0, 3);
    return fallback.length ? `Prices shown: ${fallback.join(', ')}.` : 'No clear prices found in page snapshot.';
  }
  return oneLine([free, paid].filter(Boolean).join('. ') + '.', 150);
}

export function seoFact(raw: unknown): string {
  const outer = record(raw);
  const data = record(outer?.data) ?? outer;
  const metrics = record(data?.metrics) ?? data;
  const traffic = number(metrics?.org_traffic);
  const keywords = number(metrics?.org_keywords);
  const top3 = number(metrics?.org_keywords_1_3);
  const costCents = number(metrics?.org_cost);
  if (traffic == null && keywords == null && top3 == null && costCents == null) return 'No search metrics returned.';
  const parts: string[] = [];
  if (traffic != null) parts.push(`~${compact(traffic)} organic visits/mo`);
  if (keywords != null) parts.push(`${compact(keywords)} keywords${top3 != null ? ` (${compact(top3)} top 3)` : ''}`);
  if (costCents != null) parts.push(`~${usd(costCents / 100)} traffic value/mo`);
  return oneLine(`Est. ${parts.join('; ')}.`, 150);
}

export function adsFact(raw: unknown, brandName: string): string {
  const outer = record(raw);
  const data = record(outer?.data) ?? outer;
  const results = list(data?.results);
  if (!results.length) return 'No active ads found.';
  const brandKey = key(brandName);
  const matching = results.filter(item => {
    const ad = record(item);
    if (!ad || ad.is_active === false) return false;
    const page = key(text(ad.page_name));
    return page === brandKey || page.includes(brandKey);
  });
  if (!matching.length) return 'No active ads found for this brand.';
  const total = number(data?.searchResultsCount) ?? matching.length;
  const titles = unique(matching.map(item => {
    const ad = record(item);
    const snapshot = record(ad?.snapshot);
    const card = record(list(snapshot?.cards)[0]);
    return clean(text(card?.title) || text(snapshot?.title) || text(record(snapshot?.body)?.text), 80).replace(/[.!?]+$/, '');
  })).slice(0, 2);
  const count = total > matching.length ? `${total} active ads (sample)` : `${total} active ads`;
  return oneLine(`${count}${titles.length ? `; top themes: ${titles.join(', ')}` : ''}.`, 150);
}

export function redditFact(raw: unknown, brandName: string): string {
  const outer = record(raw);
  const data = record(outer?.data) ?? outer;
  const posts = list(data?.posts).length ? list(data?.posts) : list(data?.results);
  if (!posts.length) return 'No recent Reddit posts found.';
  const brandKey = key(brandName);
  const relevant = posts.filter(item => {
    const post = record(item);
    if (!post || post.nsfw === true) return false;
    return [post.title, post.subreddit, post.content_html, post.selftext, post.content]
      .some(value => key(text(value)).includes(brandKey));
  });
  if (!relevant.length) return 'No relevant posts found on Reddit.';
  const complaint = /(price|pricing|cost|expensive|bill|billing|charge|overcharg|refund|alternative|switch|leav|support|slow|cancel|issue|problem|complain|bad|worst|hate|frustrat)/i;
  const complaints = relevant.filter(item => {
    const post = record(item);
    return complaint.test(`${text(post?.title)} ${text(post?.content_html)} ${text(post?.selftext)}`);
  });
  const mentions = relevant.length === 1 ? 'post mentions' : 'posts mention';
  const top = record((complaints[0] ?? relevant[0]));
  const title = oneLine(text(top?.title) || text(top?.content_html) || text(top?.selftext), 95);
  const snippet = oneLine(text(top?.content_html) || text(top?.selftext) || text(top?.snippet), 75);
  const evidence = title ? ` Top: "${title}${snippet && !title.includes(snippet.slice(0, 18)) ? ` — ${snippet}` : ''}".` : '';
  if (!complaints.length) return oneLine(`${relevant.length} ${mentions} it; no clear complaint pattern.${evidence}`, 150);
  const flags = complaints.length === 1 ? 'flags' : 'flag';
  return oneLine(`${relevant.length} ${mentions} it; ${complaints.length} ${flags} complaints.${evidence}`, 150);
}

export function jobsFact(raw: unknown, brandName: string): string {
  const outer = record(raw);
  const data = list(outer?.rows).length ? outer : record(outer?.data) ?? outer;
  const rows = list(data?.rows).length ? list(data?.rows)
    : list(data?.jobs).length ? list(data?.jobs)
    : list(data?.results).length ? list(data?.results)
    : list(data?.data);
  if (!rows.length) return 'No open roles found.';
  const brandKey = key(brandName);
  const matching = rows.filter(item => {
    const row = record(item);
    if (!row || !text(row.title).trim()) return false;
    const company = key(text(row.company).replace(/\b(inc|llc|ltd|corp|limited|gmbh|plc)\b\.?/gi, ''));
    if (!company) return false;
    return company === brandKey || company.includes(brandKey) || brandKey.includes(company);
  });
  if (!matching.length) return 'No open roles found for this company.';
  const counts = { customer: 0, growth: 0, gtm: 0, deliverability: 0, other: 0 };
  for (const item of matching) {
    const title = text(record(item)?.title);
    if (/deliverab/i.test(title)) counts.deliverability++;
    else if (/customer|success|support|experience|account/i.test(title)) counts.customer++;
    else if (/marketing|gtm|sales|revenue|systems|architect|operations/i.test(title)) counts.gtm++;
    else if (/growth|product|engineer|software|developer|data|design/i.test(title)) counts.growth++;
    else counts.other++;
  }
  const parts = [
    counts.customer && `${counts.customer} customer success`,
    counts.growth && `${counts.growth} growth/product`,
    counts.gtm && `${counts.gtm} marketing systems`,
    counts.deliverability && `${counts.deliverability} deliverability`,
    counts.other && `${counts.other} other`,
  ].filter(Boolean);
  return oneLine(`${matching.length} roles: ${parts.join(', ')}.`, 150);
}

export function buildFacts(domain: string, raw: Partial<Record<Signal, unknown>>): Facts {
  const name = brand(domain);
  return {
    pricing: raw.pricing === undefined ? 'Unavailable' : pricingFact(raw.pricing),
    seo: raw.seo === undefined ? 'Unavailable' : seoFact(raw.seo),
    ads: raw.ads === undefined ? 'Unavailable' : adsFact(raw.ads, name),
    reddit: raw.reddit === undefined ? 'Unavailable' : redditFact(raw.reddit, name),
    jobs: raw.jobs === undefined ? 'Unavailable' : jobsFact(raw.jobs, name),
  };
}

export function homepageSummary(raw: unknown): string {
  const outer = record(raw);
  const data = record(outer?.data) ?? outer;
  const metadata = record(data?.metadata);
  const description = text(metadata?.description) || text(metadata?.ogDescription) || text(metadata?.og_description) || text(data?.description);
  if (description.trim()) return oneLine(description, 180);
  const markdown = text(data?.markdown);
  const flat = markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const sentences = flat.split(/(?<=[.!?])\s+/)
    .map(item => item.trim())
    .filter(item => item.length >= 35 && !/^(?:pricing|features|login|sign up|log in|cookie|privacy|terms|menu|nav|home)\b/i.test(item));
  if (sentences.length) return oneLine(sentences.slice(0, 2).join(' '), 180);
  const title = text(metadata?.title) || text(metadata?.ogTitle);
  return title ? oneLine(title, 180) : 'Homepage summary unavailable.';
}

export function homepageExcerpt(raw: unknown, limit = 2600): string {
  const outer = record(raw);
  const data = record(outer?.data) ?? outer;
  const metadata = record(data?.metadata);
  const markdown = text(data?.markdown);
  const description = text(metadata?.description) || text(data?.description);
  const title = text(metadata?.title);
  const body = oneLine(markdown, limit) || oneLine(description, limit) || oneLine(title, limit);
  return body;
}

export function cardFor(domain: string, facts: Facts, summary = ''): string {
  const header = `${domain.toUpperCase()} — quick read`;
  const intro = summary ? `What they do: ${oneLine(summary, 145)}` : '';
  const vulnerability = `Vulnerability: ${vulnerabilityFor(facts).label}`;
  const body = names.map(name => `• ${labels[name]}: ${oneLine(facts[name] || 'Unavailable', 145)}`).join('\n');
  return clip([header, intro, vulnerability, body].filter(Boolean).join('\n\n'), 1199);
}
