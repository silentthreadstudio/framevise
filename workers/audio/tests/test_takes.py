"""Clips cut from different takes of one voice come out at one loudness, however high each take peaks."""

import json
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
from conftest import speechy, write_job

from fv_audio import mix
from fv_audio.audio_io import SR, load, write_wav
from fv_audio.follow import Signal, Track
from fv_audio.loudness import lufs
from fv_audio.mix import closing_gains, main


def two_takes(tmp_path: Path, seconds: float = 3.0, spike: float = 8.0) -> dict:
    """An even take and one with a single knock far over its speech, which peak matching would leave
    that much quieter."""
    even, knocked = speechy(seconds, 1) * 0.1, speechy(seconds, 2) * 0.1
    knocked[int(0.5 * seconds * SR)] = np.abs(knocked).max() * spike
    write_wav(tmp_path / "even.wav", even)
    write_wav(tmp_path / "knocked.wav", knocked)
    second = seconds + 1.0
    return {
        "id": "job-1",
        "task": "mix",
        "input": {
            "deliverable": "film",
            "duration": second + seconds + 0.5,
            "outDir": str(tmp_path / "out"),
            "voice": {
                "file": "even.wav",
                "clips": [
                    {"from": 0, "to": seconds, "at": 0},
                    {"file": "knocked.wav", "from": 0, "to": seconds, "at": second},
                ],
                "words": [{"start": 0, "end": seconds}, {"start": second, "end": second + seconds}],
            },
        },
    }


def apart(tmp_path: Path, job: dict) -> float:
    """How far apart the two clips sit in the voice part, in LU."""
    code = main(["--in", str(write_job(tmp_path, job)), "--out", str(tmp_path / "result.json")])
    result = json.loads((tmp_path / "result.json").read_text())
    assert code == 0, result
    voice = load(Path(result["output"]["stems"]["voice"]), 2)
    clips = job["input"]["voice"]["clips"]
    a, b = (lufs(voice[int(c["at"] * SR) : int((c["at"] + c["to"] - c["from"]) * SR)]) for c in clips)
    return abs(a - b)


@pytest.mark.parametrize("seconds", [3.0, 0.45])
def test_two_takes_end_within_half_a_loudness_unit(tmp_path, seconds):
    assert apart(tmp_path, two_takes(tmp_path, seconds)) < 0.5


def test_a_take_whose_clip_is_too_short_to_measure_is_matched_over_the_whole_take(tmp_path):
    job = two_takes(tmp_path)
    job["input"]["voice"]["clips"][1]["to"] = 0.35  # too short for a loudness of its own
    code = main(["--in", str(write_job(tmp_path, job)), "--out", str(tmp_path / "result.json")])
    result = json.loads((tmp_path / "result.json").read_text())
    assert code == 0, result
    voice = load(Path(result["output"]["stems"]["voice"]), 2)
    rms = lambda x: 10 * np.log10((x**2).mean())  # noqa: E731
    assert abs(rms(voice[: int(0.35 * SR)]) - rms(voice[4 * SR : int(4.35 * SR)])) < 2.0


@pytest.mark.parametrize("knocked_first", [False, True])
def test_takes_that_the_limiter_moves_apart_are_brought_together_again(tmp_path, knocked_first):
    """A knock 12 dB over the speech, matched before the compressor and limiter, ends over 1 LU apart once
    they have taken it down. No take is lifted over the voice's peak limit to close the gap."""
    job = two_takes(tmp_path)
    even, other = speechy(3.0, 1) * 0.1, speechy(3.0, 2) * 0.1
    t = np.arange(int(0.03 * SR)) / SR
    knock = np.sin(2 * np.pi * 400 * t) * np.hanning(len(t)) * np.abs(other).max() * 10 ** (12 / 20)
    other[SR : SR + len(t)] += knock
    write_wav(tmp_path / "even.wav", other if knocked_first else even)
    write_wav(tmp_path / "knocked.wav", even if knocked_first else other)
    job["input"]["voice"]["words"] = [{"start": 0, "end": 3.0}, {"start": 4.0, "end": 7.0}]
    assert apart(tmp_path, job) < 0.5


def test_no_take_is_lifted_over_the_peak_limit():
    # the quieter take already peaks at the limit, so the other comes down to it
    gains = closing_gains({"a": -20.0, "b": -22.0}, {"a": -12.0, "b": -9.0}, first="a", ceil=-9.0)
    assert gains == {"a": -2.0, "b": 0.0}
    # with room over its peak, the quieter take comes up to the first and nothing comes down
    gains = closing_gains({"a": -20.0, "b": -22.0}, {"a": -12.0, "b": -12.0}, first="a", ceil=-9.0)
    assert gains == {"a": 0.0, "b": 2.0}
    assert {take: -12.0 + g <= -9.0 for take, g in gains.items()} == {"a": True, "b": True}


def test_takes_that_already_agree_are_left_as_they_are():
    assert closing_gains({"a": -20.0, "b": -20.5}, {"a": -12.0, "b": -12.0}, first="a", ceil=-9.0) == {}
    assert closing_gains({"a": -20.0}, {"a": -12.0}, first="a", ceil=-9.0) == {}


def test_a_take_too_short_to_measure_comes_down_with_the_first_one(monkeypatch):
    lengths = {"first": 2.0, "second": 2.0, "brief": 0.2}
    takes = {f: Signal(int(s * SR), lambda i, j: speechy(2.0, 1)[i:j] * 0.1) for f, s in lengths.items()}
    at = {"first": 0.0, "second": 2.5, "brief": 5.0}
    clips = [SimpleNamespace(file=f, at=at[f], start=0.0, end=s) for f, s in lengths.items()]
    voice = Track(6 * SR)
    voice.write(0, np.ones((voice.n, 2)))
    monkeypatch.setattr(mix, "closing_gains", lambda *_: {"first": -6.0, "second": -4.0})
    out = mix.match_again(voice, SimpleNamespace(clips=clips), takes, 0.0)
    assert 20 * np.log10(out.read(5 * SR, 5 * SR + 1)[0, 0]) == pytest.approx(-6.0)


@pytest.mark.parametrize("second", [(1.5, 3.5), (0.9, 1.1)], ids=["overlapping", "inside the first"])
def test_the_correction_does_not_step_where_clips_of_two_takes_overlap(monkeypatch, second):
    lengths = {"first": 2.0, "second": second[1] - second[0]}
    takes = {f: Signal(int(s * SR), lambda i, j: speechy(2.0, 1)[i:j] * 0.1) for f, s in lengths.items()}
    at = {"first": 0.0, "second": second[0]}
    clips = [SimpleNamespace(file=f, at=at[f], start=0.0, end=s) for f, s in lengths.items()]
    voice = Track(4 * SR)
    voice.write(0, np.ones((voice.n, 2)))
    monkeypatch.setattr(mix, "closing_gains", lambda *_: {"first": -3.0, "second": 3.0})
    db = 20 * np.log10(mix.match_again(voice, SimpleNamespace(clips=clips), takes, 0.0).read(0, voice.n)[:, 0])
    covered = int(max(2.0, second[1]) * SR)
    assert np.abs(np.diff(db[:covered])).max() < 0.01  # dB from one sample to the next
    assert db.min() >= -3.0 - 1e-9 and db.max() <= 3.0 + 1e-9  # no sample takes both gains
    assert db[0] == pytest.approx(-3.0)
    if second[1] > 2.0:
        assert db[int(2.5 * SR)] == pytest.approx(3.0)
