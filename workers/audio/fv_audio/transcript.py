"""The transcript task: `uv run --project workers/audio transcript --in job.json --out result.json`. A
clip (any audio or video file) to transcript.json: its words with times, hesitation sounds marked, the
measured pauses, one stretch of room tone, and the stretches with sound and no word. Times are seconds
from the start of the sound. An existing transcript.json is never written over.

The model can miss words. So after the clip is read, every stretch that sounds and has no word near it is
read again alone, and what still gives no word is listed as unheard. On a short sound the model also makes
words up, so a word of a second read is kept only when two reads, framed differently, both give it; where
only one does, the place is listed as unheard unless it overlaps a word in the transcript. Every word a
second read adds is marked unsure. Words the model piles on one moment, which it does when it runs out of
audio, are not taken as heard.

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
from .audio_io import FORMATS, AudioError, Hung, load, run_program
from .groups import require
from .mix import JobError, _obj, _path, progress

RATE = 16000  # the model hears 16 kHz
# The most the model reads at once. A longer clip is cut in its pauses and each piece read alone, none
# under half this. Reads of 60 s lost a quarter of the fillers on the footage lab's interview, and
# mlx-audio's own overlapping pieces lost words when they were joined.
PIECE = 20.0
LONGEST = 3600.0  # the longest clip one job reads: its audio is held in memory
SILENCE = 0.001  # -60 dBFS: a clip with no sample above it holds no speech

FRAME = RATE // 100  # 10 ms
FLOOR_PERCENTILE = 8
PAUSE_OVER, PAUSE_FRAMES = 8.0, 2  # dB over the floor, and the shortest pause
TONE_OVER, TONE_FRAMES = 3.0, 35
TONE_TRIM = 3  # frames left off each end of the room tone, away from the sound around it
DIGITAL_SILENCE = -90.0  # dBFS: under this a frame holds no room at all

# Sound with no word. A word covers its times and WORD_REACH each side, since the model gives them roughly.
WORD_REACH = 0.1
UNHEARD_BRIDGE = 0.3  # quieter moments this short do not end a stretch
UNHEARD_SOUND = 0.25  # the least sound, in one stretch, that is worth reading again
AROUND = 0.5  # how much of the clip a second read takes each side of a stretch, never into a word
FRAMING = 1.0  # the silence put each side of a stretch for the read that confirms it
AGREE = 0.3  # one word of the two reads: their times overlap, or their middles are this close
STEP = 0.08  # the model's time step
PILE = 3  # this many words in a row starting on one step are a pile

# Sounds of hesitation. Phrases such as "you know" are words like any other here: only reading can tell.
FILLERS = frozenset(("ah", "eh", "em", "er", "erm", "hm", "hmm", "mm", "uh", "uhm", "um", "umm"))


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
    word reaches past its piece. A word's times are those of its spoken tokens: the model puts a comma or a
    full stop in the pause after."""
    out = []
    for offset, lasts, tokens in heard:
        merged: list[list] = []
        for token in tokens:
            if not merged or token.text.startswith(" "):
                merged.append([token])
            else:
                merged[-1].append(token)
        for parts in merged:
            if not (text := "".join(p.text for p in parts).strip()):
                continue
            spoken = [p for p in parts if any(c.isalnum() for c in p.text)] or parts
            start = min(spoken[0].start, lasts)
            end = min(max(spoken[-1].end, start), lasts)
            word = {"id": "", "text": text, "start": round(offset + start, 3), "end": round(offset + end, 3)}
            if is_filler(text):
                word["filler"] = True
            out.append(word)
    return _numbered(out)


def _numbered(words: list[dict]) -> list[dict]:
    for i, word in enumerate(words):
        word["id"] = f"w{i}"
    return words


def pieces(samples: int, pauses: list[dict], longest_read: float | None = None) -> list[tuple[int, int]]:
    """The stretches of samples the model reads one at a time: the whole clip when it is short enough,
    else cut in the middle of the longest pause in the second half of each PIECE (or `longest_read`), or at
    its end when that half has none. No piece of a cut clip is under half of it: a short last one can read
    as nothing."""
    out, start, most = [], 0, int((longest_read or PIECE) * RATE)
    while samples - start > most:
        first, last = start + most // 2, min(start + most, samples - most // 2)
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


def _span(a: int, b: int) -> dict:
    """Frames [a, b) in seconds."""
    return {"from": round(a * FRAME / RATE, 3), "to": round(b * FRAME / RATE, 3)}


