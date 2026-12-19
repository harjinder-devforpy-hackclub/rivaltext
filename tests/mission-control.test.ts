import { expect, test } from 'bun:test';
import { MockLanguageModelV4 } from 'ai/test';
import { Store } from '../src/db';
import { routes, createAgentLoop } from '../src/server';
import { firecrawl } from '../src/webhooks/firecrawl';
import type { Monid } from '../src/monid';
import type { Config } from '../src/config';
import { computeVulnerabilityScore, recommendedCounterMove, vulnerabilityFor } from '../src/tools/vulnerability';

function cfg(overrides: Partial<Config> = {}): Config {
  return {
    MONID_API_KEY: 'test', KEIKI_API_KEY: '', KEIKI_SIGNING_SECRET: '', FIRECRAWL_WEBHOOK_SECRET: '',
    LLM_MODEL: 'test', LLM_PROVIDER: 'nvidia', LLM_API_KEY: 'test', LLM_BASE_URL: '',
    PUBLIC_URL: 'https://example.com', DB_PATH: ':memory:', PORT: 3000,
    ALLOW_PAID_RUNS: true, ALLOW_MONITORS: true, modelKey: 'test', missingModel: '', ...overrides,
  } as Config;
}

test('computeVulnerabilityScore is deterministic, 0-100, and has a short label', () => {
  const signals = {
    reddit: '10 posts mention it; 5 flag complaints.',
    pricing: 'Enterprise custom. Talk to sales.',
    ads: '250 active ads (sample).',
    seo: 'Est. ~5K organic visits/mo.',
    jobs: '6 roles: 2 customer success.',
  };
  expect(computeVulnerabilityScore(signals)).toBe(74);
  expect(computeVulnerabilityScore(signals)).toBe(74);
  expect(vulnerabilityFor(signals)).toEqual({ score: 74, label: '74/100 · High Poach Opportunity' });
  expect(computeVulnerabilityScore({ pricing: 'Unavailable', seo: 'No search metrics returned.' })).toBe(0);
  expect(computeVulnerabilityScore({ reddit: '9 posts mention it; 9 flag complaints.', pricing: 'Enterprise custom pricing', ads: '5000 active ads', seo: 'Est. ~500 organic visits/mo', jobs: '25 roles: 4 customer success' })).toBe(100);
  expect(recommendedCounterMove('klaviyo.com', 'Starter plan price rose from $19/mo to $29/mo')).toContain('switching campaign');
  expect(recommendedCounterMove('klaviyo.com', 'Free tier limit removed', { pricing: 'Free up to 100 profiles. Pro $29/mo.' })).toContain('migration offer');
});

test('Mission-Control dashboard and telemetry API show KPIs, cards, redaction, XSS escaping, and latest 20 rows', async () => {
  const db = new Store(':memory:');
  try {
    db.begin('chat', 'seed');
    db.save('chat', 'stripe.com', 'STRIPE.COM — quick read\n\nWhat it is: Stripe builds payments infrastructure.', 32540, [], {
      summary: 'Stripe builds payments infrastructure.', pricing: 'Enterprise custom. Talk to sales.',
      seo: 'Est. ~3M organic visits/mo.', ads: '1423 active ads (sample).', reddit: '10 posts mention it; 7 flag complaints.',
      jobs: '15 roles: 2 customer success, 3 growth/product.',
    });
    db.save('chat', 'linear.app', 'LINEAR.APP — quick read', 0, [], {
      summary: '<script>alert("linear")</script> Linear plans work.', pricing: 'Pro $8/mo', seo: 'Est. ~10K organic visits/mo.',
      ads: 'No active ads found.', reddit: '2 posts mention it; no clear complaint pattern.', jobs: 'No open roles found.',
    });
    db.watch('chat', crypto.randomUUID(), 'stripe.com', 'price');
    for (let index = 0; index < 25; index++) {
      db.recordTelemetry({ chat: 'chat', turnId: `t${index}`, kind: 'tool', tool: 'live_web_search', domain: 'monid.ai', latencyMs: 12 + index, costMicroUsd: 0, status: 'ok' });
    }
    db.recordTelemetry({ chat: 'chat', turnId: 'secret-turn', kind: 'tool', tool: 'sk-supersecret123', domain: '<script>alert(1)</script>', latencyMs: 44, costMicroUsd: 31540, status: 'ok' });
    const app = routes(async () => new Response('no', { status: 503 }), async () => new Response(null, { status: 204 }), db);

    const home = await app.request('/');
    expect(home.status).toBe(200);
    expect(home.headers.get('content-type')).toContain('text/html');
    const html = await home.text();
    for (const text of ['Total Spend (', '$0.0325', 'Free/Cached Calls', 'SaaS Replaced ($778/mo)', 'Killed ~$778/mo SaaS', 'Live · Keiki + Monid', 'Active Pricing Watches 1', 'Live request trace', 'Watched Competitors', 'Vulnerability Score', 'Active watch', '75/100 · High Poach Opportunity', 'Open Report', '/report/stripe.com.csv']) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain('Tracked Competitors');
    expect(html).not.toContain('/compare/');
    expect(html).not.toContain('<script>alert(1)');

    const telemetry = await app.request('/api/telemetry');
    expect(telemetry.status).toBe(200);
    expect(telemetry.headers.get('content-type')).toContain('application/json');
    const raw = await telemetry.text();
    expect(raw).not.toContain('sk-supersecret123');
    expect(raw).not.toContain('<script>alert(1)');
    const json = JSON.parse(raw);
    expect(json.ok).toBe(true);
    expect(json.events.length).toBe(20);
    expect(json.events[0].tool).toContain('[redacted]');
    expect(json.events.some((event: any) => event.domain === '&lt;script&gt;alert(1)&lt;/script&gt;')).toBe(true);
    expect(json.stats.total_spend_micro_usd).toBe(32540);
    expect(json.stats.total_spend_usd).toBe('$0.032540');
    expect(json.stats.competitors_tracked).toBe(2);
    expect(json.stats.active_pricing_watches).toBe(1);
    expect(Number(json.stats.total_cost_saved_percent.replace('%', ''))).toBeGreaterThan(99);
  } finally { db.close(); }
});

