import { z } from 'zod';
import { loadConfigOrExit } from './config';
import { Store } from './db';
import { Monid } from './monid';
import { createAgentLoop } from './server';
import { clean, replyParts } from './prompts';
import { redact } from './utils/logger';
import { logReason } from './utils/errors';

const apiBase = 'https://onkeiki.com/api/v1';
const messageSchema = z.object({
  text: z.string().optional(),
  content: z.string().optional(),
  messageId: z.string().optional(),
  silent: z.boolean().optional(),
  screening: z.object({ flagged: z.boolean() }).optional(),
}).passthrough();
const turnSchema = z.object({
  turnId: z.string().min(1),
  conversationId: z.string().min(1),
  heldBack: z.boolean().optional(),
  silent: z.boolean().optional(),
  quietLoop: z.boolean().optional(),
  turnToken: z.string().min(1),
  turnUrl: z.string().url().optional(),
  keiki: z.object({ turnUrl: z.string().url() }).passthrough().optional(),
  messages: z.array(messageSchema).default([]),
}).passthrough();
const inboxSchema = z.object({
  turn: turnSchema.nullable().default(null),
  event: z.unknown().optional(),
}).passthrough();
type Turn = z.infer<typeof turnSchema>;

async function ping(key: string) {
  const response = await fetch(`${apiBase}/harness/ping`, {
    headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error(`Keiki ping failed (${response.status})`);
  const status = z.object({ agentId: z.string(), agents: z.number(), harness: z.string() }).parse(await response.json());
  if (status.agents !== 1 || status.harness !== 'external') throw Error('Keiki key must belong to one external-harness agent');
}

async function handleTurn(turn: Turn, run: ReturnType<typeof createAgentLoop>) {
  const turnUrl = turn.keiki?.turnUrl ?? turn.turnUrl;
  if (!turnUrl) throw Error('Turn URL missing');
  const parts = turn.messages.filter(message => !message.silent && !message.screening?.flagged);
  const text = parts.map(message => message.text?.trim() ? message.text : message.content ?? '').join('\n').trim();
  console.log(`[keiki] inbound: ${clean(text, 120) || '(empty)'}`);
  const started = Date.now();
  let replied = false;
  const sendStream = async (values: string[]) => {
    const events = values.flatMap(value => [
      { type: 'text-delta', text: clean(value, 1199) },
      { type: 'message-break' },
    ]).map(event => JSON.stringify(event)).join('\n') + '\n';
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      let response: Response;
      try {
        response = await fetch(`${turnUrl}/stream`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${turn.turnToken}`, 'Content-Type': 'application/x-ndjson' },
          body: events,
          signal: AbortSignal.timeout(15000),
        });
      } catch (error) {
        lastError = error;
        if (attempt === 2) throw error;
        await Bun.sleep(Math.min(1200, 300 * 2 ** attempt) + Math.floor(Math.random() * 150));
        continue;
      }
      await response.body?.cancel();
      if (response.ok) {
        replied = true;
        return;
      }
      const status = response.status;
      lastError = Error(`Keiki stream failed (${status})`);
      if (status < 500 && status !== 429) throw lastError;
      if (attempt === 2) throw lastError;
      const retryAfter = Number(response.headers.get('retry-after') ?? '0');
      const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 5) * 1000 : Math.min(1200, 300 * 2 ** attempt) + Math.floor(Math.random() * 150);
      await Bun.sleep(wait);
    }
    throw lastError instanceof Error ? lastError : Error('Keiki stream failed');
  };
  const complete = async (status: 'completed' | 'failed', error?: string) => {
    const response = await fetch(`${turnUrl}/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${turn.turnToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(status === 'completed' ? { status } : { status, error: (error ?? 'turn failed').slice(0, 300) }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) console.error(`[keiki] complete failed (${response.status})`);
  };
  try {
    if (turn.silent || turn.heldBack || turn.quietLoop || !text) {
      console.log(`[keiki] no reply for silent/held/empty turn (silent=${Boolean(turn.silent)} heldBack=${Boolean(turn.heldBack)} quietLoop=${Boolean(turn.quietLoop)})`);
      await complete('completed');
      return;
    }
    const chat = 'mcp:' + turn.conversationId;
    const id = chat + ':' + (parts.at(-1)?.messageId ?? turn.turnId);
    const answer = await run(chat, id, text, AbortSignal.timeout(60000));
    if (answer) {
      const partsOut = replyParts(answer);
      if (partsOut.length) await sendStream(partsOut);
      console.log(`[keiki] sent ${partsOut.length} reply ${partsOut.length === 1 ? 'part' : 'parts'} via one stream`);
    }
    await complete('completed');
    console.log(`[keiki] turn complete in ${Date.now() - started}ms`);
  } catch (error) {
    const safe = redact(error instanceof Error ? error.message : 'turn failed');
    console.error(`[keiki] turn failed: ${safe}`);
    if (!replied) {
      try { await sendStream(['I could not finish that request. Try again.']); }
      catch (fallbackError) { console.error(`[keiki] fallback send failed: ${redact(fallbackError instanceof Error ? fallbackError.message : 'unknown')}`); }
    }
    await complete('failed', 'RivalText could not complete this request.');
  }
}

async function main() {
  const c = loadConfigOrExit();
  const key = c.KEIKI_API_KEY;
  if (!key) {
    console.error('Missing KEIKI_API_KEY.\nSet KEIKI_API_KEY in .env to connect to Keiki.');
    process.exit(1);
  }
  try { await ping(key); }
  catch (error) { console.error(redact(error instanceof Error ? error.message : 'Keiki ping failed')); process.exit(1); }
  const db = new Store(c.DB_PATH);
  const run = createAgentLoop(c, db, new Monid(c.ALLOW_PAID_RUNS, c.ALLOW_MONITORS));
  const stop = new AbortController();
  let stopping = false;
  const shutdown = () => { stopping = true; stop.abort(); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  console.log('[keiki] inbox connected. Listening for messages.');
  let failures = 0;
  try {
    while (!stopping) {
      try {
        const response = await fetch(`${apiBase}/harness/inbox/next?wait=25`, {
          headers: { Authorization: `Bearer ${key}` },
          redirect: 'error',
          signal: AbortSignal.any([stop.signal, AbortSignal.timeout(35000)]),
        });
        if (response.status === 401 || response.status === 403) {
          console.error(`[keiki] Keiki rejected the polling request (${response.status}). Check KEIKI_API_KEY.`);
          process.exitCode = 1;
          return;
        }
        if (!response.ok) {
          failures++;
          console.error(`[keiki] Polling failed (${response.status}). Retrying.`);
          await Bun.sleep(Math.min(5000, 500 * 2 ** Math.min(failures, 4)) + Math.floor(Math.random() * 200));
          continue;
        }
        failures = 0;
        const inbox = inboxSchema.parse(await response.json());
        if (!inbox.turn) {
          if (inbox.event) console.log('[keiki] reaction event received');
          else await Bun.sleep(100);
          continue;
        }
        await handleTurn(inbox.turn, run);
      } catch (error) {
        if (stopping) break;
        failures++;
        console.error(`[keiki] Connection issue: ${logReason(error)} Retrying.`);
        await Bun.sleep(Math.min(5000, 500 * 2 ** Math.min(failures, 4)) + Math.floor(Math.random() * 200));
      }
    }
  } finally {
    process.off('SIGINT', shutdown);
    process.off('SIGTERM', shutdown);
    db.close();
  }
}

if (import.meta.main) main().catch(error => {
  console.error(`Keiki connection stopped: ${redact(error instanceof Error ? error.message : 'connection error')}`);
  process.exitCode = 1;
});
