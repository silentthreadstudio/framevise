"""Local-only: re-mix the hash map film's existing sound files and hold the result against its approved master.

The film lives in a private lab, so this test skips unless FV_HASHMAP_LAB points at its `projects/hashmap`
folder. Nothing is copied from it: the beat table, the hold and the file names are read from its
`film/build.py` at test time, the words from `narration/E-words.json`, the effects from each beat's
`sfx.json`. Score placeholders are muted, as in the approved mix; the synthesised ticks, knocks and swishes
are not sound files and are left out.
"""

import ast
import json
import os
from pathlib import Path

import numpy as np
import pytest
from conftest import write_job

from fv_audio.audio_io import SR, load
from fv_audio.mix import main

LAB = Path(os.environ.get("FV_HASHMAP_LAB", "/nonexistent"))
pytestmark = pytest.mark.skipif(
    not (LAB / "film" / "build.py").is_file(),
    reason="set FV_HASHMAP_LAB to the lab's projects/hashmap folder to run the hash map re-mix",
)


def build_constants() -> dict:
    """The literal top-level assignments of the lab's film/build.py (BEATS, HOLD, VOICE, MUSIC, DUR)."""
    out = {}
    for node in ast.parse((LAB / "film" / "build.py").read_text()).body:
        if not isinstance(node, ast.Assign):
            continue
        for target in node.targets:
            names = [target] if isinstance(target, ast.Name) else getattr(target, "elts", [])
            try:
                values = ast.literal_eval(node.value)
            except ValueError:
                continue
            values = [values] if len(names) == 1 else values
            for n, v in zip(names, values, strict=False):
                if isinstance(n, ast.Name):
                    out[n.id] = v
    return out


def onset(path: Path) -> float:
    a = load(path)
    return float(np.argmax(np.abs(a / (np.abs(a).max() + 1e-12)) > 0.03) / SR)


def is_score(e: dict) -> bool:
    if e.get("kind") == "score-placeholder" or e.get("synth") == "pluck":
        return True
    d = (e.get("what") or e.get("action") or "").lower()
    return d.startswith("score") or "pluck" in os.path.basename(e.get("file") or e.get("src") or "")


def effects(beats: list) -> list[dict]:
    """Every sound-file effect in the beats' sfx.json, at film time (16:9), in the lab's three shapes."""
    out = []
    for b, s0, *_ in beats:
        for e in json.loads((LAB / "beats" / b / "sfx.json").read_text())["events"]:
            if is_score(e) or "synth" in e:
                continue
            ev = {"at": s0 + e["t"], "gainDb": e["gain_db"], "pan": e.get("pan", 0.0)}
            if "file" in e:
                ev |= {"file": str(LAB / e["file"]), "in": e["in"], "dur": e["dur"]}
            elif "src" in e:
                ev |= {"file": str(LAB / "beats" / b / e["src"]), "in": e["in"], "dur": e["dur"]}
            else:  # path from the lab repo root, onset-trimmed; with no length, the sound rings out
                f = (LAB.parent.parent / e["sound"]).resolve()
                o = onset(f)
                start = o if e.get("dur") else max(0.0, o - 0.005)
                ev |= {"file": str(f), "in": start, "dur": e.get("dur")}
            out.append(ev)
    return out


def words(beats: list) -> list[dict]:
    w = json.loads((LAB / "narration" / "E-words.json").read_text())
    out = []
    for _, _, _, sl, at in beats:
        if sl:
            out += [
                {"start": at + x["start"] - sl[0], "end": at + x["end"] - sl[0]}
                for x in w
                if sl[0] - 1e-3 <= x["start"] < sl[1] - 1e-3
            ]
    return out


def lag(ref: np.ndarray, got: np.ndarray) -> int:
    """Samples by which `got` trails `ref`, from the cross-correlation peak."""
    n = min(len(ref), len(got))
    c = np.fft.irfft(np.fft.rfft(got[:n], 2 * n) * np.conj(np.fft.rfft(ref[:n], 2 * n)))
    k = int(np.argmax(np.abs(c)))
    return k if k < n else k - 2 * n


def test_the_hash_map_remix_matches_its_approved_master(tmp_path):
    k = build_constants()
    beats = k["BEATS"]
    job = {
        "id": "hashmap-16x9",
        "task": "mix",
        "input": {
            "deliverable": "film",
            "duration": k["DUR"],
            "outDir": str(tmp_path / "out"),
            "voice": {
                "file": str(LAB / k["VOICE"]),
                "clips": [{"from": sl[0], "to": sl[1], "at": at} for _, _, _, sl, at in beats if sl],
                "words": words(beats),
            },
            "music": {"file": str(LAB / k["MUSIC"])},
            "effects": effects(beats),
            "sections": [{"from": s0, "to": s1} for _, s0, s1, *_ in beats],
            "holds": [{"from": k["HOLD"][0], "to": k["HOLD"][1]}],
        },
    }
    assert main(["--in", str(write_job(tmp_path, job)), "--out", str(tmp_path / "result.json")]) == 0
    out = json.loads((tmp_path / "result.json").read_text())["output"]

    assert abs(out["lufs"] - -16.0) <= 0.5
    assert out["dbtp"] <= -2.0
    for path in [out["mix"], *out["stems"].values()]:
        assert Path(path).stat().st_size > 0

    ours = load(Path(out["mix"]))
    approved = load(LAB / "film" / "renders" / "hashmap-16x9.mp4")[: len(ours)]
    assert len(ours) == len(approved)
    # the estimator sees one sample: a copy of our mix one sample late reads lag 1
    late = np.concatenate([[0.0], ours[:-1]])
    assert lag(approved[: 20 * SR], late[: 20 * SR]) == 1
    # 0 samples in every 10 s window of the film, not only at its start
    window = 10 * SR
    lags = {
        s // SR: lag(approved[s : s + window], ours[s : s + window])
        for s in range(0, len(ours) - SR, window)
        if np.abs(approved[s : s + window]).max() > 1e-4
    }
    assert len(lags) == 9
    assert lags == dict.fromkeys(lags, 0)
    # the same mix, not only the same loudness (the gap is AAC and the left-out synthesised effects)
    assert np.corrcoef(approved, ours)[0, 1] > 0.99
