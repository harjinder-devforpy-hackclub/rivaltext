import { expect, test } from 'bun:test';
import { adsFact, buildFacts, cardFor, homepageSummary, jobsFact, pricingFact, redditFact, seoFact } from '../src/tools/report';
import { replyParts } from '../src/prompts';

const pricing = {
  success: true,
  data: {
    markdown: `# Klaviyo pricing
## Klaviyo free plan
Up to 250 active profiles and 500 emails per month
- $10 of Composer usage per month
## For more than 250 active profiles, choose the plan that's right for you
- ### Email
USD 20/month
- ### Marketing
~~USD 25~~ USD 1/month











Limited time: Get your first month of an eligible Klaviyo Marketing Plan for just $1.
### Custom
Talk to sales.
| Features | Klaviyo free plan USD 0 | Email USD 20/month | Marketing USD 25 USD 1/month | Custom |
`,
  },
};
const seo = { type: 'metrics', data: { org_keywords: 13401, org_keywords_1_3: 7158, org_traffic: 361223, org_cost: 150933953 } };
const ads = {
  success: true,
  searchResultsCount: 252,
  results: [
    { is_active: true, page_name: 'Klaviyo', snapshot: { cards: [{ title: 'Turn likes into leads' }] } },
    { is_active: true, page_name: 'Klaviyo', snapshot: { cards: [{ title: 'Find hidden revenue' }] } },
    { is_active: true, page_name: 'Unrelated Brand', snapshot: { cards: [{ title: 'Wrong company' }] } },
  ],
};
const reddit = {
  posts: [
    { title: 'alternative to c.ai?', subreddit: 'CAIRevolution', content_html: null, nsfw: false },
    { title: 'Any good alternatives to JanitorAI lately?', subreddit: 'JanitorAI_Refuges', content_html: null, nsfw: false },
  ],
};
const jobs = {
  data: { ignored: true },
  rows: [
    { company: 'Klaviyo', title: 'Sr. Product Manager, Growth (PLG)' },
    { company: 'Klaviyo', title: 'Customer Success Manager' },
    { company: 'Klaviyo', title: 'Deliverability Strategist' },
    { company: 'Klaviyo', title: 'Customer Success Operations Analyst' },
    { company: 'Klaviyo', title: 'Lead, Customer Experience Strategy and Operations (High-Touch)' },
    { company: 'Klaviyo', title: 'Senior Marketing Systems Architect' },
    { company: 'Klaviyo', title: 'Senior Product Manager, Personalization Growth' },
    { company: 'Klaviyo', title: 'Sr. Customer Success Manager' },
    { company: 'Klaviyo', title: 'Senior Software Engineer - Growth' },
    { company: 'Klaviyo', title: 'Customer Success Manager, At Scale' },
    { company: 'Klaviyo', title: 'Senior GTM Systems Engineer (Salesforce)' },
    { company: 'TATCHA', title: 'Coordinator, Email Marketing' },
  ],
};

test('pricing keeps free limits and the original price before a promo', () => {
  const fact = pricingFact(pricing);
  expect(fact).toContain('Free up to 250 active profiles, 500 emails/mo');
  expect(fact).toContain('Email $20/mo');
  expect(fact).toContain('Marketing $25/mo ($1/mo first month)');
  expect(fact).not.toContain('Pricing: Pricing');
});

test('Ahrefs traffic value is converted from USD cents', () => {
  const fact = seoFact(seo);
  expect(fact).toContain('~361K organic visits/mo');
  expect(fact).toContain('13.4K keywords (7.2K top 3)');
  expect(fact).toContain('~$1.51M traffic value/mo');
  expect(fact).not.toContain('$150.9M');
});

