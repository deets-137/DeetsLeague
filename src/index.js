// DeetsLeague worker — Riot API proxy, D1 match store, background crawler.
// Design doc: DeetsSolutions/docs/league.md. No dependencies, ES module worker.
//
// Routes (all GET, JSON, CORS-gated):
//   /player/:name/:tag   resolve + summoner + league + mastery, auto-enqueue
//   /players             tracked players (feeds the combo box)
//   /stats/:puuid        per-champion aggregates    ?queue=&mode=&patch=
//   /augments/:puuid     Arena augment aggregates   ?champion=
//   /matches/:puuid      recent matches: newest 3 topped up live, rest from D1
//   /match/:id           raw match JSON (re-fetched live + ingested; not cached)
//   /scoreboard/:id      full scoreboard from D1 (self-heals old matches once)
//   /timeline/:id        raw timeline JSON (KV-first, lazy — never crawled)
//   /budget              Riot calls used in the 2-min window, queue depth, KV writes today
//
// scheduled(): every 5 min, spend CRAWL_BUDGET Riot calls advancing the
// neediest player's backfill. All rate-limit accounting lives there + the
// small live top-ups; the 100/2min key budget is the hard constraint.

// v1 is NA-only; the players table already carries platform for later.
const REGIONAL_OF = { na1: "americas", br1: "americas", la1: "americas", la2: "americas",
  euw1: "europe", eun1: "europe", tr1: "europe", ru: "europe",
  kr: "asia", jp1: "asia", oc1: "sea" };

const PROFILE_TTL = 600;          // s — rank/mastery snapshot cache
const TIMELINE_TTL = 7 * 86400;   // s — huge (Arena ~1.3MB); short-lived cache
const KV_WRITE_LIMIT = 1000;      // Cloudflare free tier: KV puts/day (UTC reset)
const RIOT_ID_RECHECK_MS = 7 * 86400 * 1000; // Riot IDs are mutable
const TOPUP_PAGE = 20;            // matchlist page size for the on-visit top-up
const TOPUP_MAX = 40;             // cap the catch-up: TOPUP_MAX getMatch + pages
                                  // must stay under the free plan's 50 external
                                  // subrequests/invocation
const REMAKE_MAX_S = 300;

class RiotError extends Error {
  constructor(status, path) { super(`Riot ${status} on ${path}`); this.status = status; }
}

// ── Call ledger ───────────────────────────────────────────── --
// Every Riot call increments a 10s bucket in D1, tagged live vs cron.
// The rolling 2-minute sum is the shared source of truth: /budget shows
// it, live calls hard-stop at LIVE_HARD_STOP so we never hand Riot a
// 429, and the crawler yields to interactive traffic entirely.
const RIOT_LIMIT = 100;
const LIVE_HARD_STOP = 95;
const BUCKET_S = 10, WINDOW_BUCKETS = 12;

function bucketNow() { return Math.floor(Date.now() / 1000 / BUCKET_S); }

async function ledgerUsed(env) {
  return env.DB.prepare(
    `SELECT COALESCE(SUM(live + cron), 0) AS used, COALESCE(SUM(live), 0) AS live
     FROM rate_buckets WHERE bucket > ?`
  ).bind(bucketNow() - WINDOW_BUCKETS).first();
}

async function riotFetch(env, host, path, budget) {
  if (budget) {                      // cron: pre-sized slice, no per-call check
    if (!budget.take()) throw new RiotError(429, "(crawl budget spent)");
  } else {                           // live: stop before the window overflows
    const { used } = await ledgerUsed(env);
    if (used >= LIVE_HARD_STOP) throw new RiotError(429, "(shared budget nearly spent)");
  }
  await env.DB.prepare(
    `INSERT INTO rate_buckets (bucket, live, cron) VALUES (?, ?, ?)
     ON CONFLICT(bucket) DO UPDATE SET live = live + excluded.live, cron = cron + excluded.cron`
  ).bind(bucketNow(), budget ? 0 : 1, budget ? 1 : 0).run();
  const res = await fetch(`https://${host}.api.riotgames.com${path}`, {
    headers: { "X-Riot-Token": env.RIOT_API_KEY },
  });
  if (!res.ok) throw new RiotError(res.status, path);
  return res.json();
}

