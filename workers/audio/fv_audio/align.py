"""The align task: `uv run --project workers/audio align --in job.json --out result.json`. Any audio and
its text to words.json, with times in file seconds. One job aligns two minutes at most (LIMIT).
An existing words.json is never written over."""

import contextlib
import json
import sys
from dataclasses import dataclass
from pathlib import Path

from . import models, spoken, task
from .audio_io import load
from .groups import require
from .mix import JobError, Span, _obj, _path, _span, progress


@dataclass(frozen=True)
class AlignJob:
    audio: Path
    lines: list[str]
    window: Span | None  # file seconds; None is the whole file
    out_dir: Path


def parse_job(inp: object, base: Path) -> AlignJob:
    """Reads the align task's `input`. Relative paths resolve against `base` (the job file's folder)."""
    o = _obj(inp, "input", ("audio", "lines", "window", "outDir"))
    window = None
    if "window" in o:
        window = _span(o["window"], "input.window", lo=0.0)
        if window.end == window.start:
            raise JobError("input.window holds nothing")
    return AlignJob(
        audio=_path(o, "audio", "input", base),
        lines=task.lines(o),
        window=window,
        out_dir=task.out_dir(_path(o, "outDir", "input", base)),
    )


RATE = 16000  # the aligner hears 16 kHz
# The most one job aligns. Memory grows with the audio, and the model card's five minutes does not hold up:
# at 271 s it answered with times that were wrong by up to two minutes. Measured accurate to 174 s.
LIMIT = 120.0


def heard(word: str) -> str:
    """What the aligner is told a script word sounds like: the table's words when it has them."""
    form = spoken.lookup(word)
    return word if form is None or form.startswith("/") else form


def run(job: AlignJob) -> dict:
    require("align", "aligning")
    path = job.out_dir / "words.json"
    if path.exists():
        raise JobError(f"{path} already holds words: give this one another folder")
    folder = models.installed("aligning")
    audio = load(job.audio, rate=RATE)
    start = 0.0
    if job.window is not None:
        if job.window.end > len(audio) / RATE + 0.001:
            raise JobError(f"input.window ends after the audio, which lasts {len(audio) / RATE:.2f} s")
        start = job.window.start
        audio = audio[int(round(start * RATE)) : int(round(job.window.end * RATE))]
    if not len(audio):
        raise JobError(f"no sound to align in {job.audio}")
    if len(audio) > LIMIT * RATE:
        raise JobError(
            f"this is {len(audio) / RATE:.0f} s of audio and one job aligns {LIMIT:g} s at most: cut it at a pause "
            "and give each part its own job, with input.window and the lines said inside it"
        )
    script = [w for line in job.lines for w in line.split()]
    models.offline()
    progress(0.0, "loading the aligner")
    with contextlib.redirect_stdout(sys.stderr):
        import numpy as np
        from mlx_audio.stt.utils import load_model

        models.release_freed_memory()
        model = load_model(folder)
    said = [heard(w) for w in script]
    # The aligner keeps only letters, digits and apostrophes, so one script word may be several or none.
    counts = [len(model.aligner_processor.tokenize_space_lang(s)) for s in said]
    silent = next((w for w, n in zip(script, counts) if n == 0), None)
    if silent is not None:
        raise JobError(f"the word {silent!r} has no sound to align: write it as it is said")
    progress(0.3, "aligning")
    with contextlib.redirect_stdout(sys.stderr):
        items = list(model.generate(audio.astype(np.float32), " ".join(said), language="English"))
    if len(items) != sum(counts):
        raise JobError(f"the aligner answered {len(items)} words for {sum(counts)}")
    words, at = [], 0
    for i, (word, n) in enumerate(zip(script, counts)):
        first, last = items[at], items[at + n - 1]
        at += n
        words.append(
            {
                "id": f"w{i}",
                "text": word,
                "start": round(start + first.start_time, 3),
                "end": round(start + last.end_time, 3),
            }
        )
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(words, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    progress(1.0, "written")
    return {"words": str(path), "count": len(words), "model": models.ALIGNER.repo, "revision": models.ALIGNER.revision}


def main(argv: list[str] | None = None) -> int:
    return task.main("align", "Find a text's words in audio.", lambda inp, base: run(parse_job(inp, base)), argv)


if __name__ == "__main__":
    sys.exit(main())
