"""What cannot be mixed is refused in one sentence that names it, never with a Python error."""

import json
import subprocess
from pathlib import Path

import numpy as np
import pytest
from conftest import write_job

from fv_audio.audio_io import write_wav
from fv_audio.mix import main


def refused(tmp_path: Path, job: dict) -> str:
    code = main(["--in", str(write_job(tmp_path, job)), "--out", str(tmp_path / "result.json")])
    result = json.loads((tmp_path / "result.json").read_text())
    assert code == 1 and result["ok"] is False, result
    error = result["error"]
    assert "Error" not in error and "\n" not in error, error
    assert not (tmp_path / "out").exists()
    return error


def test_a_speech_clip_wholly_past_its_files_end_is_refused_by_name(tmp_path, job):
    job["input"]["voice"]["clips"].append({"from": 4.0, "to": 4.5, "at": 3.6})  # the take is 4 s
    error = refused(tmp_path, job)
    assert "input.voice.clips[1]" in error and "voice.wav" in error and "4 s" in error


def test_a_clip_that_runs_past_its_files_end_is_cut_there(tmp_path, job):
    job["input"]["voice"]["clips"][0]["to"] = 9.0
    assert main(["--in", str(write_job(tmp_path, job)), "--out", str(tmp_path / "result.json")]) == 0


def test_with_a_voice_an_empty_effect_file_is_refused_by_name(tmp_path, job):
    write_wav(tmp_path / "empty.wav", np.zeros(0))
    job["input"]["effects"].append({"file": "empty.wav", "at": 1.0, "gainDb": 0})
    error = refused(tmp_path, job)
    assert "input.effects[1]" in error and "empty.wav" in error


@pytest.mark.parametrize("voice", [True, False])
def test_a_film_shorter_than_one_sample_is_refused_by_name(tmp_path, job, voice):
    job["input"]["duration"] = 1e-5
    if not voice:
        del job["input"]["voice"]
    assert "input.duration" in refused(tmp_path, job)


ABSURD = {
    "input.targetLufs.film": lambda i: i.update(targetLufs={"film": 1e9}),
    "input.maxDbtp": lambda i: i.update(maxDbtp=1e9),
    "input.duck.db": lambda i: i.update(duck={"db": 1e9, "downMs": 250, "upMs": 500}),
    "input.duck.upMs": lambda i: i.update(duck={"db": 4, "downMs": 250, "upMs": 1e308}),
    "input.voice.clips[0].at": lambda i: i["voice"]["clips"][0].update(at=1e308),
    "input.voice.clips[0].to": lambda i: i["voice"]["clips"][0].update(to=1e308),
    "input.voice.words[0].end": lambda i: i["voice"]["words"][0].update(end=1e308),
    "input.music.from": lambda i: i["music"].update({"from": 1e308}),
    "input.effects[0].at": lambda i: i["effects"][0].update(at=-1e308),
    "input.effects[0].in": lambda i: i["effects"][0].update({"in": 1e308}),
    "input.effects[0].dur": lambda i: i["effects"][0].update(dur=1e308),
    "input.holds[0].to": lambda i: i["holds"][0].update(to=1e308),
    "input.sections[1].to": lambda i: i["sections"][1].update(to=1e308),
}


@pytest.mark.parametrize("name", ABSURD)
def test_an_absurd_number_is_refused_by_name(tmp_path, job, name):
    ABSURD[name](job["input"])
    assert name in refused(tmp_path, job)


def test_an_integer_too_large_for_a_float_is_refused_by_name(tmp_path, job):
    job["input"]["effects"][0]["at"] = 10**400
    assert "input.effects[0].at" in refused(tmp_path, job)


BROKEN = {"empty": b"", "text": b"not a sound at all\n", "a header only": b"RIFF\x24\x00\x00\x00WAVE"}


@pytest.mark.parametrize("content", BROKEN)
@pytest.mark.parametrize(
    "field", ["input.voice.file", "input.voice.clips[0].file", "input.music.file", "input.effects[0].file"]
)
def test_a_file_that_cannot_be_read_is_refused_with_the_jobs_field(tmp_path, job, content, field):
    (tmp_path / "broken.wav").write_bytes(BROKEN[content])
    inp = job["input"]
    holder = {
        "input.voice.file": inp["voice"],
        "input.voice.clips[0].file": inp["voice"]["clips"][0],
        "input.music.file": inp["music"],
        "input.effects[0].file": inp["effects"][0],
    }[field]
    holder["file"] = "broken.wav"
    error = refused(tmp_path, job)
    assert field in error and "broken.wav" in error


def noted(tmp_path: Path, job: dict) -> list[str]:
    assert main(["--in", str(write_job(tmp_path, job)), "--out", str(tmp_path / "result.json")]) == 0
    return json.loads((tmp_path / "result.json").read_text())["output"].get("notes", [])


def test_a_sound_file_cut_in_half_is_mixed_and_noted_once(tmp_path, job, sounds):
    whole = sounds["music"].read_bytes()
    (tmp_path / "half.wav").write_bytes(whole[: len(whole) // 2 + 1])
    job["input"]["music"]["file"] = "half.wav"
    notes = noted(tmp_path, job)
    assert len(notes) == 1 and "input.music.file" in notes[0] and "half.wav" in notes[0]


def test_a_start_past_a_files_end_is_noted(tmp_path, job):
    job["input"]["music"]["from"] = 60.0
    job["input"]["effects"][0]["in"] = 3.0
    music, effect = sorted(noted(tmp_path, job), reverse=True)
    assert "input.music.from" in music and "6 s" in music
    assert "input.effects[0].in" in effect and "0.08 s" in effect


def test_whole_files_have_no_notes(tmp_path, job):
    assert noted(tmp_path, job) == []


def piped_wav(path: Path, sounds, size: bytes | None = None) -> bytes:
    """The music as ffmpeg writes it to a pipe: it cannot go back to fill in the sizes."""
    args = ["ffmpeg", "-v", "error", "-i", str(sounds["music"]), "-c:a", "pcm_s16le", "-f", "wav", "-"]
    data = subprocess.run(args, capture_output=True, check=True).stdout
    at = data.index(b"data") + 4
    assert data[at : at + 4] == b"\xff" * 4
    data = data if size is None else data[:at] + size + data[at + 4 :]
    path.write_bytes(data)
    return data


@pytest.mark.parametrize("size", [None, b"\0" * 4], ids=["all ones", "zero"])
def test_a_whole_wav_written_to_a_pipe_has_no_note(tmp_path, job, sounds, size):
    piped_wav(tmp_path / "piped.wav", sounds, size)
    job["input"]["music"]["file"] = "piped.wav"
    assert noted(tmp_path, job) == []


def test_a_piped_wav_cut_inside_a_sample_is_still_noted(tmp_path, job, sounds):
    data = piped_wav(tmp_path / "piped.wav", sounds)
    half = data.index(b"data") + 8 + 4 * 48000 + 1
    (tmp_path / "piped.wav").write_bytes(data[:half])
    job["input"]["music"]["file"] = "piped.wav"
    notes = noted(tmp_path, job)
    assert len(notes) == 1 and "input.music.file" in notes[0]
