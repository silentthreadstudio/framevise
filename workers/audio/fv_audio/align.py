"""The align task: `uv run --project workers/audio align --in job.json --out result.json`. Any audio and
its text to words.json, with times in file seconds. One job aligns two minutes at most (LIMIT).
words.json is made whole or not at all, and an existing one is never written over.

A mark standing alone (spoken.MARKS) is not given to the aligner: it is a word with no length, at the
end of the word before it. Words said as one by a spoken form (spoken.units), a mark among them
included, share the time of that form by their length. As for speak, a currency amount needs a form."""

import contextlib
import json
import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from . import models, spoken, task
from .audio_io import load
from .groups import require
from .mix import JobError, Span, _obj, _path, _span, progress
from .transcript import DIGITAL_SILENCE, _runs, levels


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
# relied on: one run of 271 s of repeating speech answered with times wrong by up to two minutes. 209 s
# that did not repeat was accurate, so the cause is not known.
LIMIT = 120.0


SILENCE = 0.001  # -60 dBFS: audio with no sample above it holds no speech
STEP = 0.08  # the aligner's time step; a word may end this far past the audio
# The aligner can start a sentence's first word in the last sound of the one before, and end it after the
# pause between them. Such a word is moved to where the sound starts again. A pause is read against the
# take itself, so that a quiet recording has the pauses of a loud one.
LONG_PAUSE = 0.4
TAIL = 0.25  # the most sound before the pause that is taken as the end of the word before
SPEECH_PERCENTILE = 95  # the take's speech level, of its 10 ms frames that hold any sound
FLOOR_PERCENTILE = 8  # its noise floor, of all of them
UNDER_SPEECH = 35.0  # dB: a pause is this far under the speech
FLOOR_UNDER_SPEECH = 45.0  # dB: with a floor nearer the speech, silence and soft speech are not told apart


def heard(text: str, form: str | None) -> str:
    """What the aligner is told a stretch of the script sounds like: its spoken words when it has them."""
    return spoken.nfc(text if form is None or form.startswith("/") else form)


def tokenizer():
    """How the aligner splits a text into words, without loading it."""
    from mlx_audio.stt.models.qwen3_asr.qwen3_forced_aligner import ForceAlignProcessor

    return ForceAlignProcessor().tokenize_space_lang


def told(lines: list[str], film: dict[str, str], keys: dict[str, str]) -> list[tuple[list[str], str, int]]:
    """For each stretch of the script said as one: its words, what the aligner hears for it, and how many
    words of its own that is. Every key of input.spoken that cannot be used, every amount with no form and
    every word with nothing to hear is named in one JobError; a mark standing alone has none and is
    allowed."""
    split = tokenizer()
    stretches, bad, amount = [], {}, False
    refused: dict[str, bool] = {}  # each word, with whether input.spoken can give it a form
    for line in lines:
        words = line.split()
        line_units = spoken.units(words, film)
        for missing, after in spoken.unformed(words, line_units):
            bad.setdefault(("amount", spoken.nfc(missing)), spoken.no_form(missing, after, line))  # as speak does
            amount = True
        for start, end, own in line_units:
            text = " ".join(words[start:end])
            money = spoken.money(text)
            if money and own is None:
                continue
            fault = None if own is None else spoken.form_fault(own, text)
            said = "" if text in spoken.MARKS else heard(text, own)
            # The aligner keeps only letters, digits and apostrophes, so one script word may be several or none.
            n = 0 if spoken.broken(said) else len(split(said))
            why = None
            if fault:
                why = f"the spoken form {spoken.shown(own)!r} of {spoken.shown(text)!r} cannot be said: {fault}"
            elif n == 0 and text not in spoken.MARKS:
                if spoken.broken(text):
                    why = f"the word {spoken.shown(text)!r} holds a broken character"
                elif own is None or own.startswith("/"):
                    why = f"the word {spoken.shown(text)!r} has no sound to align"
                else:
                    quoted = f"{spoken.shown(own)!r} of {spoken.shown(text)!r}"
                    why = f"the spoken form {quoted} has no sound to align: change it in input.spoken"
            if why and spoken.nfc(text) not in bad:
                bad[spoken.nfc(text)] = why
                if why.startswith("the word"):
                    refused[text] = spoken.takes_form(text)
            stretches.append((words[start:end], said, n))
    if keys or bad:
        written = "write it as it is said"
        either = f"give its spoken words in input.spoken, or {written}"
        hints = [spoken.word_hint(refused, either, written)] if refused else []
        hints += [spoken.AMOUNT_HINT] if amount else []
        raise spoken.refusal(keys, bad, "; ".join(hints) or None)
    if not any(n for _, _, n in stretches):
        raise JobError("the script is only punctuation: there is nothing to align")
    return stretches


