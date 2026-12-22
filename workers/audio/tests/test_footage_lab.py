"""The transcript task against the footage lab's own Parakeet transcript, on its whole 510 s interview.
The lab is private: set FV_FOOTAGE_LAB to its projects/lab/footage-edit folder, and FV_AUDIO_MODELS to an
engine home that holds Parakeet. The task runs here, and its model in processes of its own, each given
60 s of audio at most."""

import difflib
import json
import os
import re
import subprocess
import sys
import types
from pathlib import Path

import numpy as np
import pytest
from conftest import memory_pressure

import fv_audio.transcript as transcript

LAB = os.environ.get("FV_FOOTAGE_LAB")
HOME = os.environ.get("FV_AUDIO_MODELS")
pytestmark = pytest.mark.skipif(
    LAB is None or HOME is None,
    reason="set FV_FOOTAGE_LAB to the lab's footage-edit folder and FV_AUDIO_MODELS to an engine home",
)

FILLERS = ("um", "uh", "ah", "er", "erm", "mm")  # the lab's own list
MOST_SECONDS = 60.0  # the most audio one model process is given

# Loads the model once, then answers each saved array's path with its tokens and the read's seconds.
SERVER = """
import json, socket, sys, time
import numpy as np
def refuse(*_a, **_k): raise RuntimeError("the worker tried to reach the network")
socket.socket.connect = socket.create_connection = socket.getaddrinfo = refuse
from fv_audio import models, transcript
models.offline()
answer, sys.stdout = sys.stdout, sys.stderr
hear = transcript.listener(models.installed("transcribing"))
for line in sys.stdin:
    audio = np.load(line.strip())
    began = time.monotonic()
    tokens = [[t.text, t.start, t.end] for t in hear(audio)]
    print(json.dumps({"tokens": tokens, "seconds": time.monotonic() - began}), file=answer, flush=True)
"""


class Reader:
    """Stands in for the task's listener: the real model, started again before it would pass 60 s."""

    def __init__(self, folder: Path):
        self.saved, self.process, self.fed = folder / "piece.npy", None, 0.0
        self.processes, self.reads, self.audio, self.seconds = 0, 0, 0.0, 0.0

    def __call__(self, audio: np.ndarray) -> list:
        lasts = len(audio) / transcript.RATE
        assert lasts <= MOST_SECONDS
        if self.process is None or self.fed + lasts > MOST_SECONDS:
            self.close()
            assert memory_pressure() == "1", "memory pressure is not at level 1"
            self.process = subprocess.Popen(
                [sys.executable, "-c", SERVER],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                text=True,
                env={**os.environ, "FRAMEVISE_HOME": HOME},
            )
            self.fed, self.processes = 0.0, self.processes + 1
        np.save(self.saved, audio)
        self.process.stdin.write(f"{self.saved}\n")
        self.process.stdin.flush()
        answer = json.loads(self.process.stdout.readline())
        self.fed, self.audio, self.reads = self.fed + lasts, self.audio + lasts, self.reads + 1
        self.seconds += answer["seconds"]
        return [types.SimpleNamespace(text=t, start=a, end=b) for t, a, b in answer["tokens"]]

    def close(self) -> None:
        if self.process is not None:
            self.process.stdin.close()
            assert self.process.wait(timeout=60) == 0


def plain(word: dict) -> str:
    return re.sub(r"[^a-z0-9']", "", word["text"].lower())


def test_the_whole_lab_clip_keeps_the_labs_words_and_fillers(tmp_path, monkeypatch):
    lab = Path(LAB) / "transcript"
    reader = Reader(tmp_path)
    monkeypatch.setenv("FRAMEVISE_HOME", HOME)
    monkeypatch.setattr(transcript, "listener", lambda _folder: reader)
    out = transcript.run(transcript.TranscriptJob(lab / "meeks-16k.wav", tmp_path / "out"))
    reader.close()
    found = json.loads(Path(out["transcript"]).read_text())
    ours = found["words"]
    theirs = json.loads((lab / "meeks.parakeet.json").read_text())["words"]
    match = difflib.SequenceMatcher(a=[plain(w) for w in theirs], b=[plain(w) for w in ours], autojunk=False)
    hit = sum(n for _, _, n in match.get_matching_blocks())
    fillers = [w for w in theirs if plain(w) in FILLERS]
    # A lab filler is heard when one of ours is marked within half a second of it.
    missing = [
        (w["text"], round(w["start"], 2), any(u["from"] <= w["start"] <= u["to"] for u in found["unheard"]))
        for w in fillers
        if not any("filler" in v and abs(v["start"] - w["start"]) < 0.5 for v in ours)
    ]
    pieces = transcript.pieces(len(transcript.sound_of(lab / "meeks-16k.wav")), found["pauses"])
    print(
        f"\npieces {len(pieces)}; fillers marked {out['fillers']}; lab fillers {len(fillers)}, "
        f"missing {len(missing)} (word, at, listed as unheard) {missing}; lab words {len(theirs)}, "
        f"found {hit} ({hit / len(theirs):.3f}), ours {len(ours)}; unheard {len(found['unheard'])} "
        f"{[(u['from'], u['to']) for u in found['unheard']]}; model reads {reader.reads} of {reader.audio:.0f} s "
        f"in {reader.seconds:.1f} s over {reader.processes} processes; floor {out['noiseFloor']}, "
        f"voice {out['voiceLevel']}"
    )
    assert len(fillers) == 54
    assert len(missing) <= 3, missing
    assert hit >= 0.975 * len(theirs)
    assert all(a["start"] <= b["start"] for a, b in zip(ours, ours[1:]))
