# DeetsLeague tracker

**Status:** scaffold (2026-10-13). It compiles and the analyzer passes a
synthetic check, but it hasn't recorded a real game yet. First champion: Ornn.

Riot's APIs don't say which of your abilities landed. This works it out
after the game from two things recorded on one clock: **what you pressed**
and **what the game played back**. A Q press followed by Q's cast sound is a
cast. A cast followed by Q's impact sound is a hit.

- `recorder/`: Tauri v2 tray app. While `League of Legends.exe` runs it
  logs ability keys and mouse buttons (only while League is focused) and
  League's own audio (per-process loopback, so no Discord or music).
- `analyzer/`: Python. Matches each press against short template clips of
  the champion's sounds and writes hits, misses and accuracy per ability.

Nothing reads game memory or the screen. Start with
[docs/HANDOFF.md](docs/HANDOFF.md) (run it, what's open now, the file map).
The design is [docs/architecture/](docs/architecture/), and the backlog is
[docs/NEXT.md](docs/NEXT.md).

## The recorder

Install it with `installers/DeetsLeague Tracker_<version>_x64-setup.exe`
(per-user, no admin). It lives in the tray and launches at startup; the
title menu's *Launch at startup* toggle turns that off.

- **Auto-record games** (on by default, remembered): every game or
  Practice Tool session records from start to exit.
- **Right-click the tray icon** for the controls: a status line, *Record
  this game* / *Stop recording*, *Auto-record games*, *Open last session*,
  *Open sessions folder*.
- **Left-click** for the panel, which has the same Record/Stop button plus
  the live session's time and input count.
- The tray icon shows a **red dot** while recording.

Stopping by hand keeps auto-record from restarting that same game. Before
recording, mute Music, Announcer and Voice in League's sound settings so
only sound effects remain.

### Building it

```
cd recorder
npm install
npm run dev:app        # dev: picks a free port, separate dev data folder
npm run release        # NSIS installer → src-tauri/target/release/bundle/nsis/
```

Copy a release's installer into `installers/` (gitignored). Checks:
`npx tsc --noEmit`, `npx vite build`, `cargo check` in `src-tauri/`.

## Run the analyzer

```
cd analyzer
python -m deets_tracker sessions
python -m deets_tracker events                     # latest session's presses
python -m deets_tracker clip --at 12.34 --len 0.3 --out templates/ornn/q_cast.wav
python -m deets_tracker analyze --champion ornn    # → <session>/analysis.json
```

### Champion configs

Each champion is `analyzer/champions/<name>.toml`: which abilities to
track, their keys, timing windows and sound clips. Edit by hand or from the
CLI. CLI edits keep the file's comments and are validated before saving, so
a bad value is refused rather than written.

```
python -m deets_tracker champion new kaisa --display "Kai'Sa"   # Q W E R placeholders
python -m deets_tracker champion set ornn Q.hit_window_ms 100 900
python -m deets_tracker champion set ornn hit_threshold 0.5
python -m deets_tracker champion add ornn R2 --key R --recast-of R1
python -m deets_tracker champion remove kaisa W
python -m deets_tracker champion check                         # all configs; missing clips
```

Needs Python 3.11+ with numpy and scipy. Templates are cut from your own
recordings and never committed ([templates/README.md](analyzer/templates/README.md)).

## Practice Tool labelling

While recording, press **Numpad1** after a cast that hit, **Numpad2** after
one that missed, and **Numpad0** to skip one. `analyze` reports how often the
detector agrees with you. That's how the windows and thresholds get tuned.
