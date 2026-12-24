"""Sound files in and out. Decoding and the compressor run in ffmpeg, as a separate program."""

import contextlib
import os
import signal
import subprocess
import sys
import threading
import wave
from pathlib import Path

import numpy as np

SR = 48000  # every bus runs at 48 kHz; the K-weighting coefficients in loudness.py assume it
# How long an ffmpeg or ffprobe may show no progress before it is taken to hang: long enough for a slow disk
# or a file the system is still fetching, and no limit on how long an honest run takes. Looks are counted, not
# seconds, so that a Mac that slept does not read as a hang.
QUIET_SECONDS = 120
LOOKS = 12  # in QUIET_SECONDS
# Progress is new output, more of an input file read, an output file written to, or this much more processor
# time, of the program and all it started (ffmpeg may be a wrapper script): a run may say nothing for long and
# still work. Three hangs are not ended: one that spins looks like work; one while ps cannot say, since the only
# other bound would be on how long an honest silent run may take; and one the system cannot kill (stuck on a
# dead drive), whose exit is waited for.
CPU_SECONDS = 0.2
# The containers a sound file may be. A playlist (hls, concat, dash) names other files or addresses and
# can keep ffmpeg waiting for ever, so it is not one.
FORMATS = "wav,w64,aiff,caf,au,flac,mp3,ogg,aac,ac3,eac3,amr,asf,mov,matroska,mpeg,mpegts,avi"


class AudioError(Exception):
    """A sound file could not be read or written, or ffmpeg failed."""


class Hung(AudioError):
    """A program stopped answering, twice."""


def run_program(
    args: list[str], doing: str, *, data: bytes | None = None, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE
) -> subprocess.CompletedProcess:
    """subprocess.run() with stderr captured, of a program that may hang: one that shows no progress is
    stopped with its children and started once more, its files as they were. Raises Hung the second time."""
    files = [f for f in (stdin, stdout) if not isinstance(f, int)]
    before = [(f, f.tell(), os.fstat(f.fileno()).st_size) for f in files]
    for again in (True, False):
        done = _attempt(args, data, stdin, stdout)
        if done is not None:
            return done
        then = "it is tried once more" if again else "again"
        print(f"{args[0]} stopped answering while {doing}: stopped, {then}", file=sys.stderr, flush=True)
        for f, at, size in before:
            if f is stdout:  # cut what the try wrote, and give a file that was longer its length back
                os.ftruncate(f.fileno(), at)
                os.ftruncate(f.fileno(), size)
            f.seek(at)
    raise Hung(
        f"{args[0]} stopped answering twice while {doing}, and was stopped: "
        "try again; if it happens again, restart framevise"
    )


def _attempt(args: list[str], data: bytes | None, stdin, stdout) -> subprocess.CompletedProcess | None:
    """One run of `args`; None when it hung."""
    child = subprocess.Popen(
        args, stdin=stdin if data is None else subprocess.PIPE, stdout=stdout, stderr=subprocess.PIPE
    )
    said: dict[str, list[bytes]] = {"out": [], "err": []}
    moved = [0]  # bytes through the pipes

    def read(pipe, into):
        while chunk := pipe.read1(1 << 16):
            into.append(chunk)
            moved[0] += len(chunk)

    def feed():
        view = memoryview(data)
        try:
            for i in range(0, len(view), 1 << 16):
                child.stdin.write(view[i : i + (1 << 16)])
                moved[0] += 1
            child.stdin.close()
        except (BrokenPipeError, ValueError):
            pass  # it ended without reading it all

    pipes = [(child.stdout, "out"), (child.stderr, "err")]
    threads = [threading.Thread(target=read, args=(p, said[k]), daemon=True) for p, k in pipes if p]
    if data is not None:
        threads.append(threading.Thread(target=feed, daemon=True))
    for t in threads:
        t.start()

    def shown():
        read_to = None if isinstance(stdin, int) else os.lseek(stdin.fileno(), 0, os.SEEK_CUR)
        stat = None if isinstance(stdout, int) else os.fstat(stdout.fileno())
        return moved[0], read_to, stat and (stat.st_size, stat.st_mtime_ns)

    hung = False
    try:
        last, seen, gained, quiet = shown(), None, 0.0, 0
        while True:
            try:
                child.wait(QUIET_SECONDS / LOOKS)
                break
            except subprocess.TimeoutExpired:
                pass
            now = shown()
            if now != last:
                last, seen, gained, quiet = now, None, 0.0, 0
                continue
            times = _cpu_seconds(child.pid)
            if times is None:
                continue
            if seen is not None:  # one by one, since a child that ended takes its time out of the sum
                gained += sum(max(0.0, t - seen.get(p, 0.0)) for p, t in times.items())
            seen = times
            if gained >= CPU_SECONDS:
                gained, quiet = 0.0, 0
                continue
            quiet += 1
            if quiet >= LOOKS:
                hung = True
                break
    finally:
        if child.poll() is None:
            _kill_tree(child.pid)
        child.wait()
        for t in threads:
            t.join(5)
        if not any(t.is_alive() for t in threads):  # closing a pipe a thread still reads would wait for it
            for pipe in (child.stdin, child.stdout, child.stderr):
                if pipe:
                    with contextlib.suppress(BrokenPipeError):
                        pipe.close()
    if hung:
        return None
    out = b"".join(said["out"]) if child.stdout else None
    return subprocess.CompletedProcess(args, child.returncode, out, b"".join(said["err"]))


def _ps(*args: str) -> str:
    """What ps says; nothing when it cannot be asked."""
    try:
        return subprocess.run(["/bin/ps", *args], capture_output=True, text=True, timeout=10).stdout
    except (OSError, subprocess.TimeoutExpired):
        return ""


def _tree(pid: int, table: dict[int, list[str]]) -> list[int]:
    """`pid` and everything below it, by a table of pid to [ppid, ...]."""
    below: dict[int, list[int]] = {}
    for child, (parent, *_) in table.items():
        below.setdefault(int(parent), []).append(child)
    tree = [pid]
    for p in tree:
        tree += below.get(p, [])
    return tree


def _table(columns: str) -> dict[int, list[str]]:
    return {int(pid): rest for pid, *rest in map(str.split, _ps("-A", "-o", f"pid=,ppid={columns}").splitlines())}


def _cpu_seconds(pid: int) -> dict[int, float] | None:
    """The processor time of `pid` and of each process below it, from ps's [[days-]hours:]minutes:seconds."""
    table = _table(",time=")
    if pid not in table:
        return None

    def seconds(time: str) -> float:
        days, _, clock = time.rpartition("-")
        total = 0.0
        for part in clock.split(":"):
            total = total * 60 + float(part.replace(",", "."))
        return total + 86400 * int(days or 0)

    return {p: seconds(table[p][1]) for p in _tree(pid, table) if p in table}


def _kill_tree(pid: int) -> None:
    """Kills `pid` and everything below it. They stay in the worker's group, which a cancelled job ends."""
    for p in _tree(pid, _table("")):
        try:
            os.kill(p, signal.SIGKILL)
        except ProcessLookupError:
            pass


def _ffmpeg(args: list[str], doing: str, data: bytes | None = None) -> bytes:
    try:
        r = run_program(["ffmpeg", "-v", "error", *args], doing, data=data)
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
        raw = _ffmpeg(args, f"reading {path.name}")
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
        "filtering the sound",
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
