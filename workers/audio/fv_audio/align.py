"""The align task: `uv run --project workers/audio align --in job.json --out result.json`. Any audio and
its text to words.json, with times in file seconds. One job aligns two minutes at most (LIMIT).
words.json is made whole or not at
all, and an existing one is never written over.

A mark standing alone (spoken.MARKS) is a word with no length, at the end of the word before it, and is
not given to the aligner."""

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
    spoken: dict[str, str]


def parse_job(inp: object, base: Path) -> AlignJob:
    """Reads the align task's `input`. Relative paths resolve against `base` (the job file's folder)."""
    o = _obj(inp, "input", ("audio", "lines", "window", "spoken", "outDir"))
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
        spoken=task.spoken(o),
    )


RATE = 16000  # the aligner hears 16 kHz
# The most one job aligns. Memory grows with the audio, and the model card's five minutes is not to be
# relied on: one run of
# 271 s of repeating speech answered with times wrong by up to two minutes. 209 s that did not repeat was
# accurate, so the cause is not known.
LIMIT = 120.0


SILENCE = 0.001  # -60 dBFS: audio with no sample above it holds no speech
STEP = 0.08  # the aligner's time step; a word may end this far past the audio


def heard(word: str, film: dict[str, str]) -> str:
    """What the aligner is told a script word sounds like: its spoken words when it has them."""
    form = spoken.lookup(word, film)
    return spoken.nfc(word if form is None or form.startswith("/") else form)


def tokenizer():
    """How the aligner splits a text into words, without loading it."""
    from mlx_audio.stt.models.qwen3_asr.qwen3_forced_aligner import ForceAlignProcessor

    return ForceAlignProcessor().tokenize_space_lang


def told(script: list[str], film: dict[str, str], keys: dict[str, str]) -> tuple[list[str], list[int]]:
    """What the aligner hears for each script word, and how many words of its own that is. Every key of
    input.spoken that cannot be used and every word with nothing to hear is named in one JobError; a mark
    standing alone has none and is allowed."""
    split = tokenizer()
    said, counts, bad, plain_word = [], [], {}, False
    for word in script:
        form = "" if word in spoken.MARKS else heard(word, film)
        # The aligner keeps only letters, digits and apostrophes, so one script word may be several or none.
        n = 0 if spoken.broken(form) else len(split(form))
        if n == 0 and word not in spoken.MARKS and spoken.nfc(word) not in bad:
            own = spoken.lookup(word, film)
            if spoken.broken(word):
                why = f"the word {word!r} holds a broken character"
            elif own is None or own.startswith("/"):
                why = f"the word {word!r} has no sound to align"
            else:
                why = f"the spoken form {own!r} of {word!r} has no sound to align: change it in input.spoken"
            bad[spoken.nfc(word)] = why
            plain_word |= why.startswith("the word")
        said.append(form)
        counts.append(n)
    if keys or bad:
        hint = "give its spoken words in input.spoken, or write it as it is said"
        raise spoken.refusal(keys, bad, hint if plain_word else None)
    if not any(counts):
        raise JobError("the script is only punctuation: there is nothing to align")
    return said, counts


def timed(script: list[str], counts: list[int], items: list, lasts: float, offset: float) -> list[dict]:
    """words.json: the aligner's words back on the script's, in file seconds."""
    spans: list[tuple[float, float] | None] = []
    at = 0
    for word, n in zip(script, counts):
        if n == 0:
            spans.append(None)
            continue
        start, end = items[at].start_time, items[at + n - 1].end_time
        at += n
        if end > lasts + STEP:
            raise JobError(
                f"the word {word!r} was placed at {offset + end:.2f} s, after the audio given ends at "
                f"{offset + lasts:.2f} s: the lines hold more than is said in it"
            )
        spans.append((min(start, lasts), min(end, lasts)))
    before = next(s for s in spans if s is not None)[0]  # where a mark that comes first goes
    words = []
    for i, (word, span) in enumerate(zip(script, spans)):
        start, end = span or (before, before)
        before = end
        words.append({"id": f"w{i}", "text": word, "start": round(offset + start, 3), "end": round(offset + end, 3)})
    return words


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
            "and give each part its own job, with input.window, the lines said inside it and its own outDir"
        )
    if abs(audio).max() < SILENCE:
        raise JobError(f"no sound to align: {job.audio} is silent there (nothing above -60 dBFS)")
    script = [w for line in job.lines for w in line.split()]
    models.offline()
    progress(0.0, "reading the script")
    with contextlib.redirect_stdout(sys.stderr):
        said, counts = told(script, *spoken.film(job.spoken))
    progress(0.1, "loading the aligner")
    with contextlib.redirect_stdout(sys.stderr):
        import numpy as np
        from mlx_audio.stt.utils import load_model

        models.release_freed_memory()
        model = load_model(folder)
    progress(0.3, "aligning")
    with contextlib.redirect_stdout(sys.stderr):
        text = " ".join(s for s, n in zip(said, counts) if n)
        items = list(model.generate(audio.astype(np.float32), text, language="English"))
    if len(items) != sum(counts):
        raise JobError(f"the aligner answered {len(items)} words for {sum(counts)}")
    words = timed(script, counts, items, len(audio) / RATE, start)
    content = json.dumps(words, indent=2, ensure_ascii=False) + "\n"
    task.create(path, lambda part: part.write_text(content, encoding="utf-8"), "words")
    progress(1.0, "written")
    return {"words": str(path), "count": len(words), "model": models.ALIGNER.repo, "revision": models.ALIGNER.revision}


def main(argv: list[str] | None = None) -> int:
    return task.main("align", "Find a text's words in audio.", lambda inp, base: run(parse_job(inp, base)), argv)


if __name__ == "__main__":
    sys.exit(main())
