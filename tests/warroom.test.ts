import { expect, test } from 'bun:test';
import { Store } from '../src/db';
import type { Monid } from '../src/monid';
import { routes } from '../src/server';
import { findSwitchingLeads } from '../src/tools/leads';
import { generateAttackPack } from '../src/tools/attack';
import { compareCompetitors } from '../src/tools/compare';
import { scout } from '../src/tools/scout';
import { replyParts } from '../src/prompts';

function makeApi(options: { searchResults?: unknown[]; delay?: number; cost?: number } = {}) {
  const calls: string[] = [];
  let active = 0, maxActive = 0;
  const outputs: Record<string, unknown> = {
    search: { query: 'q', results: options.searchResults ?? [] },
    pricing: { success: true, data: { markdown: '## Pro\n$29/mo\n' } },
    seo: { type: 'metrics', data: { org_traffic: 12000, org_keywords: 300, org_keywords_1_3: 40, org_cost: 9000 } },
    ads: { success: true, searchResultsCount: 3, results: [{ is_active: true, page_name: 'Linear', snapshot: { cards: [{ title: 'Plan smarter' }] } }] },
    reddit: { posts: [{ title: 'Linear is fine', subreddit: 'webdev', content_html: 'Linear works' }] },
    jobs: { rows: [{ company: 'Linear', title: 'Product Engineer' }] },
    create: { success: true, data: { id: crypto.randomUUID(), status: 'active' } },
    release: { success: true },
  };
  const api = {
    run: async (name: string, input?: { body?: { url?: string } }) => {
      calls.push(name);
      active++;
      maxActive = Math.max(maxActive, active);
      if (name !== 'search') await Bun.sleep(options.delay ?? 6);
      active--;
      const output = name === 'pricing' && input?.body?.url === 'https://linear.app/'
        ? { success: true, data: { markdown: '# Linear\nLinear helps product teams plan and ship work faster.', metadata: { description: 'Linear helps product teams plan and ship work faster.' } } }
        : outputs[name] ?? {};
      return { output, receipt: { provider: 'test', endpoint: '/x', cost: name === 'search' ? 0 : (options.cost ?? 6310), http: 200, status: 'COMPLETED' } };
    },
  } as unknown as Monid;
  return { api, calls, maxActive: () => maxActive };
}

test('battlecard appends the real dynamic cost receipt and keeps it when split for iMessage', async () => {
  const db = new Store(':memory:');
  try {
    db.begin('chat', 't');
    const { api } = makeApi({ cost: 6308 });
    const card = await scout(api, db, 'chat', 'stripe.com', AbortSignal.timeout(3000));
    expect(card).toContain('STRIPE.COM — quick read');
    expect(card).toContain('What it is:');
    expect(card).toContain('Cost: $0.0378 via Monid');
    expect(card).toContain('Killed ~$778/mo stack (Klue + Ahrefs + Brand24 + AdSpy)');
    expect(card).toContain('Follow-ups: $0.00');
    expect(db.latest('chat', 'stripe.com')?.cost_micro_usd).toBe(37848);
    const parts = replyParts(card);
    expect(parts.length).toBeGreaterThanOrEqual(1);
    expect(parts.join('\n')).toContain('Cost: $0.0378 via Monid');
    expect(parts.every(part => part.length <= 1199)).toBe(true);
  } finally { db.close(); }
});

