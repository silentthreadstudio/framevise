"""The transcript task with no model: its words, pauses, room tone and pieces, what it refuses, and the
verdicts and files the spec's Zod schema agrees on (a stand-in model; ffmpeg decodes real audio)."""

import json
import shutil
import subprocess
import tomllib
import types
from pathlib import Path

import numpy as np
import pytest
from conftest import REAL_MODELS

import fv_audio.groups
import fv_audio.models
import fv_audio.transcript as transcript
from fv_audio.audio_io import write_wav
from fv_audio.mix import JobError

WORKER = Path(__file__).resolve().parents[1]
SPEC = WORKER.parents[1] / "packages" / "spec" / "src" / "workers" / "workers.ts"
RATE = transcript.RATE


def token(text: str, start: float, end: float):
    return types.SimpleNamespace(text=text, start=start, end=end)


def noise(seconds: float, db: float, seed: int = 1, rate: int = RATE) -> np.ndarray:
    """White noise at `db` RMS."""
    return np.random.default_rng(seed).normal(0, 10 ** (db / 20), int(round(seconds * rate)))


@pytest.fixture
def present(monkeypatch, tmp_path):
    """The groups look installed and the engine home is empty."""
    monkeypatch.setattr(fv_audio.groups.importlib.util, "find_spec", lambda m: m)
    monkeypatch.setenv("FRAMEVISE_HOME", str(tmp_path / "home"))
    return tmp_path


# The stand-in model's words: each is a burst of one pitch, so it hears what is in the audio it is given.
SAID = {500: " So", 700: " uh", 900: " we", 1100: " far", 1300: " aside"}


def burst(hz: int, seconds: float = 0.4) -> np.ndarray:
    return 0.2 * np.sin(2 * np.pi * hz * np.arange(int(seconds * RATE)) / RATE)


def bursts(audio: np.ndarray) -> list:
    """A token for each burst in the audio, named by its pitch."""
    loud = transcript.levels(audio) > -30
    out = []
    for a, b in transcript._runs(loud, 10):
        part = audio[a * transcript.FRAME : b * transcript.FRAME]
        hz = np.argmax(np.abs(np.fft.rfft(part))) * RATE / len(part)
        pitch = min(SAID, key=lambda p: abs(p - hz))
        out.append(token(SAID[pitch], a / 100, b / 100))
    return out


def room(seconds: float, seed: int = 2) -> np.ndarray:
    return noise(seconds, -55, seed=seed)


def speech(*pitches: int) -> np.ndarray:
    """Bursts with half a second of room before each and after the last."""
    parts = [room(0.5)]
    for i, hz in enumerate(pitches):
        parts += [burst(hz), room(0.5, seed=i + 3)]
    return np.concatenate(parts)


@pytest.fixture
def installed_model(present):
    folder = fv_audio.models.PARAKEET.folder()
    folder.mkdir(parents=True)
    for name in fv_audio.models.PARAKEET.files:
        (folder / name).write_text("{}")


@pytest.fixture
def model(installed_model, monkeypatch):
    """An installed stand-in model. `model.hear` may be replaced; `model.reads` holds each read's samples."""
    stand_in = types.SimpleNamespace(hear=bursts, reads=[])

    def hear(audio):
        stand_in.reads.append(len(audio))
        return stand_in.hear(audio)

    monkeypatch.setattr(transcript, "listener", lambda _folder: hear)
    return stand_in


def clip(folder: Path, x: np.ndarray) -> transcript.TranscriptJob:
    """A job for a clip holding `x` (at the model's rate)."""
    write_wav(folder / "a.wav", x, RATE)
    return transcript.parse_job({"audio": "a.wav", "outDir": "out"}, folder)


# ---------------------------------------------------------------- words


def test_tokens_become_words_with_ids_and_the_fillers_are_kept_and_marked():
    tokens = [token(" So", 0.1, 0.2), token(",", 0.2, 0.2), token(" U", 0.3, 0.4), token("m,", 0.4, 0.5)]
    assert transcript.words_of([(0.0, 5.0, tokens)]) == [
        {"id": "w0", "text": "So,", "start": 0.1, "end": 0.2},
        {"id": "w1", "text": "Um,", "start": 0.3, "end": 0.5, "filler": True},
    ]


