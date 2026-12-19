import { expect, test } from 'bun:test';
import { MockLanguageModelV4 } from 'ai/test';
import { createAgentLoop } from '../src/server';
import { Store } from '../src/db';
import type { Config } from '../src/config';
import type { Monid } from '../src/monid';
import { forcedToolFor } from '../src/intents';
import { describeCompany } from '../src/tools/describe';
import { scout } from '../src/tools/scout';

function cfg(overrides: Partial<Config> = {}): Config {
  return {
    MONID_API_KEY: 'test', KEIKI_API_KEY: '', KEIKI_SIGNING_SECRET: '', FIRECRAWL_WEBHOOK_SECRET: '',
    LLM_MODEL: 'test', LLM_PROVIDER: 'nvidia', LLM_API_KEY: 'test', LLM_BASE_URL: '',
    PUBLIC_URL: 'https://example.com', DB_PATH: ':memory:', PORT: 3000,
    ALLOW_PAID_RUNS: true, ALLOW_MONITORS: true, modelKey: 'test', missingModel: '', ...overrides,
  } as Config;
}

const homepage = {
  success: true,
  data: {
    markdown: '# Monid\nMonid is a pay-per-call AI tool marketplace at monid.ai for AI agents.',
    metadata: { description: 'Monid is the pay-per-call AI tool marketplace for AI agents.' },
  },
};

function makeApi(overrides: { calls?: string[]; homepage?: unknown; reddit?: unknown; jobs?: unknown; ads?: unknown } = {}) {
  const calls = overrides.calls ?? [];
  const outputs: Record<string, unknown> = {
    search: { query: 'q', results: [{ title: 'Monid — AI tool marketplace', url: 'https://monid.ai', snippet: 'Monid is a pay-per-call AI tool marketplace at monid.ai.', date: '2026-12-19', site_name: 'monid.ai' }] },
    pricing: { success: true, data: { markdown: '## Pro\n$29/mo\n' } },
    seo: { type: 'metrics', data: { org_traffic: 12000, org_keywords: 300, org_keywords_1_3: 40, org_cost: 9000 } },
    ads: overrides.ads ?? { success: true, searchResultsCount: 0, results: [] },
    reddit: overrides.reddit ?? { posts: [] },
    jobs: overrides.jobs ?? { rows: [] },
  };
  const api = {
    run: async (name: string, input?: { body?: { url?: string } }) => {
      calls.push(name);
      const output = name === 'pricing' && input?.body?.url === 'https://monid.ai/'
        ? (overrides.homepage ?? homepage)
        : name === 'pricing' && input?.body?.url === 'https://stripe.com/'
          ? { success: true, data: { markdown: '# Stripe\nStripe builds payments infrastructure for businesses.', metadata: { description: 'Stripe builds payments infrastructure for businesses.' } } }
          : outputs[name] ?? {};
      return { output, receipt: { provider: 'test', endpoint: '/x', cost: name === 'search' ? 0 : 1000, http: 200, status: 'COMPLETED' } };
    },
  } as unknown as Monid;
  return { api, calls };
}

function forcedAwareModel(expectedTool: string, args: Record<string, unknown>, answer: string, seen: { forcedName?: string } = {}) {
  let call = 0;
  return new MockLanguageModelV4({
    doGenerate: async (options: any) => {
      call++;
      const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 10, text: 10, reasoning: undefined } };
      if (call === 1) {
        const choice = options.toolChoice;
        const forcedName = choice && typeof choice === 'object' && choice.type === 'tool' ? choice.toolName : undefined;
        seen.forcedName = forcedName;
        if (forcedName === expectedTool) {
          return {
            content: [{ type: 'tool-call', toolCallId: 'call-1', toolName: forcedName, input: JSON.stringify(args) }],
            finishReason: { unified: 'tool-calls', raw: undefined }, usage, warnings: [],
          } as any;
        }
        return { content: [{ type: 'text', text: 'I think I know this from memory without searching.' }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] } as any;
      }
      return { content: [{ type: 'text', text: answer }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] } as any;
    },
  });
}

