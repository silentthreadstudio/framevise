"""The speak task: `uv run --project workers/audio speak --in job.json --out result.json`. Script lines to
a Kokoro take (take.wav, 24 kHz mono). Every word is checked before the model is loaded, so a script
with a word Kokoro would skip makes no take. take.wav is made whole or not at all, and an existing one
is never written over."""

import contextlib
import json
import re
import sys
from dataclasses import dataclass
from pathlib import Path

from . import models, phonemes, spoken, task
from .audio_io import write_wav
from .groups import require
from .mix import JobError, _num, _obj, _path, progress

VOICE = r"[ab][fm]_[a-z]+"  # Kokoro's English voices: American or British, female or male
SPEED = (0.5, 2.0)  # what a job may say (the spec's bounds)
SLOWEST = 0.8  # under it, align can put a sentence's first words seconds early (README, "Slow speech")
RATE = 24000  # Kokoro's sample rate
PAUSE = 0.25  # seconds of silence for a piece of marks alone, which Kokoro would answer with a noise


@dataclass(frozen=True)
class SpeakJob:
    lines: list[str]
    voice: str
    speed: float
    out_dir: Path
    spoken: dict[str, str]


def parse_job(inp: object, base: Path) -> SpeakJob:
    """Reads the speak task's `input`. A relative outDir resolves against `base` (the job file's folder)."""
    o = _obj(inp, "input", ("lines", "voice", "speed", "spoken", "outDir"))
    voice = o.get("voice")
    if not isinstance(voice, str) or not re.fullmatch(VOICE, voice):
        raise JobError("input.voice must be a Kokoro English voice, such as af_heart")
    return SpeakJob(
        lines=task.lines(o),
        voice=voice,
        speed=_num(o, "speed", "input", 1.0, lo=SPEED[0], hi=SPEED[1]),
        out_dir=task.out_dir(_path(o, "outDir", "input", base)),
        spoken=task.spoken(o),
    )


def run(job: SpeakJob) -> dict:
    if job.speed < SLOWEST:
        raise JobError(
            f"input.speed {job.speed:g} is under {SLOWEST:g}: that slow, align can put words seconds from where "
            f"they are said, with no error. Give {SLOWEST:g} or more"
        )
    require("speak", "speaking")
    take = job.out_dir / "take.wav"
    if take.exists():
        raise JobError(f"{take} already holds a take: give this one another folder")
    folder = models.installed("speaking")
    pack = folder / "voices" / f"{job.voice}.safetensors"
    if not pack.is_file():
        raise JobError(f"no such Kokoro voice: {job.voice}")
    models.offline()
    progress(0.0, "reading the script")
    with contextlib.redirect_stdout(sys.stderr):  # stdout carries progress lines only
        english = phonemes.g2p(british=job.voice.startswith("b"))
        film, keys = spoken.film(job.spoken)
        vocab = json.loads((folder / "config.json").read_text(encoding="utf-8")).get("vocab")
        said = phonemes.script(english, job.lines, film, vocab, keys)
        pieces = [p for line in said for p in phonemes.chunks(line)]
    progress(0.2, "loading the voice")
    with contextlib.redirect_stdout(sys.stderr):
        import mlx.core as mx
        import numpy as np
        from mlx_audio.tts.utils import load_model

        models.release_freed_memory()
        model = load_model(folder, model_type="kokoro")
        voice = mx.load(str(pack))["voice"]
        audio = []
    for i, ps in enumerate(pieces):
        if not phonemes.sounds(ps):  # the one way to the model: a piece with no word never takes it
            audio.append(np.zeros(int(PAUSE * RATE)))
            continue
        unread = sorted({c for c in ps if c not in model.vocab})
        if unread:
            raise JobError(f"Kokoro cannot read the sounds {''.join(unread)!r}: check the spoken forms of this script")
        with contextlib.redirect_stdout(sys.stderr):
            out = model(ps, voice[len(ps) - 1], job.speed, return_output=True)
            audio.append(np.array(out.audio, np.float64).reshape(-1))
        progress(0.3 + 0.7 * (i + 1) / len(pieces), "speaking")
    task.create(take, lambda part: write_wav(part, np.concatenate(audio), RATE), "a take")
    out = {"take": str(take), "model": models.KOKORO.repo, "revision": models.KOKORO.revision}
    if amounts := spoken.said_lines(job.lines, film):
        out["amounts"] = amounts
    if numbers := spoken.said_lines(job.lines, film, spoken.dashed):
        out["numbers"] = numbers
    return out


def main(argv: list[str] | None = None) -> int:
    return task.main("speak", "Speak a script with Kokoro.", lambda inp, base: run(parse_job(inp, base)), argv)


if __name__ == "__main__":
    sys.exit(main())
