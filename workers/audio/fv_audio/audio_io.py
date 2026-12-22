"""Sound files in and out. Decoding and the compressor run in ffmpeg, as a separate program."""

import subprocess
import wave
from pathlib import Path

import numpy as np

SR = 48000  # every bus runs at 48 kHz; the K-weighting coefficients in loudness.py assume it
LOAD_SECONDS = 60  # the longest ffmpeg may take to decode one file
# The containers a sound file may be. A playlist (hls, concat, dash) names other files or addresses and
# can keep ffmpeg waiting for ever, so it is not one.
FORMATS = "wav,w64,aiff,caf,au,flac,mp3,ogg,aac,ac3,eac3,amr,asf,mov,matroska,mpeg,mpegts,avi"


class AudioError(Exception):
    """A sound file could not be read or written, or ffmpeg failed."""


def _ffmpeg(args: list[str], data: bytes | None = None, seconds: float | None = None) -> bytes:
    try:
        r = subprocess.run(["ffmpeg", "-v", "error", *args], input=data, capture_output=True, timeout=seconds)
    except subprocess.TimeoutExpired:
        raise AudioError(f"ffmpeg did not finish in {seconds:g} s and was stopped") from None
    except FileNotFoundError:
        raise AudioError("ffmpeg is not on the PATH") from None
    if r.returncode != 0:
        raise AudioError(r.stderr.decode(errors="replace").strip() or f"ffmpeg exited {r.returncode}")
    return r.stdout


def load(
    path: Path, channels: int = 1, rate: int = SR, track: int | None = None, seconds: float | None = None
) -> np.ndarray:
    """An audio or video file (FORMATS) as float64 at `rate`: shape (n,) for mono, (n, channels) otherwise.
    `track` picks an audio track by its number, else ffmpeg picks one; no more than `seconds` are read."""
    if not path.is_file():
        raise AudioError(f"no such sound file: {path}")
    args = ["-format_whitelist", FORMATS, "-i", str(path)]
    args += [] if track is None else ["-map", f"0:a:{track}"]
    args += [] if seconds is None else ["-t", str(seconds)]
    args += ["-f", "f32le", "-ac", str(channels), "-ar", str(rate), "-"]
    try:
        raw = _ffmpeg(args, seconds=LOAD_SECONDS)
    except AudioError as e:
        if "not on whitelist" not in str(e):
            raise
        raise AudioError(f"{path} is not an audio file that can be read here (a playlist is not one)") from None
    x = np.frombuffer(raw, np.float32).astype(np.float64)
    return x.reshape(-1, channels) if channels > 1 else x


def ffmpeg_filter(x: np.ndarray, af: str) -> np.ndarray:
    """Runs an ffmpeg audio filter over a stereo buffer; the result keeps the input's length."""
    raw = _ffmpeg(
        ["-f", "f64le", "-ac", "2", "-ar", str(SR), "-i", "-", "-af", af]
        + ["-f", "f64le", "-ac", "2", "-ar", str(SR), "-"],
        x.astype(np.float64).tobytes(),
    )
    y = np.frombuffer(raw, np.float64).reshape(-1, 2)
    out = np.zeros_like(x)
    n = min(len(y), len(x))
    out[:n] = y[:n]
    return out


PCM24_FULL = 2**23 - 1


def pcm24(x: np.ndarray) -> np.ndarray:
    """The 24-bit samples write_wav stores, as int32: samples beyond full scale are clipped."""
    return np.clip(np.round(x * PCM24_FULL), -(2**23), PCM24_FULL).astype("<i4")


def write_wav(path: Path, x: np.ndarray, rate: int = SR) -> None:
    """Writes a 24-bit PCM WAV of pcm24(x) at `rate`."""
    x = x if x.ndim == 2 else x[:, None]
    q = pcm24(x)
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(x.shape[1])
        w.setsampwidth(3)
        w.setframerate(rate)
        w.writeframes(np.frombuffer(q.tobytes(), np.uint8).reshape(-1, 4)[:, :3].tobytes())