test('buyer-poach radar ranks free Reddit leads and adds the $0 receipt', async () => {
  const db = new Store(':memory:');
  try {
    db.begin('chat', 't');
    const { api, calls } = makeApi({ searchResults: [
      { title: 'Switching from Klaviyo — need a cheaper alternative', url: 'https://reddit.com/r/ecommerce/1', snippet: 'Klaviyo pricing is too expensive, looking for an alternative to Klaviyo', date: '2026-12-10', site_name: 'reddit.com' },
      { title: 'Any alternative to Klaviyo?', url: 'https://reddit.com/r/ecommerce/2', snippet: 'Need a Klaviyo alternative for a small store', date: '2026-12-09', site_name: 'reddit.com' },
      { title: 'Klaviyo support is slow', url: 'https://reddit.com/r/ecommerce/3', snippet: 'I hate Klaviyo support issues and slow replies', date: '2026-12-08', site_name: 'reddit.com' },
      { title: 'Klaviyo pricing thread', url: 'https://reddit.com/r/ecommerce/4', snippet: 'Klaviyo billing is expensive', date: '2026-12-07', site_name: 'reddit.com' },
      { title: 'Random store chat', url: 'https://reddit.com/r/ecommerce/5', snippet: 'Nothing about tools here', date: '2026-12-06', site_name: 'reddit.com' },
    ] });
    const result = await findSwitchingLeads(api, db, 'chat', 'klaviyo.com', AbortSignal.timeout(1000));
    expect(calls).toEqual(['search', 'search', 'search']);
    expect(result.leads.length).toBe(5);
    expect(result.leads[0]!.intent_score).toBeGreaterThanOrEqual(result.leads[1]!.intent_score);
    expect(result.leads[0]!.pain_point).toContain('pricing');
    expect(result.leads.every(lead => lead.url.startsWith('https://reddit.com/') && lead.reply_angle.length > 20)).toBe(true);
    expect(result.summary).toContain('Cost: $0.00 (Monid Free Social / SQLite cache)');
    expect(result.summary).toContain('Killed ~$778/mo stack');
    expect(db.latestArtifact('klaviyo.com', 'leads')).toBeTruthy();
  } finally { db.close(); }
});

test('attack pack generates grounded weaknesses, hooks, and landing headline from saved intel', async () => {
  const db = new Store(':memory:');
  try {
    db.begin('chat', 't');
    db.save('chat', 'stripe.com', 'STRIPE.COM — quick read', 31540, [], {
      pricing: 'Free tier shown. Pro $29/mo.', seo: 'Est. ~12K organic visits/mo.', ads: '4 active ads; top themes: Lead',
      reddit: '5 posts mention it; 3 flag complaints.', jobs: '2 roles: 2 growth/product.',
    });
    const { api, calls } = makeApi({ searchResults: [
      { title: 'Stripe fees are too high', url: 'https://reddit.com/r/saas/1', snippet: 'Stripe fees hurt our margins', date: '2026-12-10', site_name: 'reddit.com' },
    ] });
    const result = await generateAttackPack(api, db, 'chat', 'stripe.com', AbortSignal.timeout(1000));
    expect(calls).toEqual(['search']);
    expect(result.weaknesses.length).toBe(3);
    expect(result.weaknesses.some(item => item.evidence.includes('$29/mo'))).toBe(true);
    expect(result.hooks.length).toBe(2);
    expect(result.hooks.every(hook => hook.includes('Stripe'))).toBe(true);
    expect(result.landing.headline).toContain('Switch from Stripe');
    expect(result.landing.bullets.length).toBe(3);
    expect(result.complaints.length).toBe(1);
    expect(result.summary).toContain('Top 3 verified weaknesses');
    expect(result.summary).toContain('Cost: $0.00 (cached)');
    expect(db.latestArtifact('stripe.com', 'attack')).toBeTruthy();
  } finally { db.close(); }
});

test('head-to-head compare fetches both domains in parallel, adds combined receipt, and reuses SQLite cache', async () => {
  const db = new Store(':memory:');
  try {
    db.begin('chat', 't');
    const { api, calls, maxActive } = makeApi({ delay: 8, cost: 6310 });
    const result = await compareCompetitors(api, db, 'chat', 'linear.app', 'jira.com', AbortSignal.timeout(3000));
    expect(calls.filter(name => name === 'pricing').length).toBe(4);
    expect(maxActive()).toBeGreaterThanOrEqual(2);
    expect(result.card).toContain('LINEAR.APP vs JIRA.COM');
    expect(result.card).toContain('• Pricing');
    expect(result.card).toContain('• Search');
    expect(result.card).toContain('• Meta ads');
    expect(result.card).toContain('• Reddit');
    expect(result.card).toContain('• Hiring');
    expect(result.card).toContain('3 ways to beat both');
    expect(result.card).toContain('Cost: $0.0757 via Monid');
    const before = calls.length;
    const cached = await compareCompetitors(api, db, 'chat', 'linear.app', 'jira.com', AbortSignal.timeout(3000));
    expect(calls.length).toBe(before);
    expect(cached.card).toContain('Cost: $0.00 (cached)');
  } finally { db.close(); }
});

