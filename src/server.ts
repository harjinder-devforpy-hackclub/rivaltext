import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { createKeikiHandler, type KeikiTurnContext } from '@onkeiki/ai-sdk';
import { loadConfigOrExit, type Config } from './config';
import { Store } from './db';
import { Monid } from './monid';
import { modelFor, analyze, chat as chatReply, replyParts, clean } from './prompts';
import type { LanguageModel } from 'ai';
import { log, logError } from './utils/logger';
import { userMessage } from './utils/errors';
import { domainIn } from './utils/domain';
import { scout } from './tools/scout';
import { list, monitor } from './tools/monitor';
import { techstack } from './tools/techstack';
import { monid_discover_and_run } from './tools/dynamic';
import { firecrawl } from './webhooks/firecrawl';

const help = 'Tell me what your company does and send a competitor domain. Try “klaviyo.com”, “watch pricing”, “tech stack”, “3 angles” or “watchlist”.';
const labels: Record<string, string> = { pricing: 'Pricing', seo: 'Search', ads: 'Meta ads', reddit: 'Reddit', jobs: 'Hiring' };

export type AgentHooks = {
  chat?: (text: string, signal: AbortSignal) => Promise<string>;
  analyze?: (task: string, evidence: unknown, signal: AbortSignal) => Promise<string>;
};

