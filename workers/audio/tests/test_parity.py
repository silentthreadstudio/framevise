"""The worker's hand checks and the spec's `MixJob` (packages/spec) give every sample job the same verdict.

Each job goes whole, envelope included, through Zod and through the worker's `main()` with the mixing itself
stubbed out, so the worker's verdict is the result it writes.

Node reads the spec's Zod schema straight from its TypeScript source, so this test needs `node` (24 or later)
on the PATH and the workspace's packages installed.
"""

import copy
import json
import subprocess
from pathlib import Path

import pytest

import fv_audio.mix
from fv_audio.mix import main

SPEC = Path(__file__).resolve().parents[3] / "packages" / "spec" / "src" / "workers" / "workers.ts"

# Reads a JSON list of jobs on stdin and prints whether MixJob accepts each.
ZOD_VERDICTS = """
const { MixJob } = await import(process.argv[1]);
let text = "";
for await (const chunk of process.stdin) text += chunk;
console.log(JSON.stringify(JSON.parse(text).map((job) => MixJob.safeParse(job).success)));
"""

BASE = {
    "id": "job-1",
    "task": "mix",
    "input": {
        "deliverable": "film",
        "duration": 5.0,
        "outDir": "out",
        "voice": {
            "file": "voice.wav",
            "clips": [{"from": 0.0, "to": 3.0, "at": 0.5}],
            "words": [{"start": 0.5, "end": 0.8}],
        },
    },
}

FULL = {
    "targetLufs": {"film": -16, "share": -16, "short": -14},
    "maxDbtp": -2.3,
    "voiceBus": {"ratio": 3, "attackMs": 5, "releaseMs": 120},
    "duck": {"db": 4, "downMs": 250, "upMs": 500},
    "music": {"file": "track.wav"},
    "effects": [{"file": "clink.wav", "at": 3.75, "in": 0.0, "dur": 0.35, "gainDb": -13, "pan": 0.25}],
    "sections": [{"from": 0.0, "to": 5.0}],
    "holds": [{"from": 4.5, "to": 5.0}],
}


def put(**fields):
    return lambda job: job["input"].update(fields)


def voice_bus(**fields):
    return put(voiceBus={"ratio": 3, "attackMs": 5, "releaseMs": 120, **fields})


def effect(**fields):
    return put(effects=[{"file": "clink.wav", "at": 1.0, "gainDb": -6, **fields}])


def drop(key):
    return lambda job: job["input"].pop(key)


def voice(key, value):
    return lambda job: job["input"]["voice"].__setitem__(key, value)


def envelope(**fields):
    return lambda job: job.update(fields)


def drop_envelope(key):
    return lambda job: job.pop(key)


