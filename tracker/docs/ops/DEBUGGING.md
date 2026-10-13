---
status: sop
desk_test: none
sources: [recorder/src-tauri/src/log.rs, recorder/src-tauri/src/lib.rs, recorder/src-tauri/src/session.rs, recorder/src-tauri/src/input.rs]
updated: 2026-10-13
---
# Debugging the tracker

> A complaint about the tracker is read, never guessed. Read §1 first.

## 1. The log

`%APPDATA%\com.deetsleague.tracker\tracker.log` (dev: `…tracker.dev\`). It
rolls to `tracker.log.1` at 1 MB. No key press and no audio is ever written
here. Each line starts with the local time stamp.

| Prefix | Written when |
|---|---|
| `[start]` | the app starts, with its version |
| `[session] start (auto\|hand)` | a session starts: pid and folder |
| `[session] stop (<why>)` | a session stops: audio seconds, gap-filled seconds, inputs, an audio error |
| `[session] start failed` / `stop failed` | with the error |
| `[armed]` | auto-record on or off |
| `[autostart]` | the Run key: first-run enrol, or the hand toggle |
| `[settings]` | an unreadable `settings.json`, a failed save |
| `[record]`, `[tray]` | a failed menu action or menu build |

`<why>` is `game exited`, `hand`, `disarmed`, `game replaced` or `quit`.

## 2. Threads

Every thread the recorder starts is named and listed here. Add a row with any
new `thread::spawn`.

| Name | Lives | Does |
|---|---|---|
| `game-watch` | the app's life | once a second: find the game, start or stop sessions, refresh the tray |
| `input-hooks` | one session | installs the LL hooks and pumps messages; ended with `WM_QUIT` |
| `session-input-writer` | one session | writes `input.jsonl`; ends when the hooks drop the sender |
| `session-audio` | one session | the WASAPI capture loop; ends on the stop flag |
| Tauri's blocking pool | per call | every command that can reach I/O, every tray menu item |
| `ocean-worker` (Web Worker, front end) | the panel's life, from the first Ocean paint | paints the sea's three swell bands off the UI thread (architecture/UI.md §4) |

## 3. Recipes

- **No session appeared.** Read the log for `[session] start`. No line: the
  watcher did not see `League of Legends.exe`, or auto-record is off. A
  `start failed` line names the cause.
- **No audio, or `first_sample_100ns: null`.** Read `audio.error` in
  `session.json`. Process loopback needs Windows 10 2004 or later.
- **No inputs.** The game must own the foreground window. A borderless window
  on a second screen loses focus when you click the other screen.
- **The analyzer disagrees with your labels.** `python -m deets_tracker events`
  shows each press time. Open `audio.wav` at that time and listen.
