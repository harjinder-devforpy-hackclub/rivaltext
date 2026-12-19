import { unwrap, type Receipt, type Input, type Monid } from '../monid';
import { brand, normalize } from '../utils/domain';
import type { Store } from '../db';
import { buildFacts, cardFor, homepageSummary, type Signal } from './report';
import { withReceipt } from './receipt';

const names: Signal[] = ['pricing', 'seo', 'ads', 'reddit', 'jobs'];

export function inputs(raw: string): Record<Signal, Input> {
  const domain = normalize(raw), name = brand(domain);
  return {
    pricing: { body: { url: `https://${domain}/pricing`, formats: ['markdown'], onlyMainContent: true, timeout: 14000 } },
    seo: { queryParams: { target: domain, date: new Date().toISOString().slice(0, 10), mode: 'subdomains' } },
    ads: { queryParams: { companyName: name, status: 'ACTIVE', trim: true } },
    reddit: { queryParams: { q: `"${name}"`, sort: 'relevance', time: 'month', limit: 8, timeout: 15 } },
    jobs: { body: { query: name, posted: 'month', limit: 15, with_description: false, timeout: 15 } },
  };
}

export function homepageInput(raw: string): Input {
  const domain = normalize(raw);
  return { body: { url: `https://${domain}/`, formats: ['markdown'], onlyMainContent: true, timeout: 14000 } };
}

export async function scout(api: Monid, db: Store, chat: string, raw: string, cancel: AbortSignal) {
  const domain = normalize(raw), requests = inputs(domain);
  const receipts: Receipt[] = [];
  let uncertain = false;
  const deadline = () => AbortSignal.any([cancel, AbortSignal.timeout(20000)]);
  const call = async (name: string, input: Input) => {
    try {
      const result = await api.run(name as 'pricing', input, deadline());
      receipts.push(result.receipt);
      return result;
    } catch (error) {
      uncertain = true;
      throw error;
    }
  };
  const signalTasks = names.map(async name => {
    const result = await call(name, requests[name]);
    const metadata = (result.output as { data?: { metadata?: { statusCode?: number } } } | null)?.data?.metadata;
    if (name === 'pricing' && (result.receipt.http === 404 || metadata?.statusCode === 404)) {
      return { name, notFound: true as const };
    }
    const value = unwrap(result);
    const cleanValue = value == null || value === '' || (typeof value === 'object' && Object.keys(value).length === 0) ? {} : value;
    return { name, value: cleanValue };
  });
  const homeTask = (async () => {
    try {
      const result = await api.run('pricing', homepageInput(domain), deadline());
      receipts.push(result.receipt);
      const value = unwrap(result);
      return value == null || value === '' ? undefined : value;
    } catch {
      uncertain = true;
      return undefined;
    }
  })();
  const [settled, homeRaw] = await Promise.all([Promise.allSettled(signalTasks), homeTask]);
  const rawResults: Partial<Record<Signal, unknown>> = {};
  settled.forEach(result => {
    if (result.status !== 'fulfilled') return;
    const item = result.value;
    if ('notFound' in item && item.notFound) {
      if (homeRaw !== undefined) rawResults.pricing = homeRaw;
      return;
    }
    if ('name' in item) rawResults[item.name] = item.value;
  });
  const facts = buildFacts(domain, rawResults);
  const summary = homeRaw !== undefined ? homepageSummary(homeRaw) : 'Homepage summary unavailable.';
  const card = cardFor(domain, facts, summary);
  const cost = uncertain || receipts.some(receipt => receipt.cost === null)
    ? null
    : receipts.reduce((total, receipt) => total + (receipt.cost ?? 0), 0);
  const finalCard = withReceipt(card, cost, cost === 0 ? 'free' : 'live');
  db.save(chat, domain, finalCard, cost, receipts, { ...facts, summary });
  return finalCard;
}
