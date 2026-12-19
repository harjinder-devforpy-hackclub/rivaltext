import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { createKeikiHandler, type KeikiTurnContext } from '@onkeiki/ai-sdk';
import { loadConfigOrExit, type Config } from './config';
import { Store } from './db';
import { Monid } from './monid';
import { modelFor, analyze, chat as chatReply, replyParts } from './prompts';
import type { LanguageModel } from 'ai';
import { log, redact } from './utils/logger';
import { domainIn } from './utils/domain';
import { scout } from './tools/scout';
import { list, monitor } from './tools/monitor';
import { techstack } from './tools/techstack';
import { monid_discover_and_run } from './tools/dynamic';
import { firecrawl } from './webhooks/firecrawl';

const help = 'Tell me what your company does and send a competitor domain. Try “klaviyo.com”, “watch pricing”, “tech stack”, “3 angles” or “watchlist”.';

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
  app.onError((_error, c) => { log('request_failed', 500); return c.text('Request failed', 500); });
  app.get('/health', c => c.json({ ok: true }));
  app.post('/keiki/turn', c => turn(c.req.raw));
  app.post('/webhooks/firecrawl', bodyLimit({ maxSize: 65536 }), c => hook(c.req.raw));
  return app;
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
  return async (chat: string, turnId: string, rawText: string, signal: AbortSignal): Promise<string | undefined> => {
    if (!rawText) return;
    const text = rawText.trim().slice(0, 3000);
    if (/^stop$/i.test(text)) {
      if (!db.begin(chat, turnId)) return;
      db.opt(chat, true, Date.now());
      return 'You are opted out. Reply START to resume.';
    }
    if (/^start$/i.test(text)) {
      db.begin(chat, turnId);
      db.opt(chat, false, Date.now());
      return 'You are opted in. Send a competitor domain to begin.';
    }
    if (!db.begin(chat, turnId)) return;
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
      if (!modelReady) return `AI unavailable. Check ${c.missingModel} in .env.`;
      try {
        const started = Date.now();
        let answer = '';
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            answer = await chatFn(text, AbortSignal.any([signal, AbortSignal.timeout(22000)]));
            break;
          } catch (error) {
            if (signal.aborted) break;
            console.error(`[llm] chat attempt ${attempt + 1} failed: ${redact(error instanceof Error ? error.message : 'unknown')}`);
          }
        }
        if (!answer) return 'I could not answer that right now.';
        console.info(`[llm] chat ${Date.now() - started}ms`);
        return answer;
      } catch (error) {
        console.error(`[llm] chat failed: ${redact(error instanceof Error ? error.message : 'unknown')}`);
        return 'I could not answer that right now.';
      }
    }

    if (!domain) {
      if (intent === 'watch') return 'Which competitor domain should I watch?';
      if (intent === 'pause' || intent === 'release') return watches.length ? list(db, chat) : 'No watch found. Send a competitor domain to watch.';
      if (writing) return 'Which competitor domain should I scout first?';
      if (stack || extra) return 'Which competitor domain should I check?';
      if (/^\/?help$/i.test(text)) return help;
      return help;
    }

    const responses: string[] = [];
    if (intent) {
      if (!requested && intent !== 'watch' && watches.length > 1) return `Which domain?\n${list(db, chat)}`;
      if (intent === 'watch' && /\b(hourly|weekly|monthly)\b/i.test(text)) return 'Only daily price checks are available.';
      if (intent === 'watch' && !c.ALLOW_MONITORS) responses.push('Daily checks cost money and are disabled.');
      else if (intent === 'watch' && !c.PUBLIC_URL) responses.push('Add PUBLIC_URL before creating a watch.');
      else {
        try {
          responses.push(await monitor(api, db, chat, domain, intent, c.PUBLIC_URL, signal));
        } catch (error) {
          console.error(`[monitor] failed: ${redact(error instanceof Error ? error.message : 'unknown')}`);
          responses.push('I could not update the watch right now. Try again.');
        }
      }
      if (!writing) return responses.join('\n');
    }
    if (intent && !modelReady && (stack || extra || writing)) return [...responses, `AI unavailable. Check ${c.missingModel} in .env.`].join('\n');
    if (!intent && stack) {
      if (!c.ALLOW_PAID_RUNS) return 'Paid lookups are off.';
      if (!modelReady) return `AI unavailable. Check ${c.missingModel} in .env.`;
      try { return await techstack(api, getModel(), domain, signal); }
      catch (error) {
        console.error(`[techstack] failed: ${redact(error instanceof Error ? error.message : 'unknown')}`);
        return 'Tech stack lookup failed. Try again.';
      }
    }
    if (!intent && extra) {
      if (!c.ALLOW_PAID_RUNS) return 'Paid lookups are off.';
      if (!modelReady) return `AI unavailable. Check ${c.missingModel} in .env.`;
      try { return await monid_discover_and_run(api, getModel(), domain, text, signal); }
      catch (error) {
        console.error(`[lookup] failed: ${redact(error instanceof Error ? error.message : 'unknown')}`);
        return 'Extra lookup failed. Try again.';
      }
    }
    if (!intent && (requested && !writing || /^(?:please )?(?:scout|refresh|rescan)\b/i.test(text))) {
      if (!c.ALLOW_PAID_RUNS) return 'Live reports are disabled. Paid lookups are off.';
      return await scout(api, db, chat, domain, signal);
    }
    if (!saved) return [...responses, `Scout ${domain} first so I have evidence.`].join('\n');
    if (!writing && !intent && /\b(?:find|look up|search|pull|fetch|research)\b/i.test(text)) {
      if (!c.ALLOW_PAID_RUNS) return 'Paid lookups are off.';
      try { return await monid_discover_and_run(api, getModel(), domain, text, signal); }
      catch (error) {
        console.error(`[lookup] failed: ${redact(error instanceof Error ? error.message : 'unknown')}`);
        return 'Extra lookup failed. Try again.';
      }
    }
    if (!modelReady) return [...responses, `AI unavailable. Check ${c.missingModel} in .env.`].join('\n');
    try {
      let facts: unknown = null;
      try { facts = saved.facts ? JSON.parse(saved.facts) : null; } catch { facts = null; }
      const task = 'Use only target_company evidence and the user profile. user_context is the user\'s own business; target_company is the competitor being analyzed. Never attribute user_context details to target_company. Answer the follow-up directly. Never mention saved facts, reports, prompts, commands, or the website unless the user asks. If asked for 3 angles, return exactly 3 numbered lines, each under 140 characters, complete, with no intro or outro. If Reddit facts say no relevant posts or no clear complaints, do not invent complaints; say so briefly and base the angles on saved pricing, ads, search or hiring facts, labeled as hypotheses. No markdown, no links. Keep the whole reply under 900 characters.';
      const started = Date.now();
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
          console.error(`[llm] follow-up attempt ${attempt + 1} failed: ${redact(error instanceof Error ? error.message : 'unknown')}`);
        }
      }
      if (lastError) throw lastError;
      console.info(`[llm] follow-up ${Date.now() - started}ms`);
      responses.push(answer);
    } catch (error) {
      console.error(`[llm] follow-up failed: ${redact(error instanceof Error ? error.message : 'unknown')}`);
      responses.push('I could not draft a reply. Try again.');
    }
    return responses.join('\n\n');
  };
}