def test_a_words_times_are_its_spoken_tokens_and_not_its_punctuations():
    # The model puts a full stop in the pause after the word, and an opening mark before it.
    tokens = [token(" ¿", 0.1, 0.2), token("y", 0.9, 1.0), token("es", 1.0, 1.2), token(".", 1.9, 2.0)]
    (word,) = transcript.words_of([(0.0, 5.0, tokens)])
    assert (word["text"], word["start"], word["end"]) == ("¿yes.", 0.9, 1.2)


def test_a_pieces_words_are_on_the_clips_clock_and_none_reaches_past_its_piece():
    heard = [(0.0, 1.0, [token(" one", 0.9, 1.2)]), (1.0, 2.0, [token("two", 0.0, 0.4), token(" ", 0.5, 0.6)])]
    words = transcript.words_of(heard)
    # The second piece's first token has no space, and is still its own word.
    assert [(w["id"], w["text"], w["start"], w["end"]) for w in words] == [
        ("w0", "one", 0.9, 1.0),
        ("w1", "two", 1.0, 1.4),
    ]


@pytest.mark.parametrize("word", ["um", "Uh,", "erm…", "Mm.", "eh?", "Hmm", "hm,"])
def test_a_hesitation_is_a_filler(word):
    assert transcript.is_filler(word)


@pytest.mark.parametrize("word", ["a", "you", "know", "'em", "umbrella", "ahead", "her", "—"])
def test_a_word_is_not(word):
    assert not transcript.is_filler(word)


# ---------------------------------------------------------------- pauses and room tone


def spans(found: list[dict]) -> list[tuple[float, float]]:
    return [(p["from"], p["to"]) for p in found]


def test_pauses_are_where_the_sound_drops_to_the_rooms_level():
    loud, room = noise(1.0, -20), noise(0.5, -55, seed=2)
    x = np.concatenate([loud, room, loud, noise(0.2, -55, seed=3), loud])
    pauses, tone = transcript.quiet(x)
    assert spans(pauses) == [(1.0, 1.5), (2.5, 2.7)]
    # The longest of them that is room tone, 30 ms off each end. The other is too short.
    assert tone == {"from": 1.03, "to": 1.47}


def test_digital_silence_is_a_pause_and_never_room_tone():
    loud = noise(1.0, -20)
    x = np.concatenate([np.zeros(RATE), loud, noise(0.4, -55, seed=2), loud])
    pauses, tone = transcript.quiet(x)
    assert spans(pauses) == [(0.0, 1.0), (2.0, 2.4)]
    assert tone == {"from": 2.03, "to": 2.37}


def test_a_drop_under_20_ms_is_no_pause():
    loud = noise(1.0, -20)
    x = np.concatenate([loud, noise(0.01, -55), loud, noise(0.02, -55), loud, noise(0.5, -55)])
    assert spans(transcript.quiet(x)[0])[:-1] == [(2.01, 2.03)]


def test_there_is_no_room_tone_when_no_pause_is_long_enough():
    loud = noise(1.0, -20)
    pauses, tone = transcript.quiet(np.concatenate([loud, noise(0.2, -55), loud]))
    assert spans(pauses) == [(1.0, 1.2)] and tone is None


@pytest.mark.parametrize("x", [np.zeros(RATE), noise(0.005, -20)])
def test_audio_with_no_frame_of_sound_has_no_room_to_measure(x):
    assert transcript.quiet(x) == ([], None)


# ---------------------------------------------------------------- pieces


def test_a_clip_of_20_s_is_read_whole():
    assert transcript.pieces(20 * RATE, []) == [(0, 20 * RATE)]


def test_a_longer_clip_is_cut_in_the_longest_pause_of_each_second_half():
    pauses = [
        {"from": 2.0, "to": 7.0},  # longer, but in the first half
        {"from": 12.0, "to": 12.2},
        {"from": 17.0, "to": 18.0},
    ]
    cut = int(17.5 * RATE)
    assert transcript.pieces(35 * RATE, pauses) == [(0, cut), (cut, 35 * RATE)]


