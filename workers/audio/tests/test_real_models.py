"""A real run of both tasks, with the speaking group installed. Set FV_AUDIO_MODELS to an engine home that
holds both models; `bun run gate` does when this machine has them, and says why in FV_AUDIO_NO_MODELS when
it does not. Each test loads a model only while memory pressure is at level 1, and they run one at a time."""

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

HOME = os.environ.get("FV_AUDIO_MODELS")
NO_MODELS = os.environ.get("FV_AUDIO_NO_MODELS", "set FV_AUDIO_MODELS to an engine home with the models")
pytestmark = pytest.mark.skipif(HOME is None, reason=NO_MODELS)


@pytest.fixture(autouse=True)
def only_without_memory_pressure():
    """Looked at before each test: the one before may have raised it."""
    asked = subprocess.run(["sysctl", "-n", "kern.memorystatus_vm_pressure_level"], capture_output=True, text=True)
    level = asked.stdout.strip() or "unknown"
    if level != "1":
        pytest.skip(f"memory pressure is at level {level}, not 1")

SCRIPT = "Our useDebounce hook waits before it calls the API, so nginx and Redis really see one request, not ten, okay?"

# One task in a fresh process with every connection refused; prints what was loaded that must not be.
RUN = """
import importlib, socket, sys
def refuse(*_a, **_k): raise RuntimeError("the worker tried to reach the network")
socket.socket.connect = socket.create_connection = socket.getaddrinfo = refuse
code = importlib.import_module("fv_audio." + sys.argv[1]).main(["--in", sys.argv[2], "--out", sys.argv[3]])
bad = [m for m in sys.modules if m.split(".")[0] in ("phonemizer", "espeakng_loader", "torch") or m == "misaki.espeak"]
print("FORBIDDEN", sorted(bad))
sys.exit(code)
"""


def run(tmp_path: Path, task: str, value: dict) -> dict:
    job, out = tmp_path / f"{task}.json", tmp_path / f"{task}.result.json"
    job.write_text(json.dumps({"id": task, "task": task, "input": value}))
    done = subprocess.run(
        [sys.executable, "-c", RUN, task, str(job), str(out)],
        env={**os.environ, "FRAMEVISE_HOME": HOME},
        capture_output=True,
        text=True,
        timeout=600,
    )
    assert done.returncode == 0, out.read_text() if out.exists() else done.stderr
    assert "FORBIDDEN []" in done.stdout
    return json.loads(out.read_text())["output"]


def test_a_20_word_script_gives_a_take_and_20_words(tmp_path):
    take = run(tmp_path, "speak", {"lines": [SCRIPT], "voice": "af_heart", "outDir": "take"})
    out = run(tmp_path, "align", {"audio": take["take"], "lines": [SCRIPT], "outDir": "take"})
    words = json.loads(Path(out["words"]).read_text())
    assert out["count"] == 20 and [w["text"] for w in words] == SCRIPT.split()
    assert all(a["start"] <= a["end"] <= b["start"] for a, b in zip(words, words[1:]))


def test_kokoro_reads_every_sound_the_table_can_produce(monkeypatch):
    from fv_audio import models, phonemes, spoken

    monkeypatch.setenv("FRAMEVISE_HOME", HOME)
    vocab = json.loads((models.KOKORO.folder() / "config.json").read_text())["vocab"]
    english = phonemes.g2p(british=False)
    for word in spoken.table():
        ((_, ps),) = phonemes.words(english, word)
        assert set(ps) <= set(vocab), word
