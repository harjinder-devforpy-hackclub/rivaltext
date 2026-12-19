import { expect, test } from 'bun:test';
import { createAgentLoop } from '../src/server';
import { Store } from '../src/db';
import type { Config } from '../src/config';
import type { Monid } from '../src/monid';

function cfg(overrides: Partial<Config> = {}): Config {
  return {
    MONID_API_KEY: 'test', KEIKI_API_KEY: '', KEIKI_SIGNING_SECRET: '', FIRECRAWL_WEBHOOK_SECRET: '',
    LLM_MODEL: 'test', LLM_PROVIDER: 'nvidia', LLM_API_KEY: 'test', LLM_BASE_URL: '',
    PUBLIC_URL: 'https://example.com', DB_PATH: ':memory:', PORT: 3000,
    ALLOW_PAID_RUNS: true, ALLOW_MONITORS: true, modelKey: 'test', missingModel: '', ...overrides,
  } as Config;
}

const noApi = {} as unknown as Monid;

test('opt-out and re-subscribe accept case and punctuation without the LLM', async () => {
  const db = new Store(':memory:');
  try {
    let llmCalls = 0;
    const loop = createAgentLoop(cfg(), db, noApi, { run: async () => { llmCalls++; return 'should not run'; } });
    const signal = AbortSignal.timeout(1000);
    expect(await loop('chat', 'o1', ' STOP!! ', signal)).toContain('opted out');
    expect(await loop('chat', 'o2', 'unsubscribe.', signal)).toContain('opted out');
    expect(await loop('chat', 'o3', 'CANCEL?', signal)).toContain('opted out');
    expect(await loop('chat', 'o4', 'start', signal)).toContain('opted in');
    expect(llmCalls).toBe(0);
  } finally { db.close(); }
});

test('duplicate turns are ignored', async () => {
  const db = new Store(':memory:');
  try {
    let llmCalls = 0;
    const loop = createAgentLoop(cfg(), db, noApi, { run: async () => { llmCalls++; return 'reply'; } });
    const signal = AbortSignal.timeout(1000);
    expect(await loop('chat', 'same', 'hello there', signal)).toBe('reply');
    expect(await loop('chat', 'same', 'hello there', signal)).toBeUndefined();
    expect(llmCalls).toBe(1);
  } finally { db.close(); }
});

test('missing AI config gives a clear message', async () => {
  const db = new Store(':memory:');
  try {
    const loop = createAgentLoop(cfg({ missingModel: 'NVIDIA_API_KEY or LLM_API_KEY' }), db, noApi);
    const answer = await loop('chat', 'm1', 'hi', AbortSignal.timeout(1000));
    expect(answer).toContain('AI is not configured');
    expect(answer).toContain('NVIDIA_API_KEY or LLM_API_KEY');
  } finally { db.close(); }
});

test('conversation text goes to the agent without rigid domain routing', async () => {
  const db = new Store(':memory:');
  try {
    let seen = '';
    const loop = createAgentLoop(cfg(), db, noApi, { run: async (_chat, text) => { seen = text; return `handled:${text}`; } });
    const signal = AbortSignal.timeout(1000);
    expect(await loop('chat', 'c1', 'check out Stripe', signal)).toBe('handled:check out Stripe');
    expect(seen).toBe('check out Stripe');
    expect(await loop('chat', 'c2', 'what can you do?', signal)).toBe('handled:what can you do?');
  } finally { db.close(); }
});

test('LLM failure falls back to saved evidence', async () => {
  const db = new Store(':memory:');
  try {
    db.begin('chat', 'setup');
    db.save('chat', 'stripe.com', 'STRIPE.COM — quick read\n\n• Pricing: Pro $29/mo', 100, [], { pricing: 'Pro $29/mo' });
    const loop = createAgentLoop(cfg(), db, noApi, { run: async () => { throw new Error('rate limit 429'); } });
    const answer = await loop('chat', 'f1', 'how much does it cost?', AbortSignal.timeout(1000));
    expect(answer).toContain('saved evidence');
    expect(answer).toContain('$29/mo');
  } finally { db.close(); }
});
