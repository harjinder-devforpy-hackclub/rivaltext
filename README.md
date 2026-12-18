# RivalText

Competitive intelligence in iMessage for about $0.03154 per battlecard instead of $1,250+/month SaaS stacks.

RivalText turns a competitor domain into a deterministic battlecard, then answers follow-ups from local SQLite at $0.00. It runs through Keiki iMessage and uses Monid to gather 5 paid signals in parallel.

## Architecture flow

```text
Keiki iMessage
  -> RivalText Router + Deterministic Parsers
  -> SQLite Cache
  -> 5 Parallel Monid APIs + Firecrawl Daily Monitor Webhook
```

## Monid endpoint and verified cost table

| Endpoint | Cost |
|---|---:|
| Firecrawl `/scrape` | $0.001 |
| Ahrefs `/site-explorer/metrics` | $0.02838 |
| Meta Ads `scrapecreators` | $0.00188 |
| Reddit `litescrape` | $0.00015 |
| LinkedIn Jobs `crawl4ai` | $0.00013 |
| Total battlecard | ~$0.03154 |
| SQLite follow-ups | $0.00 |
| Firecrawl monitor setup | $0.00 |

## 60-second quickstart

```bash
git clone <your-repo-url> rivaltext
cd rivaltext
bun install --frozen-lockfile
cp .env.example .env
# Fill MONID_API_KEY, KEIKI_API_KEY, and NVIDIA_API_KEY (or LLM_API_KEY)
bun run start
```

For webhook mode, run a public HTTPS tunnel to port 3000 and use:

```bash
bun run serve
```

For instant local testing without Keiki:

```bash
bun run chat
```

## Example prompts

- `I run a Shopify email app. Scout klaviyo.com.`
- `3 angles`
- `how much does it cost?`
- `Watch klaviyo.com/pricing daily and only text me if prices or free-tier limits change.`
- `watchlist`
- `release klaviyo.com`

## Deterministic engineering highlights

- Zero-hallucination parsers turn raw provider JSON into plain-text facts.
- Ahrefs traffic value is normalized from USD cents.
- Strict brand filtering removes unrelated companies.
- Local SQLite memory makes follow-ups free.
- No X/Twitter scraping is used.

## Webhook and monitor cleanup

Set `PUBLIC_URL` to your tunnel URL for live Firecrawl push alerts. Stop monitors with:

```bash
bun run unwatch release
```

## Commands

- `bun run typecheck`
- `bun test`
- `bun run smoke`
- `bun run audit:live`
- `bun run chat`
- `bun run start`
- `bun run serve`
- `bun run unwatch release`

`bun run audit:live` uses `MONID_API_KEY` to inspect live provider schemas. Keep `.env` private. Protect `rivaltext.sqlite` as private user data.
