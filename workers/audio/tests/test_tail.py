"""An effect still ringing at the film's last frame is faded out, not cut dead."""

import json
from pathlib import Path

import numpy as np
import pytest
from conftest import tone, write_job

from fv_audio.audio_io import SR, load, write_wav
from fv_audio.mix import main


@pytest.mark.parametrize("voice", [True, False])
def test_an_effect_past_the_last_frame_fades_out_in_ten_ms(tmp_path, job, voice):
    write_wav(tmp_path / "ring.wav", tone(3.0, 1000.0, -12))
    job["input"]["effects"] = [{"file": "ring.wav", "at": 4.0, "gainDb": -6}]
    if not voice:
        del job["input"]["voice"]
    assert main(["--in", str(write_job(tmp_path, job)), "--out", str(tmp_path / "result.json")]) == 0
    result = json.loads((tmp_path / "result.json").read_text())
    x = np.abs(load(Path(result["output"]["stems"]["effects"]), 2))[:, 0]
    loud = x[int(4.5 * SR) : int(4.9 * SR)].max()
    ms = SR // 1000
    assert x[-1] == 0
    assert x[-ms:].max() < 0.15 * loud  # the last millisecond of a 10 ms fade
    assert 0.3 * loud < x[-6 * ms : -5 * ms].max() < 0.7 * loud  # half way down it
    assert x[-12 * ms : -10 * ms].max() > 0.95 * loud  # and untouched before it


def test_an_effect_that_ends_inside_the_film_keeps_its_end(tmp_path, job):
    write_wav(tmp_path / "ring.wav", tone(1.0, 1000.0, -12))
    job["input"]["effects"] = [{"file": "ring.wav", "at": 4.0, "gainDb": -6}]
    assert main(["--in", str(write_job(tmp_path, job)), "--out", str(tmp_path / "result.json")]) == 0
    result = json.loads((tmp_path / "result.json").read_text())
    x = np.abs(load(Path(result["output"]["stems"]["effects"]), 2))[:, 0]
    assert x[int(4.95 * SR) : int(4.96 * SR)].max() > 0  # its own 30 ms fade, ending at 5.0 s
