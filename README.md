# DeetsLeague

**Status:** archived (2026-12-14) · **Platform:** Cloudflare Worker + D1 + KV

> **Retired.** The League page and this worker were taken down on 2026-12-14: the worker,
> its D1 and its KV are deleted, and `api.deets.solutions` no longer answers. The code is
> kept here as it was. The `tracker/` project below was archived with it, as a scaffold
> that had not recorded a real game. Why and how it ended:
> [DeetsSolutions/docs/archive/league.md](https://github.com/deets-137/DeetsSolutions/blob/master/docs/archive/league.md).

Cloudflare Worker that was behind the League tab on [deets.solutions](https://deets.solutions)
— sibling to [DeetsSolutions](https://github.com/deets-137/DeetsSolutions) (the site) and
[DeetsOTD](https://github.com/deets-137/DeetsOTD) (the journal generators). Design doc:
[DeetsSolutions/docs/archive/league.md](https://github.com/deets-137/DeetsSolutions/blob/master/docs/archive/league.md).

It proxies the Riot API (the key never reaches the browser), stores trimmed
match rows in D1, caches profile snapshots and timelines in KV, and a cron
trigger slowly backfills each looked-up player's match history (~1,000 games
deep) within the key's 100-requests-per-2-minutes budget.

```
browser (deets.solutions League tab)
  └─ worker (api.deets.solutions) ──────── Riot API  (key server-side; every call ledgered)
       ├─ D1  players / matches / participations + rate & KV-write ledgers (all aggregates)
       └─ KV  profile snapshots (10 min TTL) and timelines (7 d TTL)
cron (every 30 min) ─ same worker, spends leftover budget on backfill
```

[`tracker/`](tracker/README.md) is a separate, local-only project in this
repo: a desktop recorder and analyzer that works out which of your ability
casts landed, from your key presses and the game's audio. It doesn't deploy
with the worker, and the worker doesn't depend on it.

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
| `GET /players` | tracked players (feeds the site's combo box + the home card), incl. each player's last-seen rank snapshot — all from D1, zero Riot calls |
| `GET /stats/:puuid?queue=&mode=&patch=` | per-champion aggregates from D1, zero Riot calls |
| `GET /augments/:puuid?champion=` | Arena augment win rate / avg placement |
| `GET /matches/:puuid?count=&champion=` | matches from D1 (all-time when champion-filtered); on visit, tops up everything since the last visit |
| `GET /match/:id` | raw match JSON, re-fetched live from Riot + ingested to D1 (not cached; debug/self-heal path) |
| `GET /scoreboard/:id` | full scoreboard from D1, no Riot call (self-heals pre-name matches once) |
| `GET /timeline/:id` | raw timeline JSON (KV, 7d TTL, fetched lazily) |
| `GET /budget` | Riot calls used in the rolling 2-min window, backfill queue depth, KV writes today |

`/player` merges the identity row with the cached profile snapshot; `summoner`,
`league`, and `mastery` are raw Riot responses (summoner-v4, league-v4,
champion-mastery-v4 top 10) passed through unmodified:

```jsonc
// GET /player/D33TS/NA1
{
  "puuid": "…",
  "gameName": "D33TS",
  "tagLine": "NA1",
  "platform": "na1",
  "summoner": { "profileIconId": 4568, "summonerLevel": 312, /* … raw summoner-v4 */ },
  "league":   [ /* raw league-v4 entries, one per ranked queue */ ],
  "mastery":  [ /* raw champion-mastery-v4, top 10 champions */ ],
  "crawl":    { "status": "queued", "matchesCrawled": 0, "complete": false }
}
```

## Guardrails

Every Riot call goes through `riotFetch`, which records into a D1 call
ledger (`rate_buckets`, 10s buckets, live vs cron). Live calls hard-stop
with a 429 at 95/100 so Riot's limiter is never actually tripped; the
cron crawler yields its whole slice when there's been live traffic in the
last 2 minutes and otherwise spends at most `min(40, room − 10)`. Reads
degrade to D1-only data when rate-limited: a failed profile fetch for a
known player falls back to the stored snapshot (`stale: true`) so the
D1-backed stats still render, and a Riot `401`/`403` (a bad/expired key) is
surfaced as `503` rather than the generic gateway error. Deploys are free
and take effect instantly (D1/KV/secrets live outside the worker code).

**PUUID re-keying.** Riot's encrypted PUUIDs are scoped to the API key, so
rotating `RIOT_API_KEY` re-mints every stored puuid and a `by-puuid` call
with the old one `400`s. On such a failure `handlePlayer` re-resolves the
riot id via account-v1 under the current key and, if the puuid drifted,
`migratePuuid()` re-keys the player's rows old→new (`players` PK +
`participations`; `matches` is shared by `match_id`, untouched) so match
history follows — a key swap is self-healing on each player's next lookup.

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

## License

[MIT](LICENSE).
