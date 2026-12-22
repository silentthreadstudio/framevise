"""Small synthetic signals, generated at test time: no recorded audio lives in the repository."""

import json
import os
import subprocess
from pathlib import Path
from unittest import mock

import numpy as np
import pytest

from fv_audio.audio_io import SR, write_wav

# The test files that load a real model.
REAL_MODELS = ("test_footage_lab.py", "test_real_models.py", "test_real_transcript.py")


def memory_pressure() -> str:
    asked = subprocess.run(["sysctl", "-n", "kern.memorystatus_vm_pressure_level"], capture_output=True, text=True)
    return asked.stdout.strip() or "unknown"


@pytest.fixture(autouse=True)
def only_without_memory_pressure(request):
    """A real model is loaded only at memory pressure level 1. Looked at before each such test: the one
    before may have raised it."""
    if request.path.name in REAL_MODELS and (level := memory_pressure()) != "1":
        pytest.skip(f"memory pressure is at level {level}, not 1")


@pytest.fixture(autouse=True)
def environment_as_it_was():
    """speak and align set offline switches in the process, which a worker's one job may; a test may not."""
    with mock.patch.dict(os.environ):
        yield


def tone(seconds: float, hz: float, db: float = -12.0) -> np.ndarray:
    t = np.arange(int(seconds * SR)) / SR
    return np.sin(2 * np.pi * hz * t) * 10 ** (db / 20)


def speechy(seconds: float, seed: int = 1) -> np.ndarray:
    """A voice stand-in: band-limited noise in syllable-length bursts with short pauses."""
    rng = np.random.default_rng(seed)
    n = int(seconds * SR)
    x = np.convolve(rng.normal(0, 0.3, n), np.ones(12) / 12, "same")
    env = (np.sin(2 * np.pi * 3.0 * np.arange(n) / SR) > -0.3).astype(float)
    return x * env


@pytest.fixture
def sounds(tmp_path: Path) -> dict[str, Path]:
    """A 4 s voice take, a stereo music bed, and a short click, as WAV files."""
    files = {
        "voice": speechy(4.0),
        "music": np.stack([tone(6.0, 220.0, -10), tone(6.0, 330.0, -10)], 1),
        "click": tone(0.08, 2000.0, -6) * np.exp(-np.arange(int(0.08 * SR)) / SR * 60),
    }
    out = {}
    for name, x in files.items():
        out[name] = tmp_path / "in" / f"{name}.wav"
        write_wav(out[name], x)
    return out


@pytest.fixture
def job(sounds: dict[str, Path], tmp_path: Path) -> dict:
    """A 5 s film: voice from 0.5 to 3.5 s, music under it, one effect, one hold at the end."""
    return {
        "id": "job-1",
        "task": "mix",
        "input": {
            "deliverable": "film",
            "duration": 5.0,
            "outDir": str(tmp_path / "out"),
            "voice": {
                "file": str(sounds["voice"]),
                "clips": [{"from": 0.0, "to": 3.0, "at": 0.5}],
                "words": [{"start": 0.5 + i * 0.5, "end": 0.8 + i * 0.5} for i in range(6)],
            },
            "music": {"file": str(sounds["music"])},
            "effects": [{"file": str(sounds["click"]), "at": 4.0, "gainDb": -6, "pan": 0.2}],
            "sections": [{"from": 0.0, "to": 2.5}, {"from": 2.5, "to": 5.0}],
            "holds": [{"from": 4.5, "to": 5.0}],
        },
    }


def write_job(tmp_path: Path, job: dict) -> Path:
    p = tmp_path / "job.json"
    p.write_text(json.dumps(job))
    return p
