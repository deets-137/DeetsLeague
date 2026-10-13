"""A recorded session: session.json + input.jsonl + audio.wav, written by the
recorder (recorder/src-tauri/src/session.rs). Every timestamp on disk is
performance-counter time in 100 ns ticks; here they become seconds into
audio.wav, so an event at t=12.5 lines up with sample 12.5 * sr."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from scipy.io import wavfile

TICKS_PER_S = 10_000_000
# The installed app and `npm run dev:app` write to different folders.
IDENTIFIERS = ("com.deetsleague.tracker", "com.deetsleague.tracker.dev")


def roots() -> list[Path]:
    base = Path(os.environ.get("LOCALAPPDATA", ""))
    return [base / i / "sessions" for i in IDENTIFIERS]


def finished() -> list[Path]:
    """Every session with a session.json (i.e. closed cleanly), oldest first."""
    dirs = [d for r in roots() if r.is_dir() for d in r.iterdir() if (d / "session.json").is_file()]
    return sorted(dirs, key=lambda d: d.name)


def resolve(arg: str) -> Path:
    if arg != "latest":
        return Path(arg)
    dirs = finished()
    if not dirs:
        raise SystemExit("no finished sessions under " + " or ".join(map(str, roots())))
    return dirs[-1]


@dataclass
class Event:
    t: float  # seconds into audio.wav (negative = before the first sound)
    kind: str  # key_down | key_up | mouse_down | mouse_up | label
    key: str
    x: int | None = None
    y: int | None = None


class Session:
    def __init__(self, path: Path):
        self.dir = Path(path)
        self.meta = json.loads((self.dir / "session.json").read_text(encoding="utf-8"))
        audio = self.meta["audio"]
        self.t0 = audio.get("first_sample_100ns")
        if self.t0 is None:
            raise SystemExit(f"{self.dir.name}: no audio was captured (error: {audio.get('error')})")
        self.sr, data = wavfile.read(self.dir / audio["file"])
        x = data.astype(np.float32) / 32768.0
        # Mono is enough to match against: League's panning moves level
        # between channels, and the matcher ignores level anyway.
        self.audio = x.mean(axis=1) if x.ndim == 2 else x
        self.events: list[Event] = []
        with open(self.dir / self.meta["input"]["file"], encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    e = json.loads(line)
                    t = (e["t"] - self.t0) / TICKS_PER_S
                    self.events.append(Event(t, e["kind"], e["key"], e.get("x"), e.get("y")))

    @property
    def duration(self) -> float:
        return len(self.audio) / self.sr

    def clip(self, start: float, end: float) -> np.ndarray:
        """Samples between two session times, zero-padded past either end."""
        a, b = int(round(start * self.sr)), int(round(end * self.sr))
        lo, hi = max(a, 0), min(b, len(self.audio))
        out = np.zeros(max(b - a, 0), np.float32)
        if hi > lo:
            out[lo - a : hi - a] = self.audio[lo:hi]
        return out
