# RivalText

RivalText is a conversational competitive-intelligence agent that lives in iMessage.

A founder can ask in plain language, send a competitor domain, or ask about current launches and alternatives. RivalText replies like a sharp analyst, runs a live 5-signal battlecard when asked, and searches the live web before answering current questions. A battlecard costs about **$0.03154**; live web search and saved follow-ups are free.

Built for hackathon judges who want to see a real, working, low-cost product.

## The problem

Competitive research is slow and expensive.

- SaaS tools cost hundreds or thousands of dollars per month
- Manual research takes hours
- Chatbots often hallucinate facts
- Most tools do not answer follow-up questions for free

## The solution

RivalText gives a founder a battlecard in seconds.

It uses 5 paid Monid lookups in parallel, stores the result in local SQLite, and answers follow-ups from that saved data. That makes follow-ups free.

It also watches a pricing page daily and alerts the user only when something changes.

## What a judge can try

1. Open the demo conversation.
2. Send: `I run a Shopify email app. Scout klaviyo.com.`
3. Read the battlecard.
4. Send: `3 angles`
5. Send: `how much does it cost?`
6. Send: `Watch klaviyo.com/pricing daily and only text me if prices or free-tier limits change.`
7. Send: `watchlist`

Each step shows a different part of the product.

## What the battlecard includes

- Pricing and free-tier limits
- SEO traffic and keyword data
- Active Meta ads
- Real Reddit complaints
- Hiring roles
- A short summary

The output is plain text. No links. No markdown tables. No invented facts.

## Cost

| Signal | Cost |
|---|---:|
| Firecrawl scrape | $0.001 |
| Ahrefs metrics | $0.02838 |
| Meta ads | $0.00188 |
| Reddit search | $0.00015 |
| LinkedIn jobs | $0.00013 |
| **Total battlecard** | **~$0.03154** |
| Follow-up question | $0.00 |
| Daily monitor setup | $0.00 |

This is about 40,000x cheaper than a $1,250/month SaaS stack.

## Architecture

```text
iMessage (Keiki)
  -> compliance fast paths (STOP / UNSUBSCRIBE / CANCEL / START)
  -> tool-calling LLM agent (today's date + SQLite history + saved intel)
  -> tools: get_saved_intel, run_competitor_battlecard, live_web_search, watch_domain, unwatch_domain, list_watches
  -> 5 Monid battlecard lookups in parallel or free Monid live web search
  -> Firecrawl daily monitor webhook
```

Only compliance commands are deterministic. Everything else goes through the LLM agent, with tool calls capped at 4 steps per turn. Deterministic parsers turn provider JSON into plain facts so the model does not invent data.


## How RivalText uses Monid and other platforms

### Monid

Monid is the provider gateway. RivalText uses it to call 5 paid data sources in parallel:

- Firecrawl: scrapes the competitor pricing page
- Ahrefs: returns SEO traffic and keyword data
- Meta ads via scrapecreators: returns active ads
- Reddit via litescrape: returns real complaints
- LinkedIn jobs via crawl4ai: returns hiring roles

Live web search uses TinyFish `/free/search` through Monid at $0 per call. The agent must call it before answering current-events, launch, pricing, product, company, or "alternatives to X" questions.

For each call, RivalText first inspects the Monid endpoint. This shows the method, required fields, and price. RivalText then sends the request and gets a run ID, output, HTTP status, and cost. It never sends credentials to the AI model.

### Keiki

Keiki is the iMessage transport. RivalText receives a turn from Keiki, passes it to the tool-calling agent, and streams the reply back to the user.

### Firecrawl monitors

For daily watches, RivalText creates a Firecrawl monitor for the pricing page. Firecrawl runs checks and sends a webhook when a check finishes. RivalText stores the result, compares it with the previous snapshot, and alerts the user only when the change is meaningful.

### SQLite

SQLite stores conversation history, user context, competitor snapshots, monitor rows, and delivery history. The agent reads recent turns and saved battlecards first for follow-ups, which keeps those answers free and prevents duplicate alerts.

### LLM

The LLM is a tool-calling agent. Its system prompt includes today's UTC date and states that RivalText is powered by Monid (monid.ai) and Keiki. It answers small talk naturally with zero tool calls, uses saved SQLite evidence for follow-ups, and calls Monid tools for live research. It never receives API keys.

## Engineering highlights

- Deterministic parsers turn provider JSON into plain facts
- Ahrefs traffic is normalized from USD cents
- Strict brand filtering removes unrelated companies
- Local SQLite conversation memory and saved intel make follow-ups free
- Live date injection and live web search keep current answers fresh
- Natural-language requests resolve company names to domains through tools
- No X/Twitter scraping
- Monitors are released on request
- Missing API keys produce friendly error messages
- Cold start works on a fresh database path

## Tech stack

- Bun + TypeScript
- Hono web server
- Keiki iMessage integration
- Monid provider gateway
- SQLite via `bun:sqlite`
- Firecrawl monitors
- AI SDK for follow-up drafting

## Run it locally

```bash
git clone https://github.com/harjinder-devforpy-hackclub/rivaltext.git
cd rivaltext
bun install --frozen-lockfile
cp .env.example .env
```

Add these to `.env`:

- `MONID_API_KEY`
- `KEIKI_API_KEY` for polling mode (`bun run start`)
- `KEIKI_SIGNING_SECRET` for webhook mode (`bun run serve`)
- `NVIDIA_API_KEY` or `LLM_API_KEY`
- `PUBLIC_URL` for daily monitors and alerts
- `FIRECRAWL_WEBHOOK_SECRET` is optional. If set, configure Firecrawl to send it as `x-webhook-secret`; otherwise webhook requests get `401`.
- `ALLOW_PAID_RUNS` and `ALLOW_MONITORS` default to `true` for the demo.

Then run:

```bash
bun run start
```

For webhook mode:

```bash
bun run serve
```

For local testing without Keiki:

```bash
bun run chat
```

## Checks

```bash
bun run typecheck
bun test
bun run smoke
bun run audit:live
```

Current result: typecheck passes, 42 tests pass, smoke passes, and the live schema audit passes 13 checks.

## Safety and data

- `.env` is ignored by Git
- SQLite data is local and private
- No secrets are committed
- Tests do not make paid Monid calls
- No Keiki messages are sent during QA

## Why it can win

- Real product, not a demo
- Clear cost advantage
- Fast answers
- Free follow-ups
- Deterministic facts
- Working monitor workflow
- Clean setup for judges
