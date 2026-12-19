# RivalText

**We kill ~$778/mo in competitive-intel SaaS.**

RivalText is a conversational competitive-intelligence and revenue agent that lives in iMessage. A founder can text in plain language, ask about launches or alternatives, compare two competitors, find buyers ready to switch, and get a shareable War-Room battlecard — all from one thread.

Built for the Keiki x Monid "We Kill Hackathon". Powered by **Monid** (`monid.ai`, the pay-per-call AI tool and data API marketplace — not "Money ID") and **Keiki** (the programmatic iMessage API).

## Features

- **Natural iMessage Agent** — real tool-calling LLM loop with SQLite conversation memory and today's UTC date. Only `STOP`, `UNSUBSCRIBE`, `CANCEL`, and `START` are deterministic. No robotic menus.
- **5-Signal Battlecard** — starts with a 1-sentence "What they do" summary from Firecrawl's homepage scrape, then pricing, SEO/traffic, Meta ads, real Reddit post evidence, and hiring signals in parallel (~$0.03254).
- **Buyer-Poach Radar** — `find_switching_leads` searches Reddit through Monid's free live search ($0), ranks the top threads, extracts the exact pain point, and gives a non-spammy reply angle.
- **Instant Attack Pack** — `generate_attack_pack` turns saved/live battlecard signals plus real customer complaints into 3 verified weaknesses, 2 ad hooks, and a "Switch from [Competitor]" landing-page hero + 3 bullets.
- **Head-to-Head `vs` Mode** — `compare_competitors` fetches both competitors in parallel, reuses fresh SQLite snapshots at $0, and returns a winner-by-signal teardown, 3 ways to beat both, and a combined cost receipt.
- **Live Web Search Grounding** — `live_web_search` calls Monid's free live web search before any current-events, launch, pricing, product, or "alternatives to X" answer. Brand/definition questions ("what is X?", "tell me about X", "who makes X?") are forced through the tool even if the model thinks it knows the answer. A bare domain after a question like "what is it?" uses `describe_company` to read Firecrawl homepage content and answer the actual question instead of dumping a battlecard template.
- **Live Cost Receipt** — every battlecard, comparison, lead radar, and attack pack ends with real Monid spend from SQLite:
  `Cost: $0.0325 via Monid · Killed ~$778/mo stack (Klue + Ahrefs + Brand24 + AdSpy) · Follow-ups: $0.00`
  Cached runs show `$0.00 (cached)`; free runs show `$0.00 (Monid Free Social / SQLite cache)`.
- **Mission-Control Dashboard** — dark-mode, zero-dependency `GET /` dashboard backed by SQLite: total exact Monid spend, `$778/mo` SaaS replaced, competitors tracked, active pricing watches, total cost saved %, a live telemetry feed (`GET /api/telemetry`, polled every 2s, redacted and XSS-escaped), and tracked-competitor cards with summaries, vulnerability bars, watch badges, report/CSV/compare buttons.
- **Competitor Vulnerability Score** — deterministic `computeVulnerabilityScore(signals)` 0–100 score based on Reddit complaint ratio, pricing transparency, ad pressure, SEO strength, and hiring signals, with a short label such as `74/100 · High Poach Opportunity`. Shown on every battlecard, comparison, War-Room report, and dashboard card.
- **Smart Counter-Move Alerts** — meaningful Firecrawl pricing-change alerts include a concise 1-line `Recommended Counter-Move` inside the Keiki iMessage alert, grounded in the saved competitor signals.
- **Firecrawl Alerts + Digest** — daily pricing-page monitors, meaningful-change alerts with counter-moves, and a `brief` / `digest` command that summarizes all watches and recent diffs for $0.
- **Web War-Room** — shareable `GET /report/:domain` page, `GET /report/:domain.csv` download, and side-by-side `GET /compare/:a/:b` scorecard. Includes a one-click `Save as PDF` button (`window.print()`) and clean `@media print` styling on report and compare pages. Strictly HTML-escaped and read-only.
- **Export from iMessage** — text "export" or "send report" (or call `export_report`) to get `${PUBLIC_URL}/report/:domain` (local fallback `http://127.0.0.1:PORT/report/:domain`).

## What a judge can try

