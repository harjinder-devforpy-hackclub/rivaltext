import type { Store } from '../db';
import type { Monid } from '../monid';
import { clean, clip } from '../prompts';
import { targetFor } from './intel';
import { liveSearch } from './search';
import { withReceipt } from './receipt';

export type SwitchingLead = {
  title: string;
  url: string;
  source: string;
  date: string;
  pain_point: string;
  reply_angle: string;
  intent_score: number;
};

function oneLine(value: string, limit: number) {
  return clip(clean(value, limit * 2).replace(/\s+/g, ' ').trim(), limit);
}

// Buyer-Poach Radar promises Reddit threads only. Drop any other host.
function isReddit(url: string) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'reddit.com' || host.endsWith('.reddit.com');
  } catch { return false; }
}

function hasAny(value: string, words: string[]) {
  return words.some(word => value.includes(word));
}

function intentScore(text: string) {
  const value = text.toLowerCase();
  let score = 0;
  if (hasAny(value, ['alternative', 'switching from', 'leaving', 'replacement'])) score += 5;
  if (hasAny(value, ['hate', 'frustrat', 'cancel', 'refund', 'worst'])) score += 4;
  if (hasAny(value, ['expensive', 'overcharg', 'price', 'pricing', 'cost', 'billing'])) score += 3;
  if (hasAny(value, ['problem', 'issue', 'slow', 'support', 'complain'])) score += 2;
  return score;
}

function replyAngleFor(text: string, competitor: string) {
  const value = text.toLowerCase();
  if (hasAny(value, ['pricing', 'price', 'cost', 'expens', 'bill', 'refund', 'charge'])) {
    return `Acknowledge the pricing pain, share a plain cost comparison against ${competitor}, and ask which plan limit hurts most.`;
  }
  if (hasAny(value, ['alternative', 'switch', 'leaving', 'replace'])) {
    return `Ask which one feature is driving the switch from ${competitor}, then send a short migration checklist — no hard sell.`;
  }
  if (hasAny(value, ['support', 'slow', 'issue', 'problem', 'bug', 'hate', 'frustrat'])) {
    return `Validate the specific issue, ask how they work around it today, and offer a concrete 5-minute test against ${competitor}.`;
  }
  return `Reply with one useful observation about their workflow, then ask if a side-by-side check against ${competitor} would help.`;
}

export async function findSwitchingLeads(api: Monid, db: Store, chat: string, raw: string, signal: AbortSignal) {
  const target = targetFor(raw);
  if (!target.domain) throw Error('Use a public domain so I can save and report the leads.');
  const name = target.name;
  const queries = [
    `site:reddit.com "${name}" alternative OR switching OR leaving`,
    `site:reddit.com "${name}" pricing OR expensive OR refund OR cancel`,
    `site:reddit.com "${name}" complaints OR hate OR frustrated OR support`,
  ];
  const settled = await Promise.allSettled(queries.map(query => liveSearch(api, query, signal)));
  const hits = settled.flatMap(result => result.status === 'fulfilled' ? result.value.results : []);
  if (!hits.length) throw Error('Live search returned no switching leads. Try again shortly.');
  const seen = new Set<string>();
  const leads: SwitchingLead[] = [];
  for (const hit of hits) {
    if (!hit.url || seen.has(hit.url) || !isReddit(hit.url)) continue;
    seen.add(hit.url);
    const text = `${hit.title} ${hit.snippet}`;
    leads.push({
      title: oneLine(hit.title || 'Untitled thread', 110),
      url: hit.url,
      source: oneLine(hit.source || 'reddit.com', 40),
      date: oneLine(hit.date || '', 40),
      pain_point: oneLine(hit.snippet || hit.title || 'Buyer is looking for an alternative.', 170),
      reply_angle: replyAngleFor(text, name),
      intent_score: intentScore(text),
    });
  }
  leads.sort((a, b) => b.intent_score - a.intent_score);
  const top = leads.slice(0, 5);
  if (!top.length) throw Error('Live search returned no usable leads. Try again shortly.');
  const radar = [
    `BUYER-POACH RADAR · ${name}`,
    ...top.map((lead, index) => `${index + 1}. ${lead.title}\nPain: ${lead.pain_point}\nReply angle: ${lead.reply_angle}\n${lead.url}`),
  ].join('\n');
  const leadsText = [
    `Switching leads for ${name}: ${top.length} Reddit ${top.length === 1 ? 'thread' : 'threads'}.`,
    ...top.map(lead => `${lead.title}\nPain: ${lead.pain_point}\nReply angle: ${lead.reply_angle}\n${lead.url}`),
  ].join('\n\n');
  const summary = withReceipt(radar, 0, 'free');
  const payload = { competitor: name, domain: target.domain, leads: top, cost_micro_usd: 0, receipt: summary.split('\n').at(-1), created_at: new Date().toISOString() };
  db.saveArtifact(chat, target.domain, 'leads', payload);
  return { competitor: name, domain: target.domain, leads: top, cost_micro_usd: 0, summary, card: summary, leadsText };
}
