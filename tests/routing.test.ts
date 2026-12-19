import { expect, test } from 'bun:test';
import { createAgentLoop } from '../src/server';
import { Store } from '../src/db';
import type { Config } from '../src/config';
import type { Monid } from '../src/monid';

type FakeApi = { run: (name: string, input: unknown) => Promise<{ output: unknown; receipt: { provider: string; endpoint: string; cost: number; http: number; status: string } }>; calls: string[] };

function cfg(overrides: Partial<Config> = {}): Config {
  return {
    MONID_API_KEY: 'test', KEIKI_API_KEY: '', KEIKI_SIGNING_SECRET: '', LLM_MODEL: 'test', LLM_PROVIDER: 'nvidia',
    LLM_API_KEY: '', LLM_BASE_URL: '', PUBLIC_URL: 'https://example.com', DB_PATH: ':memory:', PORT: 3000,
    ALLOW_PAID_RUNS: true, ALLOW_MONITORS: true, modelKey: 'test', missingModel: '', ...overrides,
  } as Config;
}

function fakeApi(overrides: Record<string, (name: string, input: unknown) => Promise<{ output: unknown; receipt: { provider: string; endpoint: string; cost: number; http: number; status: string } }>> = {}): FakeApi {
  const calls: string[] = [];
  const outputs: Record<string, unknown> = {
    pricing: { success: true, data: { markdown: '## Pro\n$29/mo\n' } },
    seo: { type: 'metrics', data: { org_traffic: 100, org_keywords: 10, org_keywords_1_3: 2, org_cost: 500 } },
    ads: { success: true, searchResultsCount: 2, results: [{ is_active: true, page_name: 'Example', snapshot: { cards: [{ title: 'Lead' }] } }] },
    reddit: { posts: [{ title: 'Example pricing is bad', subreddit: 's', content_html: null, nsfw: false }] },
    jobs: { rows: [{ company: 'Example', title: 'Customer Success Manager' }] },
  };
  const run = async (name: string, input: unknown) => {
    calls.push(name);
    if (overrides[name]) return overrides[name](name, input);
    return { output: outputs[name], receipt: { provider: name, endpoint: '/x', cost: 100, http: 200, status: 'COMPLETED' } };
  };
  return { run, calls };
}

test('greeting returns a short reply', async () => {
  const db = new Store(':memory:');
  try {
    const api = fakeApi();
    const loop = createAgentLoop(cfg(), db, api as unknown as Monid);
    expect(await loop('chat', 'g1', 'hi', AbortSignal.timeout(1000))).toBe('Hi. Send a competitor domain to check.');
  } finally { db.close(); }
});

test('general question uses chat without saved-fact jargon', async () => {
  const db = new Store(':memory:');
  try {
    const api = fakeApi();
    const chatCalls: string[] = [];
    const loop = createAgentLoop(cfg(), db, api as unknown as Monid, { chat: async (text) => { chatCalls.push(text); return '4'; } });
    const answer = await loop('chat', 'g2', "what's 2+2", AbortSignal.timeout(1000));
    expect(answer).toBe('4');
    expect(chatCalls).toEqual(["what's 2+2"]);
  } finally { db.close(); }
});

test('competitor scout returns a clean battlecard', async () => {
  const db = new Store(':memory:');
  try {
    const api = fakeApi();
    const loop = createAgentLoop(cfg(), db, api as unknown as Monid, { chat: async () => 'chat', analyze: async () => 'unused' });
    const answer = await loop('chat', 's1', 'scout example.com', AbortSignal.timeout(1000));
    expect(answer).toContain('EXAMPLE.COM — quick read');
    expect(answer).toContain('• Pricing:');
    expect(api.calls).toEqual(['pricing', 'seo', 'ads', 'reddit', 'jobs']);
  } finally { db.close(); }
});

test('follow-up uses the latest snapshot without another Monid call', async () => {
  const db = new Store(':memory:');
  try {
    const api = fakeApi();
    let evidenceSeen: any;
    const loop = createAgentLoop(cfg(), db, api as unknown as Monid, { chat: async () => 'chat', analyze: async (_task, evidence) => { evidenceSeen = evidence; return '1. a\n2. b\n3. c'; } });
    await loop('chat', 's1', 'I run a Shopify email app.', AbortSignal.timeout(1000));
    await loop('chat', 's2', 'scout example.com', AbortSignal.timeout(1000));
    const before = api.calls.length;
    const answer = await loop('chat', 's3', 'give me 3 sharp landing-page angles', AbortSignal.timeout(1000));
    expect(answer).toBe('1. a\n2. b\n3. c');
    expect(api.calls.length).toBe(before);
    expect(evidenceSeen.user_context).toBe('a Shopify email app');
    expect(evidenceSeen.target_company.domain).toBe('example.com');
  } finally { db.close(); }
});

