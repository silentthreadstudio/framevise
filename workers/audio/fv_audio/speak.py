"""The speak task: `uv run --project workers/audio speak --in job.json --out result.json`. Script lines to
a Kokoro take. The job is checked and the speaking group looked for; the voice itself is
not built yet."""

import re
import sys
from dataclasses import dataclass
from pathlib import Path

from . import task
from .groups import require
from .mix import JobError, _num, _obj, _path

VOICE = r"[ab][fm]_[a-z]+"  # Kokoro's English voices: American or British, female or male
SPEED = (0.5, 2.0)


@dataclass(frozen=True)
class SpeakJob:
    lines: list[str]
    voice: str
    speed: float
    out_dir: Path


def parse_job(inp: object, base: Path) -> SpeakJob:
    """Reads the speak task's `input`. A relative outDir resolves against `base` (the job file's folder)."""
    o = _obj(inp, "input", ("lines", "voice", "speed", "outDir"))
    voice = o.get("voice")
    if not isinstance(voice, str) or not re.fullmatch(VOICE, voice):
        raise JobError("input.voice must be a Kokoro English voice, such as af_heart")
    return SpeakJob(
        lines=task.lines(o),
        voice=voice,
        speed=_num(o, "speed", "input", 1.0, lo=SPEED[0], hi=SPEED[1]),
        out_dir=task.out_dir(_path(o, "outDir", "input", base)),
    )


def run(job: SpeakJob) -> dict:
    require("speak", "speaking")
    raise JobError("speak is not built yet")


def main(argv: list[str] | None = None) -> int:
    return task.main("speak", "Speak a script with Kokoro.", lambda inp, base: run(parse_job(inp, base)), argv)


if __name__ == "__main__":
    sys.exit(main())
