import { z } from 'zod';
import { unwrap, type Monid } from '../monid';
import { clean } from '../prompts';

const searchSchema = z.object({
  query: z.string().optional(),
  results: z.array(z.looseObject({
    title: z.string().nullish(),
    url: z.string().nullish(),
    snippet: z.string().nullish(),
    date: z.string().nullish(),
    site_name: z.string().nullish(),
  })).default([]),
}).passthrough();

export type SearchHit = { title: string; url: string; snippet: string; date: string; source: string };

export async function liveSearch(api: Monid, rawQuery: string, signal: AbortSignal) {
  const query = rawQuery.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!query) return { query: '', results: [] as SearchHit[] };
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(16000)]);
  const result = await api.run('search', {
    queryParams: { query, domain_type: 'web', language: 'en', location: 'US' },
  }, deadline);
  const parsed = searchSchema.parse(unwrap(result));
  const results = parsed.results.slice(0, 5).map(item => ({
    title: clean(item.title ?? '', 140),
    url: item.url ?? '',
    snippet: clean(item.snippet ?? '', 420),
    date: clean(item.date ?? '', 40),
    source: clean(item.site_name ?? '', 80),
  })).filter(item => item.title || item.snippet);
  return { query, results };
}
