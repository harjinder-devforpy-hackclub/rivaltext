import { expect, test } from 'bun:test';
import { MockLanguageModelV4 } from 'ai/test';
import { createAgentLoop } from '../src/server';
import { Store } from '../src/db';
import type { Config } from '../src/config';
import type { Monid } from '../src/monid';

type FakeApi = {
  run: (name: string, input: unknown) => Promise<{ output: unknown; receipt: { provider: string; endpoint: string; cost: number; http: number; status: string } }>;
  calls: string[];
};

function cfg(overrides: Partial<Config> = {}): Config {
  return {
    MONID_API_KEY: 'test', KEIKI_API_KEY: '', KEIKI_SIGNING_SECRET: '', FIRECRAWL_WEBHOOK_SECRET: '',
    LLM_MODEL: 'test', LLM_PROVIDER: 'nvidia', LLM_API_KEY: 'test', LLM_BASE_URL: '',
    PUBLIC_URL: 'https://example.com', DB_PATH: ':memory:', PORT: 3000,
    ALLOW_PAID_RUNS: true, ALLOW_MONITORS: true, modelKey: 'test', missingModel: '', ...overrides,
  } as Config;
}

function fakeApi(): FakeApi {
  const calls: string[] = [];
  const outputs: Record<string, unknown> = {
    search: {
      query: 'OpenAI latest model launch',
      results: [{ title: 'OpenAI launches GPT-6.3 Astra', url: 'https://example.com/news', snippet: 'OpenAI announced GPT-6.3 Astra on December 11, 2026.', date: '2026-12-11', site_name: 'example.com' }],
    },
    pricing: { success: true, data: { markdown: '## Pro\n$29/mo\n' } },
    seo: { type: 'metrics', data: { org_traffic: 100, org_keywords: 10, org_keywords_1_3: 2, org_cost: 500 } },
    ads: { success: true, searchResultsCount: 2, results: [{ is_active: true, page_name: 'Example', snapshot: { cards: [{ title: 'Lead' }] } }] },
    reddit: { posts: [{ title: 'Example pricing is bad', subreddit: 's', content_html: null, nsfw: false }] },
    jobs: { rows: [{ company: 'Example', title: 'Customer Success Manager' }] },
    create: { success: true, data: { id: crypto.randomUUID(), status: 'active' } },
    release: { success: true },
  };
  return {
    calls,
    run: async (name: string) => {
      calls.push(name);
      return { output: outputs[name], receipt: { provider: 'test', endpoint: '/x', cost: 0, http: 200, status: 'COMPLETED' } };
    },
  };
}

type Step = { text?: string; tool?: string; input?: Record<string, unknown> };

function scriptedModel(steps: Step[], onGenerate?: (prompt: string, index: number) => void) {
  let index = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async (options: any) => {
      onGenerate?.(JSON.stringify(options.prompt), index);
      const step = steps[Math.min(index, steps.length - 1)]!;
      index++;
      const usage = {
        inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 20, text: 20, reasoning: undefined },
      };
      if (step.tool) {
        return {
          content: [{ type: 'tool-call', toolCallId: `call-${index}`, toolName: step.tool, input: JSON.stringify(step.input ?? {}) }],
          finishReason: { unified: 'tool-calls', raw: undefined },
          usage,
          warnings: [],
        } as any;
      }
      return {
        content: [{ type: 'text', text: step.text ?? '' }],
        finishReason: { unified: 'stop', raw: undefined },
        usage,
        warnings: [],
      } as any;
    },
  });
  return model;
}

test('casual greeting uses the LLM with zero Monid calls', async () => {
  const db = new Store(':memory:');
  try {
    const api = fakeApi();
    const model = scriptedModel([{ tool: 'respond_directly', input: {} }, { text: "Hey — what's up?" }]);
    const loop = createAgentLoop(cfg(), db, api as unknown as Monid, { model });
    const answer = await loop('chat', 't1', 'hi', AbortSignal.timeout(1000));
    expect(answer).toBe("Hey — what's up?");
    expect(answer).not.toContain('Send a competitor domain');
    expect(api.calls).toEqual([]);
    expect(db.history('chat').map(m => m.role)).toEqual(['user', 'assistant']);
  } finally { db.close(); }
});

