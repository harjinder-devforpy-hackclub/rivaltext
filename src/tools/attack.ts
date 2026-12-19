import type { Store } from '../db';
import type { Monid } from '../monid';
import { brand, normalize } from '../utils/domain';
import { clean, clip } from '../prompts';
import { scout } from './scout';
import { freshSnapshot, snapshotFacts, type Snapshot } from './intel';
import { labels, type Signal } from './report';
import { liveSearch } from './search';
import { withReceipt } from './receipt';

type Weakness = { signal: Signal; label: string; evidence: string };

function oneLine(value: string, limit: number) {
  return clip(clean(value, limit * 2).replace(/\s+/g, ' ').trim(), limit);
}

function hookFor(name: string, weakness: Weakness | undefined, index: number) {
  const signal = weakness?.signal;
  if (signal === 'pricing') return `Still paying for ${name}? See the transparent-pricing alternative in 5 minutes.`;
  if (signal === 'reddit') return `Tired of the same ${name} complaint? Here is the switch checklist teams wish they had sooner.`;
  if (signal === 'ads') return `${name} keeps running the same ads. Here is the angle they are missing.`;
  if (signal === 'jobs') return `${name} is hiring hard. Here is why buyers are quietly checking alternatives.`;
  if (signal === 'seo') return `Searching for a ${name} alternative? Compare the facts before you commit.`;
  return index === 0 ? `The ${name} alternative built for teams that want a cleaner switch.` : `Switch from ${name} without the migration headache.`;
}

export async function generateAttackPack(api: Monid, db: Store, chat: string, raw: string, signal: AbortSignal) {
  const domain = normalize(raw), name = brand(domain);
  const displayName = name.charAt(0).toUpperCase() + name.slice(1);
  let snapshot: Snapshot | undefined = freshSnapshot(db, chat, domain);
  let mode: 'cached' | 'live' = 'cached';
  let cost = 0;
  const complaintSearch = liveSearch(api, `"${displayName}" customer complaints alternatives reddit`, signal).catch(() => null);
  if (!snapshot) {
    await scout(api, db, chat, domain, signal);
    snapshot = db.latest(chat, domain) ?? undefined;
    if (!snapshot) throw Error('Attack pack data was not saved.');
    mode = 'live';
    cost = snapshot.cost_micro_usd ?? 0;
  }
  const facts = snapshotFacts(snapshot);
  const search = await complaintSearch;
  const complaints = (search?.results ?? []).slice(0, 3).map(hit => ({
    title: oneLine(hit.title || 'Customer complaint', 100),
    quote: oneLine(hit.snippet || hit.title || '', 150),
    url: hit.url,
  })).filter(item => item.quote);
  const order: Signal[] = ['reddit', 'pricing', 'ads', 'seo', 'jobs'];
  const weaknesses: Weakness[] = order
    .filter(signal => facts[signal] && facts[signal] !== 'Unavailable')
    .slice(0, 3)
    .map(signal => ({ signal, label: labels[signal], evidence: oneLine(facts[signal], 140) }));
  if (!weaknesses.length) throw Error('No verified battlecard signals are saved yet. Run the battlecard first.');
  while (weaknesses.length < 3) {
    weaknesses.push({ signal: order[weaknesses.length]!, label: labels[order[weaknesses.length]!], evidence: facts[order[weaknesses.length]!] });
  }
  const hooks = [hookFor(displayName, weaknesses[0], 0), hookFor(displayName, weaknesses[1] ?? weaknesses[0], 1)];
  const headline = `Switch from ${displayName} — clearer pricing, faster migration, no lock-in.`;
  const bullets = [
    `Fix the biggest gap first: ${weaknesses[0]!.label.toLowerCase()} — ${oneLine(weaknesses[0]!.evidence, 70)}`,
    `Built for switchers: a white-glove import and a side-by-side proof against ${displayName}.`,
    `No surprises: transparent pricing and a 5-minute demo of the difference.`,
  ];
  const summaryBody = [
    `INSTANT ATTACK PACK · ${domain.toUpperCase()}`,
    `• Top 3 verified weaknesses:`,
    ...weaknesses.map((item, index) => `${index + 1}. ${item.label}: ${item.evidence}`),
    `• Ad hooks:`,
    ...hooks.map((hook, index) => `${index + 1}. ${hook}`),
    `• Landing page hero:`,
    `Headline: ${headline}`,
    ...bullets.map(item => `• ${item}`),
    ...(complaints.length ? [`• Live customer complaints:`, ...complaints.map(item => `- ${item.title}: ${item.quote}`)] : []),
  ].join('\n');
  const summary = withReceipt(summaryBody, cost, mode);
  const payload = {
    domain, competitor: displayName, weaknesses, hooks,
    landing: { headline, bullets },
    complaints, cost_micro_usd: cost, receipt: summary.split('\n').at(-1),
    created_at: new Date().toISOString(),
  };
  db.saveArtifact(chat, domain, 'attack', payload);
  return { domain, competitor: displayName, weaknesses, hooks, landing: payload.landing, complaints, cost_micro_usd: cost, summary, card: summary };
}
