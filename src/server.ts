import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { createKeikiHandler, type KeikiTurnContext } from '@onkeiki/ai-sdk';
import { loadConfigOrExit, type Config } from './config';
import { Store } from './db';
import { Monid } from './monid';
import { modelFor, clean, replyParts } from './prompts';
import { runAgent } from './agent';
import type { LanguageModel } from 'ai';
import { log, logError } from './utils/logger';
import { userMessage } from './utils/errors';
import { firecrawl, startWatchPoller } from './webhooks/firecrawl';
import { reportResponse, csvResponse, compareResponse } from './report-page';
import { dashboardResponse, telemetryResponse } from './dashboard';
import { pingKeiki, pollKeiki, sleep } from './keiki-poller';
import { redact } from './utils/logger';

const labels: Record<string, string> = { pricing: 'Pricing', seo: 'Search', ads: 'Meta ads', reddit: 'Reddit', jobs: 'Hiring' };

export type AgentHooks = {
  model?: LanguageModel;
  run?: (chat: string, text: string, signal: AbortSignal) => Promise<string>;
};

export function routes(turn: (req: Request) => Promise<Response>, hook: (req: Request) => Promise<Response>, db?: Store) {
  const app = new Hono();
  app.onError((error, c) => {
    const status = error instanceof HTTPException ? error.status : 500;
    if (status >= 500) logError('request_failed', error);
    else log('request_rejected', status);
    const message = status === 413 ? 'Request is too large.' : status >= 500 ? 'Request failed. Try again.' : 'Bad request. Check the input and try again.';
    return c.json({ error: message }, status as 400);
  });
  app.get('/health', c => c.json({ ok: true }));
  app.get('/', () => dashboardResponse(db));
  app.get('/api/telemetry', () => telemetryResponse(db));
  app.post('/api/clear', c => {
    if (!db) return c.json({ error: 'No database.' }, 503);
    db.clearDashboardData();
    log('dashboard_cleared');
    return c.json({ ok: true });
  });
  app.get('/report/:file', c => {
    const file = c.req.param('file');
    if (file.toLowerCase().endsWith('.csv')) return csvResponse(db, file.slice(0, -4));
    return reportResponse(db, file);
  });
  app.get('/compare/:a/:b', c => compareResponse(db, c.req.param('a'), c.req.param('b')));
  app.post('/keiki/turn', c => turn(c.req.raw));
  app.post('/webhooks/firecrawl', bodyLimit({ maxSize: 65536 }), c => hook(c.req.raw));
  return app;
}

function fallbackSummary(saved: { card: string; facts: string | null } | undefined): string {
  if (!saved) return 'I could not answer that right now. Try again in a moment.';
  let facts: unknown = null;
  try { facts = saved.facts ? JSON.parse(saved.facts) : null; } catch { facts = null; }
  const lines: string[] = [];
  if (facts && typeof facts === 'object' && !Array.isArray(facts)) {
    for (const [key, label] of Object.entries(labels)) {
      const value = (facts as Record<string, unknown>)[key];
      if (typeof value === 'string' && value && value !== 'Unavailable') lines.push(`• ${label}: ${value}`);
    }
  }
  if (!lines.length) lines.push(...saved.card.split('\n').filter(line => line.startsWith('• ')).slice(0, 3));
  if (!lines.length) return 'I could not answer that right now. Try again in a moment.';
  return clean(`AI drafting failed, so here is the saved evidence:\n${lines.slice(0, 3).join('\n')}`, 900);
}

export function createAgentLoop(c: Config, db: Store, api: Monid, hooks: AgentHooks = {}) {
  let model: LanguageModel | undefined;
  const getModel = () => {
    if (c.missingModel) throw Error(`Add ${c.missingModel} to .env for AI analysis.`);
    return model ??= hooks.model ?? modelFor(c);
  };
  const modelReady = Boolean(hooks.run || hooks.model || !c.missingModel);
  const aiMissing = () => `AI is not configured. Add ${c.missingModel || 'an LLM key'} to .env.`;

  return async (chat: string, turnId: string, rawText: string, signal: AbortSignal): Promise<string | undefined> => {
    if (!rawText) return;
    const text = rawText.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim().slice(0, 3000);
    if (!text) return;
    const channel = chat.startsWith('local') ? 'Local terminal' : 'Keiki';
    const startTurnRow = () => {
      try { return db.startTurn({ chat, turnId, message: text, channel }); } catch { return null; }
    };
    if (/^(?:stop|unsubscribe|cancel)[\s!.,?]*$/i.test(text)) {
      if (!db.newTurn(chat, turnId)) return;
      const turnRow = startTurnRow();
      db.opt(chat, true, Date.now());
      if (turnRow !== null) { try { db.finishTurn(turnRow, { status: 'completed', latencyMs: 0, costMicroUsd: 0 }); } catch { /* telemetry is best effort */ } }
      return 'You are opted out. Reply START to resume.';
    }
    if (/^start[\s!.,?]*$/i.test(text)) {
      if (!db.newTurn(chat, turnId)) return;
      const turnRow = startTurnRow();
      db.opt(chat, false, Date.now());
      if (turnRow !== null) { try { db.finishTurn(turnRow, { status: 'completed', latencyMs: 0, costMicroUsd: 0 }); } catch { /* telemetry is best effort */ } }
      return 'You are opted in. Send a competitor domain to begin.';
    }
    if (!db.begin(chat, turnId)) return;
    db.addMessage(chat, 'user', text);
    const startedAt = Date.now();
    const spendBefore = db.spendForChat(chat);
    const turnRow = startTurnRow();
    let answer = '';
    if (!modelReady) answer = aiMissing();
    else {
      let lastError: unknown;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          answer = hooks.run
            ? await hooks.run(chat, text, AbortSignal.any([signal, AbortSignal.timeout(40000)]))
            : await runAgent(c, db, api, getModel(), chat, text, AbortSignal.any([signal, AbortSignal.timeout(40000)]), turnId);
          lastError = undefined;
          break;
        } catch (error) {
          lastError = error;
          if (signal.aborted) break;
          logError(`agent_attempt_${attempt + 1}`, error);
        }
      }
      if (signal.aborted) {
        if (turnRow !== null) { try { db.finishTurn(turnRow, { status: 'error', latencyMs: Date.now() - startedAt, costMicroUsd: Math.max(0, db.spendForChat(chat) - spendBefore) }); } catch { /* telemetry is best effort */ } }
        return;
      }
      if (!answer) {
        if (lastError) logError('agent_failed', lastError);
        const saved = db.snapshots(chat, 1)[0];
        answer = saved ? fallbackSummary(saved) : userMessage(lastError, 'I could not answer that right now. Try again in a moment.');
      }
    }
    if (!answer) answer = 'I could not answer that right now. Try again.';
    if (turnRow !== null) {
      try {
        db.finishTurn(turnRow, {
          status: 'completed', latencyMs: Math.max(0, Date.now() - startedAt),
          costMicroUsd: Math.max(0, db.spendForChat(chat) - spendBefore), domain: db.latest(chat)?.domain ?? null,
        });
      } catch { /* telemetry is best effort */ }
    }
    db.addMessage(chat, 'assistant', answer);
    return answer;
  };
}

