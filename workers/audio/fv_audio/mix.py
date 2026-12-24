"""The mix task: `uv run --project workers/audio mix --in job.json --out result.json` (S5).

A port of the hash map film's proven chain, whose settings are the defaults. A voice bus (clips of the
takes, matched by loudness where there is more than one (before the compressor and once more after the
limiter), a 3:1 RMS compressor with makeup to the same loudness, then a peak limit 11 dB over it); an effects
bus (each effect trimmed down, never up, so that inside the voice its momentary peak sits 6 dB under the
voice's, then a transient limit 12 dB over the voice loudness); the music ducked 4 dB under every voiced
span, set 9 LU under the voice and never closer than 8.5 LU in any one section (music that is none keeps its
own level, and dips further under a softly spoken last word); then one master gain to the
deliverable's loudness target with a 4x-oversampled look-ahead limiter at the true-peak ceiling. No
compression on the master, no ambience bed. The job may set the compressor (voiceBus) and the duck (duck).
The voice, music and effects buses are written as WAV stems every run, scaled by the master gain.

No bus is held in memory: each is a track in a temporary file, mixed a block at a time (follow.py), so that
what the worker holds does not grow with the film. The temporary files of a 15 minute film take a few GB.

A film with no voice has no level to set the others against: nothing is ducked, the music sits at its own
level, each effect at its gain, neither trimmed nor limited, and the master alone brings their sum to the
target, by MAX_MAKEUP dB of gain at most, its limiter taking MAX_LIMITING dB at most. There an effect that
starts at zero keeps its own attack, and where loud effects over music stop the mix short of the target,
the result names them and by how many dB. The limiter's gain
curve goes on the stems too, so that they add up to the mix, and a silent mix is written as silence.

The job's shape is `MixJob` in packages/spec (src/workers/mix.ts). parse_job holds the same bounds by hand,
and tests/test_parity.py runs sample jobs through both.
"""

import argparse
import errno
import json
import math
import os
import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .audio_io import PCM24_FULL, SR, AudioError, pcm24
from .follow import (
    Meter,
    Pool,
    Signal,
    Track,
    blocks,
    decode,
    filtered,
    keep,
    limit,
    lufs,
    meter,
    peak,
    running_mean,
    save,
    true_peak,
)
from .loudness import SILENT, kweight

# The proven chain's settings (projects/hashmap/film/build.py).
VOICE_REF_DB = -3.0  # the voice take is peak-normalised, then set 3 dB under full scale
VOICE_PLR, EFFECTS_PLR = 11.0, 12.0  # bus peak ceilings, dB over the voice's loudness (pre-master)
EFFECTS_UNDER = 6.0  # inside the voice, an effect's momentary peak sits at least this far under the voice's
MUSIC_UNDER = 9.0  # ducked music under the voice, LU, measured over the voiced spans
MUSIC_CAP = 8.5  # ... and never closer than this in any one section (the duck deepens there)
MUSIC_CLEAR = 10.5  # LU, 10 asked: what music that is no bed stays under the voice's whole loudness
# The share of the voiced time the music plays under, from none of a bed to all of one (bed_share): for a voice
# of SHORT s or less, and for one of LONG s or more. A voice in between is between the two.
SHORT_VOICE, LONG_VOICE = 1.5, 2.5  # s
SHORT_SHARE, LONG_SHARE = (0.8, 0.98), (0.5, 0.6)
DIP = 1.0  # LU: the most a pause or a soft word lowers the level of music entering late, all of it
# A last word softer than DIP allows for is held under by a dip of the music there alone (ending_dips).
LAST_S = 0.4  # s: the last word is the voice over this long, up to where it is last heard
HEARD = 20.0  # LU: a sound this far under the voice is a word dying away, not speech
FAINTEST = 12.0  # LU: the last word is taken as no softer than this under the voice
REST_UNDER = 40.0  # dB: under a last word, music this far under its own loudest 10 ms there is resting
RAMP_S = 0.2  # s: the dip's way down before the last word and up after it
AGREE = 0.5  # LU: takes this close after the compressor and limiter are not corrected
SHORTEST = 0.4  # s: nothing shorter has a loudness
MUSIC_LIFT = 6.0  # dB: the most a quiet stretch under the voice raises the music over its own level
REST_LIFT = 2.2  # dB: the most rests raise a bed under a short line; a beat's own tails stay within it
AUDIBLE = 1e-4  # -80 dBFS: the music plays where it passes this ...
REST_S = 1.0  # ... and through a rest shorter than this
HOLD_T, BRIDGE = 0.15, 0.70  # the duck holds 0.15 s past a span; words closer than BRIDGE s join

DELIVERABLES = ("film", "share", "short")
HOUSE_TARGET_LUFS = {"film": -16.0, "share": -16.0, "short": -14.0}
HOUSE_MAX_DBTP = -2.3  # on the PCM master: AAC adds up to about 0.8 dB
MAX_DURATION = 900.0  # seconds
MAX_SECONDS = 1e6  # a time or a length past this, either way, is a mistake, not a long film
MAX_DB = 200.0  # and a level or a depth past this
GAIN_DB = (-120.0, 24.0)  # the range an effect's gain may take (its file is peak-normalised first)
MAX_LIMITING = 6.0  # dB: with no voice, the most the master limiter takes off a peak to reach the target
MAX_MAKEUP = 30.0  # dB: with no voice, the most the master raises a mix, so that room tone never turns to hiss
MASTER_ROUNDS = 6  # with no voice; each round limits the whole film once
FADE_S = 0.01  # with no voice, the music's fade into and out of a hold and at the film's end
TARGET_TOLERANCE = 0.1  # LU: a delivered loudness further than this from the target is flagged
CEILING_TOLERANCE = 0.05  # dB: a delivered true peak further than this over the ceiling fails the job
VOICE_RATIO = (1.0, 20.0)  # the compressor ranges ffmpeg accepts: ratio,
VOICE_ATTACK_MS = (0.01, 2000.0)  # attack
VOICE_RELEASE_MS = (0.01, 9000.0)  # and release
JOB_FIELDS = ("id", "task", "input")
INPUT_FIELDS = (  # the fields of the spec's MixInput; any other is refused
    "deliverable", "targetLufs", "maxDbtp", "voiceBus", "duck", "duration",
    "outDir", "voice", "music", "effects", "sections", "holds",
)


@dataclass(frozen=True)
class VoiceBus:
    """The voice compressor (Sound.mix.voiceBus); the defaults are the hash map's."""

    ratio: float = 3.0
    attack_ms: float = 5.0
    release_ms: float = 120.0


@dataclass(frozen=True)
class Duck:
    """How far the music dips under the voice, in dB, and its ramps down and back up (Sound.mix.duck)."""

    db: float = 4.0
    down_ms: float = 250.0
    up_ms: float = 500.0


class JobError(Exception):
    """The job asks for something the mix task cannot do; reported as an error result."""