test('forced intents route brand questions to search, domains after questions to homepage describe, and battlecards only on explicit checks', () => {
  expect(forcedToolFor('i wanna know about a brand called monid what is it?')).toEqual({ tool: 'live_web_search', lookup: true });
  expect(forcedToolFor('monid.ai', ['i wanna know about a brand called monid what is it?'])).toEqual({ tool: 'describe_company', lookup: true });
  expect(forcedToolFor('monid.ai')).toEqual({ tool: 'run_competitor_battlecard', lookup: false });
  expect(forcedToolFor('what is monid.ai?')).toEqual({ tool: 'describe_company', lookup: true });
  expect(forcedToolFor('any alternative to monid?')).toEqual({ tool: 'live_web_search', lookup: true });
  expect(forcedToolFor('did OpenAI launch a new model?')).toEqual({ tool: 'live_web_search', lookup: true });
  expect(forcedToolFor('check out Stripe')).toEqual({ tool: 'run_competitor_battlecard', lookup: false });
  expect(forcedToolFor('linear.app vs jira.com')).toEqual({ tool: 'compare_competitors', lookup: false });
  expect(forcedToolFor('find switching leads for klaviyo.com')).toEqual({ tool: 'find_switching_leads', lookup: false });
  expect(forcedToolFor('make me an attack pack for stripe.com')).toEqual({ tool: 'generate_attack_pack', lookup: false });
  expect(forcedToolFor('brief')).toEqual({ tool: 'run_digest', lookup: false });
  expect(forcedToolFor('export')).toEqual({ tool: 'export_report', lookup: false });
  expect(forcedToolFor('hi')).toBeUndefined();
  expect(forcedToolFor("what's up?")).toBeUndefined();
  expect(forcedToolFor('what can you do?')).toBeUndefined();
  expect(forcedToolFor('what about their pricing?')).toBeUndefined();
});

test('real agent path forces live_web_search for a brand question even if the model wants to answer from memory', async () => {
  const db = new Store(':memory:');
  try {
    const { api, calls } = makeApi();
    const seen: { forcedName?: string } = {};
    const model = forcedAwareModel('live_web_search', { query: 'monid what is it' }, 'Monid is a pay-per-call AI tool marketplace at monid.ai.', seen);
    const loop = createAgentLoop(cfg(), db, api, { model });
    const answer = await loop('chat', 'q1', 'i wanna know about a brand called monid what is it?', AbortSignal.timeout(1000));
    expect(seen.forcedName).toBe('live_web_search');
    expect(calls).toEqual(['search']);
    expect(answer).toContain('monid.ai');
    expect(answer).not.toContain('Money ID');
    expect(answer).not.toContain('without searching');
  } finally { db.close(); }
});

test('bare domain after a question scrapes the homepage instead of dumping the battlecard template', async () => {
  const db = new Store(':memory:');
  try {
    db.begin('chat', 'seed');
    db.addMessage('chat', 'user', 'i wanna know about a brand called monid what is it?');
    db.addMessage('chat', 'assistant', 'Let me look that up.');
    const { api, calls } = makeApi();
    const seen: { forcedName?: string } = {};
    const model = forcedAwareModel('describe_company', { domain: 'monid.ai' }, 'Monid is a pay-per-call AI tool marketplace at monid.ai for AI agents.', seen);
    const loop = createAgentLoop(cfg(), db, api, { model });
    const answer = await loop('chat', 'q2', 'monid.ai', AbortSignal.timeout(1000));
    expect(seen.forcedName).toBe('describe_company');
    expect(calls).toEqual(['pricing']);
    expect(answer).toContain('marketplace');
    expect(answer).not.toContain('• Pricing:');
  } finally { db.close(); }
});

test('describe company uses Firecrawl homepage when paid runs are on and free live search when off', async () => {
  const { api, calls } = makeApi();
  const paid = await describeCompany(api, 'monid.ai', true, AbortSignal.timeout(1000));
  expect(paid.source).toBe('firecrawl_homepage');
  expect(paid.company_summary).toContain('pay-per-call AI tool marketplace');
  expect(paid.homepage_excerpt).toContain('monid.ai');
  expect(paid.cost_micro_usd).toBe(1000);
  expect(calls).toEqual(['pricing']);
  const freeApi = makeApi();
  const free = await describeCompany(freeApi.api, 'monid.ai', false, AbortSignal.timeout(1000));
  expect(free.source).toBe('live_search');
  expect(free.cost_micro_usd).toBe(0);
  expect(free.homepage_excerpt).toContain('monid.ai');
  expect(freeApi.calls).toEqual(['search']);
});

test('battlecard starts with homepage summary, shows real Reddit evidence, hides debug strings, and keeps the receipt', async () => {
  const db = new Store(':memory:');
  try {
    db.begin('chat', 't');
    const { api } = makeApi({
      reddit: { posts: [{ title: 'Stripe is too expensive for indie devs', subreddit: 'saas', content_html: 'Stripe fees hurt our margins every month.' }] },
      jobs: { rows: [] },
      ads: { success: true, results: [] },
    });
    const card = await scout(api, db, 'chat', 'stripe.com', AbortSignal.timeout(2000));
    expect(card.startsWith('STRIPE.COM — quick read\n\nWhat they do: Stripe builds payments infrastructure for businesses.')).toBe(true);
    expect(card).toContain('Stripe is too expensive for indie devs');
    expect(card).toContain('Stripe fees hurt our margins');
    expect(card).not.toContain('returned');
    expect(card).not.toContain('No matching company roles');
    expect(card).toContain('Cost: $0.0060 via Monid');
    expect(card.endsWith('Follow-ups: $0.00')).toBe(true);
  } finally { db.close(); }
});
