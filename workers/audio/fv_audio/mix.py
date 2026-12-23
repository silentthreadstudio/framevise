"""The mix task: `uv run --project workers/audio mix --in job.json --out result.json` (S5).

A port of the hash map film's proven chain, whose settings are the defaults. A voice bus (clips of the
takes, a 3:1 RMS compressor with makeup to the same loudness, then a peak limit 11 dB over it); an effects
bus (each effect trimmed down, never up, so that inside the voice its momentary peak sits 6 dB under the
voice's, then a transient limit 12 dB over the voice loudness); the music ducked 4 dB under every voiced
span, set 9 LU under the voice and never closer than 8.5 LU in any one section; then one master gain to the
deliverable's loudness target with a 4x-oversampled look-ahead limiter at the true-peak ceiling. No
compression on the master, no ambience bed. The job may set the compressor (voiceBus) and the duck (duck).
The voice, music and effects buses are written as WAV stems every run, scaled by the master gain.

A film with no voice has no level to set the others against: nothing is ducked, the music sits at its own
level, each effect at its gain, neither trimmed nor limited, and the master alone brings their sum to the
target, its limiter taking MAX_LIMITING dB at most.

The job's shape is `MixJob` in packages/spec (src/workers/mix.ts). parse_job holds the same bounds by hand,
and tests/test_parity.py runs sample jobs through both.
"""

import argparse
import json
import math
import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from scipy.ndimage import uniform_filter1d

from .audio_io import PCM24_FULL, SR, AudioError, ffmpeg_filter, load, pcm24, write_wav
from .loudness import SILENT, limit, lufs, momentary, true_peak

# The proven chain's settings (projects/hashmap/film/build.py).
VOICE_REF_DB = -3.0  # the voice take is peak-normalised, then set 3 dB under full scale
VOICE_PLR, EFFECTS_PLR = 11.0, 12.0  # bus peak ceilings, dB over the voice's loudness (pre-master)
EFFECTS_UNDER = 6.0  # inside the voice, an effect's momentary peak sits at least this far under the voice's
MUSIC_UNDER = 9.0  # ducked music under the voice, LU, measured over the voiced spans
MUSIC_CAP = 8.5  # ... and never closer than this in any one section (the duck deepens there)
HOLD_T, BRIDGE = 0.15, 0.70  # the duck holds 0.15 s past a span; words closer than BRIDGE s join

