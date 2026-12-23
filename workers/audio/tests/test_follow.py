"""follow.py gives the numbers that loudness.py and scipy give on the whole array, wherever its blocks fall."""

from pathlib import Path

import numpy as np
import pytest
from conftest import speechy, write_job
from scipy.ndimage import uniform_filter1d

from fv_audio import follow, loudness
from fv_audio.audio_io import SR, load, write_wav
from fv_audio.mix import main


@pytest.fixture(params=[1000, 4096, 1 << 19])
def block(request, monkeypatch) -> int:
    monkeypatch.setattr(follow, "BLOCK", request.param)
    return request.param


def noise(seconds: float) -> np.ndarray:
    rng = np.random.default_rng(3)
    n = int(seconds * SR)
    return np.stack([speechy(seconds), rng.normal(0, 0.2, n)], 1) * rng.random((n, 1))


def signal(x: np.ndarray) -> follow.Signal:
    return follow.Signal(len(x), lambda i, j: x[i:j])


@pytest.mark.parametrize("seconds", [0.1, 0.4, 1.7])
def test_the_meters_match_the_whole_array(block, seconds):
    x = noise(seconds)
    m = follow.meter(signal(x))
    assert m.lufs() == loudness.lufs(x)
    assert m.lufs(gated=False) == loudness.lufs(x, gated=False)
    for got, want in zip(m.momentary(1.5), loudness.momentary(x, 1.5), strict=True):
        np.testing.assert_array_equal(got, want)
    assert follow.true_peak(signal(x)) == loudness.true_peak(x)


def test_the_limiter_matches_the_whole_array(block):
    x = noise(1.3)
    want, _ = loudness.limit(x, -12.0)
    got = x * follow.limit(signal(x), -12.0).read(0, len(x))[:, None]
    np.testing.assert_array_equal(got, want)


@pytest.mark.parametrize("size", [1, 6, 240, 24000])
def test_the_running_mean_matches_scipy(block, size):
    x = np.random.default_rng(1).random(30000) * 2.37
    got = follow.running_mean(signal(x), size).read(0, len(x))
    np.testing.assert_array_equal(got, uniform_filter1d(x, size, mode="nearest"))


def test_a_mix_is_the_same_bytes_wherever_the_blocks_fall(tmp_path, job, monkeypatch):
    write_wav(tmp_path / "tail.wav", speechy(2.0, seed=5))
    job["input"]["effects"].append({"file": str(tmp_path / "tail.wav"), "at": 1.2, "gainDb": -3, "dur": 1.5})
    made = []
    for size in (1 << 19, 4096):
        monkeypatch.setattr(follow, "BLOCK", size)
        job["input"]["outDir"] = str(tmp_path / str(size))
        assert main(["--in", str(write_job(tmp_path, job)), "--out", str(tmp_path / "result.json")]) == 0
        made.append({p.name: p.read_bytes() for p in Path(job["input"]["outDir"]).iterdir()})
    assert len(made[0]) == 4 and made[0] == made[1]
    assert load(tmp_path / "4096" / "mix.wav").any()