test('ads and jobs ignore unrelated companies', () => {
  expect(adsFact(ads, 'klaviyo')).toContain('252 active ads (sample)');
  expect(adsFact(ads, 'klaviyo')).toContain('Turn likes into leads');
  expect(adsFact(ads, 'klaviyo')).not.toContain('Wrong company');
  expect(jobsFact(jobs, 'klaviyo')).toBe('11 roles: 5 customer success, 3 growth/product, 2 marketing systems, 1 deliverability.');
  expect(jobsFact(jobs, 'klaviyo')).not.toContain('TATCHA');
  expect(jobsFact({ rows: [{ company: '', title: 'Senior Engineer' }] }, 'klaviyo')).toBe('No open roles found for this company.');
});

const tasktra = {
  success: true,
  data: {
    markdown: `# Tasktra pricing
## Step 1: Sign Up
$5/mo
## Step 2: Browse & Accept Tasks
$27/mo
## Why Choose Tasktra?
Earn $243.57/mo
`,
  },
};

test('pricing rejects non-tier headings and payout numbers', () => {
  const fact = pricingFact(tasktra);
  expect(fact).not.toContain('Step 1');
  expect(fact).not.toContain('$5/mo');
  expect(fact).not.toContain('Why Choose');
  expect(fact).not.toContain('$243.57');
  expect(fact).toContain('No clear prices');
});

test('Reddit rejects unrelated posts and never invents complaints', () => {
  const fact = redditFact(reddit, 'klaviyo');
  expect(fact).toBe('No relevant posts found on Reddit.');
  const one = redditFact({ posts: [{ title: 'Klaviyo pricing is too expensive', subreddit: 'shopify' }] }, 'klaviyo');
  expect(one).toContain('1 post mentions it; 1 flags complaints.');
  expect(one).toContain('Klaviyo pricing is too expensive');
  expect(one).not.toContain('returned');
});

test('homepage summary comes from Firecrawl metadata or page text and starts the battlecard', () => {
  const raw = { success: true, data: { markdown: '# Monid\nMonid is a pay-per-call AI tool marketplace for agents and teams.', metadata: { description: 'Monid is the pay-per-call AI tool marketplace for agents.' } } };
  expect(homepageSummary(raw)).toContain('pay-per-call AI tool marketplace');
  const facts = buildFacts('klaviyo.com', { pricing, seo, ads, reddit, jobs });
  const card = cardFor('klaviyo.com', facts, homepageSummary(raw));
  expect(card.indexOf('What it is:')).toBeLessThan(card.indexOf('• Pricing:'));
});

test('battlecard is plain text, under 1200 characters, and labels each signal once', () => {
  const facts = buildFacts('klaviyo.com', { pricing, seo, ads, reddit, jobs });
  const card = cardFor('klaviyo.com', facts);
  expect(card.length).toBeLessThan(1200);
  expect(card).toContain('KLAVIYO.COM — quick read');
  expect(card).toContain('• Pricing: Free up to');
  expect(card).toContain('• Search: Est.');
  expect(card).toContain('• Reddit: No relevant posts');
  expect(card).not.toContain('Summary unavailable');
  expect(card).not.toContain('{');
  expect(card).not.toContain('|');
});

test('reply parts keep the battlecard in one message when it fits', () => {
  const facts = buildFacts('klaviyo.com', { pricing, seo, ads, reddit, jobs });
  const parts = replyParts(cardFor('klaviyo.com', facts));
  expect(parts.length).toBe(1);
  expect(parts[0]!.startsWith('KLAVIYO.COM — quick read')).toBe(true);
  expect(parts[0]).toContain('\n\n• Pricing:');
  expect(parts[0]).toContain('• Search:');
  expect(parts[0]).toContain('• Hiring:');
});

test('reply parts send one message per section with a blank line after each title', () => {
  const parts = replyParts('Angles\n1. Lead with hidden revenue.\n2. Offer a fast migration.\n3. Prove lower cost per contact.\nNext steps\n- Book a call.');
  expect(parts).toEqual([
    'Angles\n\n1. Lead with hidden revenue.\n2. Offer a fast migration.\n3. Prove lower cost per contact.',
    'Next steps\n\n• Book a call.',
  ]);
});