@dataclass(frozen=True)
class Clip:
    """A slice [start, end) of a voice take, in take seconds, placed at film second `at`."""

    file: Path
    start: float
    end: float
    at: float
    field: str = "input.voice.file"  # where the job names the take


@dataclass(frozen=True)
class Effect:
    """A sound file placed at film second `at`, read from `start` for `dur` seconds (to its end if None)."""

    file: Path
    at: float
    start: float
    dur: float | None
    gain_db: float
    pan: float


@dataclass(frozen=True)
class Span:
    start: float
    end: float


@dataclass(frozen=True)
class MixJob:
    deliverable: str
    target_lufs: float
    max_dbtp: float
    duration: float
    out_dir: Path
    clips: list[Clip]  # none when the film has no voice
    words: list[Span]  # film seconds
    music_file: Path | None
    music_from: float  # seconds into the track
    effects: list[Effect]
    sections: list[Span]  # film windows (beats) for the per-section duck cap
    holds: list[Span]  # deliberate silences: voice and music are zero there, effects ring through
    voice_bus: VoiceBus = VoiceBus()
    duck: Duck = Duck()


# ---------------------------------------------------------------- job parsing


def _obj(v: object, where: str, keys: tuple[str, ...]) -> dict:
    """An object whose fields are all among `keys`, as the spec's strict objects are."""
    if not isinstance(v, dict):
        raise JobError(f"{where} must be an object")
    unknown = [k for k in v if k not in keys]
    if unknown:
        raise JobError(f"{where} has an unknown field {unknown[0]!r}")
    return v


def _num(
    o: dict, key: str, where: str, default: float | None = None, lo: float = -math.inf, hi: float = math.inf
) -> float:
    v = o.get(key, default)
    if isinstance(v, int) and abs(v) > sys.float_info.max:
        v = math.inf
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        raise JobError(f"{where}.{key} must be a number")
    if not lo <= v <= hi:
        bound = f"{lo:g} or more" if hi == math.inf else f"{hi:g} or less" if lo == -math.inf else ""
        raise JobError(f"{where}.{key} must be {bound or f'from {lo:g} to {hi:g}'}, not {v:g}")
    return float(v)


def _list(o: dict, key: str, where: str, required: bool = False) -> list:
    v = o.get(key, None if required else [])
    if not isinstance(v, list) or (required and not v):
        raise JobError(f"{where}.{key} must be a {'non-empty ' if required else ''}list")
    return v


def _path(o: dict, key: str, where: str, base: Path) -> Path:
    v = o.get(key)
    if not isinstance(v, str) or not v:
        raise JobError(f"{where}.{key} must be a path")
    return (base / v).resolve()


def _span(
    v: object, where: str, a: str = "from", b: str = "to", lo: float = -math.inf, more: tuple[str, ...] = ()
) -> Span:
    o = _obj(v, where, (a, b, *more))
    s = Span(_num(o, a, where, lo=lo), _num(o, b, where, lo=lo))
    if s.end < s.start:
        raise JobError(f"{where} ends before it starts")
    return s


def parse_job(inp: object, base: Path) -> MixJob:
    """Reads the mix task's `input`. Relative paths resolve against `base` (the job file's folder)."""
    o = _obj(inp, "input", INPUT_FIELDS)
    deliverable = o.get("deliverable")
    if deliverable not in DELIVERABLES:
        raise JobError(f"input.deliverable must be one of {', '.join(DELIVERABLES)}")
    t = _obj(o.get("targetLufs", {}), "input.targetLufs", DELIVERABLES)
    targets = {**HOUSE_TARGET_LUFS, **{k: _num(t, k, "input.targetLufs") for k in t}}
    duration = _num(o, "duration", "input", hi=MAX_DURATION)
    if duration <= 0:
        raise JobError("input.duration must be positive")
    out_dir = _path(o, "outDir", "input", base)
    if out_dir.exists() and not out_dir.is_dir():
        raise JobError(f"input.outDir is a file, not a folder: {out_dir}")
    clips, words = _voice(o["voice"], base) if "voice" in o else ([], [])
    effects = []
    for i, e in enumerate(_list(o, "effects", "input")):
        w = f"input.effects[{i}]"
        e = _obj(e, w, ("file", "at", "in", "dur", "gainDb", "pan"))
        dur = None if e.get("dur") is None else _num(e, "dur", w)
        if dur is not None and dur <= 0:
            raise JobError(f"{w}.dur must be positive, or null to play the file to its end")
        effects.append(
            Effect(
                _path(e, "file", w, base),
                _num(e, "at", w),
                _num(e, "in", w, 0.0, lo=0.0),
                dur,
                _num(e, "gainDb", w, lo=GAIN_DB[0], hi=GAIN_DB[1]),
                _num(e, "pan", w, 0.0, lo=-1.0, hi=1.0),
            )
        )
    if not clips and "music" not in o and not effects:
        raise JobError("input has no voice, music or effects: nothing to mix")
    music_file, music_from = None, 0.0
    if "music" in o:
        music = _obj(o["music"], "input.music", ("file", "from"))
        music_file = _path(music, "file", "input.music", base)
        music_from = _num(music, "from", "input.music", 0.0, lo=0.0)
    return MixJob(
        deliverable=deliverable,
        target_lufs=_num(targets, deliverable, "input.targetLufs"),
        max_dbtp=_num(o, "maxDbtp", "input", HOUSE_MAX_DBTP),
        duration=duration,
        out_dir=out_dir,
        clips=clips,
        words=words,
        music_file=music_file,
        music_from=music_from,
        effects=effects,
        sections=[
            _span(x, f"input.sections[{i}]", lo=0.0) for i, x in enumerate(_list(o, "sections", "input"))
        ],
        holds=[_span(x, f"input.holds[{i}]", lo=0.0) for i, x in enumerate(_list(o, "holds", "input"))],
        voice_bus=_voice_bus(o["voiceBus"]) if "voiceBus" in o else VoiceBus(),
        duck=_duck(o["duck"]) if "duck" in o else Duck(),
    )


def _voice(v: object, base: Path) -> tuple[list[Clip], list[Span]]:
    """The clips, each from its own `file` or else the voice's, and the placed words."""
    voice = _obj(v, "input.voice", ("file", "clips", "words"))
    shared = _path(voice, "file", "input.voice", base)
    clips = []
    for i, c in enumerate(_list(voice, "clips", "input.voice", required=True)):
        w = f"input.voice.clips[{i}]"
        s = _span(c, w, lo=0.0, more=("at", "file"))
        own = (_path(c, "file", w, base), f"{w}.file") if "file" in c else (shared, "input.voice.file")
        clips.append(Clip(own[0], s.start, s.end, _num(c, "at", w), own[1]))
    words = [
        _span(x, f"input.voice.words[{i}]", "start", "end")
        for i, x in enumerate(_list(voice, "words", "input.voice", required=True))
    ]
    return clips, words


