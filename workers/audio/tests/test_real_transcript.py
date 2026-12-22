"""A real run of the transcript task on a clip the local voice makes. Opt-in: set FV_AUDIO_MODELS to an
engine home that holds Kokoro and Parakeet, with the speaking group installed."""

import json
import os
from pathlib import Path

import numpy as np
import pytest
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