1. `hi` — natural reply, 0 Monid calls.
2. `did OpenAI launch a new model?` — calls `live_web_search` and answers from fresh results.
3. `check out Stripe` — resolves `stripe.com`, runs the 5-signal battlecard, appends the cost receipt.
4. `any alternative to monid?` — searches live and knows Monid is `monid.ai`.
5. `find switching leads for klaviyo.com` — Buyer-Poach Radar with ranked Reddit threads and reply angles ($0).
6. `make me an attack pack for stripe.com` — weaknesses, ad hooks, landing hero.
7. `linear.app vs jira.com` — head-to-head teardown with combined receipt.
8. `watch klaviyo.com/pricing daily` then `brief` — monitor + free watch digest.
9. `export` — returns the War-Room link. Open `/report/stripe.com` and `/compare/linear.app/jira.com`.
10. `STOP` / `START` — deterministic compliance fast paths.
11. Open `/` — Mission-Control dashboard with live telemetry, KPIs, tracked competitors, Vulnerability Scores, and PDF-ready reports.

## Cost

| Action | Cost |
|---|---:|
| Firecrawl pricing scrape | $0.001 |
| Firecrawl homepage scrape ("What they do" summary) | $0.001 |
| Ahrefs metrics | $0.02838 |
| Meta ads | $0.00188 |
| Reddit search | $0.00015 |
| LinkedIn jobs | $0.00013 |
| **5-signal battlecard** | **~$0.03254** |
| Live web search / Buyer-Poach Radar | $0.00 |
| Saved follow-up, cached compare, watch digest | $0.00 |
| Daily monitor setup | $0.00 |

A battlecard costs about **$0.0325** and replaces a stack of Klue + Ahrefs + Brand24 + AdSpy estimated at **~$778/mo**. The exact micro-USD spend is stored in SQLite and shown in every receipt.

## Architecture

```text
iMessage (Keiki)
  -> compliance fast paths (STOP / UNSUBSCRIBE / CANCEL / START)
  -> tool-calling LLM agent (today's UTC date + SQLite history + saved intel)
     tools:
       get_saved_intel(domain_or_query)
       describe_company(domain)
       run_competitor_battlecard(domain)
       compare_competitors(domainA, domainB)
       find_switching_leads(competitor)
       generate_attack_pack(domain)
       live_web_search(query)
       watch_domain(domain) / unwatch_domain(domain) / list_watches()
       run_digest()
       export_report(domain, compareDomain?)
  -> 5 Monid lookups in parallel / free Monid live search
  -> SQLite snapshots, conversation history, artifacts, watch changes
  -> Firecrawl daily monitor webhook (verified diff + Recommended Counter-Move alert)
  -> GET / (Mission-Control dashboard) · GET /api/telemetry
  -> GET /report/:domain · /report/:domain.csv · /compare/:a/:b
```

Only compliance commands are deterministic. Everything else goes through the LLM agent, capped at 4 steps/turn. Deterministic parsers turn provider JSON into plain facts so the model does not invent data.

## How RivalText uses Monid and other platforms

### Monid

Monid is the provider gateway. RivalText uses it to call 5 paid data sources in parallel:

- Firecrawl: scrapes the competitor pricing page
- Ahrefs: returns SEO traffic and keyword data
- Meta ads via scrapecreators: returns active ads
- Reddit via litescrape: returns real complaints
- LinkedIn jobs via crawl4ai: returns hiring roles

Live web search uses TinyFish `/free/search` through Monid at $0 per call. Buyer-Poach Radar and live complaint checks use this same free endpoint. For each call, RivalText first inspects the Monid endpoint, then sends the request and gets a run ID, output, HTTP status, and exact cost. It never sends credentials to the AI model.

### Keiki

Keiki is the iMessage transport. RivalText receives a turn from Keiki, passes it to the tool-calling agent, and streams the reply back in natural bubbles.

### Firecrawl monitors

For daily watches, RivalText creates a Firecrawl monitor for the pricing page. Firecrawl runs checks and sends a webhook when a check finishes. RivalText verifies the change, records the diff in SQLite, and alerts the user only when the change is meaningful. The diff history appears on `/report/:domain`.

### SQLite

SQLite stores conversation history, user context, competitor snapshots with exact micro-USD cost, Buyer-Poach and Attack Pack artifacts, monitor rows, pricing-change history, and delivery history. The agent reads recent turns and saved battlecards first for follow-ups, which keeps those answers free and prevents duplicate alerts.

### LLM

The LLM is a tool-calling agent (AI SDK `generateText` + `stepCountIs(4)`). Its system prompt injects `Today's date is YYYY-MM-DD (UTC)` on every turn and grounds the agent on Monid (`monid.ai`) and Keiki. It answers small talk naturally with zero tool calls, uses saved SQLite evidence for follow-ups, calls live tools for current facts, and preserves the exact cost receipt. It never receives API keys.