test('in-flight and completed request rows show platform, endpoint, status, latency, and price on /api/telemetry and /', async () => {
  const db = new Store(':memory:');
  try {
    const turnRow = db.startTurn({ chat: 'chat', turnId: 'live-1', message: 'check <b>firecrawl.com</b>', channel: 'iMessage', domain: 'firecrawl.com' });
    const requestRow = db.startRequest({ chat: 'chat', turnId: 'live-1', tool: 'scrape', platform: 'Firecrawl', endpoint: '/scrape', domain: 'firecrawl.com' });
    const app = routes(async () => new Response('no', { status: 503 }), async () => new Response(null, { status: 204 }), db);

    const running = await (await app.request('/api/telemetry')).json() as any;
    expect(running.turns[0].status).toBe('running');
    expect(running.turns[0].message).toContain('&lt;b&gt;firecrawl.com&lt;/b&gt;');
    expect(running.turns[0].requests[0]).toMatchObject({ platform: 'Firecrawl', endpoint: '/scrape', status: 'running' });

    db.finishTelemetry(requestRow, { status: 'ok', latencyMs: 380, costMicroUsd: 1000, httpStatus: 200 });
    db.finishTurn(turnRow, { status: 'completed', latencyMs: 900, costMicroUsd: 1000, domain: 'firecrawl.com' });

    const done = await (await app.request('/api/telemetry')).json() as any;
    expect(done.turns[0].status).toBe('completed');
    expect(done.turns[0].cost_usd).toBe('$0.0010');
    expect(done.turns[0].requests[0]).toMatchObject({ platform: 'Firecrawl', endpoint: '/scrape', status: 'ok', latency_ms: 380, http_status: 200, price_tag: '$0.0010' });

    const html = await (await app.request('/')).text();
    expect(html).toContain('Firecrawl');
    expect(html).toContain('/scrape');
    expect(html).toContain('$0.0010');
    expect(html).toContain('Completed');
    expect(html).toContain('&lt;b&gt;firecrawl.com&lt;/b&gt;');
    expect(html).not.toContain('<b>firecrawl.com</b>');
  } finally { db.close(); }
});

test('agent turns record iMessage and tool-call telemetry with domain, latency, and micro-USD cost', async () => {
  const db = new Store(':memory:');
  try {
    let turn = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        turn++;
        const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 10, text: 10, reasoning: undefined } };
        if (turn === 1) {
          return {
            content: [{ type: 'tool-call', toolCallId: 'call-1', toolName: 'live_web_search', input: JSON.stringify({ query: 'OpenAI latest model launch' }) }],
            finishReason: { unified: 'tool-calls', raw: undefined }, usage, warnings: [],
          } as any;
        }
        return { content: [{ type: 'text', text: 'OpenAI launched a new model.' }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] } as any;
      },
    });
    const api = {
      run: async () => ({ output: { query: 'q', results: [] }, receipt: { provider: 'test', endpoint: '/free/search', cost: 0, http: 200, status: 'COMPLETED' } }),
    } as unknown as Monid;
    const loop = createAgentLoop(cfg(), db, api, { model });
    expect(await loop('chat', 'telemetry-turn', 'did OpenAI launch a new model?', AbortSignal.timeout(2000))).toContain('OpenAI');
    const rows = db.recentTelemetry(20);
    const toolRow = rows.find(row => row.kind === 'tool');
    const turnRow = rows.find(row => row.kind === 'turn');
    expect(toolRow?.tool).toBe('search');
    expect(toolRow?.domain).toContain('OpenAI latest model launch');
    expect(toolRow?.cost_micro_usd).toBe(0);
    expect(toolRow?.latency_ms).toBeGreaterThanOrEqual(0);
    expect(turnRow?.turn_id).toBe('telemetry-turn');
    expect(turnRow?.latency_ms).toBeGreaterThanOrEqual(0);
    const app = routes(async () => new Response('no', { status: 503 }), async () => new Response(null, { status: 204 }), db);
    const json = await (await app.request('/api/telemetry')).json() as any;
    expect(json.events.some((event: any) => event.kind === 'tool' && event.tool === 'search')).toBe(true);
    expect(json.events.some((event: any) => event.kind === 'turn' && event.tool === 'turn')).toBe(true);
  } finally { db.close(); }
});