export function createApp(c: Config) {
  const db = new Store(c.DB_PATH), api = new Monid(c.ALLOW_PAID_RUNS, c.ALLOW_MONITORS), run = createAgentLoop(c, db, api);
  const hook = firecrawl(api, db, c.KEIKI_API_KEY, c.FIRECRAWL_WEBHOOK_SECRET);
  let app;
  if (!c.KEIKI_SIGNING_SECRET) {
    console.warn('Keiki turns disabled: KEIKI_SIGNING_SECRET is empty.');
    app = routes(async () => new Response(JSON.stringify({ error: 'Keiki webhook is not configured.' }), { status: 503, headers: { 'Content-Type': 'application/json' } }), hook, db);
  } else {
    const handler = createKeikiHandler({
      signingSecret: c.KEIKI_SIGNING_SECRET,
      onOptStatusChanged(event) {
        const time = Date.parse(event.occurredAt);
        if (Number.isFinite(time)) db.opt(event.conversationId, event.optedOut, time);
      },
      async onTurn({ turn, client, abortSignal }: KeikiTurnContext) {
        if (turn.silent || turn.quietLoop || abortSignal.aborted) return;
        const text = turn.messages
          .filter(m => !m.silent && !m.screening?.flagged)
          .map(m => (m.text ?? (m as { content?: string }).content ?? '').trim())
          .filter(Boolean).join('\n').trim();
        try {
          const answer = await run(turn.conversationId, turn.turnId, text, abortSignal);
          if (answer && !abortSignal.aborted) {
            const chunks = replyParts(answer);
            if (chunks.length) {
              async function* events() {
                for (const part of chunks) {
                  yield { type: 'text-delta' as const, text: part };
                  yield { type: 'message-break' as const };
                }
              }
              const result = await client.stream(events());
              if (!result.ok) throw Error('Reply declined');
            }
          }
        } catch (error) {
          if (abortSignal.aborted) return;
          logError('turn_work_failed', error);
          await client.message('I could not complete that request. Try again.', { idempotencyKey: `error-${turn.turnId}` })
            .catch(sendError => logError('turn_error_reply_failed', sendError));
        }
      },
    });
    app = routes(handler, hook, db);
  }
  return { app, run, close: () => db.close(), startWatches: () => startWatchPoller(api, db, c.KEIKI_API_KEY) };
}

export function appFor(c: Config) {
  return createApp(c).app;
}

if (import.meta.main) {
  const c = loadConfigOrExit();
  if (!c.KEIKI_API_KEY) log('Keiki proactive alerts are unavailable until KEIKI_API_KEY is set');
  if (c.missingModel) log(`AI analysis is unavailable until ${c.missingModel} is set`);
  let created: ReturnType<typeof createApp>;
  try {
    created = createApp(c);
  } catch (error) {
    console.error(userMessage(error, 'Cannot start RivalText. Check .env and try again.'));
    process.exit(1);
  }
  const { app, run, close, startWatches } = created;
  let server;
  try {
    server = Bun.serve({ hostname: '127.0.0.1', port: c.PORT, fetch: app.fetch, idleTimeout: 60 });
  } catch {
    console.error('Could not start the web server. Check PORT in .env and try again.');
    close();
    process.exit(1);
  }
  log('listening');
  const stopWatches = c.ALLOW_MONITORS && c.KEIKI_API_KEY ? startWatches() : () => {};
  const stop = new AbortController();
  let poller: Promise<unknown> = Promise.resolve();
  if (c.KEIKI_API_KEY) {
    const key = c.KEIKI_API_KEY;
    poller = pingKeiki(key)
      .then(() => pollKeiki(key, run, stop.signal))
      .catch(error => console.error(`Keiki polling not started: ${redact(error instanceof Error ? error.message : 'connection error')}`));
  }
  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    stop.abort();
    stopWatches();
    try { await server.stop(true); } catch { /* already stopped */ }
    await Promise.race([poller, sleep(5000)]);
    try { close(); } catch { /* already closed */ }
    log('shutdown');
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}
