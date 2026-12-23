"""Signals too long to hold in memory, followed a block at a time.

A `Signal` is a length and a way to read any stretch of it; a `Track` is one kept in a temporary file of
float64 samples, which the system removes even if the worker is killed. The meters, the running mean and
the limiter here carry their state from block to block and give the very numbers that loudness.py and
scipy give on the whole array (tests/test_follow.py holds them to it), so a mix does not depend on where
the blocks fall.
"""

import errno
import math
import os
import subprocess
import tempfile
import wave
from collections.abc import Callable, Iterator
from pathlib import Path

import numpy as np
from scipy.ndimage import minimum_filter1d
from scipy.signal import lfilter, resample_poly

from .audio_io import FORMATS, LOAD_SECONDS, SR, AudioError, pcm24
from .loudness import SILENT

BLOCK = 1 << 19  # samples read at a time, about 11 s
MARGIN = 32  # samples each side of a block that the 4x resampler's filter needs (it reaches 10)
HOP, BLOCK_400 = int(0.01 * SR), int(0.4 * SR)  # the meters' finest step, and their window
# The BS.1770 K-weighting pre-filter, as loudness.kweight has it: a shelf, then a high-pass.
SHELF = ([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585])
HIGH_PASS = ([1.0, -2.0, 1.0], [1, -1.99004745483398, 0.99007225036621])


class Signal:
    """`n` samples, any stretch [i, j) of them read by `read(i, j)`: shape (j-i,) or (j-i, channels)."""

    def __init__(self, n: int, read: Callable[[int, int], np.ndarray]):
        self.n, self.read = n, read


def blocks(i: int, j: int) -> Iterator[tuple[int, int]]:
    """[i, j) cut into stretches of BLOCK samples at most."""
    for a in range(i, j, BLOCK):
        yield a, min(a + BLOCK, j)


class Track(Signal):
    """A writable signal of `n` samples, all zero at first, in a temporary file."""

    def __init__(self, n: int, ch: int = 2):
        self.n, self.ch = n, ch
        self.file = tempfile.TemporaryFile(buffering=0)
        self.file.truncate(n * ch * 8)

    def read(self, i: int, j: int) -> np.ndarray:
        x = np.empty((max(0, min(j, self.n) - i), self.ch))
        self.file.seek(i * self.ch * 8)
        self.file.readinto(x)
        return x if self.ch > 1 else x[:, 0]

    def write(self, i: int, x: np.ndarray) -> None:
        self.file.seek(i * self.ch * 8)
        left = memoryview(np.ascontiguousarray(x, np.float64)).cast("B")
        while len(left):  # a filling disk takes part of a write; the next one then says it is full
            left = left[self.file.write(left) :]

    def add(self, i: int, x: np.ndarray) -> None:
        self.write(i, self.read(i, i + len(x)) + x)


def keep(x: Signal, ch: int = 2) -> Track:
    """`x` written out, so that reading it again costs no arithmetic."""
    out = Track(x.n, ch)
    for i, j in blocks(0, x.n):
        out.write(i, x.read(i, j))
    return out


def around(x: Signal, i: int, j: int) -> np.ndarray:
    """x[i:j] of a 1-D signal, its first and last samples repeated past its ends."""
    a, b = min(max(i, 0), x.n - 1), max(min(j, x.n), 1)
    return x.read(a, b)[np.clip(np.arange(i, j), a, b - 1) - a]


# ---------------------------------------------------------------- files


def _ffmpeg(args: list[str], stdin, stdout, seconds: float | None = None) -> str:
    """ffmpeg from and to open files, so that neither side is held in memory. Returns what it logged. A full
    disk is an OSError here too, as it is where Python writes."""
    try:
        r = subprocess.run(["ffmpeg", *args], stdin=stdin, stdout=stdout, stderr=subprocess.PIPE, timeout=seconds)
    except subprocess.TimeoutExpired:
        raise AudioError(f"ffmpeg did not finish in {seconds:g} s and was stopped") from None
    except FileNotFoundError:
        raise AudioError("ffmpeg is not on the PATH") from None
    log = r.stderr.decode(errors="replace").strip()
    if os.strerror(errno.ENOSPC) in log:
        raise OSError(errno.ENOSPC, os.strerror(errno.ENOSPC))
    if r.returncode != 0:
        raise AudioError(log or f"ffmpeg exited {r.returncode}")
    return log