test('pricing-change webhook alert includes a recommended counter-move in the Keiki message', async () => {
  const db = new Store(':memory:');
  const originalFetch = globalThis.fetch;
  try {
    const monitorId = crypto.randomUUID(), checkId = crypto.randomUUID();
    db.begin('user', 'seed');
    db.watch('user', monitorId, 'klaviyo.com', 'price');
    db.save('user', 'klaviyo.com', 'KLAVIYO.COM — quick read', 31540, [], {
      pricing: 'Free up to 250 profiles. Email $20/mo.', seo: 'Est. ~361K organic visits/mo.', ads: '252 active ads.',
      reddit: '5 posts mention it; 2 flag complaints.', jobs: '11 roles: 5 customer success.',
    });
    const api = {
      run: async (name: string) => {
        const output = name === 'checks'
          ? { success: true, data: [{ id: checkId, monitorId, status: 'completed', summary: { changed: 1 } }] }
          : { success: true, data: { id: checkId, monitorId, status: 'completed', summary: { changed: 1 }, pages: [{ url: 'https://klaviyo.com/pricing', status: 'changed', judgment: { meaningful: true, reason: 'Starter plan price rose from $19/mo to $29/mo' } }] } };
        return { output, receipt: { provider: 'firecrawl', runId: 'r', cost: 0, http: 200, status: 'COMPLETED' } };
      },
    } as unknown as Monid;
    let sentBody = '';
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      sentBody = String(init?.body ?? '');
      return new Response(null, { status: 200 });
    }) as typeof fetch;
    const handler = firecrawl(api, db, 'test-key');
    const event = { type: 'monitor.check.completed', id: checkId, data: [{ monitorId, checkId }] };
    const response = await handler(new Request('http://localhost/webhooks/firecrawl', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(event) }));
    expect(response.status).toBe(204);
    expect(sentBody).toContain('RIVAL ALERT · klaviyo.com');
    expect(sentBody).toContain('Starter plan price rose from $19/mo to $29/mo');
    expect(sentBody).toContain('Recommended Counter-Move:');
    expect(sentBody).toContain('switching campaign');
    expect(db.seen(monitorId, checkId)).toBe(true);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});

test('report and compare pages show vulnerability score, Export PDF button, print CSS, and CSV score columns', async () => {
  const db = new Store(':memory:');
  try {
    db.begin('chat', 'seed');
    db.save('chat', 'example.com', 'EXAMPLE.COM — quick read', 31540, [], {
      summary: 'Example builds tools.', pricing: 'Pro $29/mo', seo: 'Est. ~10K organic visits/mo.',
      ads: '4 active ads', reddit: '5 posts mention it; 2 flag complaints.', jobs: '3 roles: 1 customer success.',
    });
    db.save('chat', 'other.com', 'OTHER.COM — quick read', 0, [], {
      summary: 'Other builds things.', pricing: 'Free plan', seo: 'Est. ~2M organic visits/mo.',
      ads: 'No active ads found.', reddit: 'No relevant posts found on Reddit.', jobs: 'No open roles found.',
    });
    const app = routes(async () => new Response('no', { status: 503 }), async () => new Response(null, { status: 204 }), db);
    const report = await (await app.request('/report/example.com')).text();
    expect(report).toContain('Vulnerability Score');
    expect(report).toContain('Export PDF');
    expect(report).toContain('window.print()');
    expect(report).toContain('@media print');
    expect(report).toContain('Download CSV');
    const compare = await (await app.request('/compare/example.com/other.com')).text();
    expect(compare).toContain('Vulnerability scores');
    expect(compare).toContain('Export PDF');
    expect(compare).toContain('window.print()');
    expect(compare).toContain('@media print');
    const csv = await (await app.request('/report/example.com.csv')).text();
    expect(csv).toContain('"vulnerability_score","vulnerability_label"');
  } finally { db.close(); }
});

test('dashboard hides the sidebar and shows no Compare button when nothing is watched', async () => {
  const db = new Store(':memory:');
  try {
    db.begin('chat', 'seed');
    db.save('chat', 'stripe.com', 'STRIPE.COM — quick read', 0, [], { summary: 'Stripe builds payments.', pricing: 'Enterprise custom.' });
    const app = routes(async () => new Response('no', { status: 503 }), async () => new Response(null, { status: 204 }), db);
    const html = await (await app.request('/')).text();
    expect(html).not.toContain('Watched Competitors');
    expect(html).not.toContain('class="sidebar"');
    expect(html).not.toContain('Compare');
    expect(html).toContain('class="layout solo"');
    expect(html).toContain('data-watches="0"');
  } finally { db.close(); }
});
