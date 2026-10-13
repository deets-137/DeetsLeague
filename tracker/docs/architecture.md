# Tracker architecture

What exists. `PLAN.md` holds what does not.

```
League of Legends.exe ── plays audio ──► Windows audio engine
        ▲                                     │ per-process loopback copy
        │ keys / mouse                        ▼
   you ─┴──► low-level hooks ──► recorder (Tauri tray) ──► sessions/<stamp>/
                                                           audio.wav · input.jsonl · session.json
                                                                       │
                                               analyzer (Python) ◄─────┘
                                     press → cast → hit ──► analysis.json
```

Neither half touches the game process. The recorder reads the process
*list* to find the game, observes input the way push-to-talk apps do, and
asks the Windows audio engine for a copy of the game's output. No memory
reads, no screen capture, no injection. That's the line to hold for Vanguard
and Riot's third-party rules.

## Recorder (`recorder/`)

Tauri v2 tray app, DeetsRGB's shell (Press skin, shared `deets.theme`).

| File | Does |
|---|---|
| `src-tauri/src/lib.rs` | tray + panel, the `Tracker` state, the once-a-second watcher: armed + game appears → start; game exits → stop. Manual *Record this game* / *Stop recording* (a hand-stopped pid is skipped until it exits). Tray icon (red dot drawn at startup), tooltip and menu rebuilt on every state change, never on a timer. `settings.json` (auto-record, autostart seeded) in the app data dir; launch-at-startup via the HKCU Run key, seeded once on the first installed run |
| `src-tauri/src/session.rs` | one session = one game process; owns the writer thread, writes `session.json` at the end |
| `src-tauri/src/input.rs` | `WH_KEYBOARD_LL` / `WH_MOUSE_LL` on their own pumping thread, installed only while recording |
| `src-tauri/src/audio.rs` | `VAD\Process_Loopback` capture of the game's process tree → 16-bit WAV |
| `src-tauri/src/clock.rs` | performance counter in 100 ns ticks |
| `src-tauri/src/league.rs` | find `League of Legends.exe`; foreground pid |

### Privacy rules (structural, keep them)

- Hooks exist only while a session is recording.
- An event is kept only if the game owns the foreground window.
- Only whitelisted keys are written: Q W E R D F, 1–7, and the label keys.
  Mouse: left/right button down/up with position. No movement.

### The clock

Input events are stamped with the performance counter inside the hook
callback. WASAPI stamps each audio packet with the same counter
(`qpcPosition`, 100 ns units). Loopback delivers nothing while the game is
silent, so the recorder writes zeros for any gap over 10 ms. The WAV stays
on the clock: sample `n` is at `first_sample_100ns + n · 10⁷ / 48000`.

## Session format (version 1)

`%LOCALAPPDATA%\com.deetsleague.tracker\sessions\2026-10-13_19-04-12\`
(`…tracker.dev\…` from `npm run dev:app`).

- `audio.wav`: 48 kHz, 16-bit PCM, stereo. League's audio only.
- `input.jsonl`: one object per line:
  `{"t": <100ns ticks>, "kind": "key_down|key_up|mouse_down|mouse_up|label", "key": "Q", "x"?: 812, "y"?: 400}`.
  Labels: Numpad1 `hit`, Numpad2 `miss`, Numpad0 `skip`.
- `session.json`: `pid`, wall-clock and clock bookends, `audio`
  (`first_sample_100ns`, `frames`, `gap_frames`, `error?`), `input.events`.
  Written last, so a folder without it was not closed cleanly.

## Analyzer (`analyzer/`)

Python 3.11+, numpy + scipy. `python -m deets_tracker` from `analyzer/`.

| File | Does |
|---|---|
| `session.py` | loads a session; converts every timestamp to seconds into `audio.wav` |
| `features.py` | log-mel (64 bands, 5 ms hop, power floored at ~−70 dB), computed per window, never per game |
| `detect.py` | `Template`, normalized cross-correlation scan, `best()` onset search |
| `champion.py` | loads `champions/<slug>.toml` (validated) and its `templates/<slug>/*.wav` for analysis |
| `config.py` | create / edit / validate configs: line-level edits that keep comments, written (LF) only if the result validates. Ability keys must be ones the recorder logs; a shared key needs `recast_of` |
| `analyze.py` | press → cast → dedupe → hit; label pinning and agreement |
| `cli.py` | `sessions`, `events`, `clip`, `analyze`, `champion new/set/add/remove/check` |

Results per press: `hit`, `miss`, `unknown` (no hit template), `no_cast`
(no cast sound, so cooldown, mana or cancel; never a miss) or `duplicate`
(its cast sound was already claimed by an earlier press).
Accuracy = hits ÷ (hits + misses).
