"""Music that is not under the voice for most of it never sets its level from the little that is."""

import json
from pathlib import Path

import numpy as np
import pytest
from conftest import speechy, tone, write_job

from fv_audio.audio_io import SR, load, write_wav
from fv_audio.loudness import kweight, lufs
from fv_audio.mix import main

VOICE_END = 8.3  # the last word ends here, and so does the voice


def film(tmp_path: Path, bed: np.ndarray) -> dict:
    write_wav(tmp_path / "voice.wav", speechy(VOICE_END - 0.5))
    write_wav(tmp_path / "bed.wav", np.stack([bed, bed], 1))
    return {
        "id": "job-1",
        "task": "mix",
        "input": {
            "deliverable": "film",
            "duration": 14.0,
            "outDir": str(tmp_path / "out"),
            "voice": {
                "file": "voice.wav",
                "clips": [{"from": 0, "to": VOICE_END - 0.5, "at": 0.5}],
                "words": [{"start": 0.5, "end": VOICE_END}],
            },
            "music": {"file": "bed.wav"},
            "sections": [{"from": 0, "to": 14}],
        },
    }


def parts(tmp_path: Path, job: dict) -> tuple[np.ndarray, np.ndarray]:
    code = main(["--in", str(write_job(tmp_path, job)), "--out", str(tmp_path / "result.json")])
    result = json.loads((tmp_path / "result.json").read_text())
    assert code == 0, result
    stems = result["output"]["stems"]
    return load(Path(stems["voice"]), 2), load(Path(stems["music"]), 2)


def level(x: np.ndarray, t0: float, t1: float) -> float:
    """The K-weighted level of any stretch, however short: loudness without its 400 ms blocks and gates."""
    y = kweight(x)[int(t0 * SR) : int(t1 * SR)]
    return -0.691 + 10 * np.log10((y**2).sum(axis=1).mean() + 1e-20)


def bed_from(start: float, stop: float = 14.0) -> np.ndarray:
    x = tone(14.0, 220.0, -12)
    x[: int(start * SR)] = 0.0
    x[int(stop * SR) :] = 0.0
    return x


@pytest.mark.parametrize("before", [0.2, 0.05, 1.0])
def test_music_that_enters_as_the_voice_ends_stays_ten_under_it(tmp_path, before):
    voice, music = parts(tmp_path, film(tmp_path, bed_from(VOICE_END - before)))
    both = (VOICE_END - before, VOICE_END)
    said = lufs(voice[int(0.5 * SR) : int(VOICE_END * SR)])
    there = level(voice, VOICE_END - max(before, 0.4), VOICE_END)
    assert min(said, there) - level(music, *both) >= 10.0
    # and afterwards it is heard, at a level under the voice's own
    assert 3.0 < said - level(music, VOICE_END + 1.0, 14.0) < 12.0


def test_music_silent_under_the_voice_keeps_a_level_of_its_own(tmp_path):
    bed = bed_from(VOICE_END + 1.0)
    voice, music = parts(tmp_path, film(tmp_path, bed))
    assert 3.0 < lufs(voice) - level(music, VOICE_END + 2.0, 14.0) < 12.0


def test_music_all_but_silent_under_the_voice_is_not_raised_without_end(tmp_path):
    bed = bed_from(0.0)
    bed[: int((VOICE_END + 1.0) * SR)] *= 10 ** (-55 / 20)  # a floor, far under the tune that follows
    voice, music = parts(tmp_path, film(tmp_path, bed))
    assert level(music, VOICE_END + 2.0, 14.0) - lufs(voice) < 6.0


def test_music_that_stops_early_in_the_voice_is_not_lifted(tmp_path):
    voice, music = parts(tmp_path, film(tmp_path, bed_from(0.0, 1.0)))
    said = lufs(voice[int(0.5 * SR) : int(VOICE_END * SR)])
    assert said - level(music, 0.5, 1.0) >= 10.0


@pytest.mark.parametrize("word,bed", [(0.3, 0.0), (0.6, 0.75), (0.3, 0.75)])
def test_music_under_a_very_short_voice_is_neither_lost_nor_raised_without_end(tmp_path, word, bed):
    """Under 0.4 s of anything has no loudness: the little that meets must not set the level."""
    job = film(tmp_path, bed_from(bed))
    job["input"]["voice"]["clips"][0] = {"from": 0, "to": word, "at": 0.5}
    job["input"]["voice"]["words"] = [{"start": 0.5, "end": 0.5 + word}]
    voice, music = parts(tmp_path, job)
    assert np.abs(voice).max() > 0.05
    assert -3.0 < lufs(voice) - level(music, 3.0, 14.0) < 15.0


def test_a_section_the_music_barely_reaches_is_not_ducked_deeper(tmp_path):
    job = film(tmp_path, bed_from(2.8))
    job["input"]["sections"] = [{"from": 0, "to": 3.0}, {"from": 3.0, "to": 14}]
    _, music = parts(tmp_path, job)
    assert abs(level(music, 2.85, 2.95) - level(music, 4.0, 5.0)) < 2.0
