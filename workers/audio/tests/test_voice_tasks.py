"""speak and align past their checks, with no model: what is refused, and how align's times become the
script's words (a stand-in aligner; ffmpeg decodes real audio)."""

import contextlib
import errno
import json
import os
import resource
import signal
import sys
import tomllib
import types
from pathlib import Path

import numpy as np
import pytest
from conftest import speechy, tone

import fv_audio.align
import fv_audio.audio_io
import fv_audio.models
import fv_audio.speak
import fv_audio.task
from fv_audio.audio_io import write_wav
from fv_audio.mix import JobError

WORKER = Path(__file__).resolve().parents[1]


@pytest.fixture
def present(monkeypatch, tmp_path):
    """The groups look installed and the engine home is empty."""
    monkeypatch.setattr("fv_audio.groups.importlib.util.find_spec", lambda m: m)
    monkeypatch.setenv("FRAMEVISE_HOME", str(tmp_path / "home"))
    return tmp_path


def fill(group: str) -> Path:
    model = fv_audio.models.MODELS[group]
    for name in model.files:
        path = model.folder() / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("{}")
    return model.folder()


def speak_job(tmp_path: Path, **fields):
    return fv_audio.speak.parse_job({"lines": ["One two."], "voice": "af_heart", "outDir": "out", **fields}, tmp_path)


def align_job(tmp_path: Path, **fields):
    return fv_audio.align.parse_job({"audio": "a.wav", "lines": ["One two."], "outDir": "out", **fields}, tmp_path)


@pytest.mark.parametrize("group, size", [("speaking", "342 MB"), ("aligning", "1277 MB")])
def test_a_missing_model_says_what_to_download_and_how_big_it_is(present, group, size):
    task, job = (fv_audio.speak, speak_job) if group == "speaking" else (fv_audio.align, align_job)
    with pytest.raises(JobError) as e:
        task.run(job(present))
    assert fv_audio.models.MODELS[group].repo in str(e.value)
    assert size in str(e.value) and f"fetch-models {group}" in str(e.value)
    assert not (present / "home").exists()


def test_the_revisions_are_full_commit_hashes():
    for model in fv_audio.models.MODELS.values():
        assert len(model.revision) == 40 and model.folder().name == model.revision


@pytest.mark.parametrize("name, text", [("tokenizer_config.json", '{"auto_map": {}}'), ("modeling_x.py", "")])
def test_a_model_folder_that_could_run_code_is_refused(present, name, text):
    (fill("aligning") / name).write_text(text)
    with pytest.raises(JobError, match="run its own code"):
        fv_audio.models.installed("aligning")


def test_a_voice_the_model_does_not_have_is_refused(present):
    fill("speaking")
    with pytest.raises(JobError, match="no such Kokoro voice: af_nobody"):
        fv_audio.speak.run(speak_job(present, voice="af_nobody"))


@pytest.mark.parametrize("task, job, name", [("speak", speak_job, "take.wav"), ("align", align_job, "words.json")])
def test_an_existing_output_is_never_written_over(present, task, job, name):
    (present / "out").mkdir()
    (present / "out" / name).write_text("kept")
    with pytest.raises(JobError, match="already holds"):
        getattr(fv_audio, task).run(job(present))
    assert (present / "out" / name).read_text() == "kept"


class Aligner:
    """Gives each token it is asked for half a second, and records what it heard."""

    during = staticmethod(lambda: None)  # what happens on the machine while the model runs

    class aligner_processor:
        @staticmethod
        def tokenize_space_lang(text: str) -> list[str]:
            return [c for c in ("".join(ch for ch in w if ch.isalnum()) for w in text.split()) if c]

    def generate(self, audio, text, language):
        self.samples, self.text = len(audio), text
        self.during()
        return [
            types.SimpleNamespace(start_time=i * 0.5, end_time=i * 0.5 + 0.4)
            for i in range(len(self.aligner_processor.tokenize_space_lang(text)))
        ]


