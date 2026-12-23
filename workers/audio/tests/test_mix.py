import json
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np
import pytest
from conftest import tone, write_job

import fv_audio.mix
from fv_audio.audio_io import SR, load, write_wav
from fv_audio.loudness import lufs, true_peak
from fv_audio.mix import fade, main, panned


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


# ---------------------------------------------------------------- films with no voice


def click(seconds: float = 0.08, decay: float = 60.0, phase: float = 0.0) -> np.ndarray:
    t = np.arange(int(seconds * SR)) / SR
    return np.sin(2 * np.pi * 2000 * t + phase) * np.exp(-t * decay) * 0.5


def four_clicks(tmp_path: Path) -> dict:
    """A 12 s film of effects only: four clicks, and nothing at all from 4.2 to 10 s."""
    # It starts off zero, so it takes the 4 ms fade in that these levels are measured with.
    write_wav(tmp_path / "tick.wav", click(phase=np.pi / 2))
    return {
        "id": "job-1",
        "task": "mix",
        "input": {
            "deliverable": "film",
            "duration": 12.0,
            "outDir": str(tmp_path / "out"),
            "effects": [{"file": "tick.wav", "at": at, "gainDb": -6} for at in (1.0, 2.5, 4.0, 10.0)],
        },
    }


def stem(result: dict, name: str) -> np.ndarray:
    return load(Path(result["output"]["stems"][name]), 2)


def at_target(result: dict, target: float = -16.0) -> None:
    out = result["output"]
    assert abs(out["lufs"] - target) <= 0.1, out
    assert abs(lufs(load(Path(out["mix"]), 2)) - target) <= 0.1
    assert out["dbtp"] <= -2.3 + 0.05
    assert out["flags"] == []


def span(x: np.ndarray, t0: float, t1: float) -> np.ndarray:
    return x[int(t0 * SR) : int(t1 * SR)]


def test_four_clicks_alone_reach_the_target_unlimited_with_their_silence(tmp_path):
    code, result = mix(tmp_path, four_clicks(tmp_path))
    assert code == 0, result
    at_target(result)
    out = load(Path(result["output"]["mix"]), 2)
    assert not span(out, 4.2, 9.9).any()  # the silence is still silence: nothing was raised into it
    np.testing.assert_array_equal(out, stem(result, "effects"))  # the master limiter never acted
    for name in ("voice", "music"):
        assert stem(result, name).shape == (12 * SR, 2) and not stem(result, name).any()


def music_only(tmp_path: Path) -> dict:
    write_wav(tmp_path / "bed.wav", np.stack([tone(6.0, 220.0, -20), tone(6.0, 330.0, -20)], 1))
    return {
        "id": "job-1",
        "task": "mix",
        "input": {
            "deliverable": "film",
            "duration": 8.0,
            "outDir": str(tmp_path / "out"),
            "music": {"file": "bed.wav"},
            "holds": [{"from": 2.0, "to": 2.5}],
            "sections": [{"from": 0.0, "to": 8.0}],
            "duck": {"db": 12, "downMs": 250, "upMs": 500},
        },
    }


def test_music_alone_keeps_its_own_level_and_is_silent_in_a_hold(tmp_path):
    code, result = mix(tmp_path, music_only(tmp_path))
    assert code == 0, result
    at_target(result)
    music = stem(result, "music")
    assert not span(music, 2.0, 2.5)[1:-1].any()
    assert not span(music, 6.0, 8.0).any()  # the 6 s bed is not looped
    bed = load(tmp_path / "bed.wav", 2)
    heard = np.r_[0 : int(1.99 * SR), int(2.51 * SR) : len(bed)]  # outside the hold's fades
    gain = np.abs(music[heard]).max() / np.abs(bed[heard]).max()
    np.testing.assert_allclose(music[heard], bed[heard] * gain, atol=1e-5)  # one gain: no dip anywhere
    assert stem(result, "voice").shape == stem(result, "effects").shape == (8 * SR, 2)
    assert not stem(result, "voice").any() and not stem(result, "effects").any()


def test_music_and_effects_without_a_voice_reach_the_target(tmp_path):
    job = music_only(tmp_path)
    write_wav(tmp_path / "tick.wav", click())
    job["input"]["effects"] = [{"file": "tick.wav", "at": at, "gainDb": -6} for at in (1.0, 2.2, 7.0)]
    code, result = mix(tmp_path, job)
    assert code == 0, result
    at_target(result)
    assert not span(stem(result, "music"), 2.0, 2.5)[1:-1].any()
    assert span(stem(result, "effects"), 2.2, 2.3).any()  # effects ring through the hold
    assert not stem(result, "voice").any()


