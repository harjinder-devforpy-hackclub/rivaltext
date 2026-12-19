import type { Store } from '../db';
import type { Monid } from '../monid';
import { brand, normalize } from '../utils/domain';
import { scout } from './scout';
import { freshSnapshot, snapshotFacts, type Snapshot } from './intel';
import { labels, type Facts, type Signal } from './report';
import { withReceipt } from './receipt';
import { vulnerabilityFor } from './vulnerability';

type Side = 'a' | 'b' | null;

function compact(text: string, limit = 115) {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > limit ? `${clean.slice(0, limit - 1).trim()}…` : clean;
}

function compactNumber(value: string | undefined) {
  if (!value) return undefined;
  const match = value.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*([kmb])?/i);
  if (!match) return undefined;
  const base = Number(match[1]);
  if (!Number.isFinite(base)) return undefined;
  const multiplier = match[2]?.toLowerCase() === 'b' ? 1e9 : match[2]?.toLowerCase() === 'm' ? 1e6 : match[2]?.toLowerCase() === 'k' ? 1e3 : 1;
  return base * multiplier;
}

function moneyValue(fact: string) {
  const match = fact.match(/\$\s?(\d[\d,]*(?:\.\d+)?)/);
  return match ? Number(match[1]!.replace(/,/g, '')) : undefined;
}

function firstCount(fact: string) {
  return compactNumber(fact.match(/(\d[\d,.]*\s*[kmb]?)/i)?.[1]);
}

function edgeFor(signal: Signal, a: Facts, b: Facts): { side: Side; reason: string } {
  const fa = a[signal], fb = b[signal];
  if ((!fa || fa === 'Unavailable') && (!fb || fb === 'Unavailable')) return { side: null, reason: 'no data' };
  if ((!fa || fa === 'Unavailable') !== (!fb || fb === 'Unavailable')) return { side: !fa || fa === 'Unavailable' ? 'b' : 'a', reason: 'has live data' };
  if (signal === 'pricing') {
    const af = /\bfree\b/i.test(fa), bf = /\bfree\b/i.test(fb);
    if (af !== bf) return { side: af ? 'a' : 'b', reason: af ? 'has a free tier' : 'has a free tier' };
    const pa = moneyValue(fa), pb = moneyValue(fb);
    if (pa !== undefined && pb !== undefined && pa !== pb) return { side: pa < pb ? 'a' : 'b', reason: 'lower entry price' };
  }
  if (signal === 'seo') {
    const na = compactNumber(fa.match(/~?([\d,.]+\s*[kmb]?)\s*organic/i)?.[1]), nb = compactNumber(fb.match(/~?([\d,.]+\s*[kmb]?)\s*organic/i)?.[1]);
    if (na !== undefined && nb !== undefined && na !== nb) return { side: na > nb ? 'a' : 'b', reason: 'more organic traffic' };
  }
  if (signal === 'ads') {
    const na = firstCount(fa), nb = firstCount(fb);
    if (na !== undefined && nb !== undefined && na !== nb) return { side: na > nb ? 'a' : 'b', reason: 'more active ads' };
  }
  if (signal === 'reddit') {
    const ma = fa.match(/(\d+)\s+posts?\s+mention/i)?.[1], mb = fb.match(/(\d+)\s+posts?\s+mention/i)?.[1];
    const ca = fa.match(/(\d+)\s+flags?\s+complaints/i)?.[1], cb = fb.match(/(\d+)\s+flags?\s+complaints/i)?.[1];
    if (ma && mb && ca && cb) {
      const ra = Number(ca) / Math.max(1, Number(ma)), rb = Number(cb) / Math.max(1, Number(mb));
      if (ra !== rb) return { side: ra < rb ? 'a' : 'b', reason: 'fewer complaint signals' };
    }
  }
  if (signal === 'jobs') {
    const na = firstCount(fa), nb = firstCount(fb);
    if (na !== undefined && nb !== undefined && na !== nb) return { side: na > nb ? 'a' : 'b', reason: 'more hiring momentum' };
  }
  return { side: null, reason: 'close call' };
}