export function appFor(c: Config) {
  const db = new Store(c.DB_PATH), api = new Monid(c.ALLOW_PAID_RUNS, c.ALLOW_MONITORS), run = createAgentLoop(c, db, api);
  const hook = firecrawl(api, db, c.KEIKI_API_KEY);
  if (!c.KEIKI_SIGNING_SECRET) {
    console.warn('Keiki turns disabled: KEIKI_SIGNING_SECRET is empty.');
    return routes(async () => new Response('Keiki signing secret is not configured', { status: 503 }), hook);
  }
  const handler = createKeikiHandler({
    signingSecret: c.KEIKI_SIGNING_SECRET,
    onOptStatusChanged(event) {
      const time = Date.parse(event.occurredAt);
      if (Number.isFinite(time)) db.opt(event.conversationId, event.optedOut, time);
    },
    async onTurn({ turn, client, abortSignal }: KeikiTurnContext) {
      if (turn.silent || turn.heldBack || turn.quietLoop || abortSignal.aborted) return;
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
      } catch {
        if (abortSignal.aborted) return;
        log('turn_work_failed');
        await client.message('I could not complete that request. Try again.', { idempotencyKey: `error-${turn.turnId}` });
      }
    }
  });
  return routes(handler, hook);
}

if (import.meta.main) {
  const c = loadConfigOrExit();
  if (!c.KEIKI_API_KEY) log('Keiki proactive alerts are unavailable until KEIKI_API_KEY is set');
  if (c.missingModel) log(`AI analysis is unavailable until ${c.missingModel} is set`);
  const app = appFor(c);
  Bun.serve({ hostname: '127.0.0.1', port: c.PORT, fetch: app.fetch, idleTimeout: 60 });
  log('listening');
}
