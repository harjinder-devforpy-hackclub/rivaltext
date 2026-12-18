# RivalText

RivalText is your competitive sidekick in iMessage.

Send one competitor domain, like `klaviyo.com`, and RivalText sends back a short battlecard. It shows pricing, search traffic, ads, Reddit complaints, and hiring signals. It costs about **$0.03154** per battlecard. Follow-up questions are free because answers come from saved local data.

No spreadsheets. No $1,250/month SaaS stack. No X/Twitter scraping.

## What it does

- Finds a competitor's pricing and free-tier limits
- Checks SEO and search traffic
- Finds active Meta ads
- Finds real Reddit complaints
- Finds hiring roles
- Saves the result in local SQLite
- Answers follow-up questions for free
- Can watch a pricing page daily and alert you on changes

## How it works

```text
iMessage (Keiki)
  -> RivalText router
  -> SQLite memory
  -> 5 Monid lookups in parallel
  -> Firecrawl daily monitor webhook
```

RivalText does not guess. It turns provider JSON into plain facts with deterministic parsers.

## Cost per battlecard

| Signal | Cost |
|---|---:|
| Firecrawl scrape | $0.001 |
| Ahrefs metrics | $0.02838 |
| Meta ads | $0.00188 |
| Reddit search | $0.00015 |
| LinkedIn jobs | $0.00013 |
| **Total** | **~$0.03154** |
| Follow-up questions | $0.00 |
| Monitor setup | $0.00 |

## 60-second quickstart

```bash
git clone https://github.com/harjinder-devforpy-hackclub/rivaltext.git
cd rivaltext
bun install --frozen-lockfile
cp .env.example .env
```

Open `.env` and add:

- `MONID_API_KEY`
- `KEIKI_API_KEY`
- `NVIDIA_API_KEY` or `LLM_API_KEY`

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

## Example messages

```text
I run a Shopify email app. Scout klaviyo.com.
3 angles
how much does it cost?
Watch klaviyo.com/pricing daily and only text me if prices or free-tier limits change.
watchlist
release klaviyo.com
```

## Safety and data

- Keep `.env` private.
- Keep `rivaltext.sqlite` private. It stores user context and competitor snapshots.
- Monitors are released when you ask. No paid calls happen during tests.
- No X/Twitter scraping is used.

## Commands

```bash
bun run typecheck
bun test
bun run smoke
bun run audit:live
bun run chat
bun run start
bun run serve
bun run unwatch release
```

`bun run audit:live` calls Monid read-only schema checks. It needs `MONID_API_KEY`.
