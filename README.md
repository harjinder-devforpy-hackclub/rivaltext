<p align="center">
  <img src="https://img.shields.io/badge/Built%20for-Keiki%20x%20Monid-7c3aed?style=for-the-badge" alt="Built for Keiki x Monid">
</p>

<h1 align="center">RivalText</h1>

<p align="center">
  <strong>Kill $778/mo in competitive-intel SaaS with one iMessage.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Tests%20Passing-67-brightgreen?style=flat-square" alt="Tests Passing: 67">
  <img src="https://img.shields.io/badge/Keiki-iMessage-ff69b4?style=flat-square" alt="Keiki iMessage">
  <img src="https://img.shields.io/badge/Monid-API-6d28d9?style=flat-square" alt="Monid API">
  <img src="https://img.shields.io/badge/Bun-TypeScript-f9f1e0?style=flat-square&logo=bun&logoColor=black" alt="Bun + TypeScript">
  <img src="https://img.shields.io/badge/License-MIT-green?style=flat-square" alt="MIT License">
</p>

<p align="center">
  <a href="#watch-the-demo">Watch Demo</a> ·
  <a href="#real-imessage-thread">Real iMessage Thread</a> ·
  <a href="#live-war-room">Live War-Room</a> ·
  <a href="#how-it-works">How It Works</a> ·
  <a href="#30-second-setup">Setup</a>
</p>

---

## Watch the Demo