@pytest.fixture
def aligner(present, monkeypatch):
    fill("aligning")
    write_wav(present / "a.wav", speechy(6.0))
    fake = Aligner()
    monkeypatch.setattr(fv_audio.models, "release_freed_memory", lambda: None)
    monkeypatch.setattr(fv_audio.align, "tokenizer", lambda: fake.aligner_processor.tokenize_space_lang)
    monkeypatch.setitem(sys.modules, "mlx_audio", types.ModuleType("mlx_audio"))
    monkeypatch.setitem(sys.modules, "mlx_audio.stt", types.ModuleType("mlx_audio.stt"))
    monkeypatch.setitem(sys.modules, "mlx_audio.stt.utils", types.SimpleNamespace(load_model=lambda _folder: fake))
    return fake


def test_the_aligner_hears_the_spoken_form_and_the_words_keep_the_scripts(present, aligner):
    out = fv_audio.align.run(align_job(present, lines=["Run nginx,", "then json."], window={"from": 1, "to": 5}))
    assert aligner.text == "Run engine X then json."  # a phoneme entry has no words to hear
    assert aligner.samples == 4 * 16000
    words = json.loads(Path(out["words"]).read_text())
    assert out["count"] == 4 and [w["text"] for w in words] == ["Run", "nginx,", "then", "json."]
    assert [w["id"] for w in words] == ["w0", "w1", "w2", "w3"]
    # nginx covers its two tokens, and times are file seconds: the window starts at 1.
    assert (words[1]["start"], words[1]["end"]) == (1.5, 2.4)


def test_a_word_the_aligner_would_drop_fails_by_name(present, aligner):
    with pytest.raises(JobError, match="'=>'"):
        fv_audio.align.run(align_job(present, lines=["a => b"]))
    assert not (present / "out").exists()


def test_a_window_past_the_audio_is_refused(present, aligner):
    with pytest.raises(JobError, match="ends after the audio"):
        fv_audio.align.run(align_job(present, window={"from": 0, "to": 7}))


def test_audio_over_the_limit_is_refused_and_a_window_of_it_is_not(present, aligner):
    write_wav(present / "long.wav", np.tile(speechy(1.0), 121))
    with pytest.raises(JobError, match=r"121 s of audio and one job aligns 120 s at most: cut it at a pause.*its own outDir"):
        fv_audio.align.run(align_job(present, audio="long.wav"))
    assert not (present / "out").exists()
    fv_audio.align.run(align_job(present, audio="long.wav", window={"from": 1, "to": 121}))
    assert aligner.samples == 120 * 16000


def test_the_lockfile_holds_no_gpl_espeak_and_the_approved_versions():
    lock = tomllib.loads((WORKER / "uv.lock").read_text())
    versions = {p["name"]: p.get("version") for p in lock["package"]}
    for name in ("phonemizer", "phonemizer-fork", "espeakng-loader", "docopt", "torch", "spacy-curated-transformers"):
        assert name not in versions, name
    approved = {"mlx-audio": "0.6.13", "misaki": "0.9.4", "spacy": "3.8.21", "num2words": "0.5.14", "en-core-web-sm": "3.8.0"}
    assert {n: versions.get(n) for n in approved} == approved


def test_words_placed_after_the_audio_fail_the_job_by_name(present, aligner):
    # Twelve words are placed over the first 5.9 s; the window holds 2 s of them.
    lines = ["a b c d e f g h i j k l"]
    with pytest.raises(JobError, match=r"'e' was placed at 3\.40 s, after the audio given ends at 3\.00 s"):
        fv_audio.align.run(align_job(present, lines=lines, window={"from": 1, "to": 3}))
    assert not (present / "out").exists()


def test_a_word_a_step_past_the_end_is_kept_at_the_end(present, aligner):
    out = fv_audio.align.run(align_job(present, window={"from": 0, "to": 0.85}))
    assert json.loads(Path(out["words"]).read_text())[1]["end"] == 0.85


