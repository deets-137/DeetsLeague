---
status: project
desk_test: none
sources: []
updated: 2026-10-13
---
# Next: the backlog

> Only what is not built, in order. A designed item gets its own doc in
> `features/`; an undesigned one stays a line here or goes to `ideas/`. Every
> item is a fork for the owner before it is built.

## 1. Calibrate Ornn in Practice Tool (next)

The whole of `ops/DESK-TESTS.md` T1–T5. Nothing below is worth building until
the recorder has heard a real game and the analyzer has agreed with real labels.

## 2. `champion tune <name>`

Search windows and thresholds against labelled sessions, then suggest (or
write) the best values. Option 3 of the config CLI, deferred by the owner until
real labels exist (2026-10-13). Forks: a grid or a smarter search; suggest only,
or write with `--apply`; one session or all labelled sessions.

## 3. Real games

- Spot-check `analysis.json` against a replay.
- Teamfights: overlapping sounds, an enemy Ornn. Measure first, then design.

## 4. Champion auto-detect

Read the champion from the Live Client Data API
(`https://127.0.0.1:2999/liveclientdata/activeplayer`) during the session and
store it in `session.json`, so `analyze` needs no `--champion`. A format change
(SESSION-FORMAT.md). Check it against Riot's policy first (LESSONS.md §2.1).

## 5. The Match-V5 check

Compare the analyzer's hits with Riot's `challenges.skillshotsHit` for the same
game, through the DeetsLeague worker. Needs a worker route that stores the
`challenges` fields: a change to a live worker and its D1 database, so a stop
rule (LESSONS.md §2.3). Deferred by the owner on 2026-10-13.

## 6. Trends

Results across sessions, per champion and per ability: a local SQLite file, or
the DeetsLeague D1. A fork.

## 7. If template matching is not enough

ideas/AUDIO-CLASSIFIER.md.

## 8. A docs checker

DeetsMusic's `docs:check`, cut to size, when the docs pass about 25 files
(DOCS-ORG.md §8).
