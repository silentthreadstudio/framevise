"""A real run of the transcript task on a clip the local voice makes. Opt-in: set FV_AUDIO_MODELS to an
engine home that holds Kokoro and Parakeet, with the speaking group installed."""

import json
import os
from pathlib import Path

import numpy as np
import pytest
from scipy.signal import butter, lfilter
from test_real_models import run

from fv_audio import models
from fv_audio.audio_io import SR, load, write_wav

HOME = os.environ.get("FV_AUDIO_MODELS")
NEEDS = (models.KOKORO, models.PARAKEET)


def _missing() -> str | None:
    if HOME is None:
        return "set FV_AUDIO_MODELS to an engine home with the models"
    for model in NEEDS:
        folder = Path(HOME) / "models" / model.repo.replace("/", "--") / model.revision
        if not all((folder / f).is_file() for f in model.files):
            return f"FV_AUDIO_MODELS does not hold {model.repo}"
    return None


pytestmark = pytest.mark.skipif(_missing() is not None, reason=_missing() or "")


def rms_at(x: np.ndarray, db: float) -> np.ndarray:
    return x / np.sqrt(np.mean(x**2)) * 10 ** (db / 20)


def test_a_far_voice_is_not_lost_without_a_word_about_it(tmp_path):
    """Two people, one across the room and 23 dB softer. One read of the whole clip lost a phrase of the
    near voice and the far sentence after it."""
    near = ["Um, so I think, uh, we should ship it on Friday.", "Er, no, wait, uh, Monday is better, um, for everyone.",
            "Ah, okay, hmm, let me check."]
    far = ["My father built that wall himself, and nobody has touched it since then."]
    a, b = (
        load(Path(run(tmp_path, "speak", {"lines": lines, "voice": voice, "outDir": voice})["take"]), rate=16000)
        for lines, voice in ((near, "af_heart"), (far, "am_michael"))
    )
    a, b = rms_at(a, -18), rms_at(b, -41)
    x = np.concatenate([a, b, a[: 5 * 16000]])
    # A room's low hum of noise, and a file at the model's own rate: the clip the loss was found on.
    num, den = butter(1, 1200 / 8000)
    hiss = lfilter(num, den, np.random.default_rng(9).normal(0, 1, len(x)))
    write_wav(tmp_path / "clip.wav", np.clip(x + rms_at(hiss, -50), -1, 1), 16000)
    out = run(tmp_path, "transcript", {"audio": "clip.wav", "outDir": "out"})
    words = json.loads(Path(out["transcript"]).read_text())["words"]
    heard = {w["text"].lower().strip(".,?!") for w in words}
    assert {"let", "me", "check", "father", "built", "wall", "himself", "nobody", "touched", "since"} <= heard, (
        out.get("unheard"),
        [w["text"] for w in words],
    )


def test_a_spoken_clip_gives_its_words_the_pause_and_room_tone(tmp_path):
    said = ["The cache answers first.", "Then the database is asked."]
    takes = [
        load(Path(run(tmp_path, "speak", {"lines": [line], "voice": "af_heart", "outDir": f"take{i}"})["take"]))
        for i, line in enumerate(said)
    ]
    # One second of a quiet room between the two lines, and under them.
    x = np.concatenate([takes[0], np.zeros(SR), takes[1]])
    x = x + np.random.default_rng(1).normal(0, 10 ** (-62 / 20), len(x))
    write_wav(tmp_path / "clip.wav", x)
    out = run(tmp_path, "transcript", {"audio": "clip.wav", "outDir": "out"})
    found = json.loads(Path(out["transcript"]).read_text())
    words = [w["text"].lower().strip(".,") for w in found["words"]]
    assert words == " ".join(said).lower().replace(".", "").split()
    gap = (len(takes[0]) / SR, len(takes[0]) / SR + 1)
    for span in (max(found["pauses"], key=lambda p: p["to"] - p["from"]), found["roomTone"]):
        assert gap[0] - 0.6 <= span["from"] < span["to"] <= gap[1] + 0.6
    assert found["words"][4]["start"] >= found["words"][3]["end"] >= found["words"][3]["start"]
