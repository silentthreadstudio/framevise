"""A short line under music: a little more or less silence in the music, or a line a little longer or
shorter, moves the music only a little. No yes-or-no question about the line decides 10 LU."""

import functools
import json
from pathlib import Path

import numpy as np
import pytest
from conftest import speechy, tone, write_job

from fv_audio import mix
from fv_audio.audio_io import SR, load, write_wav
from fv_audio.loudness import kweight, lufs
from fv_audio.mix import main

LINES = (0.5, 1.2, 1.9, 2.0, 2.1, 3.0)
SILENCES_MS = (0, 10, 50, 100, 300, 600)
ALONE = (5.0, 6.0)  # film seconds where the music plays with no voice


def level(x: np.ndarray, t0: float, t1: float) -> float:
    y = kweight(x)[int(t0 * SR) : int(t1 * SR)]
    return -0.691 + 10 * np.log10((y**2).sum(axis=1).mean() + 1e-20)


@pytest.fixture(scope="module")
def mixed(tmp_path_factory):
    """(how far under the line the music is where both play, and where it is alone), for a line of `said`
    seconds at `at`, over a 6 s tone silent over [quiet, quiet + ms)."""
    folder = tmp_path_factory.mktemp("short")

    @functools.cache
    def under(said: float, quiet: float, ms: int, at: float = 0.0) -> tuple[float, float]:
        bed = tone(6.0, 220.0, -12)
        bed[int(quiet * SR) : int((quiet + ms / 1000) * SR)] = 0.0
        write_wav(folder / "bed.wav", np.stack([bed, bed], 1))
        write_wav(folder / "voice.wav", speechy(said))
        inp = {
            "deliverable": "film",
            "duration": 6.0,
            "outDir": str(folder / "out"),
            "voice": {
                "file": "voice.wav",
                "clips": [{"from": 0, "to": said, "at": at}],
                "words": [{"start": at, "end": at + said}],
            },
            "music": {"file": "bed.wav"},
        }
        job = write_job(folder, {"id": "job-1", "task": "mix", "input": inp})
        assert main(["--in", str(job), "--out", str(folder / "result.json")]) == 0
        stems = json.loads((folder / "result.json").read_text())["output"]["stems"]
        voice, music = (load(Path(stems[name]), 2) for name in ("voice", "music"))
        line = lufs(voice[int(at * SR) : int((at + said) * SR)])
        start = max(at, quiet + ms / 1000) if quiet <= at else at
        both = line - level(music, start, at + said) if start < at + said - 0.01 else float("nan")
        return both, line - level(music, *ALONE)

    return under


PLACES = {"start": lambda said, s: 0.0, "middle": lambda said, s: (said - s) / 2, "end": lambda said, s: said - s}


@pytest.mark.parametrize("place", PLACES)
@pytest.mark.parametrize("said", LINES)
def test_silence_in_the_music_under_a_line_moves_it_only_a_little(mixed, said, place):
    whole = mixed(said, 0.0, 0)[1]
    for ms in SILENCES_MS[1:]:
        quiet = max(0.0, PLACES[place](said, ms / 1000))
        assert abs(mixed(said, quiet, ms)[1] - whole) < 2.5, f"{ms} ms: {mixed(said, quiet, ms)[1]:.1f}, {whole:.1f}"


@pytest.mark.parametrize("ms", [10, 350])
def test_a_line_that_starts_after_the_films_start_is_no_different(mixed, ms):
    """The intro probe's line at 0.3 s, the track silent up to it and 10 or 50 ms into it."""
    assert abs(mixed(1.2, 0.0, ms, at=0.3)[1] - mixed(1.2, 0.0, 0, at=0.3)[1]) < 2.5


@pytest.mark.parametrize("ms", SILENCES_MS)
def test_a_line_a_little_under_or_over_two_seconds_is_no_different(mixed, ms):
    alone = [mixed(said, 0.0, ms)[1] for said in (1.9, 2.0, 2.1)]
    assert max(alone) - min(alone) < 1.6, alone  # 1.5 LU is all that a bed and no bed differ by here


@pytest.mark.parametrize("share", [0.2, 0.5, 0.8], ids=["early", "half way", "late"])
@pytest.mark.parametrize("said", LINES)
def test_music_entering_inside_a_line_ends_near_ten_under_it(mixed, said, share):
    """The track is silent until `share` of the line is over."""
    both, alone = mixed(said, 0.0, int(share * said * 1000))
    assert 8.5 < both < 12.5, both
    assert 4.0 < alone < 8.0, alone
    if share >= 0.5:
        assert both >= 10.0, both  # plainly a late entry


@pytest.mark.parametrize("said", [0.8, 1.2, 1.9])
def test_a_beat_under_a_short_line_is_set_as_under_a_long_one(tmp_path, monkeypatch, said):
    """A beat's tails die away into silence: that is the music playing, not silence in it."""
    h = np.arange(SR // 2) / SR
    beat = np.tile(np.sin(2 * np.pi * 180 * h) * np.exp(-h * 25) * 0.5, 12)
    write_wav(tmp_path / "beat.wav", np.stack([beat, beat], 1))
    write_wav(tmp_path / "voice.wav", speechy(said))
    inp = {
        "deliverable": "film",
        "duration": 6.0,
        "outDir": str(tmp_path / "out"),
        "voice": {
            "file": "voice.wav",
            "clips": [{"from": 0, "to": said, "at": 1.0}],
            "words": [{"start": 1.0, "end": 1.0 + said}],
        },
        "music": {"file": "beat.wav"},
    }
    job = write_job(tmp_path, {"id": "job-1", "task": "mix", "input": inp})

    def alone() -> float:
        assert main(["--in", str(job), "--out", str(tmp_path / "result.json")]) == 0
        stems = json.loads((tmp_path / "result.json").read_text())["output"]["stems"]
        return level(load(Path(stems["music"]), 2), *ALONE)

    short = alone()
    monkeypatch.setattr(mix, "short_voice", lambda voiced: 0.0)
    assert short == pytest.approx(alone(), abs=0.05)
