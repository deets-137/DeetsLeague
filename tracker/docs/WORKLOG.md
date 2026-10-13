---
status: sop
desk_test: none
sources: []
updated: 2026-10-13
---
# Tracker: work log

> The record of each sitting: what was built, what was decided, what was left.
> **Newest first. One `##` per sitting, dated.** Never correct an old entry; a
> later entry says what changed. Facts that are still true go in HANDOFF.md.

## 2026-10-13 (later): the family's whole look

**His ask:** "No need to take the cards but take the UI pieces / full skin /
theme support so we can stay consistent across projects and prep for the
future." Then rebuild, commit, push.

**Built** (architecture/UI.md is the record):
- The token sheets and fonts from DeetsMusic, byte-identical: all six themes and
  all four user skins (plus Vanilla, the base). The tracker's own tokens moved to
  `styles/tracker-skin.css`.
- The ambient layers (Ocean sea, Glass aurora, Cyber storm), verbatim CSS from
  DeetsMusic, with the Ocean band painter and its Web Worker. The music parts of
  the sea (heave, ripples, album glow and light) were left out.
- The ambient pause, which matters most here: the panel is hidden nearly always,
  often with League running. The status poll now stops while hidden too; the old
  `visibilityState` check never fired, because WebView2 calls a hidden window
  visible.
- Hover hints and toasts from DeetsPics, over a settings store with the siblings'
  API. Failed clicks are toasts; the error line is standing state only.
- A Skin flyout beside Theme. First launch: Press × Lilac (light OS) or
  Cyber × Black & Red (dark OS), DeetsMusic's current pairs.

**Decided inside his ask (for his review):**
1. Copy byte-identical, never prune (DeetsRGB's pruned copy is why it lags).
2. Defaults from DeetsMusic today, not DeetsPics' older Glass/Ocean pairs.
3. Glass Fancy off, Ocean edges soft, toasts "all": DeetsMusic's defaults.
4. No Settings UI and no appearance transition yet (UI.md §6).
5. The label-key line was renamed `.keys`: `.hint` is now the hover box.

**Checks:** `tsc`, `vite build` (the worker, pre-paint and all 8 skin fonts are
in the bundle), a sweep that every `var(--…)` the tracker uses is defined.
Not seen on screen by Claude: T6 is open.

## 2026-10-13: from the question to a tray app, a CLI and a doc system

**His ask:** a tracker for abilities that landed against abilities that missed.

**Decided (his calls):**
- After the game, not live. Key presses plus game audio, because Riot exposes
  no per-cast data and memory reads are banned.
- In `DeetsLeague/tracker/`, not a new repo. The worker is untouched.
- Ornn first. Template matching first; Cactus Needle 3 read and judged a text
  tool-calling model, wrong for audio (ideas/LOCAL-QUERIES.md).
- The Match-V5 `challenges` worker route: later.
- A tray setup like DeetsRGB and DeetsAirplay.
- Config CLI options 1, 2, 4 now; `tune` after real labels.
- DeetsMusic's doc and code style, cut to size.

**Built:**
- `eb43e1b` the recorder (hooks, process loopback, one clock, gap-filled WAV)
  and the analyzer (log-mel, NCC, press → cast → dedupe → hit, labels).
  Verified on a synthetic session: hit, miss, no_cast, a quiet hit at 30 %
  volume, and a duplicate all came out right. Found and fixed on the way: an
  exact copy scored 0.5 until the mel power floor (ANALYZER.md §3); a label
  pinned to a spammed duplicate (ANALYZER.md §6).
- The tray: installer, launch at startup, the right-click menu, the red dot,
  the panel's verb, the persisted auto-record (features/TRAY.md).
- `4e10ccf` the champion config CLI (features/CHAMPION-CONFIG.md). Tested on a
  copy of `ornn.toml`: edits kept every comment, three bad edits were refused.
  Found and fixed: Windows wrote CRLF, so a one-value edit was a whole-file diff.
- Merged to `master` (fast-forward) and pushed; the `tracker` branch deleted.
- The DeetsMusic conventions applied to the recorder: async commands and
  menu items off the UI thread, atomic + lenient `settings.json`, atomic
  `session.json`, named threads with a ledger, `tracker.log`
  (ops/DEBUGGING.md). The docs moved to the DeetsMusic layout (DOCS-ORG.md).

**Left:** every desk test (ops/DESK-TESTS.md). Nothing has run against a real
game yet.
