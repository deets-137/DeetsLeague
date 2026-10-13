# DeetsLeague tracker: project guide for Claude

Records the owner's League key presses and League's own audio on one clock
(`recorder/`, a Tauri v2 tray app, vanilla TS front-end, Rust back-end), and
works out after the game which ability casts landed (`analyzer/`, Python). It
sits beside the DeetsLeague Cloudflare worker at the repo root. That worker is
live at `api.deets.solutions`: never touch it from tracker work without asking.

The style here is DeetsMusic's (`../../DeetsMusic/CLAUDE.md`), cut to the size
of this project on 2026-10-13. When the two disagree, this file wins here.

## Start here
- **`docs/HANDOFF.md`**: cold start. Run, ship, **Open now**, gotchas, file map.
  Corrected in place.
- **`docs/WORKLOG.md`**: one dated `##` per sitting, newest first. Add one per
  sitting; never correct an old entry.
- **`docs/LESSONS.md`**: what the owner tends to want, the stop rules, the
  tie-breakers. It shapes the option you RECOMMEND; it never closes a fork.
- **`docs/DOCS-ORG.md`**: how the docs are organized.

## The docs
**State lives in each doc, never in this file.** Every doc starts with front
matter (`status`, `desk_test`, `sources`, `updated`; DOCS-ORG.md §3). A part
with its own state carries a part marker. Where a doc has an **As built**
section, read it first: it is the code. When you change a file a doc lists in
`sources`, correct that doc in the same commit. A new doc gets front matter and
one line below.

**`docs/`**: `DESIGN.md` product intent and the decisions so far · `NEXT.md` the
backlog, in order.

**`docs/architecture/`**: the engine
- `SESSION-FORMAT.md`: the contract between recorder and analyzer. A change is a
  version bump.
- `RECORDER.md`: the Rust side, the privacy rules, the watcher, the conventions.
- `ANALYZER.md`: features, matching, press → cast → hit, labels.
- `UI.md`: the six themes and four skins, the ambient layers, hints, toasts,
  the settings store; what was copied byte-identical from DeetsMusic and how to
  re-port it.

**`docs/features/`**
- `TRAY.md`: the tray icon, the right-click menu, the panel, startup. §5 lists
  four decisions made inside his ask, for his review.
- `CHAMPION-CONFIG.md`: the TOML format, validation, the `champion` CLI.
- `ORNN.md`: the first champion and its open questions.

**`docs/ops/`**
- `RELEASE.md`: build the installer.
- `DEBUGGING.md`: `tracker.log`, the thread ledger, the recipes.
- `DESK-TESTS.md`: every open desk test as one runbook, with a results table.

**`docs/ideas/`**: not built; never tell anyone the tracker does these.
`AUDIO-CLASSIFIER.md` · `LOCAL-QUERIES.md` (Cactus Needle) · `OVERLAY.md`.

## Never
- **Never open, read or inject into the game process.** Process list,
  observe-only input hooks and the audio engine's loopback copy only. The line
  for Vanguard and Riot's third-party policy (LESSONS.md §2.1).
- **Never widen what the hooks log.** Hooks only while recording, events only
  while the game is foreground, only the whitelisted keys (RECORDER.md §3).
- **Never commit template WAVs.** They are Riot's audio.
- **Never break the clock or the session format** without a version bump and
  SESSION-FORMAT.md in the same commit.
- **Never hardcode a hex, px, font or duration in a component rule.** Colors are
  theme roles, geometry / type / motion are skin tokens. Every component must
  survive all 6 themes and all 4 skins. Grep a token before you use it; a new
  tracker token goes in `styles/tracker-skin.css`.
- **Never edit a file copied whole** (`palette.css`, `themes.css`, `skin.css`,
  `fonts.css`, `ambient.css`, `panel.css`, `look-ids.ts`, `ocean-texture.ts`,
  `ocean-worker.ts`, `hint.ts`, `toast.ts`, `storm.ts`). Re-port it from its
  source instead (UI.md §2). A rename of a theme or skin id needs a retired-map
  entry in `look-ids.ts` and `public/prepaint.js`, and in the sibling repos.
- **Never add a dependency without asking.** Rust: `tauri`, `serde`,
  `serde_json`, `windows`, `windows-core`. Python: `numpy`, `scipy`.

## How to verify your work
- **The owner runs the app in real games and gives feedback.** Do NOT build
  throwaway harnesses, mock games or one-off tooling.
- Cheap checks that ARE worth running: `npx tsc --noEmit`, `npx vite build`,
  `cargo check` in `recorder/src-tauri/`; `python -m deets_tracker --help` and
  `champion check` in `analyzer/`. A synthetic session in the scratchpad is fine
  for analyzer logic; never commit it.
- Hand over with the desk test written into ops/DESK-TESTS.md.
- **A complaint about the tracker he runs is read, never guessed:**
  `tracker.log` first, then `session.json`, then the session files
  (ops/DEBUGGING.md).
- **Registry writes from this session are not real** (the MSIX private hive).
  HANDOFF.md › Gotchas.

## Working style (the owner directs the architecture)
- For anything non-trivial, **talk it through first**, surface the real forks as
  multiple choice (your recommendation first), confirm, then build.
- **He decides every fork:** a default, a wording, a placement, a new row, a
  schema shape, an architecture. Inside a fork he HAS chosen, build the full,
  polished thing without asking again. At hand-off, list what you decided
  inside his choice, so nothing ships unseen.
- **One load-bearing feature in flight.** Hand it over, he desk-tests it, then
  the next one starts. Clear the open desk tests before new work.
- **Before you add a panel row, a button or a tray item:** name the control
  family it joins (panel button, menu row, fact row) and copy that family's
  whole rule set; check it under every skin and theme; a new `title` is a hover
  hint (hint.ts); a failed click is a `toast()`; anything that acts on its own
  logs its arm / fire / off; a new thread gets a name and a row in
  DEBUGGING.md §2.
- **Do NOT delegate to subagents.** Hold the whole picture yourself.
- Commit only when he asks. Co-author trailer: name the model that did the work
  (today `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`); update this
  line when the model changes.

## How to explain things to me
- Write in ASD-STE100 (Simplified Technical English): short sentences, active
  voice, one idea per sentence, plain approved words, no metaphor.
- Name the exact control or gesture ("the tray icon's right-click menu").
  Define terms once, at the start.
- Test each option against the code BEFORE you show it. Show the real forks only.

## Conventions
- **A synchronous `#[tauri::command]` runs on the UI thread, and so does a tray
  menu event.** Never let one reach blocking I/O: `async fn` + `blocking(...)`
  (`spawn_blocking`), and menu items on the blocking pool (RECORDER.md §5).
- **A file we cannot lose half of** (`settings.json`, `session.json`) is written
  with `safe_file::write_atomic` and read field by field.
- **The analyzer writes LF** and forces UTF-8 console output.
- **The worker at the repo root** is plain JS deployed with Wrangler. A deploy,
  a D1 write or a new route is always the owner's call.
