"""Template matching. A template is a short clip of one sound (Ornn's Q cast,
Q hitting a champion, ...). It is slid across a window of the recording and
scored by normalized cross-correlation over the whole log-mel patch: 1.0 is
an identical shape, ~0 is unrelated.

Level does not matter, on purpose. League's audio is positional, so the same
Q hit is quieter with the camera elsewhere; in log-mel a volume change is an
additive offset, and z-scoring the patch removes it."""

from __future__ import annotations

from math import gcd
from pathlib import Path

import numpy as np
from numpy.lib.stride_tricks import sliding_window_view
from scipy.io import wavfile
from scipy.signal import resample_poly

from .features import HOP_S, logmel
from .session import Session


class Template:
    def __init__(self, path: Path, sr: int):
        self.name = path.name
        rate, data = wavfile.read(path)
        x = data.astype(np.float32)
        if data.dtype == np.int16:
            x /= 32768.0
        if x.ndim == 2:
            x = x.mean(axis=1)
        if rate != sr:
            g = gcd(rate, sr)
            x = resample_poly(x, sr // g, rate // g).astype(np.float32)
        self.duration = len(x) / sr
        z = logmel(x, sr)
        self.z = ((z - z.mean()) / (z.std() + 1e-8)).ravel()
        self.frames = z.shape[1]


def scan(window: np.ndarray, t: Template) -> np.ndarray:
    """NCC score for every frame offset of `t` inside `window` (mels × frames)."""
    n = window.shape[1] - t.frames + 1
    if n <= 0:
        return np.zeros(0, np.float32)
    patches = sliding_window_view(window, t.frames, axis=1)  # (mels, n, frames)
    p = patches.transpose(1, 0, 2).reshape(n, -1)
    p = p - p.mean(axis=1, keepdims=True)
    sd = p.std(axis=1, keepdims=True)
    # A silent stretch (gap-filled zeros) has no shape at all; score it 0.
    p = np.divide(p, sd, out=np.zeros_like(p), where=sd > 1e-3)
    return (p @ t.z) / t.z.size


def best(s: Session, start: float, end: float, templates: list[Template]) -> tuple[float, float | None, str | None]:
    """Best match of any template whose ONSET falls in [start, end] (session
    seconds). Returns (score, onset time, template name)."""
    top: tuple[float, float | None, str | None] = (0.0, None, None)
    for t in templates:
        z = logmel(s.clip(start, end + t.duration), s.sr)
        scores = scan(z, t)
        if scores.size == 0:
            continue
        i = int(scores.argmax())
        if scores[i] > top[0]:
            top = (float(scores[i]), start + i * HOP_S, t.name)
    return top
