"""The transcript task: `uv run --project workers/audio transcript --in job.json --out result.json`. A
clip (any audio or video file) to transcript.json: its words with times, hesitation sounds marked, the
measured pauses, and one stretch of room tone, all in file seconds. No word is left out, and an existing
transcript.json is never written over.

The pauses are measured on the sound, not on the word times, which the model gives in 80 ms steps. The
rule is the footage lab's: 10 ms frames, the room's floor at the 8th percentile of their levels, a pause
where 20 ms or more stay under the floor + 8 dB, and room tone the longest 0.35 s or more under the
floor + 3 dB. Digital silence is a pause and is never room tone."""

import contextlib
import json
import re
import sys
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from . import models, task
from .audio_io import load
from .groups import require
from .mix import JobError, _obj, _path, progress

RATE = 16000  # the model hears 16 kHz
# The most the model reads at once, so that its memory does not grow with the clip. A longer clip is cut
# in its pauses and each piece read alone. mlx-audio's own overlapping pieces are not used: joining them
# lost words, fillers among them.
PIECE = 60.0
SILENCE = 0.001  # -60 dBFS: a clip with no sample above it holds no speech

FRAME = RATE // 100  # 10 ms
FLOOR_PERCENTILE = 8
PAUSE_OVER, PAUSE_FRAMES = 8.0, 2  # dB over the floor, and the shortest pause
TONE_OVER, TONE_FRAMES = 3.0, 35
TONE_TRIM = 3  # frames left off each end of the room tone, away from the sound around it
DIGITAL_SILENCE = -90.0  # dBFS: under this a frame holds no room at all

# Sounds of hesitation. Phrases such as "you know" are words like any other here: only reading can tell.
FILLERS = frozenset(("ah", "eh", "em", "er", "erm", "hmm", "mm", "uh", "uhm", "um", "umm"))


@dataclass(frozen=True)
class TranscriptJob:
    audio: Path
    out_dir: Path


def parse_job(inp: object, base: Path) -> TranscriptJob:
    """Reads the transcript task's `input`. Relative paths resolve against `base` (the job file's folder)."""
    o = _obj(inp, "input", ("audio", "outDir"))
    return TranscriptJob(
        audio=_path(o, "audio", "input", base), out_dir=task.out_dir(_path(o, "outDir", "input", base))
    )


def is_filler(word: str) -> bool:
    return re.sub(r"[^\w']", "", word.lower()) in FILLERS


def words_of(heard: list[tuple[float, float, list]]) -> list[dict]:
    """The words of each piece's tokens, on the clip's clock. A piece is where it starts, how long it
    lasts and its tokens, timed from its own start. A token that starts with a space starts a word, and no
    word reaches past its piece."""
    out = []
    for offset, lasts, tokens in heard:
        merged: list[list] = []
        for token in tokens:
            if not merged or token.text.startswith(" "):
                merged.append([token.text, token.start, token.end])
            else:
                merged[-1][0] += token.text
                merged[-1][2] = token.end
        for text, start, end in merged:
            if not (text := text.strip()):
                continue
            start = min(start, lasts)
            end = min(max(end, start), lasts)
            word = {"id": f"w{len(out)}", "text": text}
            word |= {"start": round(offset + start, 3), "end": round(offset + end, 3)}
            if is_filler(text):
                word["filler"] = True
            out.append(word)
    return out


def pieces(samples: int, pauses: list[dict]) -> list[tuple[int, int]]:
    """The stretches of samples the model reads one at a time: the whole clip when it is short enough,
    else cut in the middle of the longest pause in the second half of each PIECE, or at its end when that
    half has none. The last piece is a second long at least."""
    out, start, most = [], 0, int(PIECE * RATE)
    while samples - start > most:
        first, last = start + most // 2, min(start + most, samples - RATE)
        inside = [p for p in pauses if first <= (p["from"] + p["to"]) / 2 * RATE <= last]
        longest = max(inside, key=lambda p: p["to"] - p["from"], default=None)
        cut = last if longest is None else int((longest["from"] + longest["to"]) / 2 * RATE)
        out.append((start, cut))
        start = cut
    out.append((start, samples))
    return out