def test_marks_alone_keep_their_entry_with_no_length_and_are_not_heard(present, aligner):
    out = fv_audio.align.run(align_job(present, lines=["— one - two ...", "three ?"], window={"from": 1, "to": 5}))
    assert aligner.text == "one two three"
    words = json.loads(Path(out["words"]).read_text())
    assert [(w["id"], w["text"], w["start"], w["end"]) for w in words] == [
        ("w0", "—", 1.0, 1.0),
        ("w1", "one", 1.0, 1.4),
        ("w2", "-", 1.4, 1.4),
        ("w3", "two", 1.5, 1.9),
        ("w4", "...", 1.9, 1.9),
        ("w5", "three", 2.0, 2.4),
        ("w6", "?", 2.4, 2.4),
    ]


def test_align_refuses_a_script_of_marks_alone(present, aligner):
    with pytest.raises(JobError, match="only punctuation"):
        fv_audio.align.run(align_job(present, lines=["— ..."]))


def test_align_hears_the_jobs_words_and_names_every_word_with_none_at_once(present, aligner):
    spoken = {"Medellín": "Med a yin", "=>": "gives", "nginx": "engine ex"}
    fv_audio.align.run(align_job(present, lines=["Medellín => nginx."], spoken=spoken))
    assert aligner.text == "Med a yin gives engine ex"
    with pytest.raises(JobError) as e:
        fv_audio.align.run(align_job(present, lines=["a ~ b |", "~ c"], spoken={"c": "!!"}, outDir="more"))
    message = str(e.value)
    assert message.index("'~'") < message.index("'|'") < message.index("'c'") and message.count("'~'") == 1
    assert "input.spoken" in message


@pytest.mark.parametrize("spoken", [{"Go": "go", "go.": "goh"}, {"—": "dash"}, {"-": "minus"}])
def test_an_unusable_spoken_key_is_refused(present, aligner, spoken):
    with pytest.raises(JobError, match="of input.spoken"):
        fv_audio.align.run(align_job(present, spoken=spoken))


def test_silent_audio_is_refused(present, aligner):
    write_wav(present / "quiet.wav", np.zeros(48000))
    with pytest.raises(JobError, match="is silent"):
        fv_audio.align.run(align_job(present, audio="quiet.wav"))
    assert not (present / "out").exists()


def test_a_lone_surrogate_leaves_no_file_behind(present, aligner):
    with pytest.raises(JobError, match="broken character"):
        fv_audio.align.run(align_job(present, lines=["one a\ud800b two"]))
    assert not (present / "out").exists()
    fv_audio.align.run(align_job(present))  # the folder is still free


def test_words_that_appear_while_the_model_runs_are_not_written_over(present, aligner):
    def someone_else():
        (present / "out").mkdir()
        (present / "out" / "words.json").write_text("someone else's")

    aligner.during = someone_else
    with pytest.raises(JobError, match="already holds words"):
        fv_audio.align.run(align_job(present))
    assert [p.name for p in (present / "out").iterdir()] == ["words.json"]
    assert (present / "out" / "words.json").read_text() == "someone else's"


@contextlib.contextmanager
def small_disk():
    """Writing past 2000 bytes of any file fails, as a full disk does. The limit is the whole process's, so
    hold it only around the code under test: pytest writes to its own log as soon as a test returns."""
    previous = signal.signal(signal.SIGXFSZ, signal.SIG_IGN)
    soft, hard = resource.getrlimit(resource.RLIMIT_FSIZE)
    try:
        resource.setrlimit(resource.RLIMIT_FSIZE, (2000, hard))
        yield
    finally:
        resource.setrlimit(resource.RLIMIT_FSIZE, (soft, hard))
        signal.signal(signal.SIGXFSZ, previous)


def test_a_full_disk_leaves_no_half_of_words_json(present, aligner):
    write_wav(present / "long.wav", speechy(40.0))
    with contextlib.ExitStack() as disk:
        aligner.during = lambda: disk.enter_context(small_disk())
        with pytest.raises(OSError):
            fv_audio.align.run(align_job(present, audio="long.wav", lines=["word " * 60]))
    assert list((present / "out").iterdir()) == []


def test_a_full_disk_leaves_no_half_of_a_take(tmp_path):
    with small_disk(), pytest.raises(OSError):
        fv_audio.task.create(tmp_path / "take.wav", lambda part: write_wav(part, np.zeros(24000), 24000), "a take")
    assert list(tmp_path.iterdir()) == []


