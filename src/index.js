// DeetsLeague worker — Riot API proxy, D1 match store, background crawler.
// Design doc: DeetsSolutions/docs/league.md. No dependencies, ES module worker.
//
// Routes (all GET, JSON, CORS-gated):
//   /player/:name/:tag   resolve + summoner + league + mastery, auto-enqueue
//   /players             tracked players (feeds the combo box)
//   /stats/:puuid        per-champion aggregates    ?queue=&mode=&patch=
//   /augments/:puuid     Arena augment aggregates   ?champion=
//   /matches/:puuid      recent matches: newest 3 topped up live, rest from D1
//   /match/:id           raw match JSON (KV-first)
//   /timeline/:id        raw timeline JSON (KV-first, lazy — never crawled)
//   /budget              Riot calls used in the rolling 2-min window + queue depth
//
// scheduled(): every 5 min, spend CRAWL_BUDGET Riot calls advancing the
// neediest player's backfill. All rate-limit accounting lives there + the
// small live top-ups; the 100/2min key budget is the hard constraint.

// v1 is NA-only; the players table already carries platform for later.
const REGIONAL_OF = { na1: "americas", br1: "americas", la1: "americas", la2: "americas",
  euw1: "europe", eun1: "europe", tr1: "europe", ru: "europe",
  kr: "asia", jp1: "asia", oc1: "sea" };

const PROFILE_TTL = 600;          // s — rank/mastery snapshot cache
const RAW_MATCH_TTL = 30 * 86400; // s — raw blobs are re-fetchable forever by id
const TIMELINE_TTL = 7 * 86400;   // s — huge (Arena ~1.3MB); short-lived cache
const RIOT_ID_RECHECK_MS = 7 * 86400 * 1000; // Riot IDs are mutable
const LIVE_TOPUP_COUNT = 3;       // per design: last 3 matches hydrate live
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

// ---------------------------------------------------------------- ingest --

function patchOf(gameVersion) { return gameVersion.split(".").slice(0, 2).join("."); }

