"""Clips cut from different takes of one voice come out at one loudness, however high each take peaks."""

import json
from pathlib import Path

import numpy as np
import pytest
from conftest import speechy, write_job

from fv_audio.audio_io import SR, load, write_wav
from fv_audio.loudness import lufs
from fv_audio.mix import main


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
