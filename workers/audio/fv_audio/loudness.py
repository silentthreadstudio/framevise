"""Loudness and peak measurement (ITU-R BS.1770) and the look-ahead true-peak limiter, at 48 kHz.

Ported from the hash map film's mix chain, where these numbers were proven against ffmpeg's ebur128.
"""

import math

import numpy as np
from scipy.ndimage import minimum_filter1d, uniform_filter1d
from scipy.signal import lfilter, resample_poly

from .audio_io import SR

SILENT = -120.0  # what lufs() reports when nothing passes the gates


def kweight(x: np.ndarray) -> np.ndarray:
    """The BS.1770 K-weighting pre-filter (shelf, then high-pass), 48 kHz coefficients."""
    b1 = [1.53512485958697, -2.69169618940638, 1.19839281085285]
    a1 = [1, -1.69065929318241, 0.73248077421585]
    b2, a2 = [1.0, -2.0, 1.0], [1, -1.99004745483398, 0.99007225036621]
    return lfilter(b2, a2, lfilter(b1, a1, x, axis=0), axis=0)


def lufs(x: np.ndarray, gated: bool = True) -> float:
    """Integrated loudness of a stereo buffer: 400 ms blocks, 75 % overlap, -70 LUFS and -10 LU gates.

    With gated=False, the plain mean over all blocks (used to measure a bus over a chosen span).
    """
    y = kweight(x)
    block, hop = int(0.4 * SR), int(0.1 * SR)
    if len(y) < block:
        return SILENT
    p = (y**2).sum(axis=1)
    c = np.concatenate([[0], np.cumsum(p)])
    idx = np.arange(0, len(p) - block + 1, hop)
    ms = (c[idx + block] - c[idx]) / block
    if not gated:
        return -0.691 + 10 * math.log10(ms.mean() + 1e-20)
    level = -0.691 + 10 * np.log10(ms + 1e-20)
    keep = ms[level > -70]
    if not len(keep):
        return SILENT
    rel = -0.691 + 10 * math.log10(keep.mean()) - 10
    keep = ms[(level > -70) & (level > rel)]
    return -0.691 + 10 * math.log10(keep.mean())


def momentary(x: np.ndarray, t0: float = 0.0) -> tuple[np.ndarray, np.ndarray]:
    """Momentary loudness (400 ms window) every 10 ms, as (window-centre times from t0, LUFS)."""
    y = kweight(x)
    p = (y**2).sum(axis=1)
    c = np.concatenate([[0], np.cumsum(p)])
    block, hop = int(0.4 * SR), int(0.01 * SR)
    idx = np.arange(0, max(1, len(p) - block), hop)
    ms = (c[np.minimum(idx + block, len(p))] - c[idx]) / block
    return t0 + (idx + block / 2) / SR, -0.691 + 10 * np.log10(ms + 1e-20)


def true_peak(x: np.ndarray) -> float:
    """True peak in dBTP, from the 4x-oversampled signal."""
    return 20 * math.log10(np.abs(resample_poly(x, 4, 1, axis=0)).max() + 1e-20)


def limit(x: np.ndarray, ceil_db: float) -> tuple[np.ndarray, float]:
    """Look-ahead peak limiter on the 4x-oversampled envelope: the gain each sample needs is held over
    +-5 ms and released over 80 ms. Returns the limited buffer and the deepest gain reduction in dB."""
    c = 10 ** (ceil_db / 20)
    la = int(0.005 * SR)
    pk = np.abs(resample_poly(x, 4, 1, axis=0)).max(axis=1)
    pk = pk[: len(pk) // 4 * 4].reshape(-1, 4).max(axis=1)[: len(x)]
    need = minimum_filter1d(np.minimum(1.0, c / np.maximum(pk, 1e-9)), size=2 * la + 1)
    gr = np.empty(len(x))
    r = math.exp(-1 / (0.08 * SR))
    v = 1.0
    for i, n in enumerate(need.tolist()):
        v = n if n < v else v * r + n * (1 - r)
        gr[i] = v
    gr = np.minimum(uniform_filter1d(gr, la, mode="nearest"), need)
    return x * gr[:, None], 20 * math.log10(gr.min())