// One match JSON → matches row + a participation row for every player in it
// (10 on SR, 18 in trios-era Arena — group size is format-dependent, never
// assumed) + augment rows when the mode is CHERRY. Also caches
// the raw blob in KV. Safe to re-run: everything is INSERT OR REPLACE.
async function ingestMatch(env, match, ctx) {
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
    stmts.push(env.DB.prepare(
      `INSERT OR REPLACE INTO participations
         (match_id, puuid, champion_id, team_position, win, placement, subteam_id,
          kills, deaths, assists, cs, gold, damage_to_champs, vision_score,
          largest_multi_kill, kill_participation, gold_per_min, damage_per_min,
          team_damage_pct, time_played)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(match.metadata.matchId, p.puuid, p.championId, p.teamPosition ?? "",
      p.win ? 1 : 0,
      info.gameMode === "CHERRY" ? p.placement : null,
      info.gameMode === "CHERRY" ? p.playerSubteamId : null,
      p.kills, p.deaths, p.assists,
      p.totalMinionsKilled + p.neutralMinionsKilled,
      p.goldEarned, p.totalDamageDealtToChampions, p.visionScore,
      p.largestMultiKill,
      ch.killParticipation ?? null, ch.goldPerMinute ?? null,
      ch.damagePerMinute ?? null, ch.teamDamagePercentage ?? null,
      p.timePlayed));
    if (info.gameMode === "CHERRY") {
      for (let slot = 1; slot <= 6; slot++) {
        const aug = p[`playerAugment${slot}`];
        if (aug) stmts.push(env.DB.prepare(
          `INSERT OR REPLACE INTO participation_augments (match_id, puuid, slot, augment_id)
           VALUES (?,?,?,?)`).bind(match.metadata.matchId, p.puuid, slot, aug));
      }
    }
  }
  await env.DB.batch(stmts);
  const put = env.CACHE.put(`raw:${match.metadata.matchId}`, JSON.stringify(match),
    { expirationTtl: RAW_MATCH_TTL });
  ctx ? ctx.waitUntil(put) : await put;
}

// Fetch (KV-first) + ingest one match by id. Returns the raw match JSON.
async function getMatch(env, matchId, budget, ctx, region = "americas") {
  const cached = await env.CACHE.get(`raw:${matchId}`, "json");
  if (cached) return cached;
  const match = await riotFetch(env, region, `/lol/match/v5/matches/${matchId}`, budget);
  await ingestMatch(env, match, ctx);
  return match;
}

// ---------------------------------------------------------------- player --

async function handlePlayer(env, name, tag, ctx) {
  const now = Date.now();
  let row = await env.DB.prepare(
    `SELECT * FROM players WHERE game_name = ? COLLATE NOCASE AND tag_line = ? COLLATE NOCASE`
  ).bind(name, tag).first();

  // Resolve via account-v1 only when unknown or the mutable riot id is stale.
  let account = row && now - row.riot_id_checked_at < RIOT_ID_RECHECK_MS
    ? { puuid: row.puuid, gameName: row.game_name, tagLine: row.tag_line }
    : await riotFetch(env, "americas",
        `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(name)}/${encodeURIComponent(tag)}`);
  if (!row) {
    row = await env.DB.prepare(`SELECT * FROM players WHERE puuid = ?`)
      .bind(account.puuid).first(); // known player under a changed name
  }

  const platform = row?.platform ?? "na1";
  // Profile snapshot (summoner + league + mastery) — short-TTL KV cache.
  const profKey = `profile:${account.puuid}`;
  let profile = await env.CACHE.get(profKey, "json");
  if (!profile) {
    const [summoner, league, mastery] = await Promise.all([
      riotFetch(env, platform, `/lol/summoner/v4/summoners/by-puuid/${account.puuid}`),
      riotFetch(env, platform, `/lol/league/v4/entries/by-puuid/${account.puuid}`),
      riotFetch(env, platform,
        `/lol/champion-mastery/v4/champion-masteries/by-puuid/${account.puuid}/top?count=10`),
    ]);
    profile = { summoner, league, mastery };
    ctx.waitUntil(env.CACHE.put(profKey, JSON.stringify(profile), { expirationTtl: PROFILE_TTL }));
  }

  if (!row) {
    // Open enrollment: new lookups auto-queue for backfill, up to a soft cap
    // that protects the key budget, not the viewers.
    const { n } = await env.DB.prepare(`SELECT COUNT(*) AS n FROM players`).first();
    const status = n < Number(env.MAX_TRACKED_PLAYERS) ? "queued" : "lookup_only";
    await env.DB.prepare(
      `INSERT INTO players (puuid, game_name, tag_line, platform, profile_icon_id,
         summoner_level, status, added_at, riot_id_checked_at, last_lookup_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    ).bind(account.puuid, account.gameName, account.tagLine, platform,
      profile.summoner.profileIconId, profile.summoner.summonerLevel,
      status, now, now, now).run();
    row = { status, matches_crawled: 0, crawl_complete: 0 };
  } else {
    await env.DB.prepare(
      `UPDATE players SET game_name = ?, tag_line = ?, profile_icon_id = ?,
         summoner_level = ?, riot_id_checked_at = ?, last_lookup_at = ? WHERE puuid = ?`
    ).bind(account.gameName, account.tagLine, profile.summoner.profileIconId,
      profile.summoner.summonerLevel, now, now, account.puuid).run();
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
    `SELECT a.augment_id AS augmentId, COUNT(*) AS games,
            SUM(p.win) AS wins, AVG(p.placement) AS avgPlacement
     FROM participation_augments a
     JOIN participations p ON p.match_id = a.match_id AND p.puuid = a.puuid
     JOIN matches m ON m.match_id = a.match_id
     WHERE a.puuid = ?1 AND m.is_remake = 0 ${champ ? "AND p.champion_id = ?2" : ""}
     GROUP BY a.augment_id ORDER BY games DESC`
  ).bind(...(champ ? [puuid, Number(champ)] : [puuid])).all();
  return results;
}

// --------------------------------------------------------------- matches --