class Pool:
    """One temporary file for any number of decoded sounds, so that they take one open file between them."""

    def __init__(self):
        self.file = tempfile.TemporaryFile(buffering=0)


# What ffmpeg logs when it reads a damaged or cut-short file as far as it can, and succeeds.
DAMAGE = ("[error]", "[fatal]", "Packet corrupt", "filesize and duration do not match")
# A WAV written to a pipe says no sizes, and ffmpeg then calls its end a corrupt packet, whole or not.
NO_SIZE = "Ignoring maximum wav data size"


def decode(path: Path, channels: int = 1, pool: Pool | None = None) -> Signal:
    """audio_io.load() without holding the file: the same samples, decoded onto the end of the pool's file.
    The signal's `damaged` says that ffmpeg could read only part of it, or read it with errors."""
    if not path.is_file():
        raise AudioError(f"no such sound file: {path}")
    out = (pool or Pool()).file
    start = out.seek(0, 2)
    args = ["-v", "level+warning", "-format_whitelist", FORMATS, "-i", str(path)]
    args += ["-f", "f32le", "-ac", str(channels), "-ar", str(SR), "-"]
    try:
        log = _ffmpeg(args, subprocess.DEVNULL, out, LOAD_SECONDS)
    except AudioError as e:
        if "not on whitelist" in str(e):
            raise AudioError(f"{path} is not an audio file that can be read here (a playlist is not one)") from None
        if str(e).startswith("ffmpeg "):
            raise
        raise AudioError(f"{path} cannot be read as sound: it is empty, cut short or not audio") from None
    n = (out.seek(0, 2) - start) // (4 * channels)

    def read(i: int, j: int) -> np.ndarray:
        x = np.empty((max(0, min(j, n) - i), channels), np.float32)
        out.seek(start + i * 4 * channels)
        out.readinto(x)
        x = x.astype(np.float64)
        return x if channels > 1 else x[:, 0]

    sound = Signal(n, read)
    signs = (s for s in DAMAGE if not (s == "Packet corrupt" and NO_SIZE in log))
    sound.damaged = any(sign in log for sign in signs)
    return sound


def filtered(x: Track, af: str) -> Track:
    """audio_io.ffmpeg_filter() from one stereo track to another of the same length."""
    out = Track(x.n)
    x.file.seek(0)
    raw = ["-f", "f64le", "-ac", "2", "-ar", str(SR)]
    _ffmpeg(["-v", "error", *raw, "-i", "-", "-af", af, *raw, "-"], x.file, out.file)
    out.file.truncate(x.n * 16)  # a filter may give a few samples more or less
    return out