@pytest.mark.parametrize("seconds", [20.001, 21.0, 30.0, 41.0, 50.0, 62.1, 400.0])
def test_no_piece_of_a_cut_clip_is_under_10_s_or_over_20(seconds):
    total = int(seconds * RATE)
    # A pause right by the end invites a short last piece: the lab clip cut at 47.9 of 50 s read as nothing.
    for pauses in ([], [{"from": seconds - 2.2, "to": seconds - 2.0}]):
        got = transcript.pieces(total, pauses)
        assert got[0][0] == 0 and got[-1][1] == total
        assert all(a[1] == b[0] for a, b in zip(got, got[1:]))
        assert all(10 * RATE <= b - a <= 20 * RATE for a, b in got), got


# ---------------------------------------------------------------- what the first read misses


def test_sound_with_no_word_near_it_is_unheard():
    pauses = [{"from": 0.0, "to": 1.0}, {"from": 1.4, "to": 3.0}, {"from": 3.6, "to": 4.0}]
    x = np.zeros(4 * RATE)
    word = {"start": 1.0, "end": 1.4}
    assert transcript.unheard(x, pauses, [word]) == [{"from": 3.0, "to": 3.6}]
    assert transcript.unheard(x, pauses, [word, {"start": 3.1, "end": 3.5}]) == []


def test_sound_broken_by_short_quiet_is_one_stretch_and_a_click_is_none():
    pauses = [{"from": 0.0, "to": 1.0}, {"from": 1.2, "to": 1.4}, {"from": 1.6, "to": 3.0}, {"from": 3.1, "to": 4.0}]
    assert transcript.unheard(np.zeros(4 * RATE), pauses, []) == [{"from": 1.0, "to": 1.6}]


def test_a_word_the_long_read_drops_is_found_by_reading_its_place_alone(model, present):
    model.hear = lambda audio: [t for t in bursts(audio) if len(audio) < 3.8 * RATE or t.text != " far"]
    out = transcript.run(clip(present, speech(500, 700, 1100, 900)))
    found = json.loads(Path(out["transcript"]).read_text())
    assert [w["text"] for w in found["words"]] == ["So", "uh", "far", "we"]
    assert [w["id"] for w in found["words"]] == ["w0", "w1", "w2", "w3"]
    assert found["words"][2]["start"] == pytest.approx(2.3, abs=0.02)
    assert [w.get("unsure") for w in found["words"]] == [None, None, True, None]  # only the second read's
    assert out["unsure"] == 1 and out["unheard"] == found["unheard"] == []


def test_sound_that_gives_no_word_twice_is_listed_as_unheard(model, present):
    model.hear = lambda audio: [t for t in bursts(audio) if t.text != " far"]
    out = transcript.run(clip(present, speech(500, 1100, 900)))
    assert out["words"] == 2
    (gap,) = out["unheard"]
    assert (gap["from"], gap["to"]) == pytest.approx((1.4, 1.8), abs=0.02)


