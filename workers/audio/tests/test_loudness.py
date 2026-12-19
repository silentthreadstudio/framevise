import re
import subprocess

import numpy as np
from conftest import speechy, tone

from fv_audio.audio_io import SR, write_wav
from fv_audio.loudness import limit, lufs, true_peak


def stereo(x: np.ndarray) -> np.ndarray:
    return np.stack([x, x], 1)


def test_lufs_reads_a_1khz_stereo_tone_at_its_level():
    assert abs(lufs(stereo(tone(3.0, 1000.0, -20))) - -20.0) < 0.1


def test_lufs_gates_out_silence():
    x = stereo(tone(3.0, 1000.0, -20))
    with_silence = np.concatenate([x, np.zeros_like(x)])
    # only the blocks straddling the edge count against it; the ungated mean halves the power
    assert abs(lufs(with_silence) - lufs(x)) < 0.5
    assert abs(lufs(with_silence, gated=False) - (lufs(x, gated=False) - 3.0)) < 0.1


def test_lufs_of_silence_is_the_floor():
    assert lufs(np.zeros((SR * 2, 2))) == -120.0


def test_lufs_agrees_with_ffmpeg_ebur128(tmp_path):
    x = np.stack([speechy(6.0, seed=3), 0.7 * speechy(6.0, seed=4)], 1)
    write_wav(tmp_path / "x.wav", x)
    r = subprocess.run(
        ["ffmpeg", "-hide_banner", "-nostats", "-i", str(tmp_path / "x.wav"), "-af", "ebur128", "-f", "null", "-"],
        capture_output=True,
        text=True,
    )
    summary = r.stderr[r.stderr.rindex("Summary:") :]
    ffmpeg_i = float(re.search(r"I:\s+(-?[\d.]+) LUFS", summary).group(1))
    assert abs(lufs(x) - ffmpeg_i) < 0.2


def test_true_peak_finds_the_peak_between_samples():
    # a quarter-rate sine sampled at 45 degrees: every sample sits 3 dB under the waveform's peak
    n = np.arange(SR)
    x = stereo(0.5 * np.sin(2 * np.pi * n / 4 + np.pi / 4))
    assert 20 * np.log10(np.abs(x).max()) < -8.9
    assert abs(true_peak(x) - 20 * np.log10(0.5)) < 0.2


def test_limit_holds_the_true_peak_under_the_ceiling():
    x = stereo(tone(2.0, 440.0, -3))
    x[SR : SR + 200] *= 3.0  # a loud burst
    y, gr = limit(x, -6.0)
    assert true_peak(y) <= -6.0 + 0.05
    assert gr < -3.0


def test_limit_leaves_a_quiet_signal_alone():
    x = stereo(tone(1.0, 440.0, -20))
    y, gr = limit(x, -6.0)
    assert gr == 0.0
    assert np.array_equal(y, x)