test('War-Room HTML, CSV, and compare routes escape XSS and return clean 404s', async () => {
  const db = new Store(':memory:');
  try {
    db.begin('chat', 't');
    db.save('chat', 'example.com', 'EXAMPLE.COM — quick read', 31540, [], {
      pricing: '<script>alert("pricing")</script> & "quoted"',
      seo: '<img src=x onerror=alert(1)>',
      ads: '4 active ads', reddit: '5 posts mention it', jobs: '2 roles',
    });
    db.saveArtifact('chat', 'example.com', 'leads', { leads: [{
      title: '<b>Poach lead</b>', url: 'javascript:alert(1)', source: 'reddit.com', date: '2026-12-19',
      pain_point: '<script>pain</script>', reply_angle: 'ask <it>', intent_score: 9,
    }] });
    db.recordChange('example.com', 'm1', 'c1', '<script>changed price</script> & more');
    db.save('chat', 'other.com', 'OTHER.COM — quick read', 31540, [], {
      pricing: '$49/mo', seo: 'small', ads: 'no ads', reddit: 'quiet', jobs: 'one role',
    });
    const app = routes(async () => new Response('no', { status: 503 }), async () => new Response(null, { status: 204 }), db);
    const report = await app.request('/report/example.com');
    expect(report.status).toBe(200);
    expect(report.headers.get('content-type')).toContain('text/html');
    const html = await report.text();
    expect(html).toContain('&lt;script&gt;alert(&quot;pricing&quot;)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('<img src=x onerror=alert(1)>');
    expect(html).toContain('href="#"');
    expect(html).toContain('&lt;script&gt;changed price&lt;/script&gt;');
    expect(html).toContain('$0.0315 via Monid');
    expect(html).toContain('Killed ~$778/mo stack');
    expect(html).toContain('/report/example.com.csv');
    expect(html).toContain('Buyer-Poach Radar');

    const csv = await app.request('/report/example.com.csv');
    expect(csv.status).toBe(200);
    expect(csv.headers.get('content-type')).toContain('text/csv');
    const csvText = await csv.text();
    expect(csvText).toContain('"example.com"');
    expect(csvText).toContain('Cost: $0.0315 via Monid');
    expect(csvText).toContain('watch_changes');

    const compare = await app.request('/compare/example.com/other.com');
    expect(compare.status).toBe(200);
    const compareHtml = await compare.text();
    expect(compareHtml).toContain('example.com');
    expect(compareHtml).toContain('other.com');
    expect(compareHtml).toContain('Teardown');
    expect(compareHtml).toContain('$0.0631 via Monid');
    expect(compareHtml).not.toContain('<script>alert');

    const missing = await app.request('/report/notchecked.com');
    expect(missing.status).toBe(404);
    expect(missing.headers.get('content-type')).toContain('text/html');
    expect(await missing.text()).toContain('No battlecard yet');
    expect((await app.request('/report/%3Cscript%3Ealert(1)')).status).toBe(404);
    expect(await (await app.request('/report/%3Cscript%3Ealert(1)')).text()).not.toContain('<script>alert');
    expect((await app.request('/report/example.com/missing.csv')).status).toBe(404);
    expect((await app.request('/compare/example.com/missing.com')).status).toBe(404);
    expect((await app.request('/compare/example.com/example.com')).status).toBe(404);
  } finally { db.close(); }
});
