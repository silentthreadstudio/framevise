"""A full disk ends in one sentence and leaves nothing behind; many sound files fit under macOS's default
limit of 256 open files."""

import errno
import json
import resource
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
from conftest import speechy, tone, write_job

import fv_audio.follow
import fv_audio.mix
from fv_audio.audio_io import write_wav
from fv_audio.mix import main

FULL = OSError(errno.ENOSPC, "No space left on device")


def after(calls: int, real):
    """`real`, until it has been called `calls` times; then the disk is full."""
    left = [calls]

    def write(*args, **kwargs):
        if not left[0]:
            raise FULL
        left[0] -= 1
        return real(*args, **kwargs)

    return write


def ffmpeg_out_of_room(*args, **kwargs):
    return subprocess.CompletedProcess(args, 1, stderr=b"[out#0] Error writing trailer: No space left on device\n")


FAULTS = {
    "on the first temporary file": lambda m: m.setattr(fv_audio.follow.Track, "write", after(0, None)),
    "later, on a temporary file": lambda m: m.setattr(
        fv_audio.follow.Track, "write", after(4, fv_audio.follow.Track.write)
    ),
    "in ffmpeg": lambda m: m.setattr(fv_audio.follow.subprocess, "run", ffmpeg_out_of_room),
    "on the second wav": lambda m: m.setattr(fv_audio.mix, "save", after(1, fv_audio.mix.save)),
}


def said(tmp_path: Path, job: dict) -> tuple[int, dict]:
    code = main(["--in", str(write_job(tmp_path, job)), "--out", str(tmp_path / "result.json")])
    return code, json.loads((tmp_path / "result.json").read_text())


@pytest.mark.parametrize("fault", FAULTS)
def test_a_full_disk_is_one_sentence_and_leaves_nothing(tmp_path, job, monkeypatch, fault):
    FAULTS[fault](monkeypatch)
    code, result = said(tmp_path, job)
    error = result["error"]
    assert code == 1 and "the disk is full" in error and "free" in error, error
    assert "Error" not in error and "\n" not in error
    assert not (tmp_path / "out").exists()


def test_a_full_disk_leaves_an_earlier_mix_as_it_was(tmp_path, job, monkeypatch):
    assert said(tmp_path, job)[0] == 0
    before = {p.name: p.read_bytes() for p in (tmp_path / "out").iterdir()}
    FAULTS["on the second wav"](monkeypatch)
    job["input"]["deliverable"] = "short"
    assert said(tmp_path, job)[0] == 1
    assert {p.name: p.read_bytes() for p in (tmp_path / "out").iterdir()} == before


@pytest.mark.parametrize("part", ["effects", "takes"])
def test_300_sound_files_are_mixed_under_256_open_files(tmp_path, part):
    write_wav(tmp_path / "v.wav", speechy(3.0))
    for i in range(300):
        write_wav(tmp_path / f"t{i}.wav", tone(0.02, 300.0 + i) * np.hanning(960))
    inp = {"deliverable": "film", "duration": 4.0, "outDir": "out"}
    voice = {"file": "v.wav", "clips": [{"from": 0, "to": 3, "at": 0}], "words": [{"start": 0, "end": 3}]}
    if part == "effects":
        inp["voice"] = voice
        inp["effects"] = [{"file": f"t{i}.wav", "at": i * 0.01, "gainDb": -20} for i in range(300)]
    else:
        clips = [{"file": f"t{i}.wav", "from": 0, "to": 0.02, "at": i * 0.01} for i in range(300)]
        inp["voice"] = {**voice, "clips": clips}
    job = write_job(tmp_path, {"id": "job-1", "task": "mix", "input": inp})
    hard = resource.getrlimit(resource.RLIMIT_NOFILE)[1]
    r = subprocess.run(
        [sys.executable, "-m", "fv_audio.mix", "--in", str(job), "--out", str(tmp_path / "result.json")],
        preexec_fn=lambda: resource.setrlimit(resource.RLIMIT_NOFILE, (256, hard)),
        capture_output=True,
        text=True,
    )
    assert r.returncode == 0, (tmp_path / "result.json").read_text()