## Mission Control & Web War-Room

- `GET /` — dark-mode, zero-dependency Mission-Control dashboard powered by SQLite: KPI bar (Total Monid Spend in exact USD, `$778/mo` Total SaaS Replaced, Competitors Tracked, Active Pricing Watches, Total Cost Saved %), Live Telemetry Feed polled from `GET /api/telemetry` every 2s, and a Tracked Competitors grid with 1-line summary, Vulnerability Score bar, watch badge, report/CSV/compare buttons.
- `GET /api/telemetry` — JSON feed of the latest 20 iMessage turns and tool calls with domain, latency, and exact micro-USD cost. Secrets are redacted and every string is XSS-escaped.
- `GET /report/:domain` — dark editorial HTML from SQLite: 1-sentence summary, Competitor Vulnerability Score, 5 live signals, Buyer-Poach leads, Attack Pack, exact Monid cost receipt, timestamp, pricing-watch diff history, `Save as PDF` button, and CSV download button.
- `GET /report/:domain.csv` — safe CSV export with signal facts, receipt, vulnerability score/label, watch changes, leads, and attack-pack headline.
- `GET /compare/:a/:b` — side-by-side scorecard with Vulnerability Scores, teardown, combined cost receipt, and `Save as PDF` button.
- `@media print` CSS removes buttons and shadows for clean PDF output.
- Invalid or unchecked domains get a friendly `404` HTML page.
- All untrusted HTML is fully escaped (`&`, `<`, `>`, `"`, `'`); unsafe links are blocked.

## Engineering highlights

- Deterministic parsers turn provider JSON into plain facts
- Ahrefs traffic is normalized from USD cents
- Strict brand filtering removes unrelated companies
- Local SQLite conversation memory, artifacts, and saved intel make follow-ups free
- Live date injection and free live web search keep current answers fresh
- Forced tool routing guarantees brand/definition questions search live instead of answering from memory
- Bare domains after questions scrape the homepage and answer the user's actual question
- Natural-language requests resolve company names to domains through tools, including a free live-search fallback
- Battlecards use real Reddit evidence, short clean empty signals, and always end with the exact receipt
- Buyer-Poach Radar and Attack Pack run from real live search + saved evidence
- Deterministic Vulnerability Score on battlecards, comparisons, reports, and dashboard cards
- Monitors record meaningful diffs and are released on request
- Mission-Control dashboard, telemetry feed, and PDF export stay zero-dependency
- Secret redaction, opt-out handling, webhook idempotency/retry, WAL SQLite, and graceful shutdown stay intact
- Missing API keys and bad domains produce friendly errors
- Cold start works on a fresh database path

## Tech stack

- Bun + TypeScript
- Hono web server
- Keiki iMessage integration
- Monid provider gateway
- SQLite via `bun:sqlite`
- Firecrawl monitors
- AI SDK tool-calling agent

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
- `PUBLIC_URL` for daily monitors, alerts, and shareable report links
- `FIRECRAWL_WEBHOOK_SECRET` is optional. If set, configure Firecrawl to send it as `x-webhook-secret`; otherwise webhook requests get `401`.
- `ALLOW_PAID_RUNS` and `ALLOW_MONITORS` default to `true` for the demo.

Any key can also be overridden by a process env var, for example:

```bash
DB_PATH=/tmp/qa.sqlite ALLOW_PAID_RUNS=false bun run chat
```

Then run:

```bash
bun run start
```

For webhook mode and the War-Room pages:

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

Current result: typecheck passes, 60 tests pass, smoke passes, and the live schema audit passes 13 checks.

## Safety and data

- `.env` is ignored by Git
- SQLite data is local and private
- No secrets are committed
- Tests do not make paid Monid calls
- No Keiki messages are sent during QA
- Report pages are read-only and HTML-escaped
- Opt-out, webhook retry/idempotency, and secret redaction are preserved

## Why it can win

- Real product, not a demo
- Clear cost advantage: kill ~$778/mo in SaaS for pennies per battlecard
- Natural iMessage agent, not a command bot
- Concrete revenue tools: Buyer-Poach Radar and Attack Pack
- Live receipts prove real Monid spend and savings
- Shareable War-Room pages and CSV for teams
- Working monitor workflow with verified diffs
- Clean setup for judges
