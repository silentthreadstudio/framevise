"""A long film is mixed a block at a time: what it holds does not grow with its length."""

import json
import tracemalloc
from pathlib import Path

import numpy as np
import pytest
from conftest import speechy, tone, write_job

from fv_audio import follow
from fv_audio.audio_io import write_wav
from fv_audio.mix import main


def long_film(tmp_path: Path, seconds: int, voice: bool) -> dict:
    write_wav(tmp_path / "bed.wav", np.stack([tone(seconds, 220.0, -20), tone(seconds, 330.0, -20)], 1))
    write_wav(tmp_path / "tick.wav", tone(0.1, 2000.0, -6))
    inp = {
        "deliverable": "film",
        "duration": seconds,
        "outDir": str(tmp_path / "out"),
        "music": {"file": "bed.wav"},
        "effects": [{"file": "tick.wav", "at": at, "gainDb": -6} for at in range(3, seconds, 9)],
        "sections": [{"from": s, "to": s + 10} for s in range(0, seconds, 10)],
    }
    if voice:
        write_wav(tmp_path / "voice.wav", speechy(seconds))
        inp["voice"] = {
            "file": "voice.wav",
            "clips": [{"from": 0, "to": seconds, "at": 0}],
            "words": [{"start": i * 0.5, "end": i * 0.5 + 0.4} for i in range(2 * seconds)],
        }
    return {"id": "job-1", "task": "mix", "input": inp}


@pytest.mark.parametrize("voice", [True, False])
def test_a_long_film_is_mixed_without_holding_it_in_memory(tmp_path, monkeypatch, voice):
    """30 s in blocks of 1.4 s: the whole-array mixer held over 350 MB of arrays at its peak."""
    monkeypatch.setattr(follow, "BLOCK", 1 << 16)
    job = write_job(tmp_path, long_film(tmp_path, 30, voice))
    tracemalloc.start()
    try:
        code = main(["--in", str(job), "--out", str(tmp_path / "result.json")])
        peak = tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()
    assert code == 0, json.loads((tmp_path / "result.json").read_text())
    assert peak < 150e6, f"{peak / 1e6:.0f} MB"


def test_a_meter_keeps_only_its_marks(monkeypatch):
    """Each block's marks were a view of that block's whole running sum: 344 MB a meter at 900 s."""
    x = np.random.default_rng(1).normal(0, 0.1, (follow.BLOCK, 2))
    tracemalloc.start()
    try:
        meter = follow.Meter()
        for _ in range(20):
            meter.add(x)
        held = tracemalloc.get_traced_memory()[0]
    finally:
        tracemalloc.stop()
    assert held < 2e6, f"{held / 1e6:.0f} MB"