def _voice_bus(v: object) -> VoiceBus:
    """Held to the ranges ffmpeg's acompressor accepts, so a job it would refuse never reaches it."""
    w = "input.voiceBus"
    o = _obj(v, w, ("ratio", "attackMs", "releaseMs"))
    return VoiceBus(
        _num(o, "ratio", w, lo=VOICE_RATIO[0], hi=VOICE_RATIO[1]),
        _num(o, "attackMs", w, lo=VOICE_ATTACK_MS[0], hi=VOICE_ATTACK_MS[1]),
        _num(o, "releaseMs", w, lo=VOICE_RELEASE_MS[0], hi=VOICE_RELEASE_MS[1]),
    )


def _duck(v: object) -> Duck:
    """The depth is in dB and the ramps in ms, all 0 or more."""
    w = "input.duck"
    o = _obj(v, w, ("db", "downMs", "upMs"))
    return Duck(_num(o, "db", w, lo=0.0), _num(o, "downMs", w, lo=0.0), _num(o, "upMs", w, lo=0.0))


# ---------------------------------------------------------------- buses


def faded(x: np.ndarray, i: int, total: int, fin: float, fout: float) -> np.ndarray:
    """The samples [i, i+len(x)) of a sound of `total` samples, with its fade in and out applied."""
    x = x.copy()
    ni, no = int(fin * SR), int(fout * SR)
    shape = (...,) + (None,) * (x.ndim - 1)
    if ni and i < ni:
        up = np.linspace(0, 1, ni)[i : min(total, i + len(x))]
        x[: len(up)] *= up[shape]
    if no and total > no and i + len(x) > total - no:
        k = max(0, total - no - i)
        x[k:] *= np.linspace(1, 0, no)[i + k - (total - no) : i + len(x) - (total - no)][shape]
    return x


def fade(a: np.ndarray, fin: float = 0.004, fout: float = 0.03) -> np.ndarray:
    return faded(a, 0, len(a), fin, fout)


def panned(m: np.ndarray, pan: float) -> np.ndarray:
    """Mono to stereo with the builders' law: L sqrt(0.5(1-p)), R sqrt(0.5(1+p))."""
    return np.stack([m * math.sqrt(0.5 * (1 - pan)), m * math.sqrt(0.5 * (1 + pan))], 1)


def place(bus: Track, x: Signal, t: float, gain_db: float = 0.0) -> None:
    """Adds `x` to the bus at film second `t`; what falls before 0 or past the bus's end is left out."""
    i = int(round(t * SR))
    for a, b in blocks(max(0, -i), min(x.n, bus.n - i)):
        bus.add(i + a, x.read(a, b) * 10 ** (gain_db / 20))


def zeroed(y: np.ndarray, i: int, holds: list[Span]) -> np.ndarray:
    """The block starting at sample `i`, zero inside every hold."""
    for h in holds:
        y[max(0, int(h.start * SR) - i) : max(0, int(h.end * SR) - i)] = 0.0
    return y


def soft_env(holds: list[Span], n: int, i: int, j: int) -> np.ndarray:
    """The gain over [i, j) of a bus of `n` samples: a FADE_S ramp down into each hold, up out of it, and
    down at the film's end. For music that no voice covers, where a cut is heard as a click."""
    nf = int(FADE_S * SR)
    up = np.linspace(0, 1, nf)
    env = np.ones(j - i)

    def ramp(a: int, b: int, values: np.ndarray) -> None:
        """env = min(env, values) over [a, b), `values` starting at sample `a`."""
        lo, hi = max(a, i), min(b, j)
        if hi > lo:
            env[lo - i : hi - i] = np.minimum(env[lo - i : hi - i], values[lo - a : hi - a])

    for h in holds:
        s, e = min(int(h.start * SR), n), min(int(h.end * SR), n)
        if e <= s:
            continue
        a, b = max(0, s - nf), min(n, e + nf)
        ramp(a, s, up[::-1][nf - (s - a) :])
        env[max(0, s - i) : max(0, e - i)] = 0.0
        ramp(e, b, up[: b - e])
    k = min(nf, n)
    ramp(n - k, n, up[::-1][nf - k :])
    return env


def voiced_spans(words: list[Span]) -> list[Span]:
    """Words joined into spans wherever the gap to the next word is under BRIDGE seconds."""
    sp: list[list[float]] = []
    for w in sorted(words, key=lambda w: w.start):
        if sp and w.start - sp[-1][1] < BRIDGE:
            sp[-1][1] = max(sp[-1][1], w.end)
        else:
            sp.append([w.start, w.end])
    return [Span(s, e) for s, e in sp]


def voiced_mask(spans: list[Span], i: int, j: int, lo: float = 0.0, hi: float = math.inf) -> np.ndarray:
    """Which samples of [i, j) a span covers, within the film seconds [lo, hi]."""
    m = np.zeros(j - i, bool)
    for sp in spans:
        s, e = max(sp.start, lo), min(sp.end, hi)
        if e > s:
            m[max(0, int(s * SR) - i) : max(0, int(e * SR) - i)] = True
    return m


def duck_env(
    spans: list[Span], sections: list[Span], n: int, extra: list[float], duck: Duck
) -> Signal:
    """Gain envelope: duck.db down under every voiced span, deepened by extra[i] dB inside section i (a step
    smoothed over 0.5 s, so a span bridged across a cut takes each section's own depth)."""
    down, up_ramp = max(duck.down_ms / 1000, 1 / SR), max(duck.up_ms / 1000, 1 / SR)
    steps = Track(n, 1)
    for i, j in blocks(0, n):
        ex = np.zeros(j - i)
        for sec, x in zip(sections, extra, strict=True):
            ex[max(0, int(sec.start * SR) - i) : max(0, int(sec.end * SR) - i)] = x
        steps.write(i, ex)
    deeper = running_mean(steps, int(0.5 * SR))

    def read(i: int, j: int) -> np.ndarray:
        t = np.arange(i, j) / SR
        sh = np.zeros(j - i)
        for sp in spans:
            if sp.start - down >= j / SR or sp.end + HOLD_T + up_ramp <= i / SR:
                continue
            up = np.clip((t - (sp.start - down)) / down, 0, 1)
            dn = np.clip(((sp.end + HOLD_T + up_ramp) - t) / up_ramp, 0, 1)
            sh = np.maximum(sh, np.minimum(up, dn))
        sh = 0.5 - 0.5 * np.cos(np.pi * sh)
        return 10 ** ((-duck.db - deeper.read(i, j)) * sh / 20)

    return Signal(n, read)


def sound(path: Path, field: str, notes: list[str], channels: int = 1, pool: Pool | None = None) -> Signal:
    """decode() of a file the job names in `field`: a refusal names the field, and a damaged file is noted."""
    try:
        x = decode(path, channels, pool)
    except AudioError as e:
        raise AudioError(f"{e} ({field})") from None
    if x.damaged:
        notes.append(f"{field} is cut short or damaged, and was mixed as far as it reads: {path}")
    return x


