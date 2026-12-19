import { Monid, unwrap, type Receipt, type Input } from '../monid';
import { brand, normalize } from '../utils/domain';
import type { Store } from '../db';
import { buildFacts, cardFor, type Signal } from './report';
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

export async function scout(api: Monid, db: Store, chat: string, raw: string, cancel: AbortSignal) {
  const domain = normalize(raw), requests = inputs(domain);
  const receipts: Receipt[] = [];
  let uncertain = false;
  const results = await Promise.allSettled(names.map(async name => {
    const deadline = AbortSignal.any([cancel, AbortSignal.timeout(20000)]);
    const call = async (input: Input) => {
      try {
        const result = await api.run(name, input, deadline);
        receipts.push(result.receipt);
        return result;
      } catch (error) {
        uncertain = true;
        throw error;
      }
    };
    let result = await call(requests[name]);
    const metadata = (result.output as { data?: { metadata?: { statusCode?: number } } } | null)?.data?.metadata;
    if (name === 'pricing' && (result.receipt.http === 404 || metadata?.statusCode === 404)) {
      result = await call({ body: { ...requests.pricing.body, url: `https://${domain}/` } });
    }
    const value = unwrap(result);
    if (value == null || value === '' || (typeof value === 'object' && Object.keys(value).length === 0)) return {};
    return value;
  }));

  const rawResults: Partial<Record<Signal, unknown>> = {};
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') rawResults[names[index]!] = result.value;
  });
  const facts = buildFacts(domain, rawResults);
  const card = cardFor(domain, facts);
  const cost = uncertain || receipts.some(receipt => receipt.cost === null)
    ? null
    : receipts.reduce((total, receipt) => total + (receipt.cost ?? 0), 0);
  const finalCard = withReceipt(card, cost, cost === 0 ? 'free' : 'live');
  db.save(chat, domain, finalCard, cost, receipts, facts);
  return finalCard;
}