// Newest LIVE_TOPUP_COUNT match ids are checked live (≤4 Riot calls when all
// are new); everything else is served from D1 as the crawler fills in.
async function handleMatches(env, puuid, params, ctx) {
  const count = Math.min(Number(params.get("count") ?? 20), 50);
  const champ = params.get("champion");   // filter rows to one champion (all-time, from D1)
  const player = await env.DB.prepare(`SELECT * FROM players WHERE puuid = ?`).bind(puuid).first();
  if (!player) return { error: "unknown player — look them up first" };

  const region = REGIONAL_OF[player.platform] ?? "americas";
  try {
    const ids = await riotFetch(env, region,
      `/lol/match/v5/matches/by-puuid/${puuid}/ids?start=0&count=${LIVE_TOPUP_COUNT}`);
    for (const id of ids) {
      const known = await env.DB.prepare(
        `SELECT 1 FROM participations WHERE match_id = ? AND puuid = ?`).bind(id, puuid).first();
      if (!known) await getMatch(env, id, null, ctx, region);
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
  ctx.waitUntil(env.CACHE.put(key, JSON.stringify(tl), { expirationTtl: TIMELINE_TTL }));
  return tl;
}

// --------------------------------------------------------------- crawler --

// One budgeted slice: pick the neediest player, page their matchlist
// backwards from backfill_cursor, ingest unknown matches, advance the
// cursor. Resumable by construction — known ids are skipped, a dead run
// re-fetches nothing already in D1. Matchlist discovery caps at ~1000
// recent games; when it runs dry we mark crawl_complete and from then on
// only top up new games.
async function crawl(env, ctx) {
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
    `SELECT * FROM players WHERE status IN ('queued','backfilling','live')
     ORDER BY CASE status WHEN 'queued' THEN 0 WHEN 'backfilling' THEN 1 ELSE 2 END,
              added_at LIMIT 1`
  ).first();
  if (!player) return;

  const region = REGIONAL_OF[player.platform] ?? "americas";
  const puuid = player.puuid;
  let cursor = player.backfill_cursor;   // epoch ms of oldest crawled match
  let crawled = player.matches_crawled;
  let newest = player.newest_crawled;

  try {
    if (!player.crawl_complete) {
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
            : (await getMatch(env, id, budget, ctx, region)).info.gameCreation;
          if (!known) crawled++;
          if (newest == null || creation > newest) newest = creation;
          if (oldest == null || creation < oldest) oldest = creation;
        }
        cursor = oldest;
      }
    } else {
      // Steady state: pick up games played since the last crawl.
      const startTime = newest ? `&startTime=${Math.floor(newest / 1000) + 1}` : "";
      const ids = await riotFetch(env, region,
        `/lol/match/v5/matches/by-puuid/${puuid}/ids?start=0&count=100${startTime}`, budget);
      for (const id of ids) {
        const known = await env.DB.prepare(`SELECT 1 FROM matches WHERE match_id = ?`)
          .bind(id).first();
        if (known) continue;
        const m = await getMatch(env, id, budget, ctx, region);
        crawled++;
        if (m.info.gameCreation > (newest ?? 0)) newest = m.info.gameCreation;
      }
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
      if (route === "player" && a && b) body = await handlePlayer(env, decodeURIComponent(a), decodeURIComponent(b), ctx);
      else if (route === "players") {
        const { results } = await env.DB.prepare(
          `SELECT puuid, game_name AS gameName, tag_line AS tagLine,
                  profile_icon_id AS profileIconId, summoner_level AS summonerLevel,
                  status, matches_crawled AS matchesCrawled, crawl_complete AS complete
           FROM players ORDER BY last_lookup_at DESC`).all();
        body = results;
      }
      else if (route === "budget") {
        const u = await ledgerUsed(env);
        const q = await env.DB.prepare(
          `SELECT COUNT(*) AS n FROM players WHERE status IN ('queued','backfilling')`).first();
        body = { used: u.used, live: u.live, limit: RIOT_LIMIT, backfilling: q.n };
      }
      else if (route === "stats" && a) body = await handleStats(env, a, url.searchParams);
      else if (route === "augments" && a) body = await handleAugments(env, a, url.searchParams);
      else if (route === "matches" && a) body = await handleMatches(env, a, url.searchParams, ctx);
      else if (route === "match" && a) body = await getMatch(env, a, null, ctx);
      else if (route === "timeline" && a) body = await handleTimeline(env, a, ctx);
      else return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers });
      return new Response(JSON.stringify(body), { headers });
    } catch (e) {
      if (e instanceof RiotError) {
        const status = e.status === 404 ? 404 : e.status === 429 ? 429 : 502;
        return new Response(JSON.stringify({ error: e.message }), { status, headers });
      }
      throw e;
    }
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(crawl(env, ctx));
  },
};