[▶ Watch the Demo Video on X](https://x.com/HarrjinderSi/status/2134339969259037053) · [Open the Live War-Room](http://127.0.0.1:3000/)

![Vercel battlecard](docs/img/01_hero_vercel_battlecard_4k.png)

RivalText is a conversational competitive-intelligence and revenue agent that lives in iMessage. A founder can text in plain language, ask about launches or alternatives, compare two competitors, find buyers ready to switch, and get a shareable War-Room battlecard — all from one thread.

Built for the **Keiki x Monid "We Kill Hackathon"**. Powered by **Keiki** (the programmatic iMessage API) and **Monid** (`monid.ai`, the pay-per-call AI tool and data API marketplace).

---

## Real iMessage Thread

```text
Founder:   Scout an email platform competitor and tell me what buyers complain about.

RivalText: Scouting the pricing page, search, Meta ads, Reddit, and hiring signals...
           What it is: Email marketing and automation for growing ecommerce brands.
           Pricing: Free up to 250 profiles; paid plans from $20/mo.
           • Search: Est. ~361K organic visits/mo
           • Meta ads: 253 active ads (sample)
           • Reddit: Real complaint evidence from public threads
           • Hiring: 11 roles; 5 customer success
           Vulnerability: 74/100 · High Poach Opportunity
           Cost: $0.0325 via Monid · Killed ~$778/mo stack (Klue + Ahrefs + Brand24 + AdSpy) · Follow-ups: $0.00

Founder:   Who is unhappy with them right now?

RivalText: Here are the top switching threads with direct links, the exact pain point,
           and a short reply angle for each one.
           Cost: $0.00 (Monid Free Social / SQLite cache) · Follow-ups: $0.00
```

Only SMS compliance commands (`STOP`, `UNSUBSCRIBE`, `CANCEL`, `START`) are deterministic. Every other message goes to the tool-calling LLM, which chooses a native tool call from clear schemas and answers the user's exact question.

---

## Live War-Room

- **Live Trace Dashboard** — `GET /` light Monid-style, zero-dependency SQLite dashboard with exact Monid spend, `$778/mo` replaced SaaS, competitors tracked, active watches, total cost saved %, live telemetry, and tracked competitor cards.
- **Live Telemetry Feed** — `GET /api/telemetry` returns the latest 20 iMessage turns and tool calls with domain, latency, and exact micro-USD cost. Secrets are redacted and every string is XSS-escaped. The dashboard polls it every 1 second.
- **Battlecard Report** — `GET /report/:domain` shows the 1-sentence "What it is" summary, clean signals, 0–100 Vulnerability Score bar, Buyer-Poach Radar, Attack Pack, pricing-watch history, exact cost receipt, CSV download, and an `Export PDF` button with clean `@media print` styling.
- **CSV Export** — `GET /report/:domain.csv` downloads safe CSV with summary signals, receipt, vulnerability score/label, watch diffs, leads, and attack-pack headline.
- **Head-to-Head Compare** — `GET /compare/:a/:b` shows both Vulnerability Scores, winner-by-signal teardown, 3 ways to beat both, combined receipt, and `Export PDF`.
- **Clean 404s** — invalid or unchecked domains get a friendly HTML page; malformed webhooks return clean `400` JSON.

![Live request trace dashboard](docs/img/02_live_request_trace_dashboard_4k.png)

```bash
bun run serve
# Open http://127.0.0.1:3000/
```

---

## We Kill $778/mo

| Legacy Stack | Typical Monthly Cost | RivalText Replacement |
|---|---:|---|
| Klue / Crayon | $500/mo | Full 5-signal battlecard: **$0.0315/battlecard** |
| Brand24 | $249/mo | Buyer-Poach Radar: **$0.00** |
| Ahrefs | $129/mo | SEO/traffic signal inside every battlecard |
| AdSpy | $149/mo | Meta ads signal inside every battlecard |
| **Follow-ups & saved intel** | — | SQLite cache and watch history: **$0.00** |

A full battlecard costs pennies and replaces an estimated **~$778/mo** stack of Klue + Ahrefs + Brand24 + AdSpy. Exact micro-USD spend is stored in SQLite and shown in every receipt.

![Shopify Meta ads free intel](docs/img/04_shopify_meta_ads_free_4k.png)

---

## How It Works

```mermaid
flowchart LR
  Keiki["iMessage (Keiki)"] <--> Agent["Tool-Calling Agent Loop"]
  Agent <--> Monid["Monid (5 Paid Signals + Free Social + Web Search)"]
  Agent --> Firecrawl["Firecrawl Webhooks"]
  Firecrawl <--> SQLite["SQLite WAL ($0 Cache)"]
  Agent <--> SQLite
  SQLite <--> WarRoom["War-Room (GET /, /report, /compare, PDF/CSV)"]
```

1. **Keiki** delivers iMessage turns to the webhook.
2. The **Tool-Calling Agent Loop** gives the LLM recent conversation history, saved intel, and clear tool schemas. The model calls native OpenAI tools on its own — no hardcoded company or phrase routing.
3. **Monid** runs paid provider lookups in parallel (5-signal battlecard) and free live web search (grounding and Buyer-Poach Radar).
4. **Firecrawl Webhooks** verify meaningful pricing changes, record diffs in SQLite, and send Keiki alerts with a 1-line **Recommended Counter-Move**.
5. **SQLite WAL** stores snapshots, cost receipts, telemetry, artifacts, watches, and history so follow-ups and cached comparisons cost `$0`.
6. The **War-Room** serves the live trace dashboard, PDF-ready reports, CSVs, and comparisons from the same local SQLite data.

### Core Tools

| Tool | What the LLM uses it for |
|---|---|
| `respond_directly` | Plain greetings, thanks, and simple small talk only. Zero external calls. |
| `get_saved_intel` | Follow-ups, saved battlecards, watch history, and free cached evidence. |
| `describe_company` | What one specific company does or offers without dumping a full battlecard. |
| `run_competitor_battlecard` | Full 5-signal check with summary, clean signals, Vulnerability Score, and receipt. |
| `compare_competitors` | Head-to-head scores, teardown, 3 ways to beat both, and combined receipt. |
| `live_web_search` | Open factual, current, launch, pricing, and definition questions. |
| `find_switching_leads` | Buyer-Poach Radar: real Reddit posts, pain points, and reply angles. |
| `generate_attack_pack` | Verified weaknesses, ad hooks, and landing-page copy. |
| `watch_domain` / `unwatch_domain` / `list_watches` | Daily Firecrawl pricing monitors and watch management. |
| `run_digest` | Executive watch digest with recent diffs. |
| `export_report` | Shareable War-Room report or comparison URL. |

### Native Tool-Calling Protocol

- Live model: `qwen/qwen4-35b-a3b` on NVIDIA NIM through the OpenAI-compatible AI SDK provider.
- Every turn starts with a native OpenAI `tool_choice: "required"` step, then switches to `"auto"` after tool results return.
- The model chooses from clear tool descriptions and schemas. Identical tool calls in the same turn are deduplicated so paid lookups cannot double-charge.
- `respond_directly` handles plain small talk at zero cost; every research or factual question triggers a real tool.
- No brand-specific branches, demo-prompt scripts, or intent regex routing exist in `src/`. Only SMS compliance regexes remain.

---

## Monid Tools & Pricing

| Provider | Endpoint | Used For | Per-Call Cost |
|---|---|---|---:|
| Firecrawl | `POST /scrape` | Pricing page + homepage summary | $0.001/call each |
| Ahrefs | `GET /site-explorer/metrics` | SEO traffic and keyword metrics | $0.02838/call |
| ScrapeCreators | `GET /facebook-ads/company-ads` | Active Meta ads | $0.00188/call |
| Litescrape | `GET /reddit/search` | Reddit complaint signal | $0.00015/call |
| Crawl4AI | `POST /linkedin/jobs` | Hiring signals | $0.00013/call |
| TinyFish | `GET /free/search` | Live web search + Buyer-Poach Radar | $0.00/call |
| Firecrawl | Monitors (`create` / `checks` / `detail` / `pause` / `release`) | Daily pricing watches | $0.00 setup/checks |

Every Monid call uses live schema inspection, cost caps, exact receipt capture, and secret redaction. Paid lookups can be disabled with `ALLOW_PAID_RUNS=false`.

---

## Features

- **Natural iMessage Agent** — real tool-calling LLM loop with SQLite conversation memory and today's UTC date. Only `STOP`, `UNSUBSCRIBE`, `CANCEL`, and `START` are deterministic. No robotic menus, no keyword router.
- **5-Signal Battlecard** — starts with a 1-sentence **"What it is"** summary, then pricing, SEO/traffic, Meta ads, real Reddit evidence, and hiring signals in parallel (~$0.0325).
- **Competitor Vulnerability Score** — deterministic `computeVulnerabilityScore(signals)` 0–100 score based on Reddit complaint ratio, pricing transparency, ad pressure, SEO strength, and hiring signals, with labels like `74/100 · High Poach Opportunity`.
- **Buyer-Poach Radar** — free Reddit search ranks real switching threads, extracts the exact pain point, and gives a non-spammy reply angle.
- **Instant Attack Pack** — 3 verified weaknesses, 2 ad hooks, landing-page hero, and 3 bullets from saved/live signals plus real complaints.
- **Head-to-Head `vs` Mode** — parallel comparison, `$0` fresh cache reuse, winner-by-signal teardown, and combined cost receipt.
- **Live Web Search Grounding** — open factual and current questions use live search before answering; the LLM generalizes to any company, industry, typo, or phrasing.
- **Live Cost Receipt** — every battlecard, comparison, lead radar, and attack pack ends with real SQLite Monid spend:
  `Cost: $0.0325 via Monid · Killed ~$778/mo stack (Klue + Ahrefs + Brand24 + AdSpy) · Follow-ups: $0.00`
- **Firecrawl Alerts + Digest** — daily pricing monitors, meaningful-change alerts with a concise **Recommended Counter-Move**, and a free watch digest.
- **Live Trace Dashboard + War-Room** — live telemetry, KPIs, tracked competitor cards, PDF-ready reports, CSVs, and comparisons.
- **Export from iMessage** — ask for a report link, export, or shareable summary.

![Supabase pricing intel](docs/img/03_supabase_pricing_intel_4k.png)

![Buyer-Poach Radar for Salesforce](docs/img/05_buyer_poach_radar_salesforce_4k.png)

![Instant attack pack for Clay](docs/img/06_instant_attack_pack_clay_4k.png)

![Head-to-head Cursor vs Windsurf](docs/img/07_head_to_head_cursor_vs_windsurf_4k.png)

![Parallel 10-API check for PostHog vs Mixpanel](docs/img/08_parallel_10_api_posthog_vs_mixpanel_4k.png)

---

## 30-Second Setup

### Try in Terminal (no phone needed)

```bash
git clone https://github.com/harjinder-devforpy-hackclub/rivaltext.git
cd rivaltext
bun install --frozen-lockfile
cp .env.example .env
# Fill MONID_API_KEY, NVIDIA_API_KEY (or LLM_API_KEY), and optional Keiki keys in .env
bun run chat
```

Free-only local QA without paid Monid spend:

```bash
DB_PATH=/tmp/qa.sqlite ALLOW_PAID_RUNS=false bun run chat
```

### Connect Live iMessage (Keiki)

```bash
# Set KEIKI_SIGNING_SECRET and a public HTTPS PUBLIC_URL in .env
bun run serve
# Point the Keiki agent webhook to: https://<your-public-url>/keiki/turn
```

Keiki inbox polling uses `KEIKI_API_KEY`. `bun run serve` polls the Keiki inbox too when the key is set, so one command runs the dashboard and iMessage replies. `bun run start` runs polling alone, without the dashboard:

```bash
bun run start
```

### Start Live War-Room

```bash
bun run serve
# Dashboard:  http://127.0.0.1:3000/
# Report:     http://127.0.0.1:3000/report/stripe.com
# Compare:    http://127.0.0.1:3000/compare/linear.app/jira.com
# Telemetry:  http://127.0.0.1:3000/api/telemetry
```

### Checks

```bash
bun run typecheck
bun test
bun run smoke
bun run audit:live
```

Current result: typecheck passes, **67 tests pass**, smoke passes, and the live schema audit passes **13 checks**.

---

## Tech Stack

- Bun + TypeScript
- Hono web server
- Keiki iMessage integration
- Monid provider gateway
- SQLite via `bun:sqlite`
- Firecrawl monitors and webhooks
- AI SDK native tool-calling agent
- Zero-dependency dashboard, report pages, PDF print styles, and Mermaid docs

---

## Safety and Data

- `.env` and `*.sqlite*` are ignored by Git
- No secrets or database files are tracked
- Secrets are redacted in logs and telemetry
- Malformed or forged webhooks are rejected
- Opt-out, idempotency, retry release, and alert caps are preserved
- Report pages are read-only and HTML-escaped
- Paid lookups can be disabled with `ALLOW_PAID_RUNS=false`
- Only SMS compliance messages use deterministic regex rules