test('current-events question calls live_web_search and grounds the answer', async () => {
  const db = new Store(':memory:');
  try {
    const api = fakeApi();
    let sawSystem = '';
    let sawToolResult = '';
    const model = scriptedModel([
      { tool: 'live_web_search', input: { query: 'OpenAI latest model launch' } },
      { text: 'OpenAI launched GPT-6.3 Astra on Dec 11, 2026.' },
    ], (prompt, index) => {
      if (index === 0) sawSystem = prompt;
      if (index === 1) sawToolResult = prompt;
    });
    const loop = createAgentLoop(cfg(), db, api as unknown as Monid, { model });
    const answer = await loop('chat', 't2', 'did chatgpt launch a new model?', AbortSignal.timeout(1000));
    expect(api.calls).toEqual(['search']);
    expect(answer).toContain('GPT-6.3 Astra');
    expect(sawSystem).toMatch(/Today's date is \d{4}-\d{2}-\d{2} \(UTC\)/);
    expect(sawToolResult).toContain('OpenAI launches GPT-6.3 Astra');
    expect(sawToolResult).toContain('GPT-6.3 Astra');
  } finally { db.close(); }
});

test('open-ended product question uses native live search and answers from tool output', async () => {
  const db = new Store(':memory:');
  try {
    const api = fakeApi();
    let sawSystem = '';
    const model = scriptedModel([
      { tool: 'live_web_search', input: { query: 'Monid AI marketplace alternatives' } },
      { text: 'Monid is monid.ai, a pay-per-call AI tool and data marketplace.' },
    ], (prompt, index) => { if (index === 0) sawSystem = prompt; });
    const loop = createAgentLoop(cfg(), db, api as unknown as Monid, { model });
    const answer = await loop('chat', 't3', 'any alternative of monid?', AbortSignal.timeout(1000));
    expect(api.calls).toEqual(['search']);
    expect(answer).toContain('monid.ai');
    expect(sawSystem).toMatch(/Today's date is \d{4}-\d{2}-\d{2} \(UTC\)/);
    expect(sawSystem).not.toContain('money id');
  } finally { db.close(); }
});

test('natural-language competitor request resolves a domain and runs the battlecard', async () => {
  const db = new Store(':memory:');
  try {
    const api = fakeApi();
    const model = scriptedModel([
      { tool: 'run_competitor_battlecard', input: { domain: 'stripe.com' } },
      { text: 'Stripe pricing looks like Pro at $29/mo.' },
    ]);
    const loop = createAgentLoop(cfg(), db, api as unknown as Monid, { model });
    const answer = await loop('chat', 't4', 'check out Stripe', AbortSignal.timeout(1000));
    expect(answer).toContain('$29/mo');
    expect(api.calls).toEqual(['pricing', 'seo', 'ads', 'reddit', 'jobs', 'pricing']);
    expect(db.latest('chat', 'stripe.com')).toBeTruthy();
  } finally { db.close(); }
});

test('follow-up uses saved SQLite intel with zero Monid spend', async () => {
  const db = new Store(':memory:');
  try {
    const api = fakeApi();
    db.begin('chat', 'setup');
    db.save('chat', 'stripe.com', 'STRIPE.COM — quick read\n\n• Pricing: Pro $29/mo', 100, [], { pricing: 'Pro $29/mo' });
    let sawSaved = '';
    const model = scriptedModel([
      { tool: 'get_saved_intel', input: { query: 'stripe' } },
      { text: 'From saved intel, Stripe Pro is $29/mo.' },
    ], (prompt, index) => { if (index === 1) sawSaved = prompt; });
    const loop = createAgentLoop(cfg(), db, api as unknown as Monid, { model });
    const answer = await loop('chat', 't5', 'what about their pricing?', AbortSignal.timeout(1000));
    expect(api.calls).toEqual([]);
    expect(answer).toContain('$29/mo');
    expect(sawSaved).toContain('STRIPE.COM');
    expect(sawSaved).toContain('Pro $29/mo');
  } finally { db.close(); }
});

test('multi-turn replies include recent SQLite conversation history', async () => {
  const db = new Store(':memory:');
  try {
    const api = fakeApi();
    const first = createAgentLoop(cfg(), db, api as unknown as Monid, { model: scriptedModel([{ tool: 'respond_directly', input: {} }, { text: 'first-reply-marker' }]) });
    await first('chat', 'h1', 'first-turn-marker', AbortSignal.timeout(1000));
    let sawHistory = '';
    const second = createAgentLoop(cfg(), db, api as unknown as Monid, { model: scriptedModel([{ tool: 'respond_directly', input: {} }, { text: 'second reply' }], prompt => { sawHistory = prompt; }) });
    await second('chat', 'h2', 'what can you do?', AbortSignal.timeout(1000));
    expect(api.calls).toEqual([]);
    expect(sawHistory).toContain('first-turn-marker');
    expect(sawHistory).toContain('first-reply-marker');
  } finally { db.close(); }
});

test('watch-it follow-up creates a domain watch through the tool', async () => {
  const db = new Store(':memory:');
  try {
    const api = fakeApi();
    const model = scriptedModel([
      { tool: 'watch_domain', input: { domain: 'stripe.com' } },
      { text: 'Watching stripe.com/pricing daily.' },
    ]);
    const loop = createAgentLoop(cfg(), db, api as unknown as Monid, { model });
    const answer = await loop('chat', 't6', 'watch it daily', AbortSignal.timeout(1000));
    expect(answer).toContain('stripe.com');
    expect(api.calls).toContain('create');
    expect(db.list('chat').some(w => w.domain === 'stripe.com')).toBe(true);
  } finally { db.close(); }
});

test('export_report returns a shareable URL; local chats use 127.0.0.1 and Keiki chats without PUBLIC_URL get an error', async () => {
  const db = new Store(':memory:');
  try {
    db.begin('chat', 'setup');
    db.save('chat', 'stripe.com', 'STRIPE.COM — quick read', 31540, [], { pricing: 'Pro $29/mo' });
    const api = fakeApi();
    const model = scriptedModel([
      { tool: 'export_report', input: { domain: 'stripe.com' } },
      { text: 'Report ready.' },
    ]);
    const loop = createAgentLoop(cfg(), db, api as unknown as Monid, { model });
    const answer = await loop('chat', 'e1', 'export', AbortSignal.timeout(1000));
    expect(api.calls).toEqual([]);
    expect(answer).toContain('https://example.com/report/stripe.com');

    const localModel = scriptedModel([
      { tool: 'export_report', input: { domain: 'stripe.com' } },
      { text: 'Report ready.' },
    ]);
    const localLoop = createAgentLoop(cfg({ PUBLIC_URL: '' }), db, api as unknown as Monid, { model: localModel });
    const localAnswer = await localLoop('local-terminal', 'e2', 'send report', AbortSignal.timeout(1000));
    expect(localAnswer).toContain('http://127.0.0.1:3000/report/stripe.com');

    db.begin('mcp:keiki', 'setup2');
    db.save('mcp:keiki', 'stripe.com', 'STRIPE.COM — quick read', 31540, [], { pricing: 'Pro $29/mo' });
    const keikiModel = scriptedModel([
      { tool: 'export_report', input: { domain: 'stripe.com' } },
      { text: 'Report ready.' },
    ]);
    const keikiLoop = createAgentLoop(cfg({ PUBLIC_URL: '' }), db, api as unknown as Monid, { model: keikiModel });
    const keikiAnswer = await keikiLoop('mcp:keiki', 'e3', 'send report', AbortSignal.timeout(1000));
    expect(keikiAnswer).not.toContain('127.0.0.1');
    expect(keikiAnswer).not.toContain('/report/stripe.com');
  } finally { db.close(); }
});

test('run_digest summarizes watches and recent diffs from SQLite at $0', async () => {
  const db = new Store(':memory:');
  try {
    db.begin('chat', 'setup');
    db.watch('chat', crypto.randomUUID(), 'stripe.com', 'price');
    db.save('chat', 'stripe.com', 'STRIPE.COM — quick read', 31540, [], { pricing: 'Pro $29/mo' });
    db.recordChange('stripe.com', crypto.randomUUID(), crypto.randomUUID(), 'Pro price changed to $39/mo');
    const api = fakeApi();
    let sawDigest = '';
    const model = scriptedModel([
      { tool: 'run_digest', input: {} },
      { text: 'Here is your brief.' },
    ], (prompt, index) => { if (index === 1) sawDigest = prompt; });
    const loop = createAgentLoop(cfg(), db, api as unknown as Monid, { model });
    const answer = await loop('chat', 'd1', 'brief', AbortSignal.timeout(1000));
    expect(api.calls).toEqual([]);
    expect(answer).toContain('brief');
    expect(sawDigest).toContain('WATCH DIGEST');
    expect(sawDigest).toContain('stripe.com');
    expect(sawDigest).toContain('Pro $29/mo');
    expect(sawDigest).toContain('Pro price changed to $39/mo');
    expect(sawDigest).toContain('Cost: $0.00 (cached)');
  } finally { db.close(); }
});
