"""The transcript task with no model: its words, pauses, room tone and pieces, what it refuses, and the
verdicts and files the spec's Zod schema agrees on (a stand-in model; ffmpeg decodes real audio)."""

import json
import subprocess
import tomllib
import types
from pathlib import Path

import numpy as np
import pytest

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


@pytest.fixture
def model(present, monkeypatch):
    """An installed model that hears "So, uh, we" in every piece, and records the pieces it was given."""
    folder = fv_audio.models.PARAKEET.folder()
    folder.mkdir(parents=True)
    for name in fv_audio.models.PARAKEET.files:
        (folder / name).write_text("{}")
    heard: list[int] = []

    def hear(audio):
        heard.append(len(audio))
        return [
            token(" So", 0.1, 0.2),
            token(",", 0.2, 0.2),
            token(" uh", 0.3, 0.4),
            token(",", 0.4, 0.4),
            token(" w", 0.5, 0.6),
            token("e", 0.6, 0.7),
        ]

    monkeypatch.setattr(transcript, "listener", lambda _folder: hear)
    return heard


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


def test_a_pieces_words_are_on_the_clips_clock_and_none_reaches_past_its_piece():
    heard = [(0.0, 1.0, [token(" one", 0.9, 1.2)]), (1.0, 2.0, [token("two", 0.0, 0.4), token(" ", 0.5, 0.6)])]
    words = transcript.words_of(heard)
    # The second piece's first token has no space, and is still its own word.
    assert [(w["id"], w["text"], w["start"], w["end"]) for w in words] == [
        ("w0", "one", 0.9, 1.0),
        ("w1", "two", 1.0, 1.4),
    ]


@pytest.mark.parametrize("word", ["um", "Uh,", "erm…", "Mm.", "eh?", "Hmm"])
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


def test_a_clip_of_60_s_is_read_whole():
    assert transcript.pieces(60 * RATE, []) == [(0, 60 * RATE)]


def test_a_longer_clip_is_cut_in_the_longest_pause_of_each_second_half():
    pauses = [
        {"from": 10.0, "to": 15.0},  # longer, but in the first half
        {"from": 40.0, "to": 40.2},
        {"from": 50.0, "to": 51.0},
    ]
    assert transcript.pieces(100 * RATE, pauses) == [(0, int(50.5 * RATE)), (int(50.5 * RATE), 100 * RATE)]


@pytest.mark.parametrize("seconds", [60.001, 90.0, 120.0, 400.0])
def test_with_no_pause_the_pieces_still_cover_the_clip_in_60_s_at_most(seconds):
    total = int(seconds * RATE)
    got = transcript.pieces(total, [])
    assert got[0][0] == 0 and got[-1][1] == total
    assert all(a[1] == b[0] for a, b in zip(got, got[1:]))
    assert all(RATE <= b - a <= 60 * RATE for a, b in got)


# ---------------------------------------------------------------- the task


def test_a_clip_gives_its_words_pauses_and_room_tone(model, present):
    x = np.concatenate([noise(1.0, -20), noise(0.5, -55, seed=2), noise(1.0, -20)])
    out = transcript.run(clip(present, x))
    assert (out["words"], out["fillers"]) == (3, 1)
    assert out["revision"] == fv_audio.models.PARAKEET.revision
    found = json.loads(Path(out["transcript"]).read_text())
    assert [w["text"] for w in found["words"]] == ["So,", "uh,", "we"]
    assert spans(found["pauses"]) == [(1.0, 1.5)]
    assert found["roomTone"] == {"from": 1.03, "to": 1.47}


def test_a_long_clip_is_read_in_pieces_and_a_silent_piece_is_not_read(model, present):
    x = np.concatenate([noise(50, -20), np.zeros(70 * RATE), noise(20, -20)])
    out = transcript.run(clip(present, x))
    assert len(model) == 2 and max(model) <= 60 * RATE
    words = json.loads(Path(out["transcript"]).read_text())["words"]
    assert [w["id"] for w in words] == [f"w{i}" for i in range(6)]
    assert words[0]["start"] < 1 and words[3]["start"] > 100


def test_a_silent_clip_is_refused(model, present):
    with pytest.raises(JobError, match="silent"):
        transcript.run(clip(present, np.zeros(RATE)))
    assert not model and not (present / "out").exists()


def test_an_existing_transcript_is_never_written_over(model, present):
    (present / "out").mkdir()
    (present / "out" / "transcript.json").write_text("kept")
    with pytest.raises(JobError, match="already holds"):
        transcript.run(clip(present, noise(1.0, -20)))
    assert (present / "out" / "transcript.json").read_text() == "kept"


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


@pytest.mark.parametrize("room", [0.5, 0.25], ids=["with room tone", "without"])
def test_zod_takes_the_result_and_the_transcript_it_writes(model, present, room):
    x = np.concatenate([noise(1.0, -20), noise(room, -55, seed=2), noise(1.0, -20)])
    write_wav(present / "a.wav", x, RATE)
    result = call(present, BASE)
    assert result["ok"], result
    assert zod("TranscriptResult", [result]) == [True]
    found = json.loads((present / "out" / "transcript.json").read_text())
    assert ("roomTone" in found) == (room == 0.5)
    assert zod("Transcript", [found]) == [True]
