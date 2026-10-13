---
status: foundation
desk_test: open
sources: [recorder/src-tauri/src/session.rs, recorder/src-tauri/src/audio.rs, recorder/src-tauri/src/input.rs, recorder/src-tauri/src/clock.rs, analyzer/deets_tracker/session.py]
updated: 2026-10-13
---
# Session format (version 1)

> The contract between the recorder and the analyzer. A change on either side
> is a format change: bump `version` in `session.rs`, update this doc and
> `session.py` in the same commit.

## 1. Terms

- A **session** is one game process, from the moment recording starts to the
  moment it stops. Practice Tool counts as a game.
- A **tick** is 100 ns of performance-counter time (`clock.rs`).

## 2. Where sessions live

`%LOCALAPPDATA%\com.deetsleague.tracker\sessions\<stamp>\`, where `<stamp>` is
the local start time, `2026-10-13_19-04-12`. The dev app (`npm run dev:app`)
writes to `com.deetsleague.tracker.dev` instead. The analyzer reads both.

## 3. The files

| File | Contents |
|---|---|
| `audio.wav` | League's audio only. 48 kHz, 16-bit PCM, stereo. |
| `input.jsonl` | One input event per line (§4). |
| `session.json` | The bookends and the audio facts (§5). Written last, atomically. |
| `analysis.json` | Written by the analyzer, not the recorder. Not part of the contract. |

A folder without `session.json` did not close cleanly. The analyzer ignores it.

## 4. `input.jsonl`

```json
{"t": 1234567890123, "kind": "key_down", "key": "Q"}
{"t": 1234567895555, "kind": "mouse_down", "key": "left", "x": 812, "y": 400}
{"t": 1234569000000, "kind": "label", "key": "hit"}
```

- `t`: ticks.
- `kind`: `key_down`, `key_up`, `mouse_down`, `mouse_up`, `label`.
- `key`: for keys, one of `Q W E R D F 1 2 3 4 5 6 7`. For the mouse, `left`
  or `right`. For a label, `hit` (Numpad 1), `miss` (Numpad 2) or `skip`
  (Numpad 0).
- `x`, `y`: screen position, mouse events only.

Auto-repeat key-downs are dropped. Events are kept only while the game owns the
foreground window (RECORDER.md §3).

## 5. `session.json`

| Field | Meaning |
|---|---|
| `version` | `1` |
| `dir`, `game_exe`, `pid` | the folder name, `League of Legends.exe`, its process id |
| `started_unix_ms`, `ended_unix_ms` | wall clock, for people |
| `started_100ns`, `ended_100ns` | ticks |
| `clock` | `"qpc_100ns"` |
| `audio.first_sample_100ns` | ticks of sample 0. `null` = the game made no sound. |
| `audio.frames`, `audio.gap_frames` | samples written; samples of silence inserted (§6) |
| `audio.error` | why capture ended early, if it did. The file is valid up to there. |
| `input.events` | lines in `input.jsonl` |
| `label_keys` | the label key map, for a reader with no access to this doc |

## 6. The clock

Input events are stamped in the hook callback. WASAPI stamps each audio packet
with the same counter (`qpcPosition`, already in ticks). Loopback delivers
nothing while the game is silent, so the recorder writes zeros for any gap over
10 ms. Sample `n` of `audio.wav` is therefore at:

```
first_sample_100ns + n × 10^7 / 48000
```

The analyzer converts every `t` to seconds into `audio.wav`:
`(t − first_sample_100ns) / 10^7`. A negative value is an event before the
game's first sound.