DELIVERABLES = ("film", "share", "short")
HOUSE_TARGET_LUFS = {"film": -16.0, "share": -16.0, "short": -14.0}
HOUSE_MAX_DBTP = -2.3  # on the PCM master: AAC adds up to about 0.8 dB
MAX_DURATION = 900.0  # seconds; every bus is held in memory, and the true-peak meter oversamples it 4x
GAIN_DB = (-120.0, 24.0)  # the range an effect's gain may take (its file is peak-normalised first)
MAX_LIMITING = 6.0  # dB: with no voice, the most the master limiter takes off a peak to reach the target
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
    return MixJob(
        deliverable=deliverable,
        target_lufs=_num(targets, deliverable, "input.targetLufs"),
        max_dbtp=_num(o, "maxDbtp", "input", HOUSE_MAX_DBTP),
        duration=duration,
        out_dir=out_dir,
        clips=clips,
        words=words,
        music_file=_path(_obj(o["music"], "input.music", ("file",)), "file", "input.music", base)
        if "music" in o
        else None,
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
        clips.append(Clip(_path(c, "file", w, base) if "file" in c else shared, s.start, s.end, _num(c, "at", w)))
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


def fade(a: np.ndarray, fin: float = 0.004, fout: float = 0.03) -> np.ndarray:
    a = a.copy()
    ni, no = int(fin * SR), int(fout * SR)
    shape = (...,) + (None,) * (a.ndim - 1)
    if ni:
        a[:ni] *= np.linspace(0, 1, ni)[shape][: len(a)]
    if no and len(a) > no:
        a[-no:] *= np.linspace(1, 0, no)[shape]
    return a


def panned(m: np.ndarray, pan: float) -> np.ndarray:
    """Mono to stereo with the builders' law: L sqrt(0.5(1-p)), R sqrt(0.5(1+p))."""
    return np.stack([m * math.sqrt(0.5 * (1 - pan)), m * math.sqrt(0.5 * (1 + pan))], 1)


def place(bus: np.ndarray, x: np.ndarray, t: float, gain_db: float = 0.0) -> None:
    i = int(round(t * SR))
    if i < 0:
        x, i = x[-i:], 0
    n = min(len(x), len(bus) - i)
    if n > 0:
        bus[i : i + n] += x[:n] * 10 ** (gain_db / 20)


def gate(bus: np.ndarray, holds: list[Span]) -> None:
    for h in holds:
        bus[int(h.start * SR) : int(h.end * SR)] = 0.0


def voiced_spans(words: list[Span]) -> list[Span]:
    """Words joined into spans wherever the gap to the next word is under BRIDGE seconds."""
    sp: list[list[float]] = []
    for w in sorted(words, key=lambda w: w.start):
        if sp and w.start - sp[-1][1] < BRIDGE:
            sp[-1][1] = max(sp[-1][1], w.end)
        else:
            sp.append([w.start, w.end])
    return [Span(s, e) for s, e in sp]


def voiced_mask(spans: list[Span], n: int, lo: float = 0.0, hi: float = math.inf) -> np.ndarray:
    m = np.zeros(n, bool)
    for sp in spans:
        s, e = max(sp.start, lo), min(sp.end, hi)
        if e > s:
            m[int(s * SR) : int(e * SR)] = True
    return m


def duck_env(
    spans: list[Span], sections: list[Span], n: int, extra: list[float], duck: Duck
) -> np.ndarray:
    """Gain envelope: duck.db down under every voiced span, deepened by extra[i] dB inside section i (a step
    smoothed over 0.5 s, so a span bridged across a cut takes each section's own depth)."""
    t = np.arange(n) / SR
    sh = np.zeros(n)
    down, up_ramp = max(duck.down_ms / 1000, 1 / SR), max(duck.up_ms / 1000, 1 / SR)
    for sp in spans:
        up = np.clip((t - (sp.start - down)) / down, 0, 1)
        dn = np.clip(((sp.end + HOLD_T + up_ramp) - t) / up_ramp, 0, 1)
        sh = np.maximum(sh, np.minimum(up, dn))
    sh = 0.5 - 0.5 * np.cos(np.pi * sh)
    ex = np.zeros(n)
    for sec, x in zip(sections, extra, strict=True):
        ex[int(sec.start * SR) : int(sec.end * SR)] = x
    ex = uniform_filter1d(ex, int(0.5 * SR), mode="nearest")
    return 10 ** ((-duck.db - ex) * sh / 20)


def load_take(path: Path) -> np.ndarray:
    """A voice take, peak-normalised to VOICE_REF_DB."""
    take = load(path)
    peak = np.abs(take).max(initial=0.0)
    if peak == 0:
        raise JobError(f"the voice take is silent: {path}")
    return take / peak * 10 ** (VOICE_REF_DB / 20)


def build_voice(job: MixJob, n: int) -> np.ndarray:
    """The clips, compressed and peak-limited; silence when the film has no voice."""
    vbus = np.zeros((n, 2))
    if not job.clips:
        return vbus
    takes = {f: load_take(f) for f in dict.fromkeys(c.file for c in job.clips)}
    for c in job.clips:
        x = takes[c.file][int(round(c.start * SR)) : int(round(c.end * SR))]
        if len(x):
            place(vbus, panned(fade(x, 0.01, 0.03), 0.0), c.at)
    loud = lufs(vbus)
    if loud <= -70:
        raise JobError("the voice clips are silent")
    thr = 10 ** ((loud + 2.0) / 20)
    vb = job.voice_bus
    y = ffmpeg_filter(
        vbus,
        f"acompressor=level_in=1:mode=downward:threshold={thr:.6f}:ratio={vb.ratio:g}:attack={vb.attack_ms:g}"
        f":release={vb.release_ms:g}:knee=4:detection=rms:link=maximum:makeup=1",
    )
    y *= 10 ** ((loud - lufs(y)) / 20)
    y, _ = limit(y, loud + VOICE_PLR)
    gate(y, job.holds)
    return y


def build_effects(job: MixJob, vbus: np.ndarray) -> np.ndarray:
    """Each effect at its gain. With a voice, also trimmed under it and the bus limited against it."""
    tv, lv_all = momentary(vbus)
    v_loud = lufs(vbus)
    v_floor = v_loud - 20
    sbus = np.zeros_like(vbus)
    sources: dict[Path, np.ndarray] = {}
    for e in job.effects:
        if e.file not in sources:  # every source file peak-normalised to 1, as the builders' loaders did
            a = load(e.file)
            sources[e.file] = a / (np.abs(a).max(initial=0.0) + 1e-12)
        a = sources[e.file]
        i0 = int(e.start * SR)
        x = a[i0:] if e.dur is None else a[i0 : i0 + int(e.dur * SR)]
        if not len(x):
            continue
        x = panned(fade(x), e.pan) * 10 ** (e.gain_db / 20)
        if not job.clips:
            place(sbus, x, e.at)
            continue
        pre = int(0.4 * SR)
        buf = np.zeros((len(x) + 2 * pre, 2))
        buf[pre : pre + len(x)] = x
        ts, ls = momentary(buf, e.at - 0.4)
        span = min(2.0, len(x) / SR + 0.2)
        w = (ts >= e.at) & (ts <= e.at + span)
        wv = (tv >= e.at) & (tv <= e.at + span)
        lv = lv_all[wv].max() if wv.any() else -200
        trim = min(0.0, (lv - EFFECTS_UNDER) - ls[w].max()) if (lv > v_floor and w.any()) else 0.0
        place(sbus, x, e.at, trim)
    if job.clips:
        sbus, _ = limit(sbus, v_loud + EFFECTS_PLR)
    return sbus


def build_music(job: MixJob, vbus: np.ndarray) -> np.ndarray:
    n = len(vbus)
    mb = np.zeros((n, 2))
    if job.music_file is None:
        return mb
    m = load(job.music_file, 2)[:n]
    mb[: len(m)] = m
    if not job.clips:  # at its own level: there is nothing to duck under
        gate(mb, job.holds)
        return mb
    spans = voiced_spans(job.words)
    vm = voiced_mask(spans, n)
    if not vm.any():
        raise JobError("no voice word falls inside the film")
    flat = [0.0] * len(job.sections)
    md = mb * duck_env(spans, job.sections, n, flat, job.duck)[:, None]
    under = lufs(md[vm], gated=False)
    if under <= -70 and vm.sum() >= 0.4 * SR:  # no music under the voice to level it by: the whole bed
        under = lufs(mb)
    g = (lufs(vbus[vm]) - MUSIC_UNDER) - under
    md *= 10 ** (g / 20)
    extra = []
    for sec in job.sections:
        mk = voiced_mask(spans, n, sec.start, sec.end)
        deepen = (lufs(md[mk], gated=False) - lufs(vbus[mk])) + MUSIC_CAP if mk.any() else 0.0
        extra.append(round(max(0.0, deepen), 2))
    out = mb * duck_env(spans, job.sections, n, extra, job.duck)[:, None] * 10 ** (g / 20)
    gate(out, job.holds)
    return out


def master(
    mix: np.ndarray, target: float, ceil: float, max_limiting: float | None = None
) -> tuple[np.ndarray, float]:
    """One static gain to the target, the limiter at the ceiling when the true peak passes it; the gain
    is re-solved until the limited mix sits within 0.03 LU of the target. `max_limiting` holds the gain
    where the limiter would take more than that many dB off the peak, short of the target.
    Returns (mix, gain dB)."""
    g = target - lufs(mix)
    top, rounds = math.inf, 8
    if max_limiting is not None:  # the limited loudness climbs slowly on sharp sounds: more rounds
        top, rounds = ceil - true_peak(mix) + max_limiting, 30
    out = mix
    for _ in range(rounds):
        g = min(g, top)
        out = mix * 10 ** (g / 20)
        if true_peak(out) > ceil:
            out, _ = limit(out, ceil)
        loud = lufs(out)
        if abs(loud - target) < 0.03 or (g == top and loud < target):
            break
        g += target - loud
    return out, g


# ---------------------------------------------------------------- the task


def progress(p: float, message: str) -> None:
    print(json.dumps({"progress": p, "message": message}), flush=True)


def run(job: MixJob) -> dict:
    """Mixes the job, writes mix.wav and the three stems into out_dir, and returns the result output.

    Loudness and true peak are measured on the samples written to mix.wav. A missed loudness target and
    clipping are flagged in `flags`; a file over the true-peak ceiling fails the job (JobError)."""
    n = int(job.duration * SR)
    progress(0.0, "voice bus")
    vbus = build_voice(job, n)
    progress(0.3, "music bus")
    mus = build_music(job, vbus)
    progress(0.5, "effects bus")
    sbus = build_effects(job, vbus)
    total = vbus + sbus + mus
    if lufs(total) <= SILENT:  # no gain brings silence to a target
        raise JobError("the mix is silent, or under 0.4 s long: there is no loudness to set")
    progress(0.7, "master")
    limiting = None if job.clips else MAX_LIMITING
    mix, g = master(total, job.target_lufs, job.max_dbtp, limiting)
    gain = 10 ** (g / 20)
    files = {"mix": mix, "voice": vbus * gain, "music": mus * gain, "effects": sbus * gain}
    paths = {k: job.out_dir / f"{k}.wav" for k in files}
    for k, x in files.items():
        write_wav(paths[k], x)
    progress(1.0, "written")
    delivered = pcm24(mix) / PCM24_FULL
    loud, peak = lufs(delivered), true_peak(delivered)
    if peak > job.max_dbtp + CEILING_TOLERANCE:
        raise JobError(f"mix.wav peaks at {peak:.2f} dBTP, over the {job.max_dbtp:g} dBTP ceiling")
    flags = []
    if abs(loud - job.target_lufs) > TARGET_TOLERANCE:
        flags.append("target-lufs-missed")
    if np.abs(mix).max() > 1.0:
        flags.append("clipped")
    return {
        "deliverable": job.deliverable,
        "targetLufs": job.target_lufs,
        "lufs": round(loud, 2),
        "dbtp": round(peak, 2),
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
    except Exception as e:  # anything else still ends in a result the engine can read
        result = {"id": job_id, "ok": False, "error": f"{type(e).__name__}: {e}", "credits": 0}
    args.out.write_text(json.dumps(result, indent=2) + "\n")
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
