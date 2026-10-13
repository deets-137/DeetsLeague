"""Log-mel spectrogram in numpy. A 5 ms hop is fine enough to place a cast
sound against the key press that caused it. Computed per window (a second or
two around each press), never for the whole game: a 30-minute game is
~86M samples, and framing all of it at once would need gigabytes."""

from __future__ import annotations

import numpy as np

HOP_S = 0.005
N_FFT = 1024
N_MELS = 64
FMIN, FMAX = 60.0, 16000.0
# Mel power floor, ~70 dB under a full-scale tone. Without it, near-silent
# bands dominate the log: a template's empty bands sit at log(1e-10) while the
# game's noise floor sits far above, and matching compares silence instead of
# the sound.
FLOOR = 1e-2

_banks: dict[int, np.ndarray] = {}


def _mel(f):
    return 2595.0 * np.log10(1.0 + f / 700.0)


def _hz(m):
    return 700.0 * (10.0 ** (m / 2595.0) - 1.0)


def filterbank(sr: int) -> np.ndarray:
    if sr not in _banks:
        freqs = np.fft.rfftfreq(N_FFT, 1.0 / sr)
        pts = _hz(np.linspace(_mel(FMIN), _mel(min(FMAX, sr / 2)), N_MELS + 2))
        fb = np.zeros((N_MELS, len(freqs)), np.float32)
        for i in range(N_MELS):
            lo, c, hi = pts[i], pts[i + 1], pts[i + 2]
            fb[i] = np.clip(np.minimum((freqs - lo) / (c - lo), (hi - freqs) / (hi - c)), 0.0, None)
        _banks[sr] = fb
    return _banks[sr]


def hop(sr: int) -> int:
    return int(round(sr * HOP_S))


def logmel(x: np.ndarray, sr: int) -> np.ndarray:
    """(N_MELS, frames). Frame i starts at sample i * hop(sr)."""
    if len(x) < N_FFT:
        x = np.pad(x, (0, N_FFT - len(x)))
    frames = np.lib.stride_tricks.sliding_window_view(x, N_FFT)[:: hop(sr)]
    spec = np.abs(np.fft.rfft(frames * np.hanning(N_FFT).astype(np.float32), axis=1)) ** 2
    return np.log(np.maximum(spec @ filterbank(sr).T, FLOOR)).T.astype(np.float32)
