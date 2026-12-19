import type { Store } from '../db';
import { brand, normalize } from '../utils/domain';
import { labels, type Facts, type Signal } from './report';

export type Snapshot = {
  domain: string;
  card: string;
  cost_micro_usd: number | null;
  created: string;
  facts: string | null;
};

export function parseFacts(raw: string | null): Partial<Facts> {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const facts: Partial<Facts> = {};
    for (const signal of Object.keys(labels) as Signal[]) {
      const item = (value as Record<string, unknown>)[signal];
      if (typeof item === 'string') facts[signal] = item;
    }
    return facts;
  } catch {
    return {};
  }
}

export function snapshotSummary(snapshot: Snapshot): string {
  if (!snapshot.facts) return '';
  try {
    const value = JSON.parse(snapshot.facts);
    return value && typeof value === 'object' && typeof (value as Record<string, unknown>).summary === 'string'
      ? (value as Record<string, string>).summary!
      : '';
  } catch {
    return '';
  }
}

export function snapshotFacts(snapshot: Snapshot): Facts {
  const stored = parseFacts(snapshot.facts);
  const facts = {} as Facts;
  for (const signal of Object.keys(labels) as Signal[]) {
    if (stored[signal]) {
      facts[signal] = stored[signal]!;
      continue;
    }
    const line = snapshot.card.split(/\r?\n/).find(item => item.startsWith(`• ${labels[signal]}:`));
    facts[signal] = line ? line.slice(`• ${labels[signal]}:`.length).trim() : 'Unavailable';
  }
  return facts;
}

export function createdMs(created: string) {
  const time = Date.parse(created.includes('T') ? created : `${created.replace(' ', 'T')}Z`);
  return Number.isFinite(time) ? time : 0;
}

export function isFresh(snapshot: Snapshot, maxHours = 24) {
  const time = createdMs(snapshot.created);
  return time > 0 && Date.now() - time <= maxHours * 3_600_000;
}

export function targetFor(raw: string) {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  try {
    const domain = normalize(cleaned);
    return { domain, name: brand(domain) };
  } catch {
    const name = cleaned.replace(/[^\p{L}\p{N} .&_-]/gu, '').trim().slice(0, 60);
    return { domain: null, name };
  }
}

export function freshSnapshot(db: Store, chat: string, domain: string, maxHours = 24): Snapshot | undefined {
  const snapshot = db.latest(chat, domain);
  return snapshot && isFresh(snapshot, maxHours) ? snapshot : undefined;
}