def test_speak_never_writes_over_a_take_that_appears_while_it_runs(tmp_path):
    take = tmp_path / "take.wav"

    def write(part):
        part.write_text("mine")
        take.write_text("theirs")

    with pytest.raises(JobError, match="already holds a take"):
        fv_audio.task.create(take, write, "a take")
    assert take.read_text() == "theirs" and list(tmp_path.iterdir()) == [take]


@pytest.mark.parametrize("ref, linked", [("evil.T", False), ("sub/evil.T", True)])
def test_code_behind_an_escaped_key_or_a_linked_folder_is_refused(present, ref, linked):
    folder = fill("aligning")
    if linked:
        (present / "outside").mkdir()
        (present / "outside" / "evil.py").write_text("")
        (folder / "sub").symlink_to(present / "outside")
    (folder / "tokenizer_config.json").write_text('{"auto\\u005fmap": {"AutoTokenizer": ["%s", null]}}' % ref)
    with pytest.raises(JobError, match="run its own code"):
        fv_audio.models.installed("aligning")


@pytest.mark.parametrize("name, text", [("a/linked", None), ("x.PY", ""), ("broken.json", "{")])
def test_a_folder_that_cannot_be_checked_is_refused(present, name, text):
    path = fill("aligning") / name
    path.parent.mkdir(exist_ok=True)
    if text is None:
        path.symlink_to(present)
    else:
        path.write_text(text)
    with pytest.raises(JobError, match="run its own code"):
        fv_audio.models.installed("aligning")


def test_a_playlist_is_not_audio(tmp_path):
    write_wav(tmp_path / "seg.wav", speechy(1.0))
    playlist = "#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5,\nseg.wav\n"  # no end marker: ffmpeg waits
    for name in ("p.m3u8", "p.wav"):
        (tmp_path / name).write_text(playlist)
        with pytest.raises(fv_audio.audio_io.AudioError):
            fv_audio.audio_io.load(tmp_path / name)


def test_ffmpeg_is_stopped_at_the_time_limit(tmp_path, monkeypatch):
    write_wav(tmp_path / "a.wav", speechy(1.0))
    monkeypatch.setattr(fv_audio.audio_io, "LOAD_SECONDS", 0.001)
    with pytest.raises(fv_audio.audio_io.AudioError, match="did not finish in 0.001 s"):
        fv_audio.audio_io.load(tmp_path / "a.wav")


@pytest.fixture
def no_hard_links(monkeypatch):
    """os.link fails as it does on exFAT."""

    def refuse(*_a):
        raise OSError(errno.ENOTSUP, "Operation not supported")

    monkeypatch.setattr(os, "link", refuse)


def test_both_outputs_are_made_on_a_drive_with_no_hard_links(present, aligner, no_hard_links):
    out = fv_audio.align.run(align_job(present))
    assert json.loads(Path(out["words"]).read_text())[0]["text"] == "One"
    fv_audio.task.create(present / "take.wav", lambda part: write_wav(part, speechy(0.1)), "a take")
    assert (present / "take.wav").stat().st_size > 44 and not list(present.rglob("*.part"))


def test_without_hard_links_a_file_that_is_there_is_still_kept(tmp_path, no_hard_links):
    path = tmp_path / "take.wav"

    def write(part):
        part.write_text("mine")
        path.write_text("theirs")

    with pytest.raises(JobError, match="already holds a take"):
        fv_audio.task.create(path, write, "a take")
    assert path.read_text() == "theirs" and list(tmp_path.iterdir()) == [path]


def test_without_hard_links_a_failed_move_leaves_nothing(tmp_path, no_hard_links, monkeypatch):
    def fail(*_a):
        raise OSError(errno.EIO, "I/O error")

    monkeypatch.setattr(os, "replace", fail)
    with pytest.raises(OSError, match="I/O error"):
        fv_audio.task.create(tmp_path / "take.wav", lambda part: part.write_text("mine"), "a take")
    assert list(tmp_path.iterdir()) == []


