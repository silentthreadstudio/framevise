"""speak and align past their checks, with no model: what is refused, and how align's times become the
script's words (a stand-in aligner; ffmpeg decodes real audio)."""

import json
import sys
import tomllib
import types
from pathlib import Path

import numpy as np
import pytest
from conftest import speechy

import fv_audio.align
import fv_audio.audio_io
import fv_audio.models
import fv_audio.speak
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

    class aligner_processor:
        @staticmethod
        def tokenize_space_lang(text: str) -> list[str]:
            return [c for c in ("".join(ch for ch in w if ch.isalnum()) for w in text.split()) if c]

    def generate(self, audio, text, language):
        self.samples, self.text = len(audio), text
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
    with pytest.raises(JobError, match=r"121 s of audio and one job aligns 120 s at most: cut it at a pause"):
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
