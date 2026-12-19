import json
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np
from conftest import write_job

from fv_audio.audio_io import SR, load, write_wav
from fv_audio.loudness import lufs, true_peak
from fv_audio.mix import main


def mix(tmp_path: Path, job: dict) -> tuple[int, dict]:
    out = tmp_path / "result.json"
    code = main(["--in", str(write_job(tmp_path, job)), "--out", str(out)])
    return code, json.loads(out.read_text())


def rms_db(x: np.ndarray) -> float:
    return 10 * np.log10((x**2).mean() + 1e-20)


def test_mix_meets_the_film_target_and_ceiling(tmp_path, job):
    code, result = mix(tmp_path, job)
    assert code == 0 and result["ok"] is True and result["credits"] == 0
    out = result["output"]
    assert abs(out["lufs"] - -16.0) <= 0.1
    assert out["dbtp"] <= -2.3 + 0.05
    written = load(Path(out["mix"]), 2)
    assert abs(lufs(written) - -16.0) <= 0.1
    assert true_peak(written) <= -2.0


def test_mix_writes_the_mix_and_three_stems_as_48k_stereo_wav(tmp_path, job):
    _, result = mix(tmp_path, job)
    out = result["output"]
    assert set(out["stems"]) == {"voice", "music", "effects"}
    for path in [out["mix"], *out["stems"].values()]:
        with wave.open(path) as w:
            assert (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (48000, 2, 3)
            assert w.getnframes() == out["samples"] == 5 * SR


def test_each_deliverable_takes_its_house_target(tmp_path, job):
    job["input"]["deliverable"] = "short"
    _, result = mix(tmp_path, job)
    assert abs(result["output"]["lufs"] - -14.0) <= 0.1
    assert result["output"]["targetLufs"] == -14.0


def test_the_job_overrides_a_deliverable_target(tmp_path, job):
    job["input"]["deliverable"] = "share"
    job["input"]["targetLufs"] = {"film": -16, "share": -18, "short": -14}
    _, result = mix(tmp_path, job)
    assert abs(result["output"]["lufs"] - -18.0) <= 0.1


def test_the_stems_are_still_written_with_no_music_or_effects(tmp_path, job):
    del job["input"]["music"]
    job["input"]["effects"] = []
    code, result = mix(tmp_path, job)
    assert code == 0
    stems = result["output"]["stems"]
    assert not load(Path(stems["music"]), 2).any()
    assert not load(Path(stems["effects"]), 2).any()
    assert load(Path(stems["voice"]), 2).any()


def test_a_hold_silences_voice_and_music(tmp_path, job):
    job["input"]["holds"] = [{"from": 2.0, "to": 2.5}]
    _, result = mix(tmp_path, job)
    stems = result["output"]["stems"]
    for name in ("voice", "music"):
        x = load(Path(stems[name]), 2)
        assert not x[int(2.0 * SR) + 1 : int(2.5 * SR) - 1].any(), name


def test_music_ducks_under_the_voice(tmp_path, job):
    _, result = mix(tmp_path, job)
    music = load(Path(result["output"]["stems"]["music"]), 2)
    under_voice = music[int(1.0 * SR) : int(3.0 * SR)]
    after_voice = music[int(4.5 * SR) - SR // 2 : int(4.5 * SR)]
    assert rms_db(under_voice) < rms_db(after_voice) - 3.0


def music_level(tmp_path: Path, job: dict, t0: float, t1: float) -> float:
    """The music stem's level over [t0, t1], relative to its level under the voice (1.0-3.0 s)."""
    _, result = mix(tmp_path, job)
    music = load(Path(result["output"]["stems"]["music"]), 2)
    return rms_db(music[int(t0 * SR) : int(t1 * SR)]) - rms_db(music[int(1.0 * SR) : int(3.0 * SR)])


def test_the_job_sets_the_duck_depth(tmp_path, job):
    # the voiced span runs 0.5-3.3 s; by 4.0 s the default duck (4 dB, 500 ms back up) has fully recovered
    proven = music_level(tmp_path, job, 4.0, 4.4)
    job["input"]["duck"] = {"db": 12, "downMs": 250, "upMs": 500}
    deeper = music_level(tmp_path, job, 4.0, 4.4)
    assert abs(proven - 4.0) < 1.0
    assert deeper > proven + 6.0


def test_the_job_sets_the_duck_ramps(tmp_path, job):
    proven = music_level(tmp_path, job, 4.0, 4.4)
    job["input"]["duck"] = {"db": 4, "downMs": 250, "upMs": 2000}  # still climbing back at 4.0-4.4 s
    slow = music_level(tmp_path, job, 4.0, 4.4)
    assert slow < proven - 1.0


def test_the_job_sets_the_voice_compressor(tmp_path, job):
    _, result = mix(tmp_path, job)
    proven = load(Path(result["output"]["stems"]["voice"]), 2)
    job["input"]["voiceBus"] = {"ratio": 20, "attackMs": 1, "releaseMs": 50}
    _, result = mix(tmp_path, job)
    hard = load(Path(result["output"]["stems"]["voice"]), 2)
    assert not np.allclose(proven, hard, atol=1e-4)


def test_a_negative_duck_depth_is_an_error_result(tmp_path, job):
    job["input"]["duck"] = {"db": -9, "downMs": 200, "upMs": 220}
    code, result = mix(tmp_path, job)
    assert code == 1 and "duck" in result["error"]


def test_an_effect_inside_the_voice_is_trimmed_under_it(tmp_path, job, sounds):
    loud = {"file": str(sounds["click"]), "gainDb": 0, "pan": 0.0}
    job["input"]["effects"] = [{**loud, "at": 1.5}, {**loud, "at": 4.0}]
    _, result = mix(tmp_path, job)
    fx = load(Path(result["output"]["stems"]["effects"]), 2)
    inside = np.abs(fx[int(1.5 * SR) : int(1.6 * SR)]).max()
    outside = np.abs(fx[int(4.0 * SR) : int(4.1 * SR)]).max()
    assert 20 * np.log10(inside / outside) < -3.0


def test_clips_and_effects_land_on_their_exact_sample(tmp_path, job):
    # an impulse 1.0 s into the take, clipped from 0.5 s and placed at 2.0 s, must sound at 2.5 s
    take = np.zeros(int(3.0 * SR))
    take[int(0.6 * SR) : int(1.4 * SR)] += 0.05 * np.sin(np.arange(int(0.8 * SR)) * 0.3)
    take[int(1.0 * SR)] = 1.0
    write_wav(tmp_path / "impulse.wav", take)
    click = np.zeros(int(0.2 * SR))
    click[int(0.05 * SR)] = 1.0
    write_wav(tmp_path / "click.wav", click)
    job["input"]["voice"]["file"] = str(tmp_path / "impulse.wav")
    job["input"]["voice"]["clips"] = [{"from": 0.5, "to": 1.5, "at": 2.0}]
    job["input"]["voice"]["words"] = [{"start": 2.1, "end": 2.9}]
    job["input"]["effects"] = [{"file": str(tmp_path / "click.wav"), "at": 3.7, "gainDb": -6}]
    _, result = mix(tmp_path, job)
    stems = result["output"]["stems"]
    assert np.argmax(np.abs(load(Path(stems["voice"]), 2)[:, 0])) == int(round(2.5 * SR))
    assert np.argmax(np.abs(load(Path(stems["effects"]), 2)[:, 0])) == int(round(3.75 * SR))


def test_relative_paths_resolve_from_the_job_file(tmp_path, job, sounds):
    job["input"]["voice"]["file"] = "in/voice.wav"
    job["input"]["music"]["file"] = "in/music.wav"
    job["input"]["effects"][0]["file"] = "in/click.wav"
    job["input"]["outDir"] = "rel-out"
    code, result = mix(tmp_path, job)
    assert code == 0
    assert Path(result["output"]["mix"]) == (tmp_path / "rel-out" / "mix.wav").resolve()


def test_a_missing_sound_file_is_an_error_result(tmp_path, job):
    job["input"]["music"]["file"] = str(tmp_path / "nope.wav")
    code, result = mix(tmp_path, job)
    assert code == 1
    assert result == {"id": "job-1", "ok": False, "error": result["error"], "credits": 0}
    assert "nope.wav" in result["error"]


def test_an_unknown_deliverable_is_an_error_result(tmp_path, job):
    job["input"]["deliverable"] = "trailer"
    code, result = mix(tmp_path, job)
    assert code == 1 and "deliverable" in result["error"]


def test_another_task_is_an_error_result(tmp_path, job):
    job["task"] = "tts"
    code, result = mix(tmp_path, job)
    assert code == 1 and "task must be mix" in result["error"]


def test_a_voice_with_no_words_is_an_error_result(tmp_path, job):
    job["input"]["voice"]["words"] = []
    code, result = mix(tmp_path, job)
    assert code == 1 and "words" in result["error"]


def test_an_unreadable_job_exits_2_without_a_result(tmp_path):
    (tmp_path / "job.json").write_text("{not json")
    code = main(["--in", str(tmp_path / "job.json"), "--out", str(tmp_path / "result.json")])
    assert code == 2
    assert not (tmp_path / "result.json").exists()


def test_the_mix_command_reports_progress_as_json_lines(tmp_path, job):
    mix_bin = Path(sys.executable).parent / "mix"
    r = subprocess.run(
        [str(mix_bin), "--in", str(write_job(tmp_path, job)), "--out", str(tmp_path / "result.json")],
        capture_output=True,
        text=True,
    )
    assert r.returncode == 0, r.stderr
    lines = [json.loads(line) for line in r.stdout.splitlines()]
    assert lines and all(0 <= x["progress"] <= 1 for x in lines)
    assert lines[-1]["progress"] == 1.0
    assert json.loads((tmp_path / "result.json").read_text())["ok"] is True
