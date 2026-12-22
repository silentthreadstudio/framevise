"""The transcript task against the footage lab's own Parakeet transcript, on 46 s of its interview. The
lab is private: set FV_FOOTAGE_LAB to its projects/lab/footage-edit folder, and FV_AUDIO_MODELS to an
engine home that holds Parakeet."""

import difflib
import json
import os
import re
import subprocess
from pathlib import Path

import pytest
from test_real_models import run

LAB = os.environ.get("FV_FOOTAGE_LAB")
pytestmark = pytest.mark.skipif(
    LAB is None or os.environ.get("FV_AUDIO_MODELS") is None,
    reason="set FV_FOOTAGE_LAB to the lab's footage-edit folder and FV_AUDIO_MODELS to an engine home",
)

FROM, TO = 124.3, 170.6  # the first answer the lab cut from
FILLERS = ("um", "uh", "ah", "er", "erm", "mm")  # the lab's own list


def plain(words: list[dict]) -> list[str]:
    return [re.sub(r"[^a-z0-9']", "", w["text"].lower()) for w in words]


def test_the_lab_clip_gives_the_labs_words_times_and_every_filler(tmp_path):
    lab = Path(LAB)
    subprocess.run(
        ["ffmpeg", "-v", "error", "-ss", str(FROM), "-t", str(TO - FROM), "-i", str(lab / "source/commons-meeks/meeks.webm")]
        + ["-vn", "-ac", "1", "-ar", "16000", str(tmp_path / "clip.wav")],
        check=True,
    )
    out = run(tmp_path, "transcript", {"audio": "clip.wav", "outDir": "out"})
    found = json.loads(Path(out["transcript"]).read_text())
    theirs = [w for w in json.loads((lab / "transcript/meeks.parakeet.json").read_text())["words"] if FROM <= w["start"] < TO]
    a, b = plain(theirs), plain(found["words"])
    match = difflib.SequenceMatcher(a=a, b=b, autojunk=False)
    pairs = [(i + k, j + k) for i, j, n in match.get_matching_blocks() for k in range(n)]
    assert len(pairs) >= 0.97 * len(a), match.get_opcodes()
    apart = sorted(abs(theirs[i]["start"] - FROM - found["words"][j]["start"]) for i, j in pairs)
    assert apart[len(apart) // 2] <= 0.04 and apart[int(len(apart) * 0.95)] <= 0.1
    heard = {i for i, _ in pairs}
    assert all(i in heard for i, word in enumerate(a) if word in FILLERS)
    assert out["fillers"] == sum(word in FILLERS for word in a) == 8
    # The lab's cuts fall in the measured pauses, all but one it set by hand inside connected speech.
    cuts = [
        s[k] - FROM
        for s in json.loads((lab / "edit/cut.json").read_text())["segments"]
        for k in ("src_in", "src_out")
        if FROM < s[k] < TO
    ]
    outside = [t for t in cuts if not any(p["from"] - 0.035 <= t <= p["to"] + 0.035 for p in found["pauses"])]
    assert len(cuts) == 14 and len(outside) <= 1, outside