test('empty-DB follow-up asks for a competitor domain', async () => {
  const db = new Store(':memory:');
  try {
    const api = fakeApi();
    const loop = createAgentLoop(cfg(), db, api as unknown as Monid, { chat: async () => 'chat', analyze: async () => 'unused' });
    expect(await loop('chat', 'e1', '3 angles', AbortSignal.timeout(1000))).toContain('Which competitor domain');
  } finally { db.close(); }
});

test('monitor commands create, list, and release', async () => {
  const db = new Store(':memory:');
  try {
    const api = fakeApi({
      create: async () => ({ output: { success: true, data: { id: crypto.randomUUID(), status: 'active' } }, receipt: { provider: 'firecrawl', endpoint: '/monitors/create', cost: 0, http: 200, status: 'COMPLETED' } }),
      release: async () => ({ output: { success: true }, receipt: { provider: 'firecrawl', endpoint: '/monitors/release', cost: 0, http: 200, status: 'COMPLETED' } }),
    });
    const loop = createAgentLoop(cfg(), db, api as unknown as Monid, { chat: async () => 'chat', analyze: async () => 'unused' });
    expect(await loop('chat', 'm1', 'watch example.com pricing', AbortSignal.timeout(1000))).toContain('Watching example.com/pricing');
    expect(await loop('chat', 'm2', 'watchlist', AbortSignal.timeout(1000))).toContain('example.com');
    expect(await loop('chat', 'm3', 'release example.com', AbortSignal.timeout(1000))).toContain('released');
  } finally { db.close(); }
});

test('partial Monid failure still returns the other signals', async () => {
  const db = new Store(':memory:');
  try {
    const base = fakeApi();
    const api: FakeApi = {
      calls: base.calls,
      run: async (name, input) => {
        if (name === 'reddit') throw new Error('Monid did not return a run id');
        return base.run(name, input);
      },
    };
    const loop = createAgentLoop(cfg(), db, api as unknown as Monid, { chat: async () => 'chat', analyze: async () => 'unused' });
    const answer = await loop('chat', 'p1', 'scout example.com', AbortSignal.timeout(1000));
    expect(answer).toContain('• Reddit: Unavailable');
    expect(answer).toContain('• Pricing:');
  } finally { db.close(); }
});

test('opt-out and re-subscribe accept case and punctuation', async () => {
  const db = new Store(':memory:');
  try {
    const loop = createAgentLoop(cfg(), db, fakeApi() as unknown as Monid);
    const signal = AbortSignal.timeout(1000);
    expect(await loop('chat', 'o1', ' STOP!! ', signal)).toContain('opted out');
    expect(await loop('chat', 'o2', 'unsubscribe.', signal)).toContain('opted out');
    expect(await loop('chat', 'o3', 'CANCEL?', signal)).toContain('opted out');
    expect(await loop('chat', 'o4', 'start', signal)).toContain('opted in');
  } finally { db.close(); }
});

test('emoji-only and invalid domain inputs get clear replies', async () => {
  const db = new Store(':memory:');
  try {
    const loop = createAgentLoop(cfg(), db, fakeApi() as unknown as Monid);
    const signal = AbortSignal.timeout(1000);
    expect(await loop('chat', 'i1', '😀😀', signal)).toContain('competitor domain');
    expect(await loop('chat', 'i2', 'scout localhost', signal)).toContain('competitor domain');
  } finally { db.close(); }
});

test('LLM follow-up failure falls back to saved evidence', async () => {
  const db = new Store(':memory:');
  try {
    const api = fakeApi();
    let attempts = 0;
    const loop = createAgentLoop(cfg(), db, api as unknown as Monid, {
      chat: async () => 'chat',
      analyze: async () => { attempts++; throw new Error('rate limit 429'); },
    });
    const signal = AbortSignal.timeout(1000);
    await loop('chat', 'f1', 'scout example.com', signal);
    const answer = await loop('chat', 'f2', 'how much does it cost?', signal);
    expect(attempts).toBe(2);
    expect(answer).toContain('saved evidence');
    expect(answer).toContain('$29/mo');
  } finally { db.close(); }
});