def silences(audio) -> list[dict]:
    """The long pauses in 16 kHz audio, in seconds from its start; none when its noise floor is too near
    its speech."""
    db = levels(audio)
    if not (db > DIGITAL_SILENCE).any():
        return []
    speech = np.percentile(db[db > DIGITAL_SILENCE], SPEECH_PERCENTILE)
    if speech - np.percentile(db, FLOOR_PERCENTILE) < FLOOR_UNDER_SPEECH:
        return []
    runs = _runs(db < speech - UNDER_SPEECH, round(LONG_PAUSE * 100))  # frames of 10 ms
    return [{"from": a / 100, "to": b / 100} for a, b in runs]


def timed(
    stretches: list[tuple[list[str], str, int]], items: list, lasts: float, offset: float, pauses: list[dict]
) -> list[dict]:
    """words.json: the aligner's words back on the script's, in file seconds. `pauses` are the long ones
    of the audio given (silences)."""
    spans: list[tuple[float, float] | None] = []
    at = 0
    for words, _, n in stretches:
        if n == 0:
            spans.append(None)
            continue
        start, end = items[at].start_time, items[at + n - 1].end_time
        at += n
        if end > lasts + STEP:
            word = spoken.shown(" ".join(words))
            raise JobError(
                f"the word {word!r} was placed at {offset + end:.2f} s, after the audio given ends "
                f"at {offset + lasts:.2f} s: the lines hold more than is said in it"
            )
        # Only one word heard as one: a spoken form of several has pauses of its own.
        if len(words) == 1 and n == 1:
            for p in pauses:
                before_it, after_it = p["from"] - start, end - p["to"]
                if -STEP <= before_it <= TAIL and after_it > max(before_it, 0):
                    start = p["to"]
        spans.append((min(start, lasts), min(end, lasts)))
    before = next(s for s in spans if s is not None)[0]  # where a mark that comes first goes
    out = []
    for (words, _, _), span in zip(stretches, spans):
        start, end = span or (before, before)
        before = end
        length, done = sum(map(len, words)), 0
        for word in words:
            begins = start + (end - start) * done / length
            done += len(word)
            ends = start + (end - start) * done / length
            out.append(
                {"id": f"w{len(out)}", "text": word, "start": round(offset + begins, 3), "end": round(offset + ends, 3)}
            )
    return out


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
    models.offline()
    progress(0.0, "reading the script")
    with contextlib.redirect_stdout(sys.stderr):
        film, keys = spoken.film(job.spoken)
        stretches = told(job.lines, film, keys)
    progress(0.1, "loading the aligner")
    with contextlib.redirect_stdout(sys.stderr):
        from mlx_audio.stt.utils import load_model

        models.release_freed_memory()
        model = load_model(folder)
    progress(0.3, "aligning")
    with contextlib.redirect_stdout(sys.stderr):
        text = " ".join(said for _, said, n in stretches if n)
        items = list(model.generate(audio.astype(np.float32), text, language="English"))
    count = sum(n for _, _, n in stretches)
    if len(items) != count:
        raise JobError(f"the aligner answered {len(items)} words for {count}")
    words = timed(stretches, items, len(audio) / RATE, start, silences(audio))
    content = json.dumps(words, indent=2, ensure_ascii=False) + "\n"
    task.create(path, lambda part: part.write_text(content, encoding="utf-8"), "words")
    progress(1.0, "written")
    out = {"words": str(path), "count": len(words), "model": models.ALIGNER.repo, "revision": models.ALIGNER.revision}
    if amounts := spoken.said_lines(job.lines, film):
        out["amounts"] = amounts
    if numbers := spoken.said_lines(job.lines, film, spoken.dashed):
        out["numbers"] = numbers
    return out


def main(argv: list[str] | None = None) -> int:
    return task.main("align", "Find a text's words in audio.", lambda inp, base: run(parse_job(inp, base)), argv)


if __name__ == "__main__":
    sys.exit(main())