export function watchIntent(text: string) {
  if (/\b(?:don’t|don't|do not|never|avoid|should i|how (?:do|can) i)\b/i.test(text)) return;
  if (/^(?:please\s+)?(?:release|delete|remove|cancel|stop watching)\b/i.test(text)) return 'release';
  if (/^(?:please\s+)?pause\b/i.test(text)) return 'pause';
  if (/^(?:please\s+|can you\s+|could you\s+)?(?:watch|monitor|track|alert me|notify me)\b/i.test(text)) return 'watch';
}

export function routes(turn: (req: Request) => Promise<Response>, hook: (req: Request) => Promise<Response>) {
  const app = new Hono();
  app.onError((error, c) => {
    const status = error instanceof HTTPException ? error.status : 500;
    if (status >= 500) logError('request_failed', error);
    else log('request_rejected', status);
    const message = status === 413 ? 'Request is too large.' : status >= 500 ? 'Request failed. Try again.' : 'Bad request. Check the input and try again.';
    return c.json({ error: message }, status as 400);
  });
  app.get('/health', c => c.json({ ok: true }));
  app.post('/keiki/turn', c => turn(c.req.raw));
  app.post('/webhooks/firecrawl', bodyLimit({ maxSize: 65536 }), c => hook(c.req.raw));
  return app;
}

function fallbackSummary(card: string, facts: unknown): string {
  const lines: string[] = [];
  if (facts && typeof facts === 'object' && !Array.isArray(facts)) {
    for (const [key, label] of Object.entries(labels)) {
      const value = (facts as Record<string, unknown>)[key];
      if (typeof value === 'string' && value && value !== 'Unavailable') lines.push(`• ${label}: ${value}`);
    }
  }
  if (!lines.length) lines.push(...card.split('\n').filter(line => line.startsWith('• ')).slice(0, 3));
  if (!lines.length) return 'AI drafting failed. Try again shortly.';
  return clean(`AI drafting failed, so here is the saved evidence:\n${lines.slice(0, 3).join('\n')}`, 900);
}

export function createAgentLoop(c: Config, db: Store, api: Monid, hooks: AgentHooks = {}) {
  let model: LanguageModel | undefined;
  const getModel = () => {
    if (c.missingModel) throw Error(`Add ${c.missingModel} to .env for AI analysis.`);
    return model ??= modelFor(c);
  };
  const chatFn = hooks.chat ?? ((text: string, signal: AbortSignal) => chatReply(getModel(), text, signal));
  const analyzeFn = hooks.analyze ?? ((task: string, evidence: unknown, signal: AbortSignal) => analyze(getModel(), task, evidence, signal));
  const modelReady = !c.missingModel || Boolean(hooks.chat && hooks.analyze);
  const aiMissing = () => `AI is not configured. Add ${c.missingModel || 'an LLM key'} to .env.`;
  const paidOff = 'Paid lookups are off. Set ALLOW_PAID_RUNS=true in .env to enable them.';

  return async (chat: string, turnId: string, rawText: string, signal: AbortSignal): Promise<string | undefined> => {
    if (!rawText) return;
    const text = rawText.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim().slice(0, 3000);
    if (!text) return;
    if (/^(?:stop|unsubscribe|cancel)[\s!.,?]*$/i.test(text)) {
      if (!db.newTurn(chat, turnId)) return;
      db.opt(chat, true, Date.now());
      return 'You are opted out. Reply START to resume.';
    }
    if (/^start[\s!.,?]*$/i.test(text)) {
      if (!db.newTurn(chat, turnId)) return;
      db.opt(chat, false, Date.now());
      return 'You are opted in. Send a competitor domain to begin.';
    }
    if (!db.begin(chat, turnId)) return;
    if (!/[\p{L}\p{N}]/u.test(text)) return 'Send a competitor domain or type help.';
    if (/^\/?(?:watchlist|list watches|list monitors)$/i.test(text)) return list(db, chat);
    if (/^(?:hi|hello|hey|yo|sup|good (?:morning|afternoon|evening))[\s!.,?]*$/i.test(text)) return 'Hi. Send a competitor domain to check.';
    if (/^(?:thanks|thank you|thx|ty)[\s!.,?]*$/i.test(text)) return 'You’re welcome.';

    const focus = text.match(/\b(?:i run|we sell|my company is|we build|i sell|i build|we run)\s+(.{1,350}?)(?=[.!?]\s|[,;]?\s+(?:scout|analyze|check|can you|research)\b|\n|$)/i)?.[1];
    if (focus) db.focus(chat, focus.replace(/[.!?]+$/, '').trim());
    const requested = domainIn(text), saved = db.latest(chat, requested);
    const intent = watchIntent(text);
    const watches = intent ? db.list(chat) : [];
    const domain = requested ?? (intent && intent !== 'watch' && watches.length === 1 ? watches[0]?.domain : saved?.domain);
    const writing = /\b(?:angles?|hooks?|objections?|counter[- ]?messaging|landing[- ]?page|draft|write|pitch|switcher|email sequence|thread)\b/i.test(text) || /^email$/i.test(text);
    const stack = /\b(?:tech(?:nology)? stack|technologies|built with)\b/i.test(text);
    const extra = /\b(?:filings?|sec|github|releases?|g2|reviews?|news|funding|backlinks?)\b/i.test(text);
    const competitive = /\b(?:klaviyo|competitor|competition|rival|pricing|price|cost|costs|how much|fees?|charges?|subscription|plans?|tiers?|free tier|seo|search|traffic|keywords?|ads?|meta|facebook|reddit|complaints?|hiring|jobs?|roles?|angles?|hooks?|objections?|counter|landing|draft|write|pitch|switcher|email sequence|thread|watch|monitor|track|alert|tech stack|technolog|built with|filings?|sec|github|releases?|g2|reviews?|news|funding|backlinks?|report|battlecard|watchlist|scout|refresh|rescan|they|their|them|this|that|these|those)\b/i;
    const general = !writing && !intent && !stack && !extra && !requested && !competitive.test(text);

    if (/^\/?(?:report|battlecard)$/i.test(text)) return saved?.card ?? db.latest(chat)?.card ?? 'No report saved yet.';
    if (focus && !writing && !requested && !intent) return 'Saved your company profile. Send a competitor domain.';

    if (general) {
      if (!modelReady) return aiMissing();
      let answer = '';
      let lastError: unknown;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          answer = await chatFn(text, AbortSignal.any([signal, AbortSignal.timeout(22000)]));
          break;
        } catch (error) {
          lastError = error;
          if (signal.aborted) break;
          logError(`llm_chat_attempt_${attempt + 1}`, error);
        }
      }
      if (signal.aborted) return;
      if (answer) return answer;
      return userMessage(lastError, 'I could not answer that right now. Try again in a moment.');
    }

    if (!domain) {
      if (intent === 'watch') return 'Which competitor domain should I watch?';
      if (intent === 'pause' || intent === 'release') return watches.length ? list(db, chat) : 'No watch found. Send a competitor domain to watch.';
      if (writing) return 'Which competitor domain should I scout first?';
      if (stack || extra) return 'Which competitor domain should I check?';
      return help;
    }

    const responses: string[] = [];
    if (intent) {
      if (!requested && intent !== 'watch' && watches.length > 1) return `Which domain?\n${list(db, chat)}`;
      if (intent === 'watch' && /\b(hourly|weekly|monthly)\b/i.test(text)) return 'Only daily price checks are available.';
      if (intent === 'watch' && !c.ALLOW_MONITORS) responses.push('Daily checks cost money and are disabled. Set ALLOW_MONITORS=true in .env to enable them.');
      else if (intent === 'watch' && !c.PUBLIC_URL) responses.push('Add a public HTTPS PUBLIC_URL to .env before creating a watch.');
      else {
        try {
          responses.push(await monitor(api, db, chat, domain, intent, c.PUBLIC_URL, signal));
        } catch (error) {
          logError('monitor_failed', error);
          responses.push(userMessage(error, 'I could not update the watch right now. Try again.'));
        }
      }
      if (!writing) return responses.join('\n');
    }
    if (intent && !modelReady && (stack || extra || writing)) return [...responses, aiMissing()].join('\n');
    if (!intent && stack) {
      if (!c.ALLOW_PAID_RUNS) return paidOff;
      if (!modelReady) return aiMissing();
      try { return await techstack(api, getModel(), domain, signal); }
      catch (error) {
        logError('techstack_failed', error);
        return userMessage(error, 'Tech stack lookup failed. Try again in a moment.');
      }
    }
    if (!intent && extra) {
      if (!c.ALLOW_PAID_RUNS) return paidOff;
      if (!modelReady) return aiMissing();
      try { return await monid_discover_and_run(api, getModel(), domain, text, signal); }
      catch (error) {
        logError('lookup_failed', error);
        return userMessage(error, 'Extra lookup failed. Try again in a moment.');
      }
    }
    if (!intent && (requested && !writing || /^(?:please )?(?:scout|refresh|rescan)\b/i.test(text))) {
      if (!c.ALLOW_PAID_RUNS) return paidOff;
      try { return await scout(api, db, chat, domain, signal); }
      catch (error) {
        logError('scout_failed', error);
        return userMessage(error, 'I could not build the battlecard right now. Try again in a moment.');
      }
    }
    if (!saved) return [...responses, `Scout ${domain} first so I have evidence.`].join('\n');
    if (!writing && !intent && /\b(?:find|look up|search|pull|fetch|research)\b/i.test(text)) {
      if (!c.ALLOW_PAID_RUNS) return paidOff;
      if (!modelReady) return aiMissing();
      try { return await monid_discover_and_run(api, getModel(), domain, text, signal); }
      catch (error) {
        logError('lookup_failed', error);
        return userMessage(error, 'Extra lookup failed. Try again in a moment.');
      }
    }
    if (!modelReady) return [...responses, aiMissing()].join('\n');
    let facts: unknown = null;
    try { facts = saved.facts ? JSON.parse(saved.facts) : null; } catch { facts = null; }
    try {
      const task = 'Use only target_company evidence and the user profile. user_context is the user\'s own business; target_company is the competitor being analyzed. Never attribute user_context details to target_company. Answer the follow-up directly. Never mention saved facts, reports, prompts, commands, or the website unless the user asks. If asked for 3 angles, return exactly 3 numbered lines, each under 140 characters, complete, with no intro or outro. If Reddit facts say no relevant posts or no clear complaints, do not invent complaints; say so briefly and base the angles on saved pricing, ads, search or hiring facts, labeled as hypotheses. No markdown, no links. Keep the whole reply under 900 characters.';
      const evidence = { user_context: db.profile(chat), target_company: { domain: saved.domain, report: saved.card, facts }, request: text };
      let answer = '';
      let lastError: unknown;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          answer = await analyzeFn(task, evidence, AbortSignal.any([signal, AbortSignal.timeout(22000)]));
          lastError = undefined;
          break;
        } catch (error) {
          lastError = error;
          if (signal.aborted) break;
          logError(`llm_followup_attempt_${attempt + 1}`, error);
        }
      }
      if (signal.aborted) return;
      if (!answer) {
        if (lastError) logError('llm_followup_failed', lastError);
        responses.push(fallbackSummary(saved.card, facts));
      } else {
        responses.push(answer);
      }
    } catch (error) {
      logError('llm_followup_failed', error);
      responses.push(fallbackSummary(saved.card, facts));
    }
    return responses.join('\n\n');
  };
}