def test_without_a_voice_effects_keep_their_own_levels(tmp_path):
    job = four_clicks(tmp_path)
    for e, db in zip(job["input"]["effects"], (0, -20, 0, -20), strict=True):
        e["gainDb"] = db
    _, result = mix(tmp_path, job)
    fx = stem(result, "effects")
    loud, soft = np.abs(span(fx, 1.0, 1.1)).max(), np.abs(span(fx, 2.5, 2.6)).max()
    assert abs(20 * np.log10(loud / soft) - 20.0) < 0.05


def test_a_spike_is_not_limited_flat_to_reach_the_target(tmp_path):
    """A 4 ms tick holds too little energy for the target: the limiter takes 6 dB at most and the miss is
    flagged. The second, 30 dB quieter tick is under the limiter's reach, so it shows the master gain."""
    job = four_clicks(tmp_path)
    write_wav(tmp_path / "tick.wav", np.concatenate([np.zeros(int(0.005 * SR)), click(0.004, 1000.0)]))
    job["input"]["effects"] = [
        {"file": "tick.wav", "at": 1.0, "gainDb": 0},
        {"file": "tick.wav", "at": 6.0, "gainDb": -30},
    ]
    code, result = mix(tmp_path, job)
    assert code == 0, result
    out = result["output"]
    assert out["flags"] == ["target-lufs-missed"]
    assert -60 < out["lufs"] < -16.1 and out["dbtp"] <= -2.3 + 0.05
    raw = np.zeros((12 * SR, 2))
    source = load(tmp_path / "tick.wav")
    tick = panned(fade(source / np.abs(source).max()), 0.0)
    raw[SR : SR + len(tick)] = tick  # the first tick at its own gain, 0 dB
    gain = 20 * np.log10(np.abs(span(stem(result, "effects"), 6.0, 6.1)).max() / np.abs(raw).max()) + 30
    assert abs(gain - (-2.3 - true_peak(raw)) - 6.0) < 0.2


def test_a_part_with_no_sound_is_silence_and_the_rest_is_mixed(tmp_path):
    job = four_clicks(tmp_path)
    write_wav(tmp_path / "nothing.wav", np.zeros(SR))
    write_wav(tmp_path / "empty.wav", np.zeros(0))
    job["input"]["music"] = {"file": "nothing.wav"}
    job["input"]["effects"].append({"file": "empty.wav", "at": 5.0, "gainDb": 0})
    code, result = mix(tmp_path, job)
    assert code == 0, result
    at_target(result)
    assert stem(result, "music").shape == (12 * SR, 2) and not stem(result, "music").any()


@pytest.mark.parametrize("part", ["music under a hold", "silent music", "an effect past the end"])
def test_without_a_voice_a_silent_mix_is_written_as_silence(tmp_path, part):
    job = four_clicks(tmp_path)
    job["input"]["effects"] = []
    if part == "music under a hold":
        write_wav(tmp_path / "bed.wav", tone(12.0, 220.0, -20))
        job["input"]["music"] = {"file": "bed.wav"}
        job["input"]["holds"] = [{"from": 0.0, "to": 12.0}]
    elif part == "silent music":
        write_wav(tmp_path / "nothing.wav", np.zeros(SR))
        job["input"]["music"] = {"file": "nothing.wav"}
    else:
        job["input"]["effects"] = [{"file": "tick.wav", "at": 20.0, "gainDb": 0}]
    code, result = mix(tmp_path, job)
    assert code == 0, result
    assert result["output"]["flags"] == ["target-lufs-missed"]
    for path in [result["output"]["mix"], *result["output"]["stems"].values()]:
        x = load(Path(path), 2)
        assert x.shape == (12 * SR, 2) and not x.any()


def test_without_a_voice_a_film_too_short_to_measure_keeps_its_own_level(tmp_path):
    job = four_clicks(tmp_path)
    job["input"]["duration"] = 0.3
    job["input"]["effects"] = [{"file": "tick.wav", "at": 0.0, "gainDb": -6}]
    code, result = mix(tmp_path, job)
    assert code == 0 and result["output"]["flags"] == ["target-lufs-missed"], result
    assert 0.05 < np.abs(load(Path(result["output"]["mix"]), 2)).max() < 0.5


def test_with_a_voice_a_hold_over_the_whole_film_is_mixed_not_refused(tmp_path, job):
    job["input"]["holds"] = [{"from": 0.0, "to": 5.0}]
    code, result = mix(tmp_path, job)
    assert code == 0, result
    assert result["output"]["lufs"] > -16.5  # the effect rings through the hold, and is brought up, as on main
    job["input"]["effects"] = []
    code, result = mix(tmp_path, job)
    assert code == 0 and result["output"]["flags"] == ["target-lufs-missed"], result
    assert not load(Path(result["output"]["mix"]), 2).any()