def _runs(mask: np.ndarray, at_least: int) -> list[tuple[int, int]]:
    """The stretches [first, past the last) of true frames that are `at_least` long."""
    edges = np.flatnonzero(np.diff(np.concatenate(([False], mask, [False])).astype(np.int8)))
    return [(int(a), int(b)) for a, b in zip(edges[::2], edges[1::2]) if b - a >= at_least]


def quiet(audio: np.ndarray) -> tuple[list[dict], dict | None]:
    """The pauses in the audio and its room tone (None when no stretch is long and quiet enough)."""
    frames = audio[: len(audio) // FRAME * FRAME].reshape(-1, FRAME)
    db = 20 * np.log10(np.maximum(np.sqrt(np.mean(frames**2, axis=1)), 1e-6))
    room = db > DIGITAL_SILENCE
    if not room.any():
        return [], None
    floor = np.percentile(db[room], FLOOR_PERCENTILE)

    def span(a: int, b: int) -> dict:
        return {"from": round(a * FRAME / RATE, 3), "to": round(b * FRAME / RATE, 3)}

    pauses = [span(a, b) for a, b in _runs(db < floor + PAUSE_OVER, PAUSE_FRAMES)]
    tones = _runs(room & (db < floor + TONE_OVER), TONE_FRAMES)
    if not tones:
        return pauses, None
    a, b = max(tones, key=lambda r: r[1] - r[0])
    return pauses, span(a + TONE_TRIM, b - TONE_TRIM)


def listener(folder: Path) -> Callable[[np.ndarray], list]:
    """Loads the model, and gives what turns audio into its tokens in order, each with a text, a start and
    an end."""
    import mlx.core as mx
    from mlx_audio.stt.utils import load_model

    models.release_freed_memory()
    model = load_model(folder, model_type="parakeet", strict=True)

    def tokens(audio: np.ndarray) -> list:
        result = model.generate(mx.array(audio.astype(np.float32)))
        return [token for sentence in result.sentences for token in sentence.tokens]

    return tokens


def run(job: TranscriptJob) -> dict:
    require("transcript", "transcribing")
    path = job.out_dir / "transcript.json"
    if path.exists():
        raise JobError(f"{path} already holds a transcript: give this one another folder")
    folder = models.installed("transcribing")
    audio = load(job.audio, rate=RATE)
    if not len(audio) or abs(audio).max() < SILENCE:
        raise JobError(f"no sound to transcribe: {job.audio} is silent (nothing above -60 dBFS)")
    models.offline()
    progress(0.0, "loading the model")
    with contextlib.redirect_stdout(sys.stderr):
        hear = listener(folder)
    pauses, tone = quiet(audio)
    heard = []
    for a, b in pieces(len(audio), pauses):
        progress(round(0.3 + 0.6 * a / len(audio), 3), "transcribing")
        piece = audio[a:b]
        if abs(piece).max() < SILENCE:  # nothing to hear, and a model may make words up from silence
            continue
        with contextlib.redirect_stdout(sys.stderr):
            heard.append((a / RATE, len(piece) / RATE, hear(piece)))
    words = words_of(heard)
    found = {"words": words, "pauses": pauses, **({"roomTone": tone} if tone else {})}
    content = json.dumps(found, indent=2, ensure_ascii=False) + "\n"
    task.create(path, lambda part: part.write_text(content, encoding="utf-8"), "a transcript")
    progress(1.0, "written")
    return {
        "transcript": str(path),
        "words": len(words),
        "fillers": sum("filler" in w for w in words),
        "model": models.PARAKEET.repo,
        "revision": models.PARAKEET.revision,
    }


def main(argv: list[str] | None = None) -> int:
    return task.main(
        "transcript", "A clip's words, pauses and room tone.", lambda inp, base: run(parse_job(inp, base)), argv
    )


if __name__ == "__main__":
    sys.exit(main())