def load_take(path: Path, field: str, notes: list[str], pool: Pool) -> Signal:
    """A voice take, peak-normalised to VOICE_REF_DB."""
    take = sound(path, field, notes, pool=pool)
    top = peak(take)
    if top == 0:
        raise JobError(f"the voice take is silent: {path}")
    return Signal(take.n, lambda i, j: take.read(i, j) / top * 10 ** (VOICE_REF_DB / 20))


def voice_clip(take: Signal, c: Clip) -> Signal:
    """The clip's slice of its take, faded, on both channels."""
    a, b = (min(take.n, int(round(t * SR))) for t in (c.start, c.end))
    n = max(0, b - a)
    return Signal(n, lambda i, j: panned(faded(take.read(a + i, a + j), i, n, 0.01, 0.03), 0.0))


def take_matches(takes: dict[Path, Signal], clips: list[Clip]) -> dict[Path, float]:
    """The gain that brings each take to the loudness of the first one. A take is measured over what the film
    plays of it, or over all of it where that is too short to measure; one with no loudness keeps gain 1, as
    does a film with one take."""
    if len(takes) == 1:
        return dict.fromkeys(takes, 1.0)
    loud = {}
    for file, take in takes.items():
        heard = Meter()
        for c in clips:
            if c.file == file:
                a, b = (min(take.n, int(round(t * SR))) for t in (c.start, c.end))
                for i, j in blocks(a, b):
                    heard.add(np.repeat(take.read(i, j)[:, None], 2, 1))
        loud[file] = heard.lufs()
        if loud[file] <= SILENT:
            loud[file] = lufs(Signal(take.n, lambda i, j, t=take: np.repeat(t.read(i, j)[:, None], 2, 1)))
    first = loud[clips[0].file]
    return {f: 10 ** ((first - x) / 20) if min(first, x) > SILENT else 1.0 for f, x in loud.items()}


def closing_gains(loud: dict, peaks: dict, first, ceil: float) -> dict:
    """The gain in dB for each take that brings them all to one loudness, from each one's loudness and true
    peak after the limiter: to the first take's, or as near it as lifts no take's peak over `ceil`. Empty
    where the takes are within AGREE of each other."""
    if len(loud) < 2 or max(loud.values()) - min(loud.values()) <= AGREE:
        return {}
    to = loud[first] if first in loud else max(loud.values())
    to = min([to, *(x + max(0.0, ceil - peaks[take]) for take, x in loud.items())])
    return {take: to - x for take, x in loud.items()}


def match_again(voice: Track, job: MixJob, takes: dict[Path, Signal], ceil: float) -> Track:
    """The compressor and the limiter take more off one take than another, a knock or a cough in it: each
    take is measured again as it came out of them, and corrected once (closing_gains)."""
    where = []  # each clip's place in the film
    for c in job.clips:
        i, n = int(round(c.at * SR)), voice_clip(takes[c.file], c).n
        where.append((c.file, max(0, i), min(voice.n, i + n)))
    loud, peaks = {}, {}
    for file in takes:
        heard, top = Meter(), -math.inf
        for f, a, b in where:
            if f == file and b > a:
                part = Signal(b - a, lambda i, j, a=a: voice.read(a + i, a + j))
                for i, j in blocks(0, part.n):
                    heard.add(part.read(i, j))
                top = max(top, true_peak(part))
        if heard.lufs() > SILENT:
            loud[file], peaks[file] = heard.lufs(), top
    first = job.clips[0].file
    gains = closing_gains(loud, peaks, first, ceil)
    # A take too short to measure goes with the first.
    correct(voice, [(a, b, gains.get(file, gains.get(first, 0.0))) for file, a, b in where if b > a])
    return voice


def correct(voice: Track, clips: list[tuple[int, int, float]]) -> None:
    """Each clip's gain in dB over its [a, b), once for each sample. Where clips overlap, the gain goes from one
    clip's to the other's, each weighing by how far inside it the sample is, so that it never steps."""
    edges = sorted({edge for a, b, _ in clips for edge in (a, b)})
    for lo, hi in zip(edges, edges[1:], strict=False):
        on = [c for c in clips if c[0] <= lo and c[1] >= hi]
        if not on:
            continue
        for i, j in blocks(lo, hi):
            if len({db for _, _, db in on}) == 1:
                gain = 10 ** (on[0][2] / 20)
            else:
                t = np.arange(i, j)
                inside = np.array([np.minimum(t - a + 1, b - t) for a, b, _ in on], np.float64)
                db = np.array([db for _, _, db in on]) @ inside / inside.sum(axis=0)
                gain = 10 ** (db / 20)[:, None]
            voice.write(i, voice.read(i, j) * gain)


def build_voice(job: MixJob, n: int, notes: list[str]) -> Track:
    """The clips, compressed and peak-limited; silence when the film has no voice."""
    vbus = Track(n)
    if not job.clips:
        return vbus
    pool, takes = Pool(), {}
    for c in job.clips:
        if c.file not in takes:
            takes[c.file] = load_take(c.file, c.field, notes, pool)
    for i, c in enumerate(job.clips):
        if int(round(c.start * SR)) >= takes[c.file].n:
            raise JobError(
                f"input.voice.clips[{i}] starts at {c.start:g} s, past the end of its "
                f"{takes[c.file].n / SR:g} s file {c.file}"
            )
    match = take_matches(takes, job.clips)
    for c in job.clips:
        place(vbus, scaled(voice_clip(takes[c.file], c), match[c.file]), c.at)
    loud = lufs(vbus)
    if loud <= -70:
        raise JobError("the voice clips are silent")
    thr = 10 ** ((loud + 2.0) / 20)
    vb = job.voice_bus
    y = filtered(
        vbus,
        f"acompressor=level_in=1:mode=downward:threshold={thr:.6f}:ratio={vb.ratio:g}:attack={vb.attack_ms:g}"
        f":release={vb.release_ms:g}:knee=4:detection=rms:link=maximum:makeup=1",
    )
    makeup = 10 ** ((loud - lufs(y)) / 20)
    level = Signal(n, lambda i, j: y.read(i, j) * makeup)
    curve = limit(level, loud + VOICE_PLR)
    voice = keep(Signal(n, lambda i, j: zeroed(level.read(i, j) * curve.read(i, j)[:, None], i, job.holds)))
    return voice if len(takes) == 1 else match_again(voice, job, takes, loud + VOICE_PLR)


def effect_sound(source: Signal, e: Effect, voiced: bool) -> Signal:
    """The effect as it is placed: its stretch of the source, faded, panned and at its gain."""
    i0 = min(source.n, int(e.start * SR))
    n = source.n - i0 if e.dur is None else min(source.n - i0, int(e.dur * SR))
    # With no voice, a sound that starts at zero needs no fade in, which would soften its attack.
    fin = 0.0 if n and not voiced and source.read(i0, i0 + 1)[0] == 0 else 0.004

    def read(i: int, j: int) -> np.ndarray:
        return panned(faded(source.read(i0 + i, i0 + j), i, n, fin, 0.03), e.pan) * 10 ** (e.gain_db / 20)

    return Signal(n, read)