// ── KV write ledger ───────────────────────────────────────────── --
// KV bills writes (puts), not reads, at 1,000/day on the free tier. Every
// put flows through cachePut so /budget can show the day's usage against
// the cap — the gauge that caught the crawler blowing it on raw blobs.
function utcDay() { return new Date().toISOString().slice(0, 10); }

async function cachePut(env, key, value, opts) {
  await env.CACHE.put(key, value, opts);
  await env.DB.prepare(
    `INSERT INTO kv_writes (day, n) VALUES (?, 1)
     ON CONFLICT(day) DO UPDATE SET n = n + 1`
  ).bind(utcDay()).run();
}

// ---------------------------------------------------------------- ingest --

function patchOf(gameVersion) { return gameVersion.split(".").slice(0, 2).join("."); }

// One match JSON → matches row + a participation row for every player in it
// (10 on SR, 18 in trios-era Arena — group size is format-dependent, never
// assumed). Arena augments ride each participation row as a JSON array. The
// normalized rows are all any endpoint serves, so we don't keep the raw blob.
// Safe to re-run: everything is INSERT OR REPLACE.
async function ingestMatch(env, match) {
  const info = match.info;
  const isRemake = info.gameDuration < REMAKE_MAX_S ||
    info.participants.some((p) => p.gameEndedInEarlySurrender);
  const stmts = [
    env.DB.prepare(
      `INSERT OR REPLACE INTO matches
         (match_id, queue_id, game_mode, patch, game_creation, game_duration, is_remake)
       VALUES (?,?,?,?,?,?,?)`
    ).bind(match.metadata.matchId, info.queueId, info.gameMode, patchOf(info.gameVersion),
      info.gameCreation, info.gameDuration, isRemake ? 1 : 0),
  ];
  for (const p of info.participants) {
    const ch = p.challenges ?? {};
    const augments = info.gameMode === "CHERRY"
      ? JSON.stringify([1, 2, 3, 4, 5, 6].map((s) => p[`playerAugment${s}`]).filter(Boolean))
      : null;
    stmts.push(env.DB.prepare(
      `INSERT OR REPLACE INTO participations
         (match_id, puuid, champion_id, riot_id_game_name, team_position, win,
          placement, subteam_id, kills, deaths, assists, cs, gold, damage_to_champs,
          vision_score, largest_multi_kill, kill_participation, gold_per_min,
          damage_per_min, team_damage_pct, time_played, augments)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(match.metadata.matchId, p.puuid, p.championId,
      p.riotIdGameName || p.summonerName || null, p.teamPosition ?? "",
      p.win ? 1 : 0,
      info.gameMode === "CHERRY" ? p.placement : null,
      info.gameMode === "CHERRY" ? p.playerSubteamId : null,
      p.kills, p.deaths, p.assists,
      p.totalMinionsKilled + p.neutralMinionsKilled,
      p.goldEarned, p.totalDamageDealtToChampions, p.visionScore,
      p.largestMultiKill,
      ch.killParticipation ?? null, ch.goldPerMinute ?? null,
      ch.damagePerMinute ?? null, ch.teamDamagePercentage ?? null,
      p.timePlayed, augments));
  }
  await env.DB.batch(stmts);
}

// Fetch + ingest one match by id. Returns the raw match JSON. The blob is
// immutable and re-fetchable forever by id, so we don't cache it — callers
// that want persisted fields read them back from D1.
async function getMatch(env, matchId, budget, region = "americas") {
  const match = await riotFetch(env, region, `/lol/match/v5/matches/${matchId}`, budget);
  await ingestMatch(env, match);
  return match;
}

// ---------------------------------------------------------------- player --

// Temporary lookup allowlist (PLAYER_ALLOWLIST, comma-separated Riot IDs).
// Empty/unset = open enrollment. Matched case-insensitively, since Riot ID
// lookups are. Checked in the router *before* handlePlayer so a refused
// lookup spends no Riot calls and enqueues nobody.
function lookupAllowed(env, name, tag) {
  const raw = (env.PLAYER_ALLOWLIST || "").trim();
  if (!raw) return true;
  const rid = `${name}#${tag}`.toLowerCase();
  return raw.split(",").some((id) => id.trim().toLowerCase() === rid);
}

// The live header: summoner + ranked entries + top mastery, in parallel.
async function fetchProfile(env, platform, puuid) {
  const [summoner, league, mastery] = await Promise.all([
    riotFetch(env, platform, `/lol/summoner/v4/summoners/by-puuid/${puuid}`),
    riotFetch(env, platform, `/lol/league/v4/entries/by-puuid/${puuid}`),
    riotFetch(env, platform,
      `/lol/champion-mastery/v4/champion-masteries/by-puuid/${puuid}/top?count=10`),
  ]);
  return { summoner, league, mastery };
}

// Re-key a player's persisted rows when their encrypted PUUID changes. Riot's
// PUUIDs are scoped to the API key, so rotating RIOT_API_KEY re-mints every
// stored identifier; a by-puuid call with the old one then 400s. players.puuid
// is the PK; participations.puuid is half its composite PK (+ two indexes).
// `matches` is keyed by match_id and shared across players, so it's untouched.
// newPuuid is freshly resolved, so there's no PK collision to guard against.
async function migratePuuid(env, oldPuuid, newPuuid) {
  await env.DB.batch([
    env.DB.prepare(`UPDATE players SET puuid = ? WHERE puuid = ?`).bind(newPuuid, oldPuuid),
    env.DB.prepare(`UPDATE participations SET puuid = ? WHERE puuid = ?`).bind(newPuuid, oldPuuid),
  ]);
}

async function handlePlayer(env, name, tag, ctx) {
  const now = Date.now();
  let row = await env.DB.prepare(
    `SELECT * FROM players WHERE game_name = ? COLLATE NOCASE AND tag_line = ? COLLATE NOCASE`
  ).bind(name, tag).first();

  // Resolve via account-v1 only when unknown or the mutable riot id is stale.
  let resolvedFresh = !(row && now - row.riot_id_checked_at < RIOT_ID_RECHECK_MS);
  let account = resolvedFresh
    ? await riotFetch(env, "americas",
        `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(name)}/${encodeURIComponent(tag)}`)
    : { puuid: row.puuid, gameName: row.game_name, tagLine: row.tag_line };
  if (!row) {
    row = await env.DB.prepare(`SELECT * FROM players WHERE puuid = ?`)
      .bind(account.puuid).first(); // known player under a changed name
  }
  // Re-resolved and the PUUID drifted from what's stored (rotated key) — re-key
  // the player's rows so persisted history follows the new identifier.
  if (resolvedFresh && row && account.puuid !== row.puuid) {
    await migratePuuid(env, row.puuid, account.puuid);
    row.puuid = account.puuid;
  }

  const platform = row?.platform ?? "na1";
  // Profile snapshot (summoner + league + mastery) — short-TTL KV cache.
  let profile = await env.CACHE.get(`profile:${account.puuid}`, "json");
  if (!profile) {
    try {
      try {
        profile = await fetchProfile(env, platform, account.puuid);
      } catch (e) {
        // A by-puuid call can 400/401 when the stored PUUID was minted under a
        // since-rotated key. If we trusted a stored PUUID, re-resolve it under
        // the current key; on drift, re-key the player's D1 rows so the match
        // history follows, then retry once.
        if (!(e instanceof RiotError) || resolvedFresh || !row) throw e;
        account = await riotFetch(env, "americas",
          `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(name)}/${encodeURIComponent(tag)}`);
        resolvedFresh = true;
        if (account.puuid !== row.puuid) {
          await migratePuuid(env, row.puuid, account.puuid);
          row.puuid = account.puuid;
        }
        profile = await fetchProfile(env, platform, account.puuid); // errors bubble now
      }
      ctx.waitUntil(cachePut(env, `profile:${account.puuid}`,
        JSON.stringify(profile), { expirationTtl: PROFILE_TTL }));
    } catch (e) {
      // The live header (rank/mastery/level) needs Riot, but the champion
      // stats, matches, and augments all serve from D1 with zero Riot calls.
      // So for a player we already know, a failed profile fetch shouldn't
      // sink the whole page — degrade to the stored snapshot and let the
      // D1-backed data render, mirroring how the match top-up degrades.
      // A brand-new player has no stored row to fall back to, so it bubbles.
      if (!(e instanceof RiotError) || !row) throw e;
      profile = {
        summoner: { profileIconId: row.profile_icon_id, summonerLevel: row.summoner_level },
        league: [],
        mastery: [],
        stale: true,
      };
    }
  }

  // Persist the ranked snapshot alongside the profile fields we already
  // write, so /players can serve rank with zero Riot calls (the home page
  // reads it there). Trimmed to what the UIs render. A degraded (stale)
  // profile has no league data — bind null and let COALESCE keep the last
  // good snapshot instead of clobbering it.
  const rankJson = profile.stale ? null : JSON.stringify(
    (profile.league || []).map((e) => ({
      queueType: e.queueType, tier: e.tier, rank: e.rank,
      leaguePoints: e.leaguePoints, wins: e.wins, losses: e.losses,
    })));

  if (!row) {
    // Open enrollment: new lookups auto-queue for backfill, up to a soft cap
    // that protects the key budget, not the viewers.
    const { n } = await env.DB.prepare(`SELECT COUNT(*) AS n FROM players`).first();
    const status = n < Number(env.MAX_TRACKED_PLAYERS) ? "queued" : "lookup_only";
    await env.DB.prepare(
      `INSERT INTO players (puuid, game_name, tag_line, platform, profile_icon_id,
         summoner_level, status, added_at, riot_id_checked_at, last_lookup_at,
         rank_json, rank_updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(account.puuid, account.gameName, account.tagLine, platform,
      profile.summoner.profileIconId, profile.summoner.summonerLevel,
      status, now, now, now, rankJson, rankJson ? now : null).run();
    row = { status, matches_crawled: 0, crawl_complete: 0 };
  } else {
    await env.DB.prepare(
      `UPDATE players SET game_name = ?, tag_line = ?, profile_icon_id = ?,
         summoner_level = ?, riot_id_checked_at = ?, last_lookup_at = ?,
         rank_json = COALESCE(?, rank_json),
         rank_updated_at = COALESCE(?, rank_updated_at) WHERE puuid = ?`
    ).bind(account.gameName, account.tagLine, profile.summoner.profileIconId,
      profile.summoner.summonerLevel, now, now, rankJson,
      rankJson ? now : null, account.puuid).run();
  }

  return {
    puuid: account.puuid, gameName: account.gameName, tagLine: account.tagLine,
    platform, ...profile,
    crawl: { status: row.status, matchesCrawled: row.matches_crawled,
             complete: !!row.crawl_complete },
  };
}

// ----------------------------------------------------------------- stats --

function statFilters(params) {
  const where = ["p.puuid = ?1", "m.is_remake = 0"];
  const binds = [];
  if (params.get("queue")) { binds.push(Number(params.get("queue"))); where.push(`m.queue_id = ?${binds.length + 1}`); }
  if (params.get("mode")) { binds.push(params.get("mode")); where.push(`m.game_mode = ?${binds.length + 1}`); }
  if (params.get("patch")) { binds.push(params.get("patch")); where.push(`m.patch = ?${binds.length + 1}`); }
  return { where: where.join(" AND "), binds };
}

async function handleStats(env, puuid, params) {
  const { where, binds } = statFilters(params);
  const { results } = await env.DB.prepare(
    `SELECT p.champion_id AS championId, COUNT(*) AS games, SUM(p.win) AS wins,
            SUM(p.kills) AS kills, SUM(p.deaths) AS deaths, SUM(p.assists) AS assists,
            AVG(p.cs) AS avgCs, AVG(p.gold_per_min) AS goldPerMin,
            AVG(p.damage_per_min) AS damagePerMin,
            AVG(p.kill_participation) AS killParticipation,
            AVG(p.placement) AS avgPlacement,
            MAX(m.game_creation) AS lastPlayed
     FROM participations p JOIN matches m ON m.match_id = p.match_id
     WHERE ${where} GROUP BY p.champion_id ORDER BY games DESC`
  ).bind(puuid, ...binds).all();
  return results;
}

async function handleAugments(env, puuid, params) {
  const champ = params.get("champion");
  const { results } = await env.DB.prepare(
    `SELECT j.value AS augmentId, COUNT(*) AS games,
            SUM(p.win) AS wins, AVG(p.placement) AS avgPlacement
     FROM participations p
     JOIN matches m ON m.match_id = p.match_id
     JOIN json_each(COALESCE(p.augments, '[]')) j
     WHERE p.puuid = ?1 AND m.is_remake = 0 ${champ ? "AND p.champion_id = ?2" : ""}
     GROUP BY j.value ORDER BY games DESC`
  ).bind(...(champ ? [puuid, Number(champ)] : [puuid])).all();
  return results;
}

// --------------------------------------------------------------- matches --

// On visit, top up everything played since we last saw this player: page the
// matchlist newest-first and stop at the first already-ingested game (all
// older ones are known). This is the only steady-state ingest path now — the
// cron handles first-time backfill only. Bounded by TOPUP_MAX and the live
// budget (getMatch hard-stops near the key ceiling), then degrades to D1.
async function handleMatches(env, puuid, params) {
  const count = Math.min(Number(params.get("count") ?? 20), 50);
  const champ = params.get("champion");   // filter rows to one champion (all-time, from D1)
  const player = await env.DB.prepare(`SELECT * FROM players WHERE puuid = ?`).bind(puuid).first();
  if (!player) return { error: "unknown player — look them up first" };

  const region = REGIONAL_OF[player.platform] ?? "americas";
  try {
    topup: for (let start = 0; start < TOPUP_MAX; start += TOPUP_PAGE) {
      const ids = await riotFetch(env, region,
        `/lol/match/v5/matches/by-puuid/${puuid}/ids?start=${start}&count=${TOPUP_PAGE}`);
      if (!ids.length) break;
      for (const id of ids) {
        const known = await env.DB.prepare(
          `SELECT 1 FROM participations WHERE match_id = ? AND puuid = ?`).bind(id, puuid).first();
        if (known) break topup;            // caught up — everything older is ingested
        await getMatch(env, id, null, region);
      }
    }
  } catch (e) {
    if (!(e instanceof RiotError)) throw e; // rate-limited top-up degrades to D1-only
  }

  const { results } = await env.DB.prepare(
    `SELECT m.match_id AS matchId, m.queue_id AS queueId, m.game_mode AS gameMode,
            m.patch, m.game_creation AS gameCreation, m.game_duration AS gameDuration,
            m.is_remake AS isRemake,
            p.champion_id AS championId, p.team_position AS teamPosition, p.win,
            p.placement, p.kills, p.deaths, p.assists, p.cs, p.gold,
            p.damage_to_champs AS damageToChamps, p.vision_score AS visionScore
     FROM participations p JOIN matches m ON m.match_id = p.match_id
     WHERE p.puuid = ? ${champ ? "AND p.champion_id = ?" : ""}
     ORDER BY m.game_creation DESC LIMIT ?`
  ).bind(...(champ ? [puuid, Number(champ), count] : [puuid, count])).all();
  return results;
}

async function handleTimeline(env, matchId, ctx) {
  const key = `tl:${matchId}`;
  const cached = await env.CACHE.get(key, "json");
  if (cached) return cached;
  const tl = await riotFetch(env, "americas", `/lol/match/v5/matches/${matchId}/timeline`);
  ctx.waitUntil(cachePut(env, key, JSON.stringify(tl), { expirationTtl: TIMELINE_TTL }));
  return tl;
}

// Full scoreboard for one match, served from D1 — no Riot call. Self-heals
// matches ingested before riot_id_game_name existed: if any name is missing
// (or the match isn't stored), re-fetch + re-ingest once so the next open is
// a pure D1 read. augments ride each row for the client if it wants them.
async function scoreboardRows(env, matchId) {
  const { results } = await env.DB.prepare(
    `SELECT p.champion_id AS championId, p.riot_id_game_name AS name,
            p.damage_to_champs AS damage, p.kills, p.deaths, p.assists,
            p.win, p.placement, p.subteam_id AS subteamId,
            p.augments, m.game_mode AS gameMode
     FROM participations p JOIN matches m ON m.match_id = p.match_id
     WHERE p.match_id = ? ORDER BY p.subteam_id, p.placement, p.win DESC`
  ).bind(matchId).all();
  return results;
}

async function handleScoreboard(env, matchId) {
  let rows = await scoreboardRows(env, matchId);
  if (!rows.length || rows.some((r) => r.name == null)) {
    await getMatch(env, matchId, null);      // re-fetch + ingest (now writes names)
    rows = await scoreboardRows(env, matchId);
  }
  return { gameMode: rows[0]?.gameMode ?? null, participants: rows };
}

// --------------------------------------------------------------- crawler --

// One budgeted slice of first-time backfill: pick the neediest player still
// in the queue, page their matchlist backwards from backfill_cursor, ingest
// unknown matches, advance the cursor. Resumable by construction — known ids
// are skipped, a dead run re-fetches nothing already in D1. Discovery caps at
// ~1000 recent games; when the list runs dry the player flips to 'live' and
// the cron ignores them — new games thereafter ride the on-visit top-up.
async function crawl(env) {
  // Lowest-priority tenant of the key: yield the whole slice if someone
  // is actively browsing, and only spend what the 2-min window has left.
  const { used, live } = await ledgerUsed(env);
  if (live > 8) return;                              // interactive traffic wins
  const room = Math.min(Number(env.CRAWL_BUDGET), RIOT_LIMIT - used - 10);
  if (room < 5) return;                              // not worth a partial page
  await env.DB.prepare(`DELETE FROM rate_buckets WHERE bucket < ?`)
    .bind(bucketNow() - 60).run();                   // ledger stays tiny
  const budget = { left: room, take() { return this.left-- > 0; } };
  const player = await env.DB.prepare(
    `SELECT * FROM players WHERE status IN ('queued','backfilling')
     ORDER BY CASE status WHEN 'queued' THEN 0 ELSE 1 END, added_at LIMIT 1`
  ).first();
  if (!player) return;                               // nothing queued — the slice no-ops

  const region = REGIONAL_OF[player.platform] ?? "americas";
  const puuid = player.puuid;
  let cursor = player.backfill_cursor;   // epoch ms of oldest crawled match
  let crawled = player.matches_crawled;
  let newest = player.newest_crawled;

  try {
    if (player.status === "queued") {
      await env.DB.prepare(`UPDATE players SET status = 'backfilling' WHERE puuid = ?`)
        .bind(puuid).run();
    }
    while (budget.left > 1) {
      // endTime is epoch SECONDS; matchlist pages newest-first.
      const endTime = cursor ? `&endTime=${Math.floor(cursor / 1000)}` : "";
      const ids = await riotFetch(env, region,
        `/lol/match/v5/matches/by-puuid/${puuid}/ids?start=0&count=100${endTime}`, budget);
      if (ids.length === 0) {
        await env.DB.prepare(
          `UPDATE players SET crawl_complete = 1, status = 'live' WHERE puuid = ?`
        ).bind(puuid).run();
        break;
      }
      let oldest = cursor;
      for (const id of ids) {
        const known = await env.DB.prepare(`SELECT game_creation FROM matches WHERE match_id = ?`)
          .bind(id).first();
        const creation = known
          ? known.game_creation
          : (await getMatch(env, id, budget, region)).info.gameCreation;
        if (!known) crawled++;
        if (newest == null || creation > newest) newest = creation;
        if (oldest == null || creation < oldest) oldest = creation;
      }
      cursor = oldest;
    }
  } catch (e) {
    if (!(e instanceof RiotError)) throw e; // 429/5xx: bank progress, next run resumes
  } finally {
    await env.DB.prepare(
      `UPDATE players SET backfill_cursor = ?, newest_crawled = ?, matches_crawled = ?
       WHERE puuid = ?`
    ).bind(cursor, newest, crawled, puuid).run();
  }
}

// ------------------------------------------------------------------ http --

function corsHeaders(env, req) {
  const origin = req.headers.get("Origin") ?? "";
  const allowed = (env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim());
  return {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0],
    "Vary": "Origin",
  };
}

export default {
  async fetch(req, env, ctx) {
    const headers = corsHeaders(env, req);
    if (req.method === "OPTIONS") return new Response(null, { headers });
    if (req.method !== "GET") return new Response(null, { status: 405, headers });
    const url = new URL(req.url);
    const [route, a, b] = url.pathname.split("/").filter(Boolean);

    try {
      let body;
      if (route === "player" && a && b) {
        const name = decodeURIComponent(a), tag = decodeURIComponent(b);
        if (!lookupAllowed(env, name, tag))
          return new Response(JSON.stringify({ error: "lookups are limited right now" }),
            { status: 403, headers });
        body = await handlePlayer(env, name, tag, ctx);
      }
      else if (route === "players") {
        const { results } = await env.DB.prepare(
          `SELECT puuid, game_name AS gameName, tag_line AS tagLine,
                  profile_icon_id AS profileIconId, summoner_level AS summonerLevel,
                  status, matches_crawled AS matchesCrawled, crawl_complete AS complete,
                  rank_json, rank_updated_at AS rankUpdatedAt
           FROM players ORDER BY last_lookup_at DESC`).all();
        // rank: the last snapshot handlePlayer persisted — served from D1,
        // zero Riot calls, so cheap pages (the home card) can show rank.
        body = results.map(({ rank_json, ...r }) =>
          ({ ...r, rank: rank_json ? JSON.parse(rank_json) : [] }));
      }
      else if (route === "budget") {
        const u = await ledgerUsed(env);
        const q = await env.DB.prepare(
          `SELECT COUNT(*) AS n FROM players WHERE status IN ('queued','backfilling')`).first();
        const kv = await env.DB.prepare(`SELECT n FROM kv_writes WHERE day = ?`)
          .bind(utcDay()).first();
        body = { used: u.used, live: u.live, limit: RIOT_LIMIT, backfilling: q.n,
                 kvWrites: kv?.n ?? 0, kvWriteLimit: KV_WRITE_LIMIT };
      }
      else if (route === "stats" && a) body = await handleStats(env, a, url.searchParams);
      else if (route === "augments" && a) body = await handleAugments(env, a, url.searchParams);
      else if (route === "matches" && a) body = await handleMatches(env, a, url.searchParams);
      else if (route === "match" && a) body = await getMatch(env, a, null);
      else if (route === "scoreboard" && a) body = await handleScoreboard(env, a);
      else if (route === "timeline" && a) body = await handleTimeline(env, a, ctx);
      else return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers });
      return new Response(JSON.stringify(body), { headers });
    } catch (e) {
      if (e instanceof RiotError) {
        // Riot 401/403 = the key is expired or invalid (dev keys last 24h) —
        // a config problem on our end, not a bad request. Surface it as 503 so
        // the page can say "key needs renewing" instead of a generic gateway
        // error. Fix: `npx wrangler secret put RIOT_API_KEY`.
        const status = e.status === 404 ? 404 : e.status === 429 ? 429
          : (e.status === 401 || e.status === 403) ? 503 : 502;
        return new Response(JSON.stringify({ error: e.message }), { status, headers });
      }
      throw e;
    }
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(crawl(env));
  },
};
