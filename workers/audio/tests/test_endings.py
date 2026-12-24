"""A line that trails off, as speech does, keeps music that enters late 10 LU under its softly spoken last
word, by a dip there alone: from 0.2 s after the voice on, the music is as loud as it would have been."""

import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest
from conftest import speechy, tone, write_job

from fv_audio import mix
from fv_audio.audio_io import SR, load, write_wav
from fv_audio.loudness import kweight
from fv_audio.mix import main

AT = 0.5  # film second where the line starts
SPOKEN = (
    "The table is full, so we make it twice as large.",
    "Every key moves to a new place, and nothing is lost.",
    "That is how a map stays fast.",
    "Nobody saw it happen.",
)


def level(x: np.ndarray, t0: float, t1: float) -> float:
    y = kweight(x)[int(t0 * SR) : int(t1 * SR)]
    return -0.691 + 10 * np.log10((y**2).sum(axis=1).mean() + 1e-20)


def last_word_end(take: np.ndarray) -> float:
    """Where the take was last within 25 dB of its loudest 20 ms."""
    frame = int(0.02 * SR)
    rms = np.sqrt((take[: len(take) // frame * frame].reshape(-1, frame) ** 2).mean(1))
    return (np.flatnonzero(rms > rms.max() * 10 ** (-25 / 20))[-1] + 1) * frame / SR


def mixed(
    folder: Path, take: np.ndarray, end: float, enters: float, before: tuple = (), bed: np.ndarray | None = None
) -> tuple[np.ndarray, np.ndarray]:
    """(voice, music) of a film with the take as its line, its words ending `end` s into it, and a tone (or
    `bed`) that is silent until the film second `enters`, but for the film seconds [a, b] in `before`."""
    track = tone(12.0, 220.0, -10) if bed is None else bed
    sounding = np.zeros(len(track), bool)
    for a, b in (*before, (enters, 12.0)):
        sounding[int(a * SR) : int(b * SR)] = True
    bed = np.where(sounding, track, 0.0)
    write_wav(folder / "voice.wav", take)
    write_wav(folder / "bed.wav", np.stack([bed, bed], 1))
    inp = {
        "deliverable": "film",
        "duration": 12.0,
        "outDir": str(folder / "out"),
        "voice": {
            "file": "voice.wav",
            "clips": [{"from": 0, "to": len(take) / SR, "at": AT}],
            "words": [{"start": AT, "end": AT + end}],
        },
        "music": {"file": "bed.wav"},
    }
    job = write_job(folder, {"id": "job-1", "task": "mix", "input": inp})
    code = main(["--in", str(job), "--out", str(folder / "result.json")])
    result = json.loads((folder / "result.json").read_text())
    assert code == 0, result
    stems = result["output"]["stems"]
    return load(Path(stems["voice"]), 2), load(Path(stems["music"]), 2)


def holds_under_its_last_word(folder: Path, take: np.ndarray, before: float) -> None:
    end = last_word_end(take)
    voice, music = mixed(folder, take, end, AT + end - before)
    said = level(voice, AT + end - 0.4, AT + end)
    assert said - level(music, AT + end - before, AT + end) >= 10.0


def comes_back(folder: Path, take: np.ndarray, rest: float, before: float) -> None:
    """The music has sounded, rests `rest` s and comes back `before` s ahead of the last word's end."""
    end = last_word_end(take)
    back = AT + end - before
    voice, music = mixed(folder, take, end, back, before=((back - rest - 0.3, back - rest),))
    assert level(voice, AT + end - 0.4, AT + end) - level(music, back, AT + end) >= 10.0


def trailing_off(db: float) -> np.ndarray:
    """A 3 s line whose last 0.6 s is `db` softer."""
    x = speechy(3.0) * 0.2
    x[int(2.4 * SR) :] *= 10 ** (-db / 20)
    return x


def without_dips(folder, monkeypatch, *args, **kwargs):
    with monkeypatch.context() as m:
        m.setattr(mix, "ending_dips", lambda *_: [])
        return mixed(folder, *args, **kwargs)


@pytest.mark.parametrize("before", [0.2, 0.05])
@pytest.mark.parametrize("db", [6, 10])
def test_music_entering_as_a_line_trails_off_stays_ten_under_its_last_word(tmp_path, db, before):
    holds_under_its_last_word(tmp_path, trailing_off(db), before)


@pytest.mark.skipif(shutil.which("say") is None, reason="needs the macOS voices (say)")
@pytest.mark.parametrize("before", [0.2, 0.05])
@pytest.mark.parametrize("line", SPOKEN)
@pytest.mark.parametrize("voice", ["Samantha", "Daniel"])
def test_music_stays_ten_under_the_last_word_of_a_spoken_line(tmp_path, voice, line, before):
    spoken = tmp_path / "line.aiff"
    if subprocess.run(["say", "-v", voice, "-o", str(spoken), line], capture_output=True).returncode:
        pytest.skip(f"the voice {voice} is not installed")
    holds_under_its_last_word(tmp_path, load(spoken), before)


@pytest.mark.parametrize("before", [0.2, 0.05])
@pytest.mark.parametrize("rest", [0.5, 0.9])
def test_music_coming_back_after_a_rest_stays_ten_under_the_last_word(tmp_path, rest, before):
    comes_back(tmp_path, trailing_off(10), rest, before)


@pytest.mark.skipif(shutil.which("say") is None, reason="needs the macOS voices (say)")
@pytest.mark.parametrize("before", [0.2, 0.05])
@pytest.mark.parametrize("rest", [0.5, 0.9])
@pytest.mark.parametrize(
    "voice,line", [("Daniel", SPOKEN[3]), ("Daniel", SPOKEN[2]), ("Samantha", SPOKEN[1])], ids=["nobody", "map", "keys"]
)
def test_music_coming_back_stays_ten_under_a_spoken_last_word(tmp_path, voice, line, rest, before):
    takes = []
    for i, (who, words) in enumerate((("Samantha", "We checked every number in the table again, and"), (voice, line))):
        spoken = tmp_path / f"{i}.aiff"
        if subprocess.run(["say", "-v", who, "-o", str(spoken), words], capture_output=True).returncode:
            pytest.skip(f"the voice {who} is not installed")
        takes.append(load(spoken))
    comes_back(tmp_path, np.concatenate([takes[0], np.zeros(int(0.1 * SR)), takes[1]]), rest, before)


@pytest.mark.parametrize("before", [0.2, 0.05])
@pytest.mark.parametrize("floor", [-60, -45])
def test_music_coming_back_over_its_own_hiss_stays_ten_under_the_last_word(tmp_path, floor, before):
    """A rest in a track is seldom digital silence."""
    take = trailing_off(10)
    end = last_word_end(take)
    back = AT + end - before
    bed = tone(12.0, 220.0, -10)
    bed[int((back - 0.5) * SR) : int(back * SR)] *= 10 ** (floor / 20)
    voice, music = mixed(tmp_path, take, end, 0.0, bed=np.where(np.arange(len(bed)) < (back - 0.8) * SR, 0.0, bed))
    assert level(voice, AT + end - 0.4, AT + end) - level(music, back, AT + end) >= 10.0


def test_a_beat_under_a_whole_line_is_not_dipped_as_the_line_ends(tmp_path, monkeypatch):
    hit = np.arange(SR // 2) / SR
    beat = np.tile(np.sin(2 * np.pi * 180 * hit) * np.exp(-hit * 25) * 0.5, 24)
    args = (trailing_off(10), 3.0, 0.0)
    _, music = mixed(tmp_path, *args, bed=beat)
    _, plain = without_dips(tmp_path, monkeypatch, *args, bed=beat)
    np.testing.assert_array_equal(music, plain)


def test_the_music_is_as_loud_after_the_voice_as_without_the_dip(tmp_path, monkeypatch):
    args = (trailing_off(10), 3.0, AT + 2.8)
    _, music = mixed(tmp_path, *args)
    _, plain = without_dips(tmp_path, monkeypatch, *args)
    end = AT + 3.0
    assert level(plain, end - 0.2, end) - level(music, end - 0.2, end) > 5.0  # there is a dip
    after = int((end + mix.RAMP_S) * SR) + 1
    loud = np.abs(plain[after:]) > 1e-3
    gain = music[after:][loud] / plain[after:][loud]
    # One gain over all of it, the master's, which rises a hair to make up what the dip took.
    assert 1.0 - 1e-6 <= gain.min() and gain.max() < 1.02 and np.ptp(gain) < 1e-3


def test_the_dip_is_reached_and_left_without_a_step(tmp_path, monkeypatch):
    args = (trailing_off(12), 3.0, AT + 2.2)  # a deep dip, in music that is no bed and there before it
    _, music = mixed(tmp_path, *args)
    _, plain = without_dips(tmp_path, monkeypatch, *args)
    frame = int(0.01 * SR)
    n = len(music) // frame * frame
    power = [(x[:n, 0].reshape(-1, frame) ** 2).mean(1) for x in (music, plain)]
    heard = power[1] > 1e-8
    down = 10 * np.log10(power[0][heard] / power[1][heard])
    assert down.min() < -4.0
    assert np.abs(np.diff(down)).max() < 1.0  # dB in 10 ms


def test_a_dying_sound_that_is_no_word_does_not_take_the_music_down(tmp_path, monkeypatch):
    take = np.concatenate([speechy(3.0) * 0.2, speechy(0.4, 3) * 0.2 * 10 ** (-40 / 20)])
    args = (take, 3.4, AT + 3.1)  # the words' times run on into the tail, and the music enters inside it
    _, music = mixed(tmp_path, *args)
    _, plain = without_dips(tmp_path, monkeypatch, *args)
    np.testing.assert_array_equal(music, plain)


def test_a_bed_under_the_whole_line_is_not_dipped(tmp_path, monkeypatch):
    args = (trailing_off(10), 3.0, 0.0)
    monkeypatch.setattr(mix, "bed_share", lambda *_: 1.0)
    _, music = mixed(tmp_path, *args)
    _, plain = without_dips(tmp_path, monkeypatch, *args)
    np.testing.assert_array_equal(music, plain)