def ends_with_film(x: Signal, t: float, n: int) -> Signal:
    """An effect placed at film second `t`: where it still rings at the film's last frame, sample n - 1, it
    fades out over the FADE_S before it."""
    i, nf = int(round(t * SR)), int(FADE_S * SR)
    if i + x.n <= n:
        return x

    def read(a: int, b: int) -> np.ndarray:
        left = n - 1 - (i + np.arange(a, b))  # samples from the last one
        return x.read(a, b) * np.clip(left / nf, 0, 1)[:, None]

    return Signal(x.n, read)


def normalised(path: Path, voiced: bool, where: str, notes: list[str], pool: Pool) -> Signal:
    """An effect's file peak-normalised to 1, as the builders' loaders did."""
    a = sound(path, f"{where}.file", notes, pool=pool)
    if voiced and not a.n:
        raise JobError(f"{where}.file holds no sound: {path}")
    top = peak(a)
    return Signal(a.n, lambda i, j: a.read(i, j) / (top + 1e-12))


def build_effects(job: MixJob, vbus: Track, notes: list[str], peaks: list[float] | None = None) -> Track:
    """Each effect at its gain. With a voice, also trimmed under it and the bus limited against it."""
    voice = meter(vbus)
    tv, lv_all = voice.momentary()
    v_loud = voice.lufs()
    v_floor = v_loud - 20
    sbus = Track(vbus.n)
    pool, sources = Pool(), {}
    for k, e in enumerate(job.effects):
        if e.file not in sources:
            sources[e.file] = normalised(e.file, bool(job.clips), f"input.effects[{k}]", notes, pool)
        if 0 < sources[e.file].n <= int(e.start * SR):
            notes.append(
                f"input.effects[{k}].in is {e.start:g} s, past the end of its "
                f"{sources[e.file].n / SR:g} s file: the effect is not heard"
            )
        x = effect_sound(sources[e.file], e, bool(job.clips))
        if not x.n:
            if peaks is not None:
                peaks.append(SILENT)
            continue
        if peaks is not None:
            peaks.append(true_peak(x))  # dBTP
        if not job.clips:
            place(sbus, ends_with_film(x, e.at, sbus.n), e.at)
            continue
        own = Meter()
        own.add(np.zeros((int(0.4 * SR), 2)))
        for i, j in blocks(0, x.n):
            own.add(x.read(i, j))
        own.add(np.zeros((int(0.4 * SR), 2)))
        ts, ls = own.momentary(e.at - 0.4)
        span = min(2.0, x.n / SR + 0.2)
        w = (ts >= e.at) & (ts <= e.at + span)
        wv = (tv >= e.at) & (tv <= e.at + span)
        lv = lv_all[wv].max() if wv.any() else -200
        trim = min(0.0, (lv - EFFECTS_UNDER) - ls[w].max()) if (lv > v_floor and w.any()) else 0.0
        place(sbus, ends_with_film(x, e.at, sbus.n), e.at, trim)
    if not job.clips:
        return sbus
    curve = limit(sbus, v_loud + EFFECTS_PLR)
    return keep(Signal(sbus.n, lambda i, j: sbus.read(i, j) * curve.read(i, j)[:, None]))


def music_track(path: Path, start: float, n: int, notes: list[str]) -> Signal:
    """The track from `start` seconds on, over the film's `n` samples: silence once it has run out."""
    m = sound(path, "input.music.file", notes, 2)
    first = min(m.n, int(round(start * SR)))
    if start and first == m.n:
        notes.append(f"input.music.from is {start:g} s, past the end of its {m.n / SR:g} s track: no music is heard")

    def read(i: int, j: int) -> np.ndarray:
        x = np.zeros((j - i, 2))
        got = m.read(first + i, max(first + i, min(first + j, m.n)))
        x[: len(got)] = got
        return x

    return Signal(n, read)


