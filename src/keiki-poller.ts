import { z } from 'zod';
import { clean, replyParts } from './prompts';
import { redact } from './utils/logger';
import { logReason } from './utils/errors';

export const apiBase = 'https://onkeiki.com/api/v1';

const messageSchema = z.object({
  text: z.string().nullish(),
  content: z.string().nullish(),
  messageId: z.string().nullish(),
  silent: z.boolean().nullish(),
  screening: z.object({ flagged: z.boolean() }).nullish(),
}).passthrough();
const turnSchema = z.object({
  turnId: z.string().min(1),
  conversationId: z.string().min(1),
  heldBack: z.boolean().nullish(),
  silent: z.boolean().nullish(),
  quietLoop: z.boolean().nullish(),
  turnToken: z.string().min(1),
  turnUrl: z.string().url().nullish(),
  keiki: z.object({ turnUrl: z.string().url() }).passthrough().nullish(),
  messages: z.array(messageSchema).default([]),
}).passthrough();
const inboxSchema = z.object({
  turn: turnSchema.nullable().default(null),
  event: z.unknown().optional(),
}).passthrough();
type Turn = z.infer<typeof turnSchema>;
export type RunTurn = (chat: string, turnId: string, text: string, signal: AbortSignal) => Promise<string | undefined>;

const errorText = (error: unknown, fallback: string) => redact(error instanceof Error ? error.message : fallback);

/** Abortable sleep. Resolves early when the signal fires. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done, { once: true });
  });
}

const backoff = (attempt: number) => Math.min(1200, 300 * 2 ** attempt) + Math.floor(Math.random() * 150);

export async function pingKeiki(key: string) {
  const response = await fetch(`${apiBase}/harness/ping`, {
    headers: { Authorization: `Bearer ${key}` }, redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error(`Keiki ping failed (${response.status})`);
  const status = z.object({ agentId: z.string(), agents: z.number(), harness: z.string() }).parse(await response.json());
  if (status.agents !== 1 || status.harness !== 'external') throw Error('Keiki key must belong to one external-harness agent');
}

async function handleTurn(turn: Turn, run: RunTurn, signal: AbortSignal) {
  const turnUrl = turn.keiki?.turnUrl ?? turn.turnUrl;
  if (!turnUrl) throw Error('Turn URL missing');
  const parts = turn.messages.filter(message => !message.silent && !message.screening?.flagged);
  const text = parts.map(message => message.text?.trim() ? message.text : message.content ?? '').join('\n').trim();
  console.log(`[keiki] inbound: ${clean(text, 120) || '(empty)'}`);
  const started = Date.now();
  let replied = false;

  const sendStream = async (values: string[]) => {
    const body = values.flatMap(value => [
      { type: 'text-delta', text: clean(value, 1199) },
      { type: 'message-break' },
    ]).map(event => JSON.stringify(event)).join('\n') + '\n';
    let lastError: unknown = Error('Keiki stream failed');
    for (let attempt = 0; attempt < 3; attempt++) {
      let response: Response;
      try {
        response = await fetch(`${turnUrl}/stream`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${turn.turnToken}`, 'Content-Type': 'application/x-ndjson' },
          body,
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
        });
      } catch (error) {
        lastError = error;
        if (attempt === 2) throw error;
        await sleep(backoff(attempt), signal);
        continue;
      }
      await response.body?.cancel().catch(() => {});
      if (response.ok) {
        replied = true;
        return;
      }
      const status = response.status;
      lastError = Error(`Keiki stream failed (${status})`);
      if (status < 500 && status !== 429) throw lastError;
      if (attempt === 2) throw lastError;
      const retryAfter = Number(response.headers.get('retry-after') ?? '0');
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 5) * 1000 : backoff(attempt), signal);
    }
    throw lastError;
  };

  const complete = async (status: 'completed' | 'failed', error?: string) => {
    try {
      const response = await fetch(`${turnUrl}/complete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${turn.turnToken}`, 'Content-Type': 'application/json' },
        redirect: 'error',
        body: JSON.stringify(status === 'completed' ? { status } : { status, error: (error ?? 'turn failed').slice(0, 300) }),
        signal: AbortSignal.timeout(15000),
      });
      await response.body?.cancel().catch(() => {});
      if (!response.ok) console.error(`[keiki] complete failed (${response.status})`);
    } catch (error) {
      console.error(`[keiki] complete failed: ${errorText(error, 'network error')}`);
    }
  };

  try {
    if (turn.silent || turn.quietLoop || !text) {
      console.log(`[keiki] no reply for silent/empty turn (silent=${Boolean(turn.silent)} quietLoop=${Boolean(turn.quietLoop)})`);
      await complete('completed');
      return;
    }
    const chat = 'mcp:' + turn.conversationId;
    const id = chat + ':' + (parts.at(-1)?.messageId ?? turn.turnId);
    const answer = await run(chat, id, text, AbortSignal.any([signal, AbortSignal.timeout(60000)]));
    if (answer) {
      // Keiki replies show no pricing: drop the cost receipt line.
      const withoutPricing = answer.split('\n').filter(line => !/^\s*Cost:.*Follow-ups:/.test(line)).join('\n');
      const partsOut = replyParts(withoutPricing);
      if (partsOut.length) await sendStream(partsOut);
      console.log(`[keiki] sent ${partsOut.length} reply ${partsOut.length === 1 ? 'part' : 'parts'} via one stream`);
    }
    await complete('completed');
    console.log(`[keiki] turn complete in ${Date.now() - started}ms`);
  } catch (error) {
    console.error(`[keiki] turn failed: ${errorText(error, 'turn failed')}`);
    if (!replied && !signal.aborted) {
      try { await sendStream(['I could not finish that request. Try again.']); }
      catch (fallbackError) { console.error(`[keiki] fallback send failed: ${errorText(fallbackError, 'unknown')}`); }
    }
    await complete('failed', 'RivalText could not complete this request.');
  }
}

/** Polls Keiki's inbox until `signal` aborts. Resolves with 'auth' on a 401/403, otherwise 'stopped'. */
export async function pollKeiki(key: string, run: RunTurn, signal: AbortSignal): Promise<'stopped' | 'auth'> {
  console.log('[keiki] inbox connected. Listening for messages.');
  let failures = 0;
  while (!signal.aborted) {
    try {
      const response = await fetch(`${apiBase}/harness/inbox/next?wait=25`, {
        headers: { Authorization: `Bearer ${key}` },
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(35000)]),
      });
      if (response.status === 401 || response.status === 403) {
        await response.body?.cancel().catch(() => {});
        console.error(`[keiki] Keiki rejected the polling request (${response.status}). Check KEIKI_API_KEY.`);
        return 'auth';
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        failures++;
        console.error(`[keiki] Polling failed (${response.status}). Retrying.`);
        await sleep(Math.min(5000, 500 * 2 ** Math.min(failures, 4)) + Math.floor(Math.random() * 200), signal);
        continue;
      }
      failures = 0;
      const inbox = inboxSchema.parse(await response.json());
      if (!inbox.turn) {
        if (inbox.event) console.log('[keiki] reaction event received');
        else await sleep(100, signal);
        continue;
      }
      await handleTurn(inbox.turn, run, signal);
    } catch (error) {
      if (signal.aborted) break;
      failures++;
      console.error(`[keiki] Connection issue: ${logReason(error)} Retrying.`);
      await sleep(Math.min(5000, 500 * 2 ** Math.min(failures, 4)) + Math.floor(Math.random() * 200), signal);
    }
  }
  console.log('[keiki] inbox stopped.');
  return 'stopped';
}