# name: (change to the base job, whether the job is valid)
CASES = {
    "the base job": (lambda job: None, True),
    "every optional field": (put(**copy.deepcopy(FULL)), True),
    "an unknown job field": (envelope(extra=1), False),
    "a __proto__ job field": (envelope(__proto__=1), False),
    "a constructor job field": (envelope(constructor=1), False),
    "another task": (envelope(task="render"), False),
    "an empty id": (envelope(id=""), False),
    "no id": (drop_envelope("id"), False),
    "no input": (drop_envelope("input"), False),
    "ratio at 1": (voice_bus(ratio=1), True),
    "ratio at 20": (voice_bus(ratio=20), True),
    "ratio under 1": (voice_bus(ratio=0.99), False),
    "ratio over 20": (voice_bus(ratio=20.01), False),
    "attack at 0.01 ms": (voice_bus(attackMs=0.01), True),
    "attack under 0.01 ms": (voice_bus(attackMs=0.009), False),
    "attack of 0 ms": (voice_bus(attackMs=0), False),
    "attack at 2000 ms": (voice_bus(attackMs=2000), True),
    "attack over 2000 ms": (voice_bus(attackMs=2000.5), False),
    "release at 0.01 ms": (voice_bus(releaseMs=0.01), True),
    "release under 0.01 ms": (voice_bus(releaseMs=0.009), False),
    "release of 0 ms": (voice_bus(releaseMs=0), False),
    "release at 9000 ms": (voice_bus(releaseMs=9000), True),
    "release over 9000 ms": (voice_bus(releaseMs=9000.5), False),
    "negative release": (voice_bus(releaseMs=-1), False),
    "voiceBus without its release": (put(voiceBus={"ratio": 3, "attackMs": 5}), False),
    "voiceBus null": (put(voiceBus=None), False),
    "duck of 0 dB": (put(duck={"db": 0, "downMs": 0, "upMs": 0}), True),
    "negative duck": (put(duck={"db": -1, "downMs": 250, "upMs": 500}), False),
    "one target only": (put(targetLufs={"short": -12}), True),
    "a target for an unknown deliverable": (put(targetLufs={"cinema": -16}), False),
    "a target that is not a number": (put(targetLufs={"short": "loud"}), False),
    "an unknown deliverable": (put(deliverable="cinema"), False),
    "duration at the cap": (put(duration=900), True),
    "duration over the cap": (put(duration=900.5), False),
    "zero duration": (put(duration=0), False),
    "duration as a string": (put(duration="5"), False),
    "maxDbtp as a boolean": (put(maxDbtp=True), False),
    "empty outDir": (put(outDir=""), False),
    "no voice": (drop("voice"), False),
    "music alone": (lambda job: (drop("voice")(job), put(music={"file": "track.wav"})(job)), True),
    "effects alone": (lambda job: (drop("voice")(job), effect()(job)), True),
    "no voice and an empty effects list": (lambda job: (drop("voice")(job), put(effects=[])(job)), False),
    "no voice and only holds": (lambda job: (drop("voice")(job), put(holds=[{"from": 1, "to": 2}])(job)), False),
    "music and effects without a voice": (
        lambda job: (drop("voice")(job), put(music={"file": "track.wav"}, effects=[])(job)),
        True,
    ),
    "voice null": (put(voice=None, music={"file": "track.wav"}), False),
    "a voice with no file": (lambda job: job["input"]["voice"].pop("file"), False),
    "a clip with its own file": (voice("clips", [{"file": "b.wav", "from": 0.0, "to": 1.0, "at": 0.5}]), True),
    "a clip with an empty file": (voice("clips", [{"file": "", "from": 0.0, "to": 1.0, "at": 0.5}]), False),
    "a clip with a null file": (voice("clips", [{"file": None, "from": 0.0, "to": 1.0, "at": 0.5}]), False),
    "a clip with an unknown field": (voice("clips", [{"gain": 1, "from": 0.0, "to": 1.0, "at": 0.5}]), False),
    "no clips": (voice("clips", []), False),
    "no words": (voice("words", []), False),
    "a clip placed before 0": (voice("clips", [{"from": 0.0, "to": 1.0, "at": -0.5}]), True),
    "a clip starting before 0": (voice("clips", [{"from": -1.0, "to": 1.0, "at": 0.5}]), False),
    "a clip that ends before it starts": (voice("clips", [{"from": 2.0, "to": 1.0, "at": 0.5}]), False),
    "a word before 0": (voice("words", [{"start": -0.2, "end": 0.1}]), True),
    "a zero-length hold": (put(holds=[{"from": 2.0, "to": 2.0}]), True),
    "a hold that ends before it starts": (put(holds=[{"from": 3.0, "to": 2.0}]), False),
    "a section starting before 0": (put(sections=[{"from": -1, "to": 5}]), False),
    "music null": (put(music=None), False),
    "music from a place in the track": (put(music={"file": "track.wav", "from": 12.5}), True),
    "music from its start": (put(music={"file": "track.wav", "from": 0}), True),
    "music from before its start": (put(music={"file": "track.wav", "from": -0.1}), False),
    "music from null": (put(music={"file": "track.wav", "from": None}), False),
    "music from a word": (put(music={"file": "track.wav", "from": "1"}), False),
    "music without a file": (put(music={}), False),
    "an effect played to its end": (effect(dur=None), True),
    "an effect with no dur": (effect(), True),
    "an effect of zero dur": (effect(dur=0), False),
    "an effect read from before its start": (effect(**{"in": -0.1}), False),
    "an effect gain at +24 dB": (effect(gainDb=24), True),
    "an effect gain over +24 dB": (effect(gainDb=24.5), False),
    "an effect panned past 1": (effect(pan=1.5), False),
    "an effect without a gain": (put(effects=[{"file": "clink.wav", "at": 1.0}]), False),
    "an unknown input field": (put(voicebus={"ratio": 3}), False),
    "an unknown effect field": (effect(gain=-6), False),
    "an unknown voice field": (voice("take", "voice.wav"), False),
}


def sample(change) -> dict:
    job = copy.deepcopy(BASE)
    change(job)
    return job


def worker_accepts(job: dict, tmp_path: Path) -> bool:
    """Whether the worker's main() writes an ok result; an unreadable job (exit 2) writes none."""
    job_file, out = tmp_path / "job.json", tmp_path / "result.json"
    job_file.write_text(json.dumps(job))
    code = main(["--in", str(job_file), "--out", str(out)])
    return code == 0 and json.loads(out.read_text())["ok"] is True


@pytest.fixture(scope="module")
def zod_verdicts() -> dict[str, bool]:
    jobs = [sample(change) for change, _ in CASES.values()]
    out = subprocess.run(
        ["node", "--input-type=module", "-e", ZOD_VERDICTS, SPEC.as_uri()],
        input=json.dumps(jobs),
        capture_output=True,
        text=True,
        check=True,
    )
    return dict(zip(CASES, json.loads(out.stdout), strict=True))


@pytest.mark.parametrize("case", CASES, ids=list(CASES))
def test_zod_and_the_worker_agree(tmp_path, monkeypatch, zod_verdicts, case):
    monkeypatch.setattr(fv_audio.mix, "run", lambda _job: {"stubbed": True})
    change, valid = CASES[case]
    assert (zod_verdicts[case], worker_accepts(sample(change), tmp_path)) == (valid, valid)