def test_a_word_only_one_framing_gives_is_not_kept_and_its_place_is_listed(model, present):
    # Like the real model on a short sound: it says "Uh" to the bare stretch, and nothing when silence is
    # around it.
    def hear(audio):
        if len(audio) > 2.5 * RATE:
            return [t for t in bursts(audio) if t.text != " far"]
        bare = audio[: RATE // 10].any()
        return [t for t in bursts(audio) if t.text != " far"] + ([token(" Uh", 0.55, 0.65)] if bare else [])

    model.hear = hear
    out = transcript.run(clip(present, speech(500, 1100, 900)))
    assert (out["words"], out["fillers"]) == (2, 0)
    (gap,) = out["unheard"]
    assert gap["from"] <= 1.45 and gap["to"] >= 1.75


@pytest.mark.parametrize(
    "first, second, both, one",
    [
        ([("My", 9.96, 10.2)], [("my", 9.6, 10.16)], ["My"], []),
        ([("hum,", 8.3, 8.4)], [("hm,", 8.3, 8.4)], [], ["hum,", "hm,"]),
        ([("Ha", 1.0, 1.1), ("ha", 1.1, 1.2)], [], [], ["Ha", "ha"]),
        ([("no", 1.0, 1.2)], [("no", 3.0, 3.2)], [], ["no", "no"]),
    ],
)
def test_two_reads_agree_on_a_word_they_give_in_the_same_place(first, second, both, one):
    words = lambda read: [{"text": t, "start": a, "end": b} for t, a, b in read]
    got = transcript.agreed(words(first), words(second))
    assert [[w["text"] for w in part] for part in got] == [both, one]


def test_stretches_that_touch_are_one():
    spans = [{"from": 2.0, "to": 3.0}, {"from": 0.5, "to": 1.0}, {"from": 1.0, "to": 1.5}, {"from": 2.5, "to": 2.7}]
    assert transcript.joined(spans, 10.0) == [{"from": 0.5, "to": 1.5}, {"from": 2.0, "to": 3.0}]


def test_stretches_are_held_inside_the_clip_and_empty_ones_dropped():
    spans = [{"from": -0.9, "to": -0.04}, {"from": -0.2, "to": 0.3}, {"from": 5.9, "to": 6.2}, {"from": 6.12, "to": 6.2}]
    assert transcript.joined(spans, 6.0) == [{"from": 0.0, "to": 0.3}, {"from": 5.9, "to": 6.0}]


def test_a_word_timed_in_the_silence_put_before_the_clip_gives_no_stretch_before_the_clip(model, present):
    # The framed read says "Uh" in the added silence: on a 6 s cut of the lab clip this listed {0, -0.04}.
    def hear(audio):
        if len(audio) > 2.5 * RATE:
            return [t for t in bursts(audio) if t.text != " far"]
        framed = not audio[: RATE // 10].any()
        return [token(" Uh", 0.1, 0.18)] if framed else bursts(audio)

    model.hear = hear
    write_wav(present / "a.wav", np.concatenate([burst(1100), room(0.5), burst(500), room(1.0)]), RATE)
    result = call(present, BASE)
    assert result["ok"], result
    found = json.loads((present / "out" / "transcript.json").read_text())
    for stretch in found["unheard"]:
        assert 0 <= stretch["from"] < stretch["to"] <= 2.3
    assert zod("TranscriptResult", [result]) == [True] and zod("Transcript", [found]) == [True]


def test_a_second_read_that_repeats_the_word_before_it_adds_nothing(model, present):
    # The long read puts "far" 0.6 s early, in the quiet, and leaves its sound uncovered: a clip stopped in
    # mid-sentence gave "My mother My mother".
    def hear(audio):
        if len(model.reads) > 1:
            return bursts(audio)
        return [token(" far", 0.95, 1.05) if t.text == " far" else t for t in bursts(audio)]

    model.hear = hear
    out = transcript.run(clip(present, speech(500, 1100)))
    found = json.loads(Path(out["transcript"]).read_text())
    assert [w["text"] for w in found["words"]] == ["So", "far"]
    (gap,) = out["unheard"]
    assert (gap["from"], gap["to"]) == pytest.approx((1.4, 1.8), abs=0.02)


@pytest.mark.parametrize(
    "new, before, after, repeats",
    [
        ("My mother", "laughed My mother", "", True),
        ("Bye more", "By more", "", True),
        ("And if", "", "and if you do", True),
        ("Ah okay let me check", "better for everyone", "My father built", False),
        ("and nobody has touched it", "built that wall himself and", "", False),
    ],
)
def test_a_second_read_repeats_when_half_its_words_are_beside_it(new, before, after, repeats):
    words = lambda text, at: [{"text": t, "start": at + i / 10, "end": at + i / 10} for i, t in enumerate(text.split())]
    assert transcript._repeats(words(new, 5.0), words(before, 4.0) + words(after, 8.0)) is repeats


def test_words_piled_on_one_moment_are_not_given_as_heard(model, present):
    # Seven words in a row at 5.92 s, none of them said: the model ran out of audio.
    def hear(audio):
        pile = [token(f" {w}", 1.9, 1.9) for w in ("and", "we're", "not")]
        return bursts(audio) + (pile if len(model.reads) == 1 else [])

    model.hear = hear
    out = transcript.run(clip(present, speech(500, 1100)))
    found = json.loads(Path(out["transcript"]).read_text())
    assert [w["text"] for w in found["words"]] == ["So", "far"]
    (gap,) = out["unheard"]
    assert (gap["from"], gap["to"]) == pytest.approx((1.82, 1.98))


def test_two_words_on_one_moment_are_not_a_pile_and_a_piled_end_read_again_is_kept(model, present):
    words = [{"text": t, "start": a, "end": a} for t, a in (("a", 1.0), ("b", 1.0), ("c", 1.08))]
    assert transcript.unpiled(words) == (words, [])
    model.hear = lambda audio: (
        [token(f" {w}", 1.9, 1.9) for w in ("so", "uh", "we")] if len(model.reads) == 1 else bursts(audio)
    )
    out = transcript.run(clip(present, speech(500, 700)))
    found = json.loads(Path(out["transcript"]).read_text())
    assert [(w["text"], w["unsure"]) for w in found["words"]] == [("So", True), ("uh", True)]



@pytest.mark.parametrize("gap", [0.0, 0.04, 0.08])
def test_a_dropped_pile_is_listed_when_the_word_before_it_touches_it(model, present, gap):
    def hear(audio):
        if len(model.reads) > 1:
            return []
        pile = [token(f" {w}", 2.9, 2.9) for w in ("very", "happy", "then")]
        return [token(" we", 0.6, 1.4), token(" were", 1.5, 2.9 - gap), *pile]

    model.hear = hear
    out = transcript.run(clip(present, np.concatenate([room(0.5), noise(2.5, -20)])))
    found = json.loads(Path(out["transcript"]).read_text())
    assert [w["text"] for w in found["words"]] == ["we", "were"]
    assert any(u["from"] <= 2.9 <= u["to"] for u in out["unheard"]), out["unheard"]


@pytest.mark.parametrize("gap", [0.04, 0.08])
def test_a_dropped_pile_is_listed_when_the_word_after_it_touches_it(model, present, gap):
    def hear(audio):
        if len(model.reads) > 1:
            return []
        pile = [token(f" {w}", 1.5, 1.5) for w in ("very", "happy", "then")]
        return [token(" we", 0.6, 1.4), *pile, token(" were", 1.5 + gap, 2.9)]

    model.hear = hear
    out = transcript.run(clip(present, np.concatenate([room(0.5), noise(2.5, -20)])))
    assert any(u["from"] <= 1.5 <= u["to"] for u in out["unheard"]), out["unheard"]


def test_a_dropped_pile_is_not_listed_once_a_second_read_has_a_word_on_its_moment(model, present):
    def hear(audio):
        if len(model.reads) > 1:
            return bursts(audio)
        return [token(" So", 0.5, 0.9)] + [token(f" {w}", 1.6, 1.6) for w in ("uh", "we", "far")]

    model.hear = hear
    out = transcript.run(clip(present, speech(500, 700)))
    assert (out["words"], out["unheard"]) == (2, [])


@pytest.mark.parametrize("said", [("and", "we", "not"), ("Uh",)], ids=["a pile", "one word"])
def test_words_dropped_from_the_silence_put_after_the_clip_are_listed_at_its_end(model, present, said):
    # The long read drops "far"; the framed read of its place also says more in the silence added after it.
    def hear(audio):
        if len(model.reads) == 1:
            return [t for t in bursts(audio) if t.text != " far"]
        framed = not audio[: RATE // 10].any()
        late = len(audio) / RATE - 0.1
        return bursts(audio) + ([token(f" {w}", late, late) for w in said] if framed else [])

    model.hear = hear
    out = transcript.run(clip(present, speech(500, 1100)))
    assert out["words"] == 2
    (gap,) = out["unheard"]
    assert (gap["from"], gap["to"]) == pytest.approx((2.22, 2.3), abs=0.02)


def test_a_word_only_one_read_gives_on_the_start_of_the_next_word_is_listed(model, present):
    # The framed read of "far" also says "Uh" where "we" starts, with no length.
    def hear(audio):
        if len(model.reads) == 1:
            return [t for t in bursts(audio) if t.text != " far"]
        framed = not audio[: RATE // 10].any()
        late = len(audio) / RATE - 1.0
        return bursts(audio) + ([token(" Uh", late, late)] if framed else [])

    model.hear = hear
    out = transcript.run(clip(present, speech(500, 1100, 900)))
    assert out["words"] == 3
    assert any(u["from"] <= 2.3 <= u["to"] for u in out["unheard"]), out["unheard"]


# ---------------------------------------------------------------- the task


def test_a_clip_gives_its_words_pauses_room_tone_and_levels(model, present):
    out = transcript.run(clip(present, speech(500, 700, 900)))
    assert (out["words"], out["fillers"], out["unheard"], out["soundOffset"]) == (3, 1, [], 0.0)
    assert out["noiseFloor"] == pytest.approx(-55, abs=2) and out["voiceLevel"] == pytest.approx(-17, abs=1)
    assert out["revision"] == fv_audio.models.PARAKEET.revision
    found = json.loads(Path(out["transcript"]).read_text())
    assert [w["text"] for w in found["words"]] == ["So", "uh", "we"]
    assert spans(found["pauses"])[0] == (0.0, 0.5)
    assert found["roomTone"]["to"] - found["roomTone"]["from"] == pytest.approx(0.44, abs=0.02)
    assert {k: found[k] for k in ("unheard", "soundOffset", "noiseFloor", "voiceLevel")} == {
        k: out[k] for k in ("unheard", "soundOffset", "noiseFloor", "voiceLevel")
    }


def test_a_long_clip_is_read_in_pieces_of_20_s_and_a_silent_one_is_not_read(model, present):
    x = np.concatenate([speech(500), noise(18, -55), np.zeros(45 * RATE), noise(18, -55), speech(900)])
    out = transcript.run(clip(present, x))
    assert max(model.reads) <= 22 * RATE
    words = json.loads(Path(out["transcript"]).read_text())["words"]
    assert [(w["id"], w["text"]) for w in words] == [("w0", "So"), ("w1", "we")]
    assert words[0]["start"] < 1 and words[1]["start"] > 80


def test_a_silent_clip_is_refused(model, present):
    with pytest.raises(JobError, match="silent"):
        transcript.run(clip(present, np.zeros(RATE)))
    assert not model.reads and not (present / "out").exists()


def test_an_existing_transcript_is_never_written_over(model, present):
    (present / "out").mkdir()
    (present / "out" / "transcript.json").write_text("kept")
    with pytest.raises(JobError, match="already holds"):
        transcript.run(clip(present, speech(500)))
    assert (present / "out" / "transcript.json").read_text() == "kept"


def ffmpeg(*args) -> None:
    subprocess.run(["ffmpeg", "-v", "error", "-y", *map(str, args)], check=True)


VIDEO = ["-f", "lavfi", "-i", "testsrc=s=64x48:r=10:d=3"]


@pytest.mark.parametrize("late", [0.0, 1.5])
def test_a_videos_result_says_how_long_after_the_picture_its_sound_starts(model, present, late):
    write_wav(present / "a.wav", speech(500), RATE)
    ffmpeg(*VIDEO, "-itsoffset", late, "-i", present / "a.wav", "-c:v", "mpeg4", "-c:a", "pcm_s16le", present / "v.mov")
    out = transcript.run(transcript.parse_job({"audio": "v.mov", "outDir": "out"}, present))
    assert out["soundOffset"] == pytest.approx(late, abs=0.03)
    words = json.loads(Path(out["transcript"]).read_text())["words"]
    assert words[0]["start"] == pytest.approx(0.5, abs=0.02)  # times count from the sound


def test_a_clip_over_the_longest_is_refused_by_name_and_is_not_read_whole(model, present, monkeypatch):
    monkeypatch.setattr(transcript, "LONGEST", 1.0)
    job = clip(present, noise(30, -20))
    with pytest.raises(JobError, match=r"a\.wav is over 0\.0166667 minutes long"):
        transcript.run(job)
    assert len(fv_audio.audio_io.load(job.audio, rate=RATE, seconds=2.0)) == 2 * RATE
    assert not model.reads


def test_the_longest_clip_is_an_hour():
    assert transcript.LONGEST == 3600


@pytest.mark.parametrize(
    "name, says",
    [("nosound.mov", "has no sound: it holds no audio track"), ("broken.mp4", "cannot be read as audio or video"),
     ("text.wav", "cannot be read as audio or video"), ("none.wav", "no such clip")],
)
def test_a_file_that_cannot_be_transcribed_says_why_in_plain_words(model, present, name, says):
    ffmpeg(*VIDEO, "-c:v", "mpeg4", present / "nosound.mov")
    (present / "broken.mp4").write_bytes((present / "nosound.mov").read_bytes()[:400])
    (present / "text.wav").write_text("not audio")
    with pytest.raises(JobError) as e:
        transcript.run(transcript.parse_job({"audio": name, "outDir": "out"}, present))
    assert says in str(e.value) and name in str(e.value) and "ff" not in str(e.value).replace(str(present), "")


def test_stereo_in_opposite_phase_is_not_silent(model, present):
    write_wav(present / "a.wav", np.stack([speech(500), -speech(500)], 1), RATE)
    out = transcript.run(transcript.parse_job({"audio": "a.wav", "outDir": "out"}, present))
    assert out["words"] == 1


def test_a_missing_model_says_what_to_download_and_how_big_it_is(present):
    with pytest.raises(JobError) as e:
        transcript.run(clip(present, noise(1.0, -20)))
    assert "mlx-community/parakeet-tdt-0.6b-v3" in str(e.value)
    assert "2509 MB" in str(e.value) and "fetch-models transcribing" in str(e.value)
    assert not (present / "home").exists()


def test_a_missing_group_is_named(monkeypatch, tmp_path):
    monkeypatch.setattr(fv_audio.groups.importlib.util, "find_spec", lambda _m: None)
    with pytest.raises(JobError, match="needs the transcribing install group"):
        transcript.run(clip(tmp_path, noise(1.0, -20)))


def test_no_other_group_holds_the_transcribing_one():
    groups = tomllib.loads((WORKER / "pyproject.toml").read_text())["dependency-groups"]
    for name in ("aligning", "speaking"):
        assert "transcribing" not in str(groups[name])
    assert {m.repo for g, m in fv_audio.models.MODELS.items() if g != "transcribing"}.isdisjoint(
        {fv_audio.models.PARAKEET.repo}
    )


def test_the_notices_link_both_model_pages():
    notices = (WORKER / "NOTICES.md").read_text()
    for owner in ("nvidia", "mlx-community"):
        assert f"https://huggingface.co/{owner}/parakeet-tdt-0.6b-v3" in notices


def test_every_test_that_loads_a_real_model_waits_for_memory_pressure():
    opt_in = "os.environ.get(" + '"FV_AUDIO_MODELS")'
    loads = {p.name for p in Path(__file__).parent.glob("test_*.py") if opt_in in p.read_text()}
    assert loads == set(REAL_MODELS)


# ---------------------------------------------------------------- the spec

BASE = {"id": "job-1", "task": "transcript", "input": {"audio": "a.wav", "outDir": "out"}}


def job(**fields) -> dict:
    return {**BASE, "input": {**BASE["input"], **fields}}


CASES = {
    "the base job": (BASE, True),
    "no audio": (job(audio=""), False),
    "audio that is not a path": (job(audio=3), False),
    "no outDir": (job(outDir=""), False),
    "a model of its own": (job(model="whisper"), False),
    "a window": (job(window={"from": 0, "to": 1}), False),
    "another task": ({**BASE, "task": "align"}, False),
    "an unknown job field": ({**BASE, "extra": 1}, False),
}


def zod(schema: str, values: list) -> list[bool]:
    code = f"""
const spec = await import(process.argv[1]);
let text = "";
for await (const chunk of process.stdin) text += chunk;
console.log(JSON.stringify(JSON.parse(text).map((v) => spec.{schema}.safeParse(v).success)));
"""
    out = subprocess.run(
        ["node", "--input-type=module", "-e", code, SPEC.as_uri()],
        input=json.dumps(values),
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(out.stdout)


def call(tmp_path: Path, value: dict) -> dict:
    job_file, out = tmp_path / "job.json", tmp_path / "result.json"
    job_file.write_text(json.dumps(value))
    transcript.main(["--in", str(job_file), "--out", str(out)])
    return json.loads(out.read_text())


def test_zod_and_the_worker_give_every_job_the_same_verdict(tmp_path, monkeypatch):
    monkeypatch.setattr(transcript, "run", lambda _job: {"stubbed": True})
    want = [ok for _, ok in CASES.values()]
    assert [call(tmp_path, value)["ok"] for value, _ in CASES.values()] == want
    assert zod("TranscriptJob", [value for value, _ in CASES.values()]) == want


@pytest.mark.parametrize("between", [0.5, 0.2], ids=["with room tone", "without"])
def test_zod_takes_the_result_and_the_transcript_it_writes(model, present, between):
    x = np.concatenate([burst(500, 1.0), room(between), burst(900, 1.0)])
    write_wav(present / "a.wav", x, RATE)
    result = call(present, BASE)
    assert result["ok"], result
    assert zod("TranscriptResult", [result]) == [True]
    found = json.loads((present / "out" / "transcript.json").read_text())
    assert ("roomTone" in found) == (between == 0.5)
    assert zod("Transcript", [found]) == [True]
