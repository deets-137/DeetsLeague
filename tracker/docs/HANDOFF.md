---
status: sop
desk_test: none
sources: [recorder/src-tauri/src/lib.rs, analyzer/deets_tracker/cli.py]
updated: 2026-10-13
---
# Tracker: handoff

> Cold start. Read first. This file holds what is still true: run, ship, what
> is open now, the gotchas and the file map. Correct it in place. What happened
> in each sitting is WORKLOG.md.

**The tracker** records the owner's League key presses and League's own audio
on one clock, then works out after the game which ability casts landed.
`recorder/` is a Tauri v2 tray app; `analyzer/` is Python. It lives in the
DeetsLeague repo beside the live Riot API worker, and touches nothing of it.

## Open now

1. **Every desk test.** The recorder has never heard a real game:
   ops/DESK-TESTS.md T1–T6 (T6 is the themes and skins). This is the next work,
   before any feature.
2. **Four tray decisions made inside his ask**, for his review:
   features/TRAY.md §5.
3. **One proposed tie-breaker**, unconfirmed: LESSONS.md §4, last row.
4. The backlog after that: NEXT.md.

## Run it

```
cd tracker/recorder
npm install
npm run dev:app          # dev tray app, own data folder (…tracker.dev)
npm run release          # installer → copy to tracker/installers/ (ops/RELEASE.md)

cd tracker/analyzer
python -m deets_tracker sessions
python -m deets_tracker analyze --champion ornn
python -m deets_tracker champion check
```

Checks worth running after a change: `npx tsc --noEmit` and `npx vite build`
in `recorder/`, `cargo check` in `recorder/src-tauri/`,
`python -m deets_tracker --help` and `champion check` in `analyzer/`.

## Gotchas

- **Registry writes from a Claude session are not real.** The Claude desktop app
  is an MSIX package: its shells write HKCU into a private hive. The startup key
  must be checked from an ordinary terminal or the installed app.
- **Windows consoles are cp1252.** The CLI forces UTF-8 output; keep it.
- **Windows text mode writes CRLF.** `config.py` writes LF on purpose.
- **The hooks only log while League is foreground.** Testing with the game
  windowed on a second screen loses focus on every click elsewhere.
- **The dev app and the installed app have separate data folders.** The
  analyzer reads both and picks the newest session.

## File map

| Path | What |
|---|---|
| `recorder/src-tauri/src/` | the Rust side: architecture/RECORDER.md §2 |
| `recorder/src/`, `recorder/index.html` | the panel (vanilla TS); every theme and skin: architecture/UI.md |
| `recorder/src/styles/` | the token sheets and fonts, copied whole from DeetsMusic: never edit, re-port |
| `recorder/scripts/dev-app.mjs` | dev launcher on a free port |
| `analyzer/deets_tracker/` | the analyzer: architecture/ANALYZER.md §2 |
| `analyzer/champions/` | one TOML per champion: features/CHAMPION-CONFIG.md |
| `analyzer/templates/` | template clips, gitignored (Riot's audio) |
| `installers/` | built installers, gitignored |
| `docs/` | DOCS-ORG.md |
