"""Jobs the mix cannot honour end in an `ok:false` result, never a traceback or a misread `ok:true`."""

import json
from pathlib import Path

import pytest
from conftest import write_job

import fv_audio.mix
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
}


@pytest.mark.parametrize("case", REFUSED, ids=list(REFUSED))
def test_a_refused_input_is_an_error_result(tmp_path, job, sounds, case):
    mutate, field = REFUSED[case]
    mutate(job["input"], sounds)
    code, result = mix(tmp_path, job)
    assert code == 1
    assert result["ok"] is False and result["id"] == "job-1" and result["credits"] == 0
    assert field in result["error"]


def test_an_unexpected_failure_is_still_an_error_result(tmp_path, job, monkeypatch):
    def boom(_job):
        raise RuntimeError("the disk went away")

    monkeypatch.setattr(fv_audio.mix, "run", boom)
    code, result = mix(tmp_path, job)
    assert code == 1
    assert result == {"id": "job-1", "ok": False, "error": "RuntimeError: the disk went away", "credits": 0}
