import { expect, test } from 'bun:test';
import { Monid } from '../src/monid';

test('missing run id gives a readable error', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request) => {
    if (String(url).includes('/inspect')) {
      return new Response(JSON.stringify({
        provider: 'firecrawl', endpoint: '/scrape', method: 'POST',
        input: { body: { required: ['url'], properties: { url: { type: 'string' } } } },
        price: { type: 'TIERED', amount: { value: 0.001, currency: 'USD' } },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ status: 'COMPLETED' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    const api = new Monid(true, true, 'test-key');
    let error: Error | undefined;
    try { await api.run('pricing', { body: { url: 'https://example.com/pricing' } }, AbortSignal.timeout(1000)); }
    catch (err) { error = err as Error; }
    expect(error?.message).toBe('Monid did not return a run id');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
