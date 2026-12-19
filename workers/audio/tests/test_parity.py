"""The worker's hand checks and the spec's `MixJob` (packages/spec) give every sample job the same verdict.

Node reads the spec's Zod schema straight from its TypeScript source, so this test needs `node` (24 or later)
on the PATH and the workspace's packages installed.
"""

import copy
import json
import subprocess
from pathlib import Path

import pytest

from fv_audio.mix import JobError, parse_job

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
    return lambda i: i.update(fields)


def voice_bus(**fields):
    return put(voiceBus={"ratio": 3, "attackMs": 5, "releaseMs": 120, **fields})


def effect(**fields):
    return put(effects=[{"file": "clink.wav", "at": 1.0, "gainDb": -6, **fields}])


def drop(key):
    return lambda i: i.pop(key)


def voice(key, value):
    return lambda i: i["voice"].__setitem__(key, value)


# name: (change to the base input, whether the job is valid)
CASES = {
    "the base job": (lambda i: None, True),
    "every optional field": (lambda i: i.update(copy.deepcopy(FULL)), True),
    "ratio at 1": (voice_bus(ratio=1), True),
    "ratio at 20": (voice_bus(ratio=20), True),
    "ratio under 1": (voice_bus(ratio=0.99), False),
    "ratio over 20": (voice_bus(ratio=20.01), False),
    "attack at 0.01 ms": (voice_bus(attackMs=0.01), True),
    "attack under 0.01 ms": (voice_bus(attackMs=0.009), False),
    "attack of 0 ms": (voice_bus(attackMs=0), False),
    "release of 0 ms": (voice_bus(releaseMs=0), True),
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
    change(job["input"])
    return job


def worker_accepts(job: dict, base: Path) -> bool:
    try:
        parse_job(job["input"], base)
    except JobError:
        return False
    return True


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
def test_zod_and_the_worker_agree(tmp_path, zod_verdicts, case):
    change, valid = CASES[case]
    job = sample(change)
    assert (zod_verdicts[case], worker_accepts(job, tmp_path)) == (valid, valid)