def test_another_link_failure_is_not_worked_around(tmp_path, monkeypatch):
    def refuse(*_a):
        raise OSError(errno.EACCES, "Permission denied")

    monkeypatch.setattr(os, "link", refuse)
    with pytest.raises(OSError, match="Permission denied"):
        fv_audio.task.create(tmp_path / "take.wav", lambda part: part.write_text("mine"), "a take")
    assert list(tmp_path.iterdir()) == []


def test_a_model_folder_that_cannot_be_listed_is_refused(present):
    hidden = fill("aligning") / "sub"
    hidden.mkdir()
    hidden.chmod(0o111)
    try:
        with pytest.raises(JobError, match="run its own code"):
            fv_audio.models.installed("aligning")
    finally:
        hidden.chmod(0o755)


def test_a_spoken_form_the_aligner_cannot_hear_is_named(present, aligner):
    with pytest.raises(JobError, match="the spoken form '!!' of 'c' has no sound to align") as e:
        fv_audio.align.run(align_job(present, lines=["a c"], spoken={"c": "!!"}))
    assert "write it as it is said" not in str(e.value)


def test_an_amounts_words_keep_the_script_and_share_the_time_of_its_form(present, aligner):
    spoken = {"$2.5 million": "two point five million dollars"}
    out = fv_audio.align.run(align_job(present, lines=["It is $2.5 million."], spoken=spoken))
    assert aligner.text == "It is two point five million dollars"
    words = json.loads(Path(out["words"]).read_text())
    assert out["count"] == 4 and [(w["id"], w["text"], w["start"], w["end"]) for w in words] == [
        ("w0", "It", 0.0, 0.4),
        ("w1", "is", 0.5, 0.9),
        ("w2", "$2.5", 1.0, 1.8),
        ("w3", "million.", 1.8, 3.4),
    ]


@pytest.mark.parametrize(
    "spoken, why",
    [
        ({}, r"the amount '\$5\.' in the line 'Pay \$5\.' has no spoken form"),
        ({"$5": "/fˈIv/"}, "an amount's form is the words"),
        ({"$5": "5 USD"}, "an amount's form is the words"),
    ],
)
def test_align_refuses_an_amount_without_a_form_of_words(present, aligner, spoken, why):
    with pytest.raises(JobError, match=why):
        fv_audio.align.run(align_job(present, lines=["Pay $5."], spoken=spoken))
    assert not (present / "out").exists()


# A form made for one line, and two lines written after it.
EDITED = ["It costs $5 today.", "It raised $5 million.", "From $5 to 10m.", "Nothing to pay."]
AS_SAID = [
    {"line": "It costs $5 today.", "said": "It costs five dollars today."},
    {"line": "It raised $5 million.", "said": "It raised five dollars million."},
    {"line": "From $5 to 10m.", "said": "From five dollars to 10m."},
]


def test_align_lists_each_line_with_an_amount_as_it_is_said(present, aligner):
    write_wav(present / "long.wav", speechy(12.0))
    out = fv_audio.align.run(align_job(present, audio="long.wav", lines=EDITED, spoken={"$5": "five dollars"}))
    assert out["amounts"] == AS_SAID


def test_a_result_with_no_amount_has_no_list(present, aligner):
    assert "amounts" not in fv_audio.align.run(align_job(present))


@pytest.mark.parametrize("speed", [0.5, 0.79])
def test_speak_refuses_a_speed_align_places_words_wrongly_at(present, speed):
    with pytest.raises(JobError, match=f"input.speed {speed} is under 0.8"):
        fv_audio.speak.run(speak_job(present, speed=speed))
    assert not (present / "out").exists()


def test_speak_takes_the_slowest_speed_it_allows(present):
    with pytest.raises(JobError, match="fetch-models speaking"):  # past the speed, on to the model
        fv_audio.speak.run(speak_job(present, speed=0.8))


def placed(stretches, spans, pause):
    """The starts timed() gives stretches the aligner placed at `spans`, with one long pause."""
    items = [types.SimpleNamespace(start_time=a, end_time=b) for a, b in spans]
    words = fv_audio.align.timed(stretches, items, 4.0, 0.0, [{"from": pause[0], "to": pause[1]}])
    return [w["start"] for w in words]


THEN = [(["first."], "first.", 1), (["Then"], "Then", 1)]