def _frames(span: dict, start: str = "from", end: str = "to", reach: float = 0.0) -> slice:
    return slice(max(0, round((span[start] - reach) * RATE / FRAME)), round((span[end] + reach) * RATE / FRAME))


def levels(audio: np.ndarray) -> np.ndarray:
    """The level of each 10 ms frame, in dBFS."""
    frames = audio[: len(audio) // FRAME * FRAME].reshape(-1, FRAME)
    return 20 * np.log10(np.maximum(np.sqrt(np.mean(frames**2, axis=1)), 1e-6))


def room_floor(db: np.ndarray) -> float | None:
    """The room's level in dBFS, from the frames' levels; None when no frame holds any sound."""
    room = db > DIGITAL_SILENCE
    return float(np.percentile(db[room], FLOOR_PERCENTILE)) if room.any() else None


def quiet(audio: np.ndarray) -> tuple[list[dict], dict | None]:
    """The pauses in the audio and its room tone (None when no stretch is long and quiet enough)."""
    db = levels(audio)
    if (floor := room_floor(db)) is None:
        return [], None
    room = db > DIGITAL_SILENCE
    pauses = [_span(a, b) for a, b in _runs(db < floor + PAUSE_OVER, PAUSE_FRAMES)]
    tones = _runs(room & (db < floor + TONE_OVER), TONE_FRAMES)
    if not tones:
        return pauses, None
    a, b = max(tones, key=lambda r: r[1] - r[0])
    return pauses, _span(a + TONE_TRIM, b - TONE_TRIM)


def unheard(audio: np.ndarray, pauses: list[dict], words: list[dict]) -> list[dict]:
    """The stretches that sound (are no pause) and have no word near them."""
    sounds = np.ones(len(audio) // FRAME, dtype=bool)
    for pause in pauses:
        sounds[_frames(pause)] = False
    covered = np.zeros_like(sounds)
    for word in words:
        covered[_frames(word, "start", "end", WORD_REACH)] = True
    loose = sounds & ~covered
    joined = loose.copy()
    for a, b in _runs(~loose, 1):
        if a and b < len(loose) and b - a <= UNHEARD_BRIDGE * RATE / FRAME and not covered[a:b].any():
            joined[a:b] = True
    least = UNHEARD_SOUND * RATE / FRAME
    return [_span(a, b) for a, b in _runs(joined, 1) if loose[a:b].sum() >= least]


def read(audio: np.ndarray, spans: list[tuple[int, int]], hear: Callable) -> list[dict]:
    """The words of each span of samples, each read alone."""
    heard = []
    for i, (a, b) in enumerate(spans):
        progress(round(0.3 + 0.5 * i / len(spans), 3), "transcribing")
        piece = audio[a:b]
        if abs(piece).max() < SILENCE:  # nothing to hear, and a model may make words up from silence
            continue
        with contextlib.redirect_stdout(sys.stderr):
            heard.append((a / RATE, len(piece) / RATE, hear(piece)))
    return words_of(heard)


def _plain(word: dict) -> str:
    return "".join(c for c in word["text"].lower() if c.isalnum())


def _middle(word: dict) -> float:
    return (word["start"] + word["end"]) / 2


def agreed(first: list[dict], second: list[dict]) -> tuple[list[dict], list[dict]]:
    """The words of the first read that the second also gives, about where the first puts them, and the
    words that only one of the two gives."""
    left, both, one = list(second), [], []
    for word in first:
        for other in left:
            overlap = word["start"] <= other["end"] and other["start"] <= word["end"]
            if _plain(word) == _plain(other) and (overlap or abs(_middle(word) - _middle(other)) <= AGREE):
                both.append(word)
                left.remove(other)
                break
        else:
            one.append(word)
    return both, one + left


def unpiled(words: list[dict], first: float = 0.0, last: float = float("inf")) -> tuple[list[dict], list[tuple]]:
    """The words without those piled on one moment, and each pile dropped. The model ends some reads with a
    row of words, real or invented, that all carry the same time. `first` and `last` are the sound read."""
    kept, dropped, head = [], [], 0
    for i in range(1, len(words) + 1):
        if i < len(words) and words[i]["start"] == words[head]["start"]:
            continue
        run = words[head:i]
        if len(run) >= PILE:
            at = _moment(run[0]["start"], max(w["end"] for w in run), first, last)
            dropped.append((at, _place(at["start"] - STEP, at["end"] + STEP)))
        else:
            kept += run
        head = i
    return kept, dropped


def _moment(start: float, end: float, first: float, last: float) -> dict:
    """The times of what was dropped, held inside the sound read: a word can be timed in the silence put
    around it."""
    return {"start": min(max(start, first), last), "end": min(max(end, first), last)}


def _refused(word: dict, first: float, last: float) -> tuple[dict, dict]:
    """A dropped word: its moment, and the place to list for it."""
    at = _moment(word["start"], word["end"], first, last)
    return at, _place(min(at["start"], last - STEP), max(at["end"], at["start"] + STEP))


def _place(start: float, end: float) -> dict:
    return {"from": round(start, 3), "to": round(end, 3)}


def _repeats(new: list[dict], words: list[dict]) -> bool:
    """Whether half of a second read's words, or more, are among the words just before or just after them.
    That is what it gives when the first read put those words early, and left their sound uncovered."""
    at, near = new[0]["start"], len(new) + 1
    before = [w for w in words if w["start"] < at]
    after = [w for w in words if w["start"] >= at]
    for side in (before[-near:], after[:near]):
        left = [_plain(w) for w in side]
        hits = 0
        for word in new:
            if _plain(word) in left:
                left.remove(_plain(word))
                hits += 1
        if 2 * hits >= len(new):
            return True
    return False


def _clear(word: dict, words: list[dict]) -> bool:
    return all(word["end"] <= w["start"] or word["start"] >= w["end"] for w in words)


def read_again(
    audio: np.ndarray, stretches: list[dict], words: list[dict], hear: Callable
) -> tuple[list[dict], list[tuple]]:
    """What a second read finds in the unheard stretches: the words, marked unsure, and the piles and other
    words it gave and did not keep, each as its moment and the place to list; a word outside a pile that
    overlaps a word already heard is left out of both. Each stretch is read with a little of the clip
    around it, never into a word already heard, and again with silence around that; a word is kept only when
    both reads give it, it is in no pile, and it does not repeat its neighbours."""
    known, found, doubted = list(words), [], []
    silence = np.zeros(int(FRAMING * RATE))
    for i, stretch in enumerate(stretches):
        progress(round(0.8 + 0.15 * i / len(stretches), 3), "reading what gave no word")
        before = max((w["end"] for w in known if w["end"] <= stretch["from"]), default=0.0)
        after = min((w["start"] for w in known if w["start"] >= stretch["to"]), default=len(audio) / RATE)
        first = int(max(before, stretch["from"] - AROUND) * RATE)
        last = int(min(after, stretch["to"] + AROUND) * RATE)
        part = audio[first:last]
        for a, b in pieces(len(part), quiet(part)[0], PIECE - 2 * FRAMING):
            piece = part[a:b]
            if abs(piece).max() < SILENCE:
                continue
            at, lasts = (first + a) / RATE, len(piece) / RATE
            with contextlib.redirect_stdout(sys.stderr):
                alone, piled = unpiled(words_of([(at, lasts, hear(piece))]), at, at + lasts)
                doubted += piled
                if not alone:
                    continue
                tokens = hear(np.concatenate([silence, piece, silence]))
            framed, piled = unpiled(words_of([(at - FRAMING, lasts + 2 * FRAMING, tokens)]), at, at + lasts)
            doubted += piled
            both, one = agreed(alone, framed)
            new = [w for w in both if _clear(w, known)]
            if new and _repeats(new, sorted(known, key=lambda w: w["start"])):
                new, one = [], one + new
            for word in new:
                word["unsure"] = True
            found += new
            known += new
            doubted += [_refused(w, at, at + lasts) for w in one if _clear(w, known)]
    return found, doubted


def joined(stretches: list[dict], lasts: float) -> list[dict]:
    """The stretches in order, held inside a clip that lasts `lasts` seconds, those that touch or overlap
    made one and empty ones dropped. A second read can time a word in the silence put around it."""
    out: list[dict] = []
    for stretch in sorted(stretches, key=lambda s: (s["from"], s["to"])):
        start, end = max(0.0, stretch["from"]), min(lasts, stretch["to"])
        if end <= start:
            continue
        if out and start <= out[-1]["to"]:
            out[-1]["to"] = max(out[-1]["to"], end)
        else:
            out.append({"from": start, "to": end})
    return out


def voice_level(audio: np.ndarray, words: list[dict]) -> float | None:
    """The middle level of the frames under the words, in dBFS; None when no word lasts a frame."""
    db = levels(audio)
    under = np.zeros(len(db), dtype=bool)
    for word in words:
        under[_frames(word, "start", "end")] = True
    return float(np.median(db[under])) if under.any() else None


def probe(path: Path) -> float:
    """The seconds the clip's first audio track starts after its picture (0 when it has no picture). A
    file with no sound, or that cannot be read at all, is a JobError in plain words."""
    if not path.is_file():
        raise JobError(f"no such clip: {path}")
    args = ["ffprobe", "-v", "error", "-format_whitelist", FORMATS, "-show_entries"]
    args += ["stream=codec_type,start_time:stream_disposition=attached_pic", "-of", "json", str(path)]
    try:
        done = run_program(args, f"reading {path.name}")
    except FileNotFoundError:
        raise JobError("ffprobe, which comes with ffmpeg, is not on the PATH") from None
    except Hung as e:
        raise JobError(str(e)) from None
    if done.returncode != 0:
        raise JobError(_broken(path))
    streams = json.loads(done.stdout).get("streams", [])
    sound = [s for s in streams if s.get("codec_type") == "audio"]
    if not sound:
        raise JobError(f"{path} has no sound: it holds no audio track")
    picture = [
        s for s in streams if s.get("codec_type") == "video" and not s.get("disposition", {}).get("attached_pic")
    ]
    return round(_starts(sound[0]) - _starts(picture[0]), 3) if picture else 0.0


def _starts(stream: dict) -> float:
    try:
        return float(stream["start_time"])
    except (KeyError, ValueError):
        return 0.0


def _broken(path: Path) -> str:
    return f"{path} cannot be read as audio or video: it is broken, or not a media file (a playlist is not one)"


def sound_of(path: Path) -> np.ndarray:
    """The clip's first audio track as one channel at RATE, LONGEST at most."""
    try:
        audio = load(path, rate=RATE, track=0, seconds=LONGEST + 1)
        if len(audio) > LONGEST * RATE:
            raise JobError(
                f"{path} is over {LONGEST / 60:g} minutes long, the most one transcript job reads: split it"
            )
        if len(audio) and abs(audio).max() < SILENCE:
            # Two channels in opposite phase cancel when mixed to one: take the louder of the two.
            both = load(path, channels=2, rate=RATE, track=0, seconds=LONGEST)
            audio = both[:, int(np.argmax(np.abs(both).max(axis=0)))]
    except Hung as e:
        raise JobError(str(e)) from None
    except AudioError:
        raise JobError(_broken(path)) from None
    if not len(audio) or abs(audio).max() < SILENCE:
        raise JobError(f"no sound to transcribe: {path} is silent (nothing above -60 dBFS)")
    return audio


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
    offset = probe(job.audio)
    audio = sound_of(job.audio)
    models.offline()
    progress(0.0, "loading the model")
    with contextlib.redirect_stdout(sys.stderr):
        hear = listener(folder)
    pauses, tone = quiet(audio)
    words, piled = unpiled(read(audio, pieces(len(audio), pauses), hear))
    again, doubted = read_again(audio, unheard(audio, pauses, words), words, hear)
    words = _numbered(sorted(words + again, key=lambda w: (w["start"], w["end"])))
    floor, voice = room_floor(levels(audio)), voice_level(audio, words)
    # Each pile and doubted word is listed unless a word added later is on its own moment. The place listed
    # may reach into a word beside it.
    places = [place for at, place in piled + doubted if _clear(at, again)]
    lasts = len(audio) * 1000 // RATE / 1000  # rounded down: no stretch ends after the clip
    about = {"unheard": joined(unheard(audio, pauses, words) + places, lasts), "soundOffset": offset}
    if floor is not None:
        about["noiseFloor"] = round(floor, 1)
    if voice is not None:
        about["voiceLevel"] = round(voice, 1)
    found = {"words": words, "pauses": pauses, **({"roomTone": tone} if tone else {}), **about}
    content = json.dumps(found, indent=2, ensure_ascii=False) + "\n"
    task.create(path, lambda part: part.write_text(content, encoding="utf-8"), "a transcript")
    progress(1.0, "written")
    return {
        "transcript": str(path),
        "words": len(words),
        "fillers": sum("filler" in w for w in words),
        "unsure": sum("unsure" in w for w in words),
        **about,
        "model": models.PARAKEET.repo,
        "revision": models.PARAKEET.revision,
    }


def main(argv: list[str] | None = None) -> int:
    return task.main(
        "transcript", "A clip's words, pauses and room tone.", lambda inp, base: run(parse_job(inp, base)), argv
    )


if __name__ == "__main__":
    sys.exit(main())
