---
status: foundation
desk_test: open
sources: [recorder/src-tauri/src/lib.rs, recorder/src-tauri/src/session.rs, recorder/src-tauri/src/input.rs, recorder/src-tauri/src/audio.rs, recorder/src-tauri/src/clock.rs, recorder/src-tauri/src/league.rs, recorder/src-tauri/src/log.rs, recorder/src-tauri/src/safe_file.rs]
updated: 2026-10-13
---
# The recorder

> A Tauri v2 tray app. While `League of Legends.exe` runs, it writes a session
> (SESSION-FORMAT.md). The tray, the panel and their verbs are
> `features/TRAY.md`. Not yet run against a real game: the desk test is
> `ops/DESK-TESTS.md` T1–T3.

## 1. The line we hold

Neither the recorder nor the analyzer touches the game process. The recorder
reads the process *list* to find the game, observes input the way push-to-talk
apps do, and asks the Windows audio engine for a copy of the game's output. No
memory reads, no screen capture, no injection (LESSONS.md §2.1).

## 2. Files

| File | Does |
|---|---|
| `lib.rs` | the `Tracker` state, the commands, the game watcher, the tray and the panel |
| `session.rs` | one session = one game process; owns the writer thread; writes `session.json` |
| `input.rs` | `WH_KEYBOARD_LL` / `WH_MOUSE_LL` on their own pumping thread |
| `audio.rs` | `VAD\Process_Loopback` capture of the game's process tree → `audio.wav` |
| `clock.rs` | the performance counter in ticks; the local time stamp |
| `league.rs` | find `League of Legends.exe`; the foreground window's process |
| `log.rs` | `tracker.log` (ops/DEBUGGING.md §1) |
| `safe_file.rs` | atomic writes for `settings.json` and `session.json` |

## 3. Privacy rules (structural; keep them)

- The hooks exist only while a session records.
- An event is kept only if the game owns the foreground window.
- Only the whitelisted keys are written (SESSION-FORMAT.md §4). No mouse movement.
- The log never holds a key press or audio.

Widening any of these is a stop rule (LESSONS.md §2.2).

## 4. The watcher

Once a second, the `game-watch` thread looks for the game process:

| Game | Recording | Auto-record | Action |
|---|---|---|---|
| appears | no | on, and not stopped by hand | start (`auto`) |
| gone | yes | any | stop (`game exited`) |
| a new pid | yes | any | stop (`game replaced`), then start if auto-record is on |

A game stopped by hand (*Stop recording*) is skipped until its process exits.
*Record this game* clears the skip.

## 5. Conventions

- **No blocking work on the UI thread.** A synchronous `#[tauri::command]` and
  a tray menu event both run on the UI thread. Every command that can reach I/O
  is `async` and runs in `blocking` (`spawn_blocking`); every menu item runs on
  the blocking pool. Stopping a session joins threads and writes files.
- **Files we cannot lose half of** (`settings.json`, `session.json`) are written
  with `safe_file::write_atomic`. `settings.json` is read field by field
  (`Settings::parse_lenient`): one bad value resets that field, not the file.
- **Every thread is named** and has a row in ops/DEBUGGING.md §2.
- **Anything that acts on its own logs** its arm, fire and off (`log::log`).

## 6. Audio capture details

- Process loopback needs Windows 10 2004 or later.
- There is no mix format to ask for on process loopback, so the recorder asks
  for 48 kHz 16-bit stereo PCM with `AUTOCONVERTPCM`.
- An error mid-capture (the game exiting while a packet is read) ends the
  capture and is stored in `audio.error`. The WAV header is still patched, so
  the file is valid up to that point.
