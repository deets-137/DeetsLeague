# DeetsLeague tracker: project guide for Claude

Records League inputs and League's own audio on one clock (`recorder/`, a
Tauri v2 tray app) and works out after the game which ability casts landed
(`analyzer/`, Python). It sits beside the DeetsLeague Cloudflare worker at
the repo root. That worker is live at `api.deets.solutions`, so don't touch
it from tracker work without asking.

`README.md` is the cold start. `docs/architecture.md` describes what exists,
including the session format. `PLAN.md` holds only what isn't built.

## Never

- **Never open, read or inject into the game process.** Process list,
  observe-only input hooks and the audio engine's loopback copy only. No
  memory reads, no screen capture, no simulated input. This is the line for
  Vanguard and Riot's third-party rules.
- **Never widen what the hooks log without asking.** Hooks exist only while
  recording, events are kept only when the game is foreground, and only the
  whitelisted keys in `input.rs` are written. It must never become a keylogger.
- **Never commit template WAVs.** They're Riot's audio (`.gitignore` covers
  `analyzer/templates/**/*.wav`).
- **Never break the clock.** Every timestamp is performance-counter time in
  100 ns ticks, and `audio.wav` is gap-filled to stay on it. A change to
  either side changes the session format: bump `version` in `session.rs` and
  update `docs/architecture.md`.
- **Never write a hex code, radius, font or duration into a component
  rule.** Same token discipline as DeetsRGB. `src/styles/` is ported from
  DeetsMusic via DeetsRGB, Press skin only, and the theme key `deets.theme`
  is shared across the family.
- **Never add a dependency without asking.** Rust: `tauri`, `serde`,
  `serde_json`, `windows`, `windows-core`. Python: `numpy`, `scipy`.

## How to verify your work

- **The user runs the app in real games and gives feedback.** Do NOT build
  test suites or mock games.
- Cheap checks that ARE worth running: `npx tsc --noEmit`, `npx vite build`,
  `cargo check` in `recorder/src-tauri/`, and `python -m deets_tracker --help`
  in `analyzer/`. A throwaway synthetic session in a scratch dir is fine for
  checking analyzer logic; don't commit it.

## Working style

- **The user directs the architecture.** For anything non-trivial, talk it
  through first, surface the real forks as multiple choice, confirm, then build.
- **Do not delegate to subagents.** Hold the whole picture.
- Commit only when asked.
