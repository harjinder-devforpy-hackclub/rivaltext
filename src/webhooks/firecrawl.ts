import { z } from 'zod';
import { unwrap, type Monid } from '../monid';
import type { Store, Watch } from '../db';
import { clean } from '../prompts';
import { push } from '../keiki';
import { logError, redact } from '../utils/logger';
import { snapshotFacts } from '../tools/intel';
import { recommendedCounterMove } from '../tools/vulnerability';

const hint = z.object({ type: z.literal('monitor.check.completed'), id: z.uuid(), data: z.tuple([z.object({ monitorId: z.uuid(), checkId: z.uuid() })]) });
export function parseHint(body: unknown) {
  const parsed = hint.safeParse(body);
  if (parsed.success && parsed.data.id === parsed.data.data[0].checkId) return parsed.data.data[0];
}
const check = z.object({ id: z.uuid(), monitorId: z.uuid(), status: z.string(), summary: z.object({ changed: z.number().int().nonnegative() }) });
const page = z.object({ url: z.string(), status: z.string(), judgment: z.object({ meaningful: z.boolean(), reason: z.string().optional() }).nullish() });
const details = check.extend({ pages: z.array(page).default([]) });
// Monid returns the list as { items } on a live monitor and as { success, data } in the webhook path.
const checkList = z.union([
  z.object({ success: z.literal(true), data: z.array(check) }).transform(x => x.data),
  z.object({ items: z.array(check) }).transform(x => x.items),
]);
export function verifiedReason(raw: unknown, monitorId: string, checkId: string, domain: string) {
  const { data } = z.object({ success: z.literal(true), data: details }).parse(raw);
  if (data.monitorId !== monitorId || data.id !== checkId || data.status !== 'completed' || !data.summary.changed) return;
  const changed = data.pages.find(p => p.url.replace(/\/$/, '') === `https://${domain}/pricing` && p.status === 'changed' && p.judgment?.meaningful === true);
  if (changed) return clean(changed.judgment?.reason || 'A price or free-tier limit changed.', 350);
}
const json = (status: number, error: string) => new Response(JSON.stringify({ error }), { status, headers: { 'Content-Type': 'application/json' } });

type Outcome = 'busy' | 'quiet' | 'sent';

// Verifies one finished check and sends the Keiki alert if a price or free-tier limit changed.
// Throws when the alert could not be sent, so the caller can retry.
function watchDelivery(api: Monid, db: Store, key: string) {
  const busy = new Set<string>();
  const last = new Map<string, number>();
  return async (watch: Watch, checkId: string): Promise<Outcome> => {
    const monitorId = watch.id;
    if (busy.has(monitorId) || Date.now() - (last.get(monitorId) ?? 0) < 2000) return 'busy';
    busy.add(monitorId); last.set(monitorId, Date.now());
    let claimed = false;
    try {
      const listing = unwrap(await api.run('checks', { pathParams: { monitorId }, queryParams: { limit: 10 } }));
      const data = checkList.parse(listing);
      const found = data.find(c => c.monitorId === monitorId && c.id === checkId);
      if (!found || found.status !== 'completed' || found.summary.changed === 0) return 'quiet';
      const verified = unwrap(await api.run('detail', { pathParams: { monitorId, checkId } }));
      const reason = verifiedReason(verified, monitorId, checkId, watch.domain);
      if (!reason) return 'quiet';
      db.recordChange(watch.domain, monitorId, checkId, reason);
      if (!db.claim(monitorId, checkId)) return 'quiet';
      claimed = true;
      const target = watch.chat.startsWith('mcp:') ? watch.chat.slice(4) : watch.chat;
      const saved = db.latestAny(watch.domain);
      const counterMove = recommendedCounterMove(watch.domain, reason, saved ? snapshotFacts(saved) : {});
      await push(key, target, `RIVAL ALERT · ${watch.domain}\n${reason}\nRecommended Counter-Move: ${counterMove}`, `alert-${monitorId}-${checkId}`);
      db.delivered(monitorId, checkId);
      claimed = false;
      return 'sent';
    } catch (error) {
      if (claimed) {
        try {
          db.release(monitorId, checkId);
          db.alertFailed(monitorId, redact(error instanceof Error ? error.message : String(error)));
        } catch { /* best effort */ }
      }
      throw error;
    } finally { busy.delete(monitorId); }
  };
}

export function firecrawl(api: Monid, db: Store, key: string, secret = '') {
  const deliver = watchDelivery(api, db, key);
  return async (request: Request) => {
    const quiet = () => new Response(null, { status: 204 });
    if (secret) {
      const header = request.headers.get('x-webhook-secret') ?? request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
      if (header !== secret) return json(401, 'Webhook authentication failed.');
    }
    let body: unknown;
    try { body = await request.json(); }
    catch { return json(400, 'Invalid JSON body.'); }
    const event = parseHint(body);
    if (!event) return json(400, 'Invalid webhook payload.');
    const { monitorId, checkId } = event;
    const watch = db.active(monitorId);
    if (!watch || db.seen(monitorId, checkId) || watch.last_check_id === checkId) return quiet();
    if (!key || watch.chat === 'local-terminal') return json(503, 'Alert delivery is not configured.');
    try {
      const outcome = await deliver(watch, checkId);
      return outcome === 'busy' ? new Response(null, { status: 429, headers: { 'Retry-After': '2' } }) : quiet();
    } catch (error) {
      logError('alert_verification_or_delivery_failed', error);
      return json(503, 'Alert delivery failed. Retry later.');
    }
  };
}

// Local mode: no public webhook is needed. Check each active watch on a timer.
// Local terminal chats cannot receive Keiki alerts, so they are skipped.
export function startWatchPoller(api: Monid, db: Store, key: string, everyMs = 10 * 60 * 1000) {
  const deliver = watchDelivery(api, db, key);
  const handled = new Set<string>();
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      for (const watch of db.allWatches()) {
        if (watch.status !== 'active' || watch.chat === 'local-terminal') continue;
        try {
          const listing = unwrap(await api.run('checks', { pathParams: { monitorId: watch.id }, queryParams: { limit: 5 } }));
          const data = checkList.parse(listing);
          for (const found of data) {
            const id = `${watch.id}:${found.id}`;
            if (found.status !== 'completed' || found.summary.changed === 0 || handled.has(id) || db.seen(watch.id, found.id)) continue;
            const current = db.active(watch.id);
            if (!current) break;
            // Each check gets one attempt. Only a busy watch is tried again on the next tick.
            handled.add(id);
            try {
              if (await deliver(current, found.id) === 'busy') handled.delete(id);
            } catch (error) {
              logError('watch_alert_failed', error);
            }
          }
        } catch (error) {
          logError('watch_poll_failed', error);
        }
      }
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), everyMs);
  return () => clearInterval(timer);
}