def save(path: Path, x: Signal) -> None:
    """audio_io.write_wav() of a stereo signal: 24-bit PCM at 48 kHz."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(3)
        w.setframerate(SR)
        for i, j in blocks(0, x.n):
            q = pcm24(x.read(i, j))
            w.writeframesraw(np.frombuffer(q.tobytes(), np.uint8).reshape(-1, 4)[:, :3].tobytes())


# ---------------------------------------------------------------- meters


class Meter:
    """loudness.lufs() and loudness.momentary() of stereo audio given to it in pieces, in order. It keeps
    the running sum of the K-weighted power at every HOP, which is all that their windows need."""

    def __init__(self):
        self.shelf, self.high = np.zeros((2, 2)), np.zeros((2, 2))
        self.n, self.sum = 0, 0.0
        self.marks = [np.zeros(1)]

    def add(self, x: np.ndarray) -> None:
        if not len(x):
            return
        y, self.shelf = lfilter(*SHELF, x, axis=0, zi=self.shelf)
        y, self.high = lfilter(*HIGH_PASS, y, axis=0, zi=self.high)
        c = np.cumsum(np.concatenate([[self.sum], (y**2).sum(axis=1)]))
        self.marks.append(c[HOP - self.n % HOP :: HOP].copy())  # a view would keep the whole block's sum
        self.sum, self.n = c[-1], self.n + len(x)

    def lufs(self, gated: bool = True) -> float:
        if self.n < BLOCK_400:
            return SILENT
        c = np.concatenate(self.marks)
        width, step = BLOCK_400 // HOP, int(0.1 * SR) // HOP
        idx = np.arange(0, len(c) - width, step)
        ms = (c[idx + width] - c[idx]) / BLOCK_400
        if not gated:
            return -0.691 + 10 * math.log10(ms.mean() + 1e-20)
        level = -0.691 + 10 * np.log10(ms + 1e-20)
        loud = ms[level > -70]
        if not len(loud):
            return SILENT
        rel = -0.691 + 10 * math.log10(loud.mean()) - 10
        loud = ms[(level > -70) & (level > rel)]
        return -0.691 + 10 * math.log10(loud.mean())

    def momentary(self, t0: float = 0.0) -> tuple[np.ndarray, np.ndarray]:
        c = np.concatenate(self.marks)
        idx = np.arange(0, max(1, self.n - BLOCK_400), HOP)
        if self.n < BLOCK_400:
            ms = (self.sum - c[:1]) / BLOCK_400
        else:
            at = idx // HOP
            ms = (c[at + BLOCK_400 // HOP] - c[at]) / BLOCK_400
        return t0 + (idx + BLOCK_400 / 2) / SR, -0.691 + 10 * np.log10(ms + 1e-20)


def meter(x: Signal) -> Meter:
    m = Meter()
    for i, j in blocks(0, x.n):
        m.add(x.read(i, j))
    return m


def lufs(x: Signal) -> float:
    return meter(x).lufs()


def peak(x: Signal) -> float:
    """The largest sample, 0 of an empty signal."""
    return max((float(np.abs(x.read(i, j)).max()) for i, j in blocks(0, x.n)), default=0.0)


def oversampled(x: Signal) -> Iterator[tuple[int, int, np.ndarray]]:
    """abs(x) at four times the rate, block by block, as (i, j, the 4(j-i) rows)."""
    for i, j in blocks(0, x.n):
        a, b = max(0, i - MARGIN), min(x.n, j + MARGIN)
        y = resample_poly(x.read(a, b), 4, 1, axis=0)
        yield i, j, np.abs(y[4 * (i - a) : 4 * (j - a)])


def true_peak(x: Signal) -> float:
    """loudness.true_peak(), in dBTP."""
    return 20 * math.log10(max((y.max() for _, _, y in oversampled(x)), default=0.0) + 1e-20)


# ---------------------------------------------------------------- smoothing and limiting


def running_mean(x: Signal, size: int) -> Track:
    """scipy's uniform_filter1d(x, size, mode="nearest") of a 1-D signal, to the last bit: one sum, carried
    from the first sample to the last."""
    out = Track(x.n, 1)
    left = size // 2
    total = np.cumsum(around(x, -left, size - left))[-1]
    out.write(0, np.array([total / size]))
    for i, j in blocks(1, x.n):
        lo = i - left - 1
        step = around(x, lo + size, j - left - 1 + size) - around(x, lo, j - left - 1)
        sums = np.cumsum(np.concatenate([[total], step]))[1:]
        out.write(i, sums / size)
        total = sums[-1]
    return out


def limit(x: Signal, ceil_db: float) -> Track:
    """The gain curve of loudness.limit(x, ceil_db), one value a sample: x times it is the limited signal."""
    c = 10 ** (ceil_db / 20)
    la = int(0.005 * SR)
    raw = Track(x.n, 1)
    for i, j, y in oversampled(x):
        raw.write(i, np.minimum(1.0, c / np.maximum(y.max(axis=1).reshape(-1, 4).max(axis=1), 1e-9)))
    need, released = Track(x.n, 1), Track(x.n, 1)
    r = math.exp(-1 / (0.08 * SR))
    v = 1.0
    for i, j in blocks(0, x.n):
        a, b = max(0, i - la), min(x.n, j + la)
        held = minimum_filter1d(raw.read(a, b), size=2 * la + 1)[i - a : j - a]
        need.write(i, held)
        gr = np.empty(j - i)
        for k, n in enumerate(held.tolist()):
            v = n if n < v else v * r + n * (1 - r)
            gr[k] = v
        released.write(i, gr)
    smooth = running_mean(released, la)
    for i, j in blocks(0, x.n):
        smooth.write(i, np.minimum(smooth.read(i, j), need.read(i, j)))
    return smooth
