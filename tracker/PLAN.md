# Tracker plan

Only what is not built. `docs/architecture.md` describes what is.

## Phase 1: Practice Tool calibration (next)

The scaffold has never heard a real game. First session goals:

- [ ] Confirm process loopback captures League (some games route audio
      through a child process; `INCLUDE_TARGET_PROCESS_TREE` should cover it).
- [ ] Confirm the hooks see keys while League is focused, and that Vanguard
      is fine with an observe-only LL hook.
- [ ] Cut Ornn templates: `q_cast`, `q_hit_champion`, `e_cast`,
      `e_hit_champion`, `r1_cast`, `r1_hit_champion`, `r2_cast`,
      `r2_hit_champion` (see `analyzer/templates/README.md`).
- [ ] Label ~50 Q casts at the target dummy (Numpad1/2), then tune
      `cast_window_ms`, `hit_window_ms` and thresholds in `champions/ornn.toml`
      until `analyze` agrees with the labels.
- [ ] `champion tune <name>`: search windows and thresholds against labelled
      sessions and suggest (or write) the best. Build once real labels exist.
- [ ] Answer the open questions: does Q on a minion sound like Q on a
      champion? Is E into terrain/pillar separable from E into a champion?
      Is the R1 elemental audible when far off-screen?

## Phase 2: real games

- [ ] Run on normal games; spot-check `analysis.json` against a replay.
- [ ] Teamfights: overlapping sounds, an enemy Ornn. Measure, then decide.
- [ ] Champion auto-detect from the Live Client Data API
      (`https://127.0.0.1:2999/liveclientdata/activeplayer`) instead of
      `--champion`.
- [ ] Sanity check against Match-V5 `challenges.skillshotsHit` through the
      DeetsLeague worker. Needs a new worker route storing `challenges`
      fields; deferred on 2026-10-13, ask before touching the live worker.

## Phase 3: if template matching is not enough

- [ ] Small classifier on a general-audio backbone (BEATs / PANNs, both
      AudioSet-trained) fine-tuned on labelled Practice Tool clips. Not a
      speech model: Cactus Whistle's embeddings are tuned for words.
- [ ] Brittle proc (W/passive clang) as a "CC follow-up landed" signal.

## Later

- [ ] Trends across sessions, per champion (SQLite or the DeetsLeague D1).
- [ ] Natural-language questions over the results with a small local
      tool-calling model (Cactus Needle 3 was the candidate).
- [ ] In-game overlay showing your baseline for the current champion.
