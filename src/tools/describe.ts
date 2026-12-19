import type { Monid } from '../monid';
import { unwrap } from '../monid';
import { normalize } from '../utils/domain';
import { homepageExcerpt, homepageSummary } from './report';
import { homepageInput } from './scout';
import { liveSearch } from './search';

export async function describeCompany(api: Monid, raw: string, allowPaid: boolean, signal: AbortSignal) {
  const domain = normalize(raw);
  let source: 'firecrawl_homepage' | 'live_search' = 'firecrawl_homepage';
  let excerpt = '';
  let summary = '';
  let costMicroUsd: number | null = 0;
  if (allowPaid) {
    try {
      const result = await api.run('pricing', homepageInput(domain), AbortSignal.any([signal, AbortSignal.timeout(20000)]));
      const value = unwrap(result);
      excerpt = homepageExcerpt(value, 3000);
      summary = homepageSummary(value);
      costMicroUsd = result.receipt.cost;
      if (!excerpt) {
        excerpt = '';
        summary = '';
      }
    } catch {
      excerpt = '';
      summary = '';
    }
  }
  if (!excerpt) {
    source = 'live_search';
    costMicroUsd = 0;
    const result = await liveSearch(api, `${domain} what is ${domain} company overview`, signal);
    const lines = result.results.map(hit => `${hit.title}${hit.source ? ` (${hit.source})` : ''}${hit.date ? ` ${hit.date}` : ''}: ${hit.snippet}`).filter(line => line.trim().length > 5);
    excerpt = lines.join('\n').slice(0, 3000);
    summary = result.results[0] ? `${result.results[0].title}: ${result.results[0].snippet}`.slice(0, 260) : '';
  }
  if (!excerpt) throw Error('No homepage or search content found for that domain.');
  return { domain, source, company_summary: summary, homepage_excerpt: excerpt, cost_micro_usd: costMicroUsd };
}
