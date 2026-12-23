"""What cannot be mixed is refused in one sentence that names it, never with a Python error."""

import json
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