@pytest.mark.parametrize(
    "span, pause, start",
    [
        ((1.0, 2.56), (1.17, 2.28), 2.28),  # the tail of the word before, then a long pause inside the word
        ((1.0, 2.56), (0.96, 2.28), 2.28),  # the pause begins a step before the start
        ((1.0, 2.56), (1.6, 2.28), 1.0),  # over 0.25 s of sound before it: that is the word's own
        ((1.0, 2.56), (1.17, 3.0), 1.0),  # no sound after it inside the word
        ((1.0, 2.1), (1.2, 2.0), 1.0),  # less sound after it than before: only a part lies across
        ((1.0, 2.56), (0.6, 1.5), 1.0),  # the word starts inside the pause: left as the aligner says
    ],
)
def test_a_word_moves_only_when_it_was_placed_across_a_long_pause(span, pause, start):
    assert placed(THEN, [(0.0, 1.0), span], pause) == [0.0, start]


def test_a_form_of_several_words_with_its_own_pause_does_not_move():
    assert placed([(["one,", "two"], "one, two", 2)], [(1.0, 1.2), (2.0, 2.5)], (1.2, 2.0))[0] == 1.0
    assert placed([(["10-20"], "10 to 20", 3)], [(1.0, 1.1), (1.1, 2.1), (2.1, 2.6)], (1.17, 2.0)) == [1.0]


def sentence(db: float, room: float | None) -> np.ndarray:
    """A tone with a 0.9 s pause from 0.5 s, then 0.3 s of a sound 30 dB under it, at `db` dB, and a
    room's noise at `room` dBFS under all of it."""
    x = tone(3.0, 220.0)
    x[int(0.5 * 48000) : int(1.4 * 48000)] = 0
    x[int(2.0 * 48000) : int(2.6 * 48000)] *= 10 ** (-30 / 20)
    x *= 10 ** (db / 20)
    if room is not None:
        x += np.random.default_rng(1).normal(0, 10 ** (room / 20), len(x))
    return x


@pytest.mark.parametrize("db", [0, -10, -20, -30])
def test_a_quiet_recording_has_the_pauses_of_a_loud_one(present, db):
    write_wav(present / "s.wav", sentence(db, None))
    heard = fv_audio.align.silences(fv_audio.audio_io.load(present / "s.wav", rate=16000))
    assert heard == [{"from": 0.5, "to": 1.4}]  # the soft sound is no pause at any level


@pytest.mark.parametrize("db, room", [(-25, -62), (-10, -55), (0, -40)])
def test_no_pause_is_told_when_the_room_is_too_near_the_voice(present, db, room):
    write_wav(present / "s.wav", sentence(db, room))
    assert fv_audio.align.silences(fv_audio.audio_io.load(present / "s.wav", rate=16000)) == []


@pytest.mark.parametrize("gap, starts", [((0.55, 1.1), 0.5), ((0.53, 0.95), 0.5)])
def test_align_leaves_a_word_the_pause_does_not_fit(present, aligner, gap, starts):
    # The stand-in places the second word at 0.5 to 0.9 s.
    audio = tone(2.0, 220.0)
    audio[int(gap[0] * 48000) : int(gap[1] * 48000)] = 0
    write_wav(present / "gap.wav", audio)
    out = fv_audio.align.run(align_job(present, audio="gap.wav"))
    assert json.loads(Path(out["words"]).read_text())[1]["start"] == starts


def test_align_moves_a_word_placed_across_a_pause_in_its_sound(present, aligner, monkeypatch):
    audio = tone(4.0, 220.0)
    audio[int(0.65 * 48000) : int(1.6 * 48000)] = 0
    write_wav(present / "gap.wav", audio)
    spans = ((0.0, 0.5), (0.5, 2.0))
    answer = [types.SimpleNamespace(start_time=a, end_time=b) for a, b in spans]
    monkeypatch.setattr(aligner, "generate", lambda *_a, **_k: answer)
    out = fv_audio.align.run(align_job(present, audio="gap.wav"))
    assert json.loads(Path(out["words"]).read_text())[1]["start"] == 1.6