def playing(mb: Signal) -> tuple[Signal, Signal]:
    """(Where the music sounds, where it plays): a boolean per sample, by stretches of 10 ms. It plays where
    it sounds and through rests under REST_S."""
    frame = int(0.01 * SR)
    loud = np.zeros(mb.n // frame + 1, bool)
    for k in range(0, len(loud), 1000):
        x = np.abs(mb.read(k * frame, min(mb.n, (k + 1000) * frame))).max(axis=1)
        x = np.pad(x, (0, -len(x) % frame))
        loud[k : k + len(x) // frame] = x.reshape(-1, frame).max(axis=1) > AUDIBLE
    sounds = loud.copy()
    at = np.flatnonzero(loud)
    for a, b in zip(at[:-1], at[1:], strict=True):
        if 1 < b - a <= REST_S * SR / frame:
            loud[a:b] = True
    return tuple(Signal(mb.n, lambda i, j, x=x: x[np.arange(i, j) // frame]) for x in (sounds, loud))


def stretches(x: Signal) -> list[list[int]]:
    """Where a boolean signal is true, as [start, end) samples; a block's edge cuts none in two."""
    found: list[list[int]] = []
    for i, j in blocks(0, x.n):
        edges = i + np.flatnonzero(np.diff(np.r_[False, x.read(i, j), False]))
        for a, b in zip(edges[::2].tolist(), edges[1::2].tolist(), strict=True):
            if found and found[-1][1] == a:
                found[-1][1] = b
            else:
                found.append([a, b])
    return found


def k_power(x: Signal, a: int, b: int) -> np.ndarray:
    """The K-weighted power of each sample of [a, b), both channels together."""
    first = max(0, a - int(0.1 * SR))  # the filter's run-in
    return (kweight(x.read(first, b))[a - first :] ** 2).sum(axis=1)


def k_level(x: Signal, a: int, b: int) -> float:
    """The K-weighted level of [a, b), however short: loudness without its 400 ms blocks and gates."""
    return -0.691 + 10 * math.log10(k_power(x, a, b).mean() + 1e-20)


def sounding_level(music: Signal, sounds: Signal, a: int, b: int) -> float:
    """The K-weighted level of the music over the part of [a, b) where it sounds: where its track does, and by
    stretches of 10 ms it is within REST_UNDER of its loudest there, so that the hiss or the tail it leaves in a
    rest does not count. -inf where it nowhere sounds."""
    power = k_power(music, a, b)[sounds.read(a, b)]
    if not len(power):
        return -math.inf
    starts = np.arange(0, len(power), int(0.01 * SR))
    lengths = np.diff(np.r_[starts, len(power)])
    frames = np.add.reduceat(power, starts) / lengths
    heard = np.repeat(frames >= frames.max() * 10 ** (-REST_UNDER / 10), lengths)
    return -0.691 + 10 * math.log10(power[heard].mean() + 1e-20)


def clear_of_voice(vbus: Track, under: Signal, both: Signal, voice: float) -> float:
    """The most gain, in dB, that leaves `under` MUSIC_CLEAR LU under the voice wherever both play: in
    stretches of 0.4 s at most, each against the voice as loud as it is over the 0.4 s that end with it, or as
    its whole if that is quieter, but DIP LU under its whole at most: a pause is not the voice. This gain holds
    for the whole track, so a softly spoken last word is left to ending_dips."""
    window = int(0.4 * SR)
    most = math.inf
    for a, b in stretches(both):
        for s in range(a, b, window):
            e = min(s + window, b)
            there = max(voice - DIP, min(voice, k_level(vbus, max(0, e - window), e)))
            most = min(most, there - MUSIC_CLEAR - k_level(under, s, e))
    return most


def last_heard(vbus: Track, lo: int, hi: int, floor: float) -> int | None:
    """Where the voice within [lo, hi) is last over `floor`, by stretches of 20 ms; None where it never is."""
    frame = int(0.02 * SR)
    end = hi
    while end > lo:
        start = max(lo, end - 50 * frame)  # a second at a time, from the end
        for b in range(end, start, -frame):
            if k_level(vbus, max(start, b - frame), b) > floor:
                return b
        end = start
    return None


def ending_dips(vbus: Track, music: Signal, sounds: Signal, spans: list[Span], voice: float) -> list[tuple]:
    """(from, to, dB) for each voiced span whose last word `music` is not MUSIC_CLEAR LU under: the last word
    is the voice over the LAST_S up to where it is last heard, and dB is what the music must come down there.
    The music is measured over what `sounds` of it in that time: a rest is not quiet music, and would hide how
    loud it comes back. What the voice dies away into after that is not counted, nor is music that only meets
    it there."""
    dips = []
    for sp in spans:
        lo, hi = (max(0, min(vbus.n, int(t * SR))) for t in (sp.start, sp.end))
        to = last_heard(vbus, lo, hi, voice - HEARD)
        if to is None:
            continue
        a = max(lo, to - int(LAST_S * SR))
        said = max(voice - FAINTEST, min(voice, k_level(vbus, a, to)))
        down = sounding_level(music, sounds, a, to) - (said - MUSIC_CLEAR)
        if down > 0:
            dips.append((a, to, down))
    return dips


def dipped(x: Signal, dips: list[tuple], share: float) -> Signal:
    """`x` with each dip's dB, times `share`, taken off over its stretch, reached and left on a raised-cosine
    ramp of RAMP_S, so that nothing steps."""
    ramp = int(RAMP_S * SR)

    def read(i: int, j: int) -> np.ndarray:
        down = np.zeros(j - i)
        for a, b, db in dips:
            if a - ramp >= j or b + ramp <= i:
                continue
            t = np.arange(i, j)
            way = np.clip(np.minimum(t - (a - ramp), (b + ramp) - t) / ramp, 0, 1)
            down = np.maximum(down, db * share * (0.5 - 0.5 * np.cos(np.pi * way)))
        return x.read(i, j) * 10 ** (-down / 20)[:, None]

    return Signal(x.n, read)


def short_voice(voiced: int) -> float:
    """1 for a voice of SHORT_VOICE s or less, 0 from LONG_VOICE s on, and in between, in between."""
    return 1.0 - min(1.0, max(0.0, (voiced / SR - SHORT_VOICE) / (LONG_VOICE - SHORT_VOICE)))


def bed_share(met: int, voiced: int) -> float:
    """How far music that plays under `met` of the `voiced` samples is the voice's bed, from 0 to 1. It is a
    ramp and not a yes or no, so that a little more silence or a little longer line moves the music little. A
    short voice asks for nearly all of itself: music entering in its last second is not its bed."""
    short = short_voice(voiced)
    lo, hi = (b + (a - b) * short for a, b in zip(SHORT_SHARE, LONG_SHARE, strict=True))
    return min(1.0, max(0.0, (met / voiced - lo) / (hi - lo)))


def music_gain(job: MixJob, vbus: Track, mb: Signal, under: Signal, spans: list[Span], voice: float,
               both: Signal, sounds: Signal) -> tuple[float, float]:
    """(The music's gain in dB, how far it is the voice's bed: bed_share). A bed is set MUSIC_UNDER the voice
    over the time both play. Music that is none keeps its own level, as if that had played under the voice,
    and under the voice where they meet (clear_of_voice); in between, the gain is between the two. The level a
    bed's quiet stretch asks for is never over its own by more than MUSIC_LIFT.

    A long voice measures a bed with its rests, as part of its level. A short one measures only what sounds:
    one rest is much of so short a time, and would move the music by itself."""
    n = vbus.n
    shared, sounding, voiced = Meter(), Meter(), 0
    met = 0
    for i, j in blocks(0, n):
        said = voiced_mask(spans, i, j)
        meet = said & both.read(i, j)
        voiced, met = voiced + int(said.sum()), met + int(meet.sum())
        if meet.any():
            x = under.read(i, j)
            shared.add(x[meet])
            sounding.add(x[said & sounds.read(i, j)])
    whole = lufs(mb)
    own = None if whole <= SILENT else (voice - MUSIC_UNDER) - (whole - job.duck.db)
    short = short_voice(voiced)
    # Nothing shorter than SHORTEST has a loudness to set a bed by.
    bed = 0.0 if (sounding.n if short else met) < SHORTEST * SR else bed_share(met, voiced)
    other = 0.0 if own is None else own
    if bed < 1.0 and met:
        other = min(other, clear_of_voice(vbus, under, both, voice))
    if not bed:
        return other, bed
    g = (voice - MUSIC_UNDER) - shared.lufs(gated=False)
    if short:
        g -= short * max(0.0, g - ((voice - MUSIC_UNDER) - sounding.lufs(gated=False)) - REST_LIFT)
    g = g if own is None else min(g, own + MUSIC_LIFT)
    return (g if bed == 1.0 else other + bed * (g - other)), bed


def build_music(job: MixJob, vbus: Track, notes: list[str]) -> Track:
    n = vbus.n
    if job.music_file is None:
        return Track(n)
    mb = music_track(job.music_file, job.music_from, n, notes)
    if not job.clips:  # at its own level: there is nothing to duck under
        return keep(Signal(n, lambda i, j: mb.read(i, j) * soft_env(job.holds, n, i, j)[:, None]))
    spans = voiced_spans(job.words)

    def ducked(extra: list[float], gain: float = 1.0) -> Signal:
        env = duck_env(spans, job.sections, n, extra, job.duck)
        return Signal(n, lambda i, j: mb.read(i, j) * env.read(i, j)[:, None] * gain)

    sounds, on = playing(mb)
    both = Signal(n, lambda i, j: voiced_mask(spans, i, j) & on.read(i, j))

    def level(
        x: Signal, lo: float = 0.0, hi: float = math.inf, gated: bool = True, where: Signal | None = None
    ) -> float | None:
        """The loudness of `x` over the voiced samples within [lo, hi] film seconds, and only where `where`
        is true if given; None where there are none."""
        m = Meter()
        first = min(n, int(lo * SR))
        for i, j in blocks(first, n if hi == math.inf else max(first, min(n, int(hi * SR)))):
            mask = voiced_mask(spans, i, j, lo, hi)
            if where is not None:
                mask &= where.read(i, j)
            if mask.any():
                m.add(x.read(i, j)[mask])
        return m.lufs(gated) if m.n else None

    flat = [0.0] * len(job.sections)
    voice = level(vbus)
    if voice is None:
        raise JobError("no voice word falls inside the film")
    if voice <= SILENT:  # too little voiced time to measure: the voice is as loud as its whole part
        voice = lufs(vbus)
    g, bed = music_gain(job, vbus, mb, ducked(flat), spans, voice, both, sounds)
    md = ducked(flat, 10 ** (g / 20))
    extra = [] if bed else flat
    for sec in job.sections if bed else []:
        here = level(md, sec.start, sec.end, gated=False, where=on)
        # Music that only brushes a section, too briefly to measure there, is not ducked deeper for it.
        brushes = here is None or (here <= SILENT < level(md, sec.start, sec.end, gated=False))
        deepen = 0.0 if brushes else (here - level(vbus, sec.start, sec.end, where=on)) + MUSIC_CAP
        extra.append(round(bed * max(0.0, deepen), 2))
    out = ducked(extra, 10 ** (g / 20))
    # A bed goes with the voice as a whole; music that is none also stays clear of each last word.
    dips = ending_dips(vbus, out, sounds, spans, voice) if bed < 1.0 else []
    if dips:
        out = dipped(out, dips, 1.0 - bed)
    return keep(Signal(n, lambda i, j: zeroed(out.read(i, j), i, job.holds)))


def scaled(x: Signal, gain: float, curve: Signal | None = None) -> Signal:
    """x times `gain`, and times a gain curve with one value a sample, if given."""
    if curve is None:
        return Signal(x.n, lambda i, j: x.read(i, j) * gain)
    return Signal(x.n, lambda i, j: x.read(i, j) * gain * curve.read(i, j)[:, None])


def master(
    mix: Signal, target: float, ceil: float, parts_peak: Signal | None = None
) -> tuple[Signal, float, Signal | None]:
    """One static gain to the target, the limiter at the ceiling when the true peak passes it; the gain
    is re-solved until the limited mix sits within 0.03 LU of the target.

    `parts_peak` is given when there is no voice: each sample's highest peak among the parts, which
    `master_alone` needs. Returns (mix, gain dB, the limiter's gain curve for the parts, None with a voice)."""
    if parts_peak is not None:
        return master_alone(mix, parts_peak, target, ceil)
    g = target - lufs(mix)
    out = mix
    for _ in range(8):
        out = scaled(mix, 10 ** (g / 20))
        if true_peak(out) > ceil:
            out = keep(scaled(out, 1.0, limit(out, ceil)))
        loud = lufs(out)
        if abs(loud - target) < 0.03:
            break
        g += target - loud
    return out, g, None


def limit_beside(x: Signal, beside: Signal | None, ceil: float) -> tuple[Signal, Signal]:
    """limit() of x, returning (the limited signal, its gain curve). Where `beside` (a peak per sample)
    passes full scale it is held under the ceiling as well. The curve is read off the added column, whose
    floor of 1e-9 is under any ceiling."""

    def guard(i: int, j: int) -> np.ndarray:
        if beside is None:
            return np.full(j - i, 1e-9)
        b = beside.read(i, j)
        return np.where(b > 1.0, b, 1e-9)

    gr = limit(Signal(x.n, lambda i, j: np.column_stack([x.read(i, j), guard(i, j)])), ceil)
    curve = keep(Signal(x.n, lambda i, j: guard(i, j) * gr.read(i, j) / guard(i, j)), 1)
    return scaled(x, 1.0, gr), curve


def master_alone(
    mix: Signal, parts_peak: Signal, target: float, ceil: float
) -> tuple[Signal, float, Signal | None]:
    """master() with no voice. The gain stops at MAX_MAKEUP dB, and where the limiter would take more than
    MAX_LIMITING dB off the peak; a mix too quiet or too short to measure keeps gain 0. Each next gain is
    read off the slope of the last two rounds (limited loudness climbs slowly on sharp sounds), and after
    MASTER_ROUNDS the last one stands, flagged by the caller if it is off the target."""
    first = lufs(mix)
    silent = first <= SILENT
    g = 0.0 if silent else target - first
    top = 0.0 if silent else min(MAX_MAKEUP, ceil - true_peak(mix) + MAX_LIMITING)
    last = None
    for left in reversed(range(MASTER_ROUNDS)):
        g = min(g, top)
        gain = 10 ** (g / 20)
        out, curve = scaled(mix, gain), None
        if true_peak(out) > ceil:
            out, curve = limit_beside(out, None, ceil)

        def over(i: int, j: int, gain: float = gain, curve: Signal | None = curve) -> np.ndarray:
            left_over = parts_peak.read(i, j) * gain
            return left_over if curve is None else left_over * curve.read(i, j)

        left_over = keep(Signal(mix.n, over), 1)
        if peak(left_over) > 1.0:  # parts that cancel in the sum can each be far over it
            out, more = limit_beside(out, left_over, ceil)
            if curve is None:
                curve = more
            else:
                curve = keep(Signal(mix.n, lambda i, j, a=curve, b=more: a.read(i, j) * b.read(i, j)), 1)
        loud = lufs(out)
        if not left or silent or abs(loud - target) < 0.03 or (g == top and loud < target):
            break
        slope = 1.0 if last is None else (loud - last[1]) / (g - last[0])
        last = (g, loud)
        g += (target - loud) / min(max(slope, 0.2), 1.0)
    return out, g, curve


def too_loud(job: MixJob, peaks: list[float], music: Signal) -> list[dict]:
    """The effects that must come down for the mix to reach its target, the worst first, from each one's
    true peak. The limiter's cap lets the master raise a mix only so far over its highest peak, so the
    gain the music alone needs says how high an effect may peak, with the music under it. None when the
    music cannot be raised that far by itself, since then no effect holds it down."""
    need = job.target_lufs - lufs(music)
    room = 10 ** ((job.max_dbtp + MAX_LIMITING - need) / 20) - peak(music)
    if need > MAX_MAKEUP or room <= 0:
        return []
    over = [(p - 20 * math.log10(room), i) for i, p in enumerate(peaks)]
    loud = sorted((o for o in over if o[0] > 0), key=lambda o: (-o[0], o[1]))
    return [{"effect": i, "overDb": math.ceil(db * 10) / 10} for db, i in loud]


# ---------------------------------------------------------------- the task


def refuse_absurd(job: MixJob) -> None:
    """Numbers that no film has, which would otherwise overflow somewhere in the mix."""
    seconds = [("input.music.from", job.music_from)]
    for i, c in enumerate(job.clips):
        w = f"input.voice.clips[{i}]"
        seconds += [(f"{w}.from", c.start), (f"{w}.to", c.end), (f"{w}.at", c.at)]
    for i, e in enumerate(job.effects):
        w = f"input.effects[{i}]"
        seconds += [(f"{w}.at", e.at), (f"{w}.in", e.start), (f"{w}.dur", e.dur or 0.0)]
    for name, spans, a, b in (
        ("input.voice.words", job.words, "start", "end"),
        ("input.sections", job.sections, "from", "to"),
        ("input.holds", job.holds, "from", "to"),
    ):
        for i, s in enumerate(spans):
            seconds += [(f"{name}[{i}].{a}", s.start), (f"{name}[{i}].{b}", s.end)]
    bounded = [(n, v, MAX_SECONDS, "seconds") for n, v in seconds]
    bounded += [(f"input.duck.{n}", v, MAX_SECONDS * 1000, "ms") for n, v in (
        ("downMs", job.duck.down_ms), ("upMs", job.duck.up_ms))]
    bounded += [
        (f"input.targetLufs.{job.deliverable}", job.target_lufs, MAX_DB, "LUFS"),
        ("input.maxDbtp", job.max_dbtp, MAX_DB, "dBTP"),
        ("input.duck.db", job.duck.db, MAX_DB, "dB"),
    ]
    for name, v, most, unit in bounded:
        if abs(v) > most:
            raise JobError(f"{name} is {v:g}, which no film has: {most:g} {unit} either way at most")


def progress(p: float, message: str) -> None:
    print(json.dumps({"progress": p, "message": message}), flush=True)


def save_all(files: dict[Path, Signal]) -> None:
    """Writes every file or none: each beside its place first, then all moved into it. A failure also takes
    away the folders made for them."""
    made = [p for p in [next(iter(files)).parent, *next(iter(files)).parent.parents] if not p.exists()]
    beside = {path: path.with_name(f".{path.name}.partial") for path in files}
    try:
        for path, x in files.items():
            save(beside[path], x)
        for path, partial in beside.items():
            partial.replace(path)
    except BaseException:
        for partial in beside.values():
            partial.unlink(missing_ok=True)
        for folder in made:
            if folder.is_dir():
                folder.rmdir()
        raise


def full_disk() -> str:
    return (
        "the disk is full: free a few GB where the mix is written and for temporary files (TMPDIR, now "
        f"{os.environ.get('TMPDIR', '/tmp')}), then mix again"
    )


def run(job: MixJob) -> dict:
    """Mixes the job, writes mix.wav and the three stems into out_dir, and returns the result output.

    Loudness and true peak are measured on the samples written to mix.wav. A missed loudness target and
    clipping are flagged in `flags`; a file over the true-peak ceiling fails the job (JobError)."""
    n = int(job.duration * SR)
    if not n:
        raise JobError(f"input.duration is {job.duration:g} s, shorter than one sample at 48 kHz")
    refuse_absurd(job)
    notes: list[str] = []
    progress(0.0, "voice bus")
    vbus = build_voice(job, n, notes)
    progress(0.3, "music bus")
    mus = build_music(job, vbus, notes)
    progress(0.5, "effects bus")
    peaks: list[float] = []
    # Read off each effect only where one can be named as holding the mix down.
    sbus = build_effects(job, vbus, notes, peaks if not job.clips and job.music_file else None)
    parts_peak = None
    if not job.clips:
        parts_peak = Signal(n, lambda i, j: np.maximum(np.abs(mus.read(i, j)), np.abs(sbus.read(i, j))).max(axis=1))
    progress(0.7, "master")
    total = Signal(n, lambda i, j: vbus.read(i, j) + sbus.read(i, j) + mus.read(i, j))
    mix, g, curve = master(total, job.target_lufs, job.max_dbtp, parts_peak)
    gain = 10 ** (g / 20)
    buses = {"voice": vbus, "music": mus, "effects": sbus}
    files = {"mix": mix, **{k: scaled(x, gain, curve) for k, x in buses.items()}}
    paths = {k: job.out_dir / f"{k}.wav" for k in files}
    save_all({paths[k]: x for k, x in files.items()})
    progress(1.0, "written")
    delivered = Signal(n, lambda i, j: pcm24(mix.read(i, j)) / PCM24_FULL)
    loud, top = lufs(delivered), true_peak(delivered)
    if top > job.max_dbtp + CEILING_TOLERANCE:
        raise JobError(f"mix.wav peaks at {top:.2f} dBTP, over the {job.max_dbtp:g} dBTP ceiling")
    flags = []
    if abs(loud - job.target_lufs) > TARGET_TOLERANCE:
        flags.append("target-lufs-missed")
        if not job.clips and g >= MAX_MAKEUP and loud < job.target_lufs:
            flags.append("gain-capped")
    if peak(mix) > 1.0:
        flags.append("clipped")
    held = []
    if not job.clips and job.music_file and job.target_lufs - loud > TARGET_TOLERANCE:
        held = too_loud(job, peaks, mus)
    return {
        **({"tooLoud": held} if held else {}),
        **({"notes": notes} if notes else {}),
        "deliverable": job.deliverable,
        "targetLufs": job.target_lufs,
        "lufs": round(loud, 2),
        "dbtp": round(top, 2),
        "flags": flags,
        "samples": n,
        "sampleRate": SR,
        "mix": str(paths["mix"]),
        "stems": {k: str(paths[k]) for k in ("voice", "music", "effects")},
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="mix", description="Mix voice, music and effects to a loudness target.")
    ap.add_argument("--in", dest="inp", required=True, type=Path, help="job.json")
    ap.add_argument("--out", required=True, type=Path, help="result.json")
    args = ap.parse_args(argv)
    try:
        job = json.loads(args.inp.read_text())
        job_id = job["id"]
        if not isinstance(job_id, str) or not job_id:
            raise ValueError("id must be a non-empty string")
    except (OSError, ValueError, KeyError, TypeError) as e:
        print(f"mix: cannot read the job {args.inp}: {e}", file=sys.stderr)
        return 2
    try:
        _obj(job, "the job", JOB_FIELDS)
        if job.get("task") != "mix":
            raise JobError(f"task must be mix, not {job.get('task')!r}")
        output = run(parse_job(job.get("input"), args.inp.resolve().parent))
        result = {"id": job_id, "ok": True, "output": output, "credits": 0}
    except (JobError, AudioError) as e:
        result = {"id": job_id, "ok": False, "error": str(e), "credits": 0}
    except OSError as e:
        error = full_disk() if e.errno == errno.ENOSPC else f"{type(e).__name__}: {e}"
        result = {"id": job_id, "ok": False, "error": error, "credits": 0}
    except Exception as e:  # anything else still ends in a result the engine can read
        result = {"id": job_id, "ok": False, "error": f"{type(e).__name__}: {e}", "credits": 0}
    try:
        args.out.write_text(json.dumps(result, indent=2) + "\n")
    except OSError as e:
        if e.errno != errno.ENOSPC:
            raise
        args.out.unlink(missing_ok=True)  # half a result would be read as a broken one
        print(f"mix: {full_disk()}", file=sys.stderr)
        return 1
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
