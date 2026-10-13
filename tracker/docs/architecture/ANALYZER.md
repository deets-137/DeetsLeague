---
status: foundation
desk_test: open
sources: [analyzer/deets_tracker/session.py, analyzer/deets_tracker/features.py, analyzer/deets_tracker/detect.py, analyzer/deets_tracker/analyze.py, analyzer/deets_tracker/champion.py, analyzer/deets_tracker/config.py, analyzer/deets_tracker/cli.py]
updated: 2026-10-13
---
# The analyzer

> Python 3.11+, numpy and scipy only. Run from `tracker/analyzer` with
> `python -m deets_tracker`. It reads a finished session and decides, for every
> ability press, whether it cast and whether it hit. Verified on a synthetic
> session only; the real desk test is `ops/DESK-TESTS.md` T4.

## 1. Terms

- A **template** is a short WAV clip of one sound: Ornn's Q cast, Q hitting a
  champion. Cut from your own recordings (`features/CHAMPION-CONFIG.md` §4).
- A **window** is a time range in which a sound's onset may fall.
- A **score** is the match between a template and the recording: 1.0 is the
  same shape, about 0 is unrelated.

## 2. Files

| File | Does |
|---|---|
| `session.py` | loads a session; converts every time to seconds into `audio.wav` |
| `features.py` | the log-mel spectrogram |
| `detect.py` | `Template`, the scan, `best()` |
| `analyze.py` | press → cast → dedupe → hit; labels |
| `champion.py` | loads a validated config and its templates |
| `config.py` | creates, edits and validates configs (features/CHAMPION-CONFIG.md) |
| `cli.py` | every command |

## 3. Features

64 mel bands, 60 Hz to 16 kHz, a 1024-sample FFT and a 5 ms hop. The power is
floored at `FLOOR = 1e-2`, about 70 dB under a full-scale tone, before the log.

**Why the floor.** Without it, the empty bands of a template sit at
log(1e-10), while the game's noise floor is far above that. The matcher then
compares silence, and an exact copy scored 0.5 (found 2026-10-13). With the
floor, an exact copy scores above 0.8 and a copy at 30 % volume still matches.

Features are computed per window (a second or two around a press), never for a
whole game: a 30-minute game is about 86 million samples.

## 4. Matching

The template is slid across the window. At each offset, both patches are
z-scored and correlated (normalized cross-correlation). In log-mel, a change of
volume is an added constant, and the z-score removes it. This matters because
League's audio is positional: the same hit is quieter with the camera elsewhere.

A silent stretch (gap-filled zeros) has no shape and scores 0.

## 5. Press → cast → hit

For every key press of a tracked ability:

1. **Cast.** Does a cast template start inside `cast_window_ms` of the press?
   No: the press is `no_cast` (cooldown, mana, a cancel). It is never a miss.
   With no cast template, every press counts as a cast (`cast_verified: false`).
2. **Dedupe.** A press whose cast sound starts within 50 ms of the last cast of
   the same ability is a `duplicate` (spamming the key).
3. **Hit.** Does a hit template start inside `hit_window_ms` of the cast sound?
   `hit` or `miss`. With no hit template: `unknown`.

**Recasts.** A press on a shared key (Ornn's R) is the recast (R2) when its
parent (R1) cast inside the recast's `recast_window_ms`. Otherwise it is the
parent.

**Accuracy** = hits ÷ (hits + misses).

## 6. Labels

A Numpad label pins to the latest press, up to 5 s before it, **that cast**.
So spamming Q and then pressing Numpad 1 labels the Q that flew. With no cast
in reach, it pins to the latest press. `analyze` prints how often the result
agrees with the labels and the confusion (`hit->miss: 2`).

## 7. Output

`<session>/analysis.json`: the summary per ability, the label agreement, any
missing templates, and every attempt with its scores and times.
