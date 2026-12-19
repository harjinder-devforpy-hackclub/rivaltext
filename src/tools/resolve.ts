import type { Monid } from '../monid';
import { normalize } from '../utils/domain';
import { liveSearch } from './search';

export async function resolveDomain(api: Monid, raw: string, signal: AbortSignal) {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
  if (!cleaned) throw Error('Invalid public domain');
  try { return normalize(cleaned); } catch { /* fall back to free live search */ }
  const query = `${cleaned} official website`;
  const result = await liveSearch(api, query, signal);
  for (const hit of result.results) {
    try {
      const host = new URL(hit.url).hostname;
      const domain = normalize(host);
      if (domain) return domain;
    } catch { /* skip bad result URL */ }
  }
  throw Error('Invalid public domain');
}
