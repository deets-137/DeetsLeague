# DeetsLeague

Cloudflare Worker behind the League tab on [deets.solutions](https://deets.solutions)
— sibling to [DeetsSolutions](../DeetsSolutions) (the site) and
[DeetsOTD](../DeetsOTD) (the journal generators). Design doc:
[DeetsSolutions/docs/league.md](../DeetsSolutions/docs/league.md).

It proxies the Riot API (the key never reaches the browser), stores trimmed
match rows in D1, caches profile snapshots and timelines in KV, and a cron
trigger slowly backfills each looked-up player's match history (~1,000 games
deep) within the key's 100-requests-per-2-minutes budget.

## Local dev

```
cp .dev.vars.example .dev.vars       # paste a fresh 24h dev key
npx wrangler d1 execute deets-league --file=schema.sql --local
npx wrangler dev                     # http://localhost:8788
curl "http://localhost:8788/player/D33TS/NA1"
npx wrangler dev --test-scheduled    # then: curl "http://localhost:8788/__scheduled"
```

## First deploy (one-time)

```
npx wrangler login
npx wrangler d1 create deets-league        # paste database_id into wrangler.jsonc
npx wrangler kv namespace create CACHE     # paste id into wrangler.jsonc
npx wrangler d1 execute deets-league --file=schema.sql --remote
npx wrangler secret put RIOT_API_KEY       # the Personal App key
npx wrangler deploy
```

Then uncomment the `routes` line in `wrangler.jsonc` to claim
`api.deets.solutions` (DNS is already on Cloudflare) and deploy again.

## Routes

| Route | Returns |
|---|---|
| `GET /player/:name/:tag` | profile + rank + mastery, merged; enqueues new players for backfill (subject to `PLAYER_ALLOWLIST`, see Guardrails) |
| `GET /players` | tracked players (feeds the site's combo box) |
| `GET /stats/:puuid?queue=&mode=&patch=` | per-champion aggregates from D1, zero Riot calls |
| `GET /augments/:puuid?champion=` | Arena augment win rate / avg placement |
| `GET /matches/:puuid?count=&champion=` | matches from D1 (all-time when champion-filtered); on visit, tops up everything since the last visit |
| `GET /match/:id` | raw match JSON, re-fetched live from Riot + ingested to D1 (not cached; debug/self-heal path) |
| `GET /scoreboard/:id` | full scoreboard from D1, no Riot call (self-heals pre-name matches once) |
| `GET /timeline/:id` | raw timeline JSON (KV, 7d TTL, fetched lazily) |
| `GET /budget` | Riot calls used in the rolling 2-min window, backfill queue depth, KV writes today |

## Guardrails

Every Riot call goes through `riotFetch`, which records into a D1 call
ledger (`rate_buckets`, 10s buckets, live vs cron). Live calls hard-stop
with a 429 at 95/100 so Riot's limiter is never actually tripped; the
cron crawler yields its whole slice when there's been live traffic in the
last 2 minutes and otherwise spends at most `min(40, room − 10)`. Reads
degrade to D1-only data when rate-limited. Deploys are free and take
effect instantly (D1/KV/secrets live outside the worker code).

**Temporary lookup allowlist.** `PLAYER_ALLOWLIST` in `wrangler.jsonc` (a
comma-separated, case-insensitive list of Riot IDs) gates `/player`: a
non-listed lookup is refused `403` in the router *before* any Riot call, so
it enqueues nobody and spends no key budget — a stopgap that caps enrollment
(the only path that triggers a backfill crawl) while free-tier usage is
tuned. **Leave the var empty to restore open enrollment.**

Remakes (`is_remake`) are stored but excluded from all aggregates. Arena
(`CHERRY`) rows carry `placement`/`subteam_id` and a packed `augments` JSON
array (queried with `json_each`); augment names/art come from Community
Dragon in the browser, champion/item art from Data Dragon — the worker
serves no art.

## Debugging

The [Cloudflare MCP connector](https://developers.cloudflare.com/agent-setup)
gives coding agents direct D1 query / KV / worker-config access to the live
deployment — faster than inspecting through the worker's public routes.