function anglesFor(a: string, b: string, fa: Facts, fb: Facts): string[] {
  const aReddit = fa.reddit !== 'Unavailable' ? fa.reddit : fa.pricing;
  const bReddit = fb.reddit !== 'Unavailable' ? fb.reddit : fb.pricing;
  const aWeak = fa.ads !== 'Unavailable' ? fa.ads : fa.jobs;
  const bWeak = fb.ads !== 'Unavailable' ? fb.ads : fb.jobs;
  return [
    `Run a “switch from ${a} / ${b}” comparison page using the sharpest verified gap: ${a} — ${compact(aReddit, 75)}; ${b} — ${compact(bReddit, 75)}.`,
    `Target ads at buyers already searching for alternatives: lead with transparent pricing against ${compact(aWeak, 55)} and ${compact(bWeak, 55)}.`,
    `Win the migration lane: offer a white-glove import and a 5-minute side-by-side proof against ${brand(a)} and ${brand(b)}.`,
  ];
}

export function comparisonCard(a: string, b: string, fa: Facts, fb: Facts) {
  const header = `${a.toUpperCase()} vs ${b.toUpperCase()} — head-to-head`;
  const lines = (Object.keys(labels) as Signal[]).map(signal => {
    const edge = edgeFor(signal, fa, fb);
    const winner = edge.side === 'a' ? a : edge.side === 'b' ? b : 'even';
    return `• ${labels[signal]} — edge: ${winner} (${edge.reason}): ${a}: ${compact(fa[signal])} | ${b}: ${compact(fb[signal])}`;
  });
  const angles = anglesFor(a, b, fa, fb);
  const va = vulnerabilityFor(fa), vb = vulnerabilityFor(fb);
  return `${header}\n\nVulnerability: ${a} ${va.label} | ${b} ${vb.label}\n${lines.join('\n')}\n\n• 3 ways to beat both:\n${angles.map((angle, index) => `${index + 1}. ${angle}`).join('\n')}`;
}

async function side(api: Monid, db: Store, chat: string, domain: string, signal: AbortSignal): Promise<{ snapshot: Snapshot; cached: boolean }> {
  const fresh = freshSnapshot(db, chat, domain);
  if (fresh) return { snapshot: fresh, cached: true };
  await scout(api, db, chat, domain, signal);
  const saved = db.latest(chat, domain);
  if (!saved) throw Error('Comparison data was not saved.');
  return { snapshot: saved, cached: false };
}

export async function compareCompetitors(api: Monid, db: Store, chat: string, rawA: string, rawB: string, signal: AbortSignal) {
  const a = normalize(rawA), b = normalize(rawB);
  if (a === b) throw Error('Pick two different domains to compare.');
  const [left, right] = await Promise.all([side(api, db, chat, a, signal), side(api, db, chat, b, signal)]);
  const fa = snapshotFacts(left.snapshot), fb = snapshotFacts(right.snapshot);
  const costs = [left, right].filter(item => !item.cached).map(item => item.snapshot.cost_micro_usd);
  let cost: number | null = 0;
  for (const value of costs) {
    if (value == null) { cost = null; break; }
    cost += value;
  }
  const bothCached = left.cached && right.cached;
  const card = withReceipt(comparisonCard(a, b, fa, fb), cost, bothCached ? 'cached' : 'live');
  return {
    domainA: a, domainB: b,
    left: { domain: a, facts: fa, cached: left.cached, cost_micro_usd: left.cached ? 0 : left.snapshot.cost_micro_usd },
    right: { domain: b, facts: fb, cached: right.cached, cost_micro_usd: right.cached ? 0 : right.snapshot.cost_micro_usd },
    cost_micro_usd: cost,
    cached: { a: left.cached, b: right.cached },
    card,
    summary: card,
  };
}
