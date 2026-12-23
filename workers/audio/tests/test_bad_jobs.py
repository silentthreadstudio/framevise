"""Jobs the mix cannot honour end in an `ok:false` result, never a traceback or a misread `ok:true`."""

import json
from pathlib import Path

import numpy as np
import pytest
from conftest import write_job

import fv_audio.mix
from fv_audio.audio_io import load
from fv_audio.follow import Signal
from fv_audio.loudness import lufs, true_peak
from fv_audio.mix import main


def mix(tmp_path: Path, job: dict) -> tuple[int, dict]:
    out = tmp_path / "result.json"
    code = main(["--in", str(write_job(tmp_path, job)), "--out", str(out)])
    return code, json.loads(out.read_text())


def effect(key, value):
    return lambda i, _: i["effects"][0].__setitem__(key, value)


REFUSED = {
    "pan outside -1..1": (effect("pan", 2.0), "input.effects[0].pan"),
    "effect gain beyond +24 dB": (effect("gainDb", 10000), "input.effects[0].gainDb"),
    "negative effect in": (effect("in", -0.3), "input.effects[0].in"),
    "negative effect dur": (effect("dur", -0.4), "input.effects[0].dur"),
    "zero effect dur": (effect("dur", 0), "input.effects[0].dur"),
    "duration beyond the cap": (lambda i, _: i.__setitem__("duration", 1e9), "input.duration"),
    "negative hold start": (lambda i, _: i.__setitem__("holds", [{"from": -1.0, "to": 2.0}]), "input.holds[0]"),
    "negative section start": (lambda i, _: i.__setitem__("sections", [{"from": -1, "to": 5}]), "input.sections[0]"),
    "negative clip start": (
        lambda i, _: i["voice"].__setitem__("clips", [{"from": -1.0, "to": 2.0, "at": 0.5}]),
        "input.voice.clips[0]",
    ),
    "outDir names a file": (lambda i, s: i.__setitem__("outDir", str(s["voice"])), "input.outDir"),
    "compressor ratio over 20": (
        lambda i, _: i.__setitem__("voiceBus", {"ratio": 30, "attackMs": 5, "releaseMs": 120}),
        "input.voiceBus.ratio",
    ),
    "compressor release of 0 ms": (
        lambda i, _: i.__setitem__("voiceBus", {"ratio": 3, "attackMs": 5, "releaseMs": 0}),
        "input.voiceBus.releaseMs",
    ),
    "compressor attack under 0.01 ms": (
        lambda i, _: i.__setitem__("voiceBus", {"ratio": 3, "attackMs": 0, "releaseMs": 120}),
        "input.voiceBus.attackMs",
    ),
    "a field the spec does not know": (lambda i, _: i.__setitem__("voicebus", {}), "input has an unknown field"),
}


@pytest.mark.parametrize("case", REFUSED, ids=list(REFUSED))
def test_a_refused_input_is_an_error_result(tmp_path, job, sounds, case):
    mutate, field = REFUSED[case]
    mutate(job["input"], sounds)
    code, result = mix(tmp_path, job)
    assert code == 1
    assert result["ok"] is False and result["id"] == "job-1" and result["credits"] == 0
    assert field in result["error"]


def test_a_job_field_the_spec_does_not_know_is_an_error_result(tmp_path, job):
    job["extra"] = 1
    code, result = mix(tmp_path, job)
    assert code == 1
    assert result["ok"] is False and result["id"] == "job-1"
    assert "unknown field 'extra'" in result["error"]


def test_an_unexpected_failure_is_still_an_error_result(tmp_path, job, monkeypatch):
    def boom(_job):
        raise RuntimeError("the disk went away")

    monkeypatch.setattr(fv_audio.mix, "run", boom)
    code, result = mix(tmp_path, job)
    assert code == 1
    assert result == {"id": "job-1", "ok": False, "error": "RuntimeError: the disk went away", "credits": 0}


def test_an_unreachable_target_is_flagged_and_reports_the_file(tmp_path, job):
    job["input"]["targetLufs"] = {"film": -3}
    code, result = mix(tmp_path, job)
    out = result["output"]
    assert code == 0 and result["ok"] is True
    assert "target-lufs-missed" in out["flags"]
    assert out["lufs"] < -4.0
    assert abs(out["lufs"] - lufs(load(Path(out["mix"]), 2))) < 0.05


def test_a_reachable_target_has_no_flags(tmp_path, job):
    _, result = mix(tmp_path, job)
    assert result["output"]["flags"] == []


def test_a_clipped_file_is_flagged_and_its_peak_is_the_files(tmp_path, job):
    job["input"]["maxDbtp"] = 3.0
    job["input"]["targetLufs"] = {"film": -6}
    code, result = mix(tmp_path, job)
    out = result["output"]
    assert code == 0
    assert "clipped" in out["flags"]
    assert abs(out["dbtp"] - true_peak(load(Path(out["mix"]), 2))) < 0.1
    assert out["dbtp"] < 3.0


def test_a_file_over_the_ceiling_is_an_error_result(tmp_path, job, monkeypatch):
    unity = lambda x, _ceil: Signal(x.n, lambda i, j: np.ones(j - i))  # noqa: E731
    monkeypatch.setattr(fv_audio.mix, "limit", unity)  # a limiter that does nothing
    job["input"]["targetLufs"] = {"film": -8}
    code, result = mix(tmp_path, job)
    assert code == 1 and result["ok"] is False
    assert "dBTP" in result["error"] and "-2.3" in result["error"]