@pytest.mark.parametrize("effects", [None, []])
def test_a_job_with_no_voice_music_or_effects_is_refused_by_name(tmp_path, effects):
    job = four_clicks(tmp_path)
    del job["input"]["effects"]
    if effects is not None:
        job["input"]["effects"] = effects
    code, result = mix(tmp_path, job)
    assert code == 1 and "no voice, music or effects" in result["error"], result


def test_two_clips_from_two_files_land_each_from_its_own(tmp_path, job):
    for name, at in (("one.wav", 1.0), ("two.wav", 2.0)):
        take = np.zeros(int(3.0 * SR))
        take[int(0.2 * SR) : int(2.8 * SR)] = 0.05 * np.sin(np.arange(int(2.6 * SR)) * 0.3)
        take[int(at * SR)] = 1.0
        write_wav(tmp_path / name, take)
    job["input"]["voice"] = {
        "file": "one.wav",
        "clips": [{"from": 0.5, "to": 1.5, "at": 0.5}, {"file": "two.wav", "from": 1.5, "to": 2.5, "at": 3.0}],
        "words": [{"start": 0.6, "end": 1.4}, {"start": 3.1, "end": 3.9}],
    }
    job["input"]["holds"] = []
    code, result = mix(tmp_path, job)
    assert code == 0, result
    voice = np.abs(stem(result, "voice")[:, 0])
    assert np.argmax(span(voice, 0.0, 2.0)) == int(round(1.0 * SR))
    assert np.argmax(span(voice, 3.0, 4.0)) == int(round(0.5 * SR))  # 2.0 s in its take, 1.5 s the cut


def test_a_silent_take_among_two_is_named(tmp_path, job):
    write_wav(tmp_path / "mute.wav", np.zeros(SR))
    job["input"]["voice"]["clips"].append({"file": "mute.wav", "from": 0.0, "to": 1.0, "at": 3.6})
    code, result = mix(tmp_path, job)
    assert code == 1 and "mute.wav" in result["error"]


def loud_and_dense(tmp_path: Path) -> dict:
    """A tone bed and noise bursts, sharp enough that the master limiter has to work to reach the target."""
    rng = np.random.default_rng(7)
    burst = rng.normal(0, 1, int(0.25 * SR)) * np.exp(-np.arange(int(0.25 * SR)) / SR * 7)
    write_wav(tmp_path / "burst.wav", burst / np.abs(burst).max())
    write_wav(tmp_path / "bed.wav", tone(12.0, 220.0, -20))
    job = four_clicks(tmp_path)
    job["input"]["music"] = {"file": "bed.wav"}
    job["input"]["effects"] = [{"file": "burst.wav", "at": at, "gainDb": -3} for at in (1.0, 2.5, 4.0, 10.0)]
    return job


def parts_add_up(result: dict) -> None:
    out = load(Path(result["output"]["mix"]), 2)
    parts = [stem(result, name) for name in ("voice", "music", "effects")]
    assert np.abs(sum(parts) - out).max() < 3 / 2**23
    for x in parts:
        assert np.abs(x).max() < 1.0 - 1 / 2**22  # not clipped on writing


def test_without_a_voice_the_limited_parts_add_up_to_the_mix(tmp_path):
    code, result = mix(tmp_path, loud_and_dense(tmp_path))
    assert code == 0, result
    at_target(result)
    assert np.abs(load(Path(result["output"]["mix"]), 2)).max() > 0.7  # the limiter's ceiling was reached
    parts_add_up(result)


def test_without_a_voice_parts_that_cancel_do_not_clip(tmp_path):
    """The effect is the music turned over, a little quieter: their sum is far under each of them."""
    bed = tone(2.0, 220.0, 0)
    write_wav(tmp_path / "bed.wav", bed * 0.9)
    write_wav(tmp_path / "over.wav", -bed * 0.9)
    job = four_clicks(tmp_path)
    job["input"]["duration"] = 2.0
    job["input"]["music"] = {"file": "bed.wav"}
    job["input"]["effects"] = [{"file": "over.wav", "at": 0.0, "gainDb": 0}]
    code, result = mix(tmp_path, job)
    assert code == 0, result
    parts_add_up(result)