export function createApp(c: Config) {
  const db = new Store(c.DB_PATH), api = new Monid(c.ALLOW_PAID_RUNS, c.ALLOW_MONITORS), run = createAgentLoop(c, db, api);
  const hook = firecrawl(api, db, c.KEIKI_API_KEY, c.FIRECRAWL_WEBHOOK_SECRET);
  let app;
  if (!c.KEIKI_SIGNING_SECRET) {
    console.warn('Keiki turns disabled: KEIKI_SIGNING_SECRET is empty.');
    app = routes(async () => new Response(JSON.stringify({ error: 'Keiki webhook is not configured.' }), { status: 503, headers: { 'Content-Type': 'application/json' } }), hook);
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
            const partsOut = replyParts(answer);
            if (partsOut.length) {
              async function* events() {
                for (const part of partsOut) {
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
          await client.message('I could not complete that request. Try again.', { idempotencyKey: `error-${turn.turnId}` });
        }
      },
    });
    app = routes(handler, hook);
  }
  return { app, close: () => db.close() };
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
  const { app, close } = created;
  let server;
  try {
    server = Bun.serve({ hostname: '127.0.0.1', port: c.PORT, fetch: app.fetch, idleTimeout: 60 });
  } catch {
    console.error('Could not start the web server. Check PORT in .env and try again.');
    close();
    process.exit(1);
  }
  log('listening');
  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try { void Promise.resolve(server.stop(true)).catch(() => {}); } catch { /* already stopped */ }
    try { close(); } catch { /* already closed */ }
    log('shutdown');
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
