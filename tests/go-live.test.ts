import { expect, test } from 'bun:test';
import { Monid } from '../src/monid';
import { replyParts } from '../src/prompts';
import { Store } from '../src/db';
import { findSwitchingLeads } from '../src/tools/leads';
import { pollKeiki, sleep } from '../src/keiki-poller';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('paid POST /run is submitted once, even when Monid answers 503', async () => {
  const originalFetch = globalThis.fetch;
  let runCalls = 0;
  globalThis.fetch = (async (url: string | URL | Request) => {
    const path = String(url);
    if (path.includes('/inspect')) {
      return json({
        provider: 'firecrawl', endpoint: '/scrape', method: 'POST',
        input: { body: { required: ['url'], properties: { url: { type: 'string' } } } },
        price: { type: 'TIERED', amount: { value: 0.001, currency: 'USD' } },
      });
    }
    if (path.endsWith('/run')) {
      runCalls++;
      return new Response('busy', { status: 503 });
    }
    return json({ status: 'COMPLETED' });
  }) as typeof fetch;
  try {
    const api = new Monid(true, true, 'test-key');
    let failed = false;
    try { await api.run('pricing', { body: { url: 'https://example.com/pricing' } }, AbortSignal.timeout(5000)); }
    catch { failed = true; }
    expect(failed).toBe(true);
    expect(runCalls).toBe(1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('reply splitting never cuts a URL in half and keeps every part under the iMessage limit', () => {
  const url = 'https://example.com/some/long/path/that/must/stay/whole?ref=rivaltext';
  const text = 'a '.repeat(590) + `See ${url} now. ` + 'tail '.repeat(120);
  const parts = replyParts(text);
  expect(parts.length).toBeGreaterThan(1);
  for (const part of parts) expect(part.length).toBeLessThanOrEqual(1199);
  expect(parts.some(part => part.includes(url))).toBe(true);
  for (const part of parts) {
    if (part.includes('https://')) expect(part).toContain(url);
  }
});

test('buyer-poach leads keep only Reddit threads', async () => {
  const db = new Store(':memory:');
  try {
    db.begin('mcp:test', 'setup');
    const api = {
      run: async () => ({
        receipt: { status: 'COMPLETED', http: 200 },
        output: {
          results: [
            { title: 'Looking for a Klue alternative', url: 'https://www.reddit.com/r/sales/comments/abc/klue_alternative/', snippet: 'We are leaving Klue because pricing jumped.' },
            { title: 'Klue review roundup', url: 'https://news.example.com/klue-review', snippet: 'Klue is a competitive intel tool.' },
          ],
        },
      }),
    } as unknown as Monid;
    const result = await findSwitchingLeads(api, db, 'mcp:test', 'klue.com', AbortSignal.timeout(5000));
    expect(result.leads.length).toBe(1);
    expect(result.leads[0]?.url).toContain('reddit.com');
    expect(result.leads.every(lead => !lead.url.includes('news.example.com'))).toBe(true);
  } finally {
    db.close();
  }
});

test('abortable sleep returns as soon as the signal fires', async () => {
  const controller = new AbortController();
  const started = Date.now();
  setTimeout(() => controller.abort(), 20);
  await sleep(10_000, controller.signal);
  expect(Date.now() - started).toBeLessThan(2000);
});

test('Keiki poller stops at once when already aborted, without polling', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => { calls++; return json({ turn: null }); }) as unknown as typeof fetch;
  try {
    const controller = new AbortController();
    controller.abort();
    const result = await pollKeiki('test-key', async () => undefined, controller.signal);
    expect(result).toBe('stopped');
    expect(calls).toBe(0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Keiki poller reports auth failure on 401 and does not retry', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => { calls++; return new Response('no', { status: 401 }); }) as unknown as typeof fetch;
  const originalError = console.error;
  console.error = () => {};
  try {
    const result = await pollKeiki('test-key', async () => undefined, new AbortController().signal);
    expect(result).toBe('auth');
    expect(calls).toBe(1);
  } finally {
    console.error = originalError;
    globalThis.fetch = originalFetch;
  }
});