def test_without_a_voice_room_tone_is_raised_30_db_at_most(tmp_path):
    room = np.random.default_rng(5).normal(0, 10 ** (-62 / 20), 12 * SR)
    write_wav(tmp_path / "room.wav", room)
    job = four_clicks(tmp_path)
    job["input"]["effects"] = []
    job["input"]["music"] = {"file": "room.wav"}
    code, result = mix(tmp_path, job)
    assert code == 0, result
    assert result["output"]["flags"] == ["target-lufs-missed", "gain-capped"]
    heard = load(tmp_path / "room.wav", 2)
    raised = 20 * np.log10(span(stem(result, "music"), 1, 11).std() / span(heard, 1, 11).std())
    assert abs(raised - 30.0) < 0.05


def test_without_a_voice_music_fades_at_a_hold_and_at_the_end(tmp_path):
    job = music_only(tmp_path)
    write_wav(tmp_path / "bed.wav", tone(9.0, 100.25, -12))  # not at a zero crossing at the cuts
    code, result = mix(tmp_path, job)
    assert code == 0, result
    music = stem(result, "music")[:, 0]
    own = np.abs(np.diff(span(music, 4.0, 5.0))).max()
    for at in (2.0, 2.5):
        assert np.abs(np.diff(span(music, at - 0.02, at + 0.02))).max() < 1.2 * own, at
    assert abs(music[-1]) < own
    assert not span(music, 2.0, 2.5).any()
    assert abs(span(music, 1.98, 1.99)).max() > 0.5 * np.abs(music).max()  # the fade is 10 ms, not more


def test_without_a_voice_the_master_limiter_runs_six_rounds_at_most(tmp_path, monkeypatch):
    calls = []
    real = fv_audio.mix.limit
    monkeypatch.setattr(fv_audio.mix, "limit", lambda x, ceil: calls.append(1) or real(x, ceil))
    code, result = mix(tmp_path, loud_and_dense(tmp_path))
    assert code == 0, result
    at_target(result)
    assert 1 <= len(calls) <= 6


def alone(job: dict, **inp) -> dict:
    """The fixture job with no voice."""
    del job["input"]["voice"]
    job["input"].update(holds=[], **inp)
    return job


def test_the_music_starts_at_its_own_place_in_the_track(tmp_path, job):
    track = np.zeros((10 * SR, 2))
    track[6 * SR :] = tone(4.0, 220)[:, None]
    write_wav(tmp_path / "late.wav", track)
    music = {"file": str(tmp_path / "late.wav"), "from": 4.0}
    _, result = mix(tmp_path, alone(job, music=music, effects=[]))
    x = load(Path(result["output"]["stems"]["music"]), 2)
    assert not x[: int(1.9 * SR)].any()
    assert x[int(2.1 * SR) :].any()


@pytest.mark.parametrize("first,kept", [(0.0, True), (0.5, False)])
def test_with_no_voice_an_effect_that_starts_at_zero_keeps_its_attack(tmp_path, job, first, kept):
    hit = np.full(SR // 10, 0.5)
    hit[0] = first
    write_wav(tmp_path / "hit.wav", hit)
    effect = {"file": str(tmp_path / "hit.wav"), "at": 1.0, "gainDb": -12}
    job = alone(job, effects=[effect])
    del job["input"]["music"]
    _, result = mix(tmp_path, job)
    x = np.abs(load(Path(result["output"]["stems"]["effects"]), 2))[:, 0]
    assert bool(x[SR + 1] > 0.95 * x[SR + 2]) if kept else bool(x[SR + 1] < 0.6 * x[SR + 2])


def test_a_loud_effect_over_quiet_music_is_named_with_how_much_too_loud_it_is(tmp_path, job):
    hit = np.zeros(SR // 10)
    hit[1:200] = 1.0
    write_wav(tmp_path / "hit.wav", hit)
    write_wav(tmp_path / "bed.wav", np.repeat(tone(5.0, 220, -40)[:, None], 2, 1))
    effects = [
        {"file": str(tmp_path / "hit.wav"), "at": 1.0, "gainDb": -30},
        {"file": str(tmp_path / "hit.wav"), "at": 2.0, "gainDb": 0},
    ]
    job = alone(job, effects=effects, music={"file": str(tmp_path / "bed.wav")})
    code, result = mix(tmp_path, job)
    out = result["output"]
    assert code == 0 and "target-lufs-missed" in out["flags"]
    worst = out["tooLoud"][0]
    assert worst["effect"] == 1 and len(out["tooLoud"]) == 1
    # Lowered by that much, the mix reaches its target.
    effects[1]["gainDb"] = -worst["overDb"]
    _, again = mix(tmp_path, job)
    assert abs(again["output"]["lufs"] - -16.0) <= 0.3 and "tooLoud" not in again["output"]
