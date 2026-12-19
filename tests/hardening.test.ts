import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { parseConfig } from '../src/config';
import { normalize, publicHostname } from '../src/utils/domain';
import { redact } from '../src/utils/logger';
import { userMessage } from '../src/utils/errors';
import { replyParts } from '../src/prompts';
import { Monid } from '../src/monid';
import { push } from '../src/keiki';

test('config validates keys and public URLs', () => {
  expect(() => parseConfig({})).toThrow(/MONID_API_KEY/);
  expect(() => parseConfig({ MONID_API_KEY: 'x', PUBLIC_URL: 'http://localhost:3000' })).toThrow(/PUBLIC_URL/);
  expect(() => parseConfig({ MONID_API_KEY: 'x', PUBLIC_URL: 'https://localhost' })).toThrow(/PUBLIC_URL/);
  expect(() => parseConfig({ MONID_API_KEY: 'x', PUBLIC_URL: 'https://127.0.0.1' })).toThrow(/PUBLIC_URL/);
  const c = parseConfig({ MONID_API_KEY: 'x', PUBLIC_URL: 'https://example.com', NVIDIA_API_KEY: 'n' });
  expect(c.PUBLIC_URL).toBe('https://example.com');
  expect(c.ALLOW_PAID_RUNS).toBe(true);
  expect(c.missingModel).toBe('');
  expect(parseConfig({ MONID_API_KEY: 'x', LLM_PROVIDER: '' }).LLM_PROVIDER).toBe('nvidia');
  for (const url of ['https://abc.ngrok-free.app', 'https://demo.trycloudflare.com', 'https://rival.up.railway.app']) {
    expect(parseConfig({ MONID_API_KEY: 'x', PUBLIC_URL: url }).PUBLIC_URL).toBe(url);
  }
  expect(parseConfig({ MONID_API_KEY: 'x', PUBLIC_URL: 'https://demo.trycloudflare.com/' }).PUBLIC_URL).toBe('https://demo.trycloudflare.com');
});

test('.env.example is parseable and has no template marker', () => {
  const raw = readFileSync('.env.example', 'utf8');
  expect(raw).not.toContain('[TEMPLATE]');
  const env = parseEnv(raw);
  expect(env.MONID_API_KEY).toBe('');
  expect(env.PORT).toBe('3000');
});

test('error and log helpers normalize and redact secrets', () => {
  const redacted = redact('Authorization: Bearer abc123 sk-abcdefghijk');
  expect(redacted).not.toContain('abc123');
  expect(redacted).not.toContain('sk-abcdefghijk');
  expect(redact('Visit https://stripe.com/pricing for plans')).toContain('https://stripe.com/pricing');
  expect(userMessage(new Error('Monid HTTP 401'), 'fallback')).toContain('API key');
  expect(userMessage(new Error('Monid HTTP 429'), 'fallback')).toContain('busy');
  expect(userMessage({ message: 'network down' }, 'fallback')).toContain('unavailable');
  expect(userMessage('timeout', 'fallback')).toContain('timed out');
  expect(userMessage(new Error('weird'), 'fallback')).toBe('fallback');
});

test('domain parsing handles common URL shapes and rejects unsafe input', () => {
  expect(normalize('https://stripe.com/pricing?a=1')).toBe('stripe.com');
  expect(normalize('www.linear.app/')).toBe('linear.app');
  expect(() => normalize('localhost')).toThrow();
  expect(() => normalize('127.0.0.1')).toThrow();
  expect(() => normalize('https://192.168.1.10/pricing')).toThrow();
  expect(() => normalize('example.com\u0000')).toThrow();
  expect(publicHostname('localhost')).toBe(false);
  expect(publicHostname('example.com')).toBe(true);
});

test('long replies split cleanly on sentence boundaries', () => {
  const long = Array.from({ length: 160 }, (_, i) => `sentence ${i} is here.`).join(' ');
  const parts = replyParts(long);
  expect(parts.length).toBeGreaterThan(1);
  expect(parts.every(part => part.length <= 1199)).toBe(true);
  expect(parts.join(' ')).toContain('sentence 159');
});

test('Monid retries transient errors and fails fast on 401', async () => {
  const originalFetch = globalThis.fetch;
  const inspection = () => new Response(JSON.stringify({
    provider: 'firecrawl', endpoint: '/scrape', method: 'POST',
    input: { body: { required: ['url'], properties: { url: { type: 'string' } } } },
    price: { type: 'TIERED', amount: { value: 0.001, currency: 'USD' } },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  try {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      if (calls === 1) return new Response('{}', { status: 503 });
      return inspection();
    }) as unknown as typeof fetch;
    const api = new Monid(true, true, 'key');
    const info = await api.inspect('firecrawl', '/scrape');
    expect(info.provider).toBe('firecrawl');
    expect(calls).toBe(2);

    calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return new Response('{}', { status: 401 });
    }) as unknown as typeof fetch;
    let error: Error | undefined;
    try { await api.inspect('firecrawl', '/scrape'); }
    catch (err) { error = err as Error; }
    expect(error?.message).toBe('Monid HTTP 401');
    expect(calls).toBe(1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Keiki push retries 5xx and does not retry 4xx', async () => {
  const originalFetch = globalThis.fetch;
  try {
    let calls = 0;
    let idempotency = '';
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      calls++;
      idempotency = String((init?.headers as Record<string, string>)?.['Idempotency-Key'] ?? '');
      return new Response(null, { status: calls === 1 ? 500 : 200 });
    }) as unknown as typeof fetch;
    await push('key', 'chat', 'hello', 'idem-1');
    expect(calls).toBe(2);
    expect(idempotency).toBe('idem-1');

    calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return new Response(null, { status: 400 });
    }) as unknown as typeof fetch;
    let error: Error | undefined;
    try { await push('key', 'chat', 'hello', 'idem-2'); }
    catch (err) { error = err as Error; }
    expect(error?.message).toContain('Keiki rejected');
    expect(calls).toBe(1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
