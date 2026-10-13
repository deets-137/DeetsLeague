---
status: project
desk_test: none
sources: []
updated: 2026-10-13
---
# Tracker: product intent

## 1. The problem

The owner wants to know how efficient his ability use is: how many casts
landed and how many missed. Riot does not give this:
- The Live Client Data API (`localhost:2999`) gives ability ranks and events,
  not casts or hits.
- Match-V5 gives per-game totals in `challenges` (`skillshotsHit`,
  `abilityUses`), but no "skillshots fired", so no accuracy.
- Memory reads and screen capture would work and are banned (Vanguard,
  Riot's third-party policy).

## 2. The answer

Hear it. Record two things on one clock: what he pressed, and what the game
played back. A press followed by the ability's cast sound is a cast. A cast
followed by its impact sound is a hit. Work it out after the game, not live.

## 3. What it is

- A tray **recorder** that runs every game without being asked (features/TRAY.md).
- A local **analyzer** that turns a session into hits, misses and accuracy per
  ability (architecture/ANALYZER.md), configured per champion
  (features/CHAMPION-CONFIG.md).
- Later: trends across games, an in-game baseline, questions in plain words
  (NEXT.md, ideas/).

## 4. What it never is

- Anything that touches the game process (LESSONS.md §2.1).
- A keylogger, or anything that sends a session off the PC (LESSONS.md §2.2).
- A live aim aid. Results come after the game.

## 5. Decisions so far (the owner, 2026-10-13)

| Decision | Choice |
|---|---|
| Live or after the game | After the game |
| Where it lives | `DeetsLeague/tracker/`, beside the worker, which it does not touch |
| First champion | Ornn |
| Detection method first | Template matching; a classifier only if that is not enough |
| A worker route for Match-V5 `challenges` | Later, not in the scaffold |
| Config CLI | `champion new / set / add / remove / check` now; `tune` after real labels |
| Doc and code style | DeetsMusic's, cut to size (DOCS-ORG.md) |
