"""The align task: `uv run --project workers/audio align --in job.json --out result.json`. Any audio and
its text to words.json. The job is checked and the aligning group looked for; the alignment itself is not
built yet."""

import sys
from dataclasses import dataclass
from pathlib import Path

from . import task
from .groups import require
from .mix import JobError, Span, _obj, _path, _span


@dataclass(frozen=True)
class AlignJob:
    audio: Path
    lines: list[str]
    window: Span | None  # file seconds; None is the whole file
    out_dir: Path


def parse_job(inp: object, base: Path) -> AlignJob:
    """Reads the align task's `input`. Relative paths resolve against `base` (the job file's folder)."""
    o = _obj(inp, "input", ("audio", "lines", "window", "outDir"))
    window = None
    if "window" in o:
        window = _span(o["window"], "input.window", lo=0.0)
        if window.end == window.start:
            raise JobError("input.window holds nothing")
    return AlignJob(
        audio=_path(o, "audio", "input", base),
        lines=task.lines(o),
        window=window,
        out_dir=task.out_dir(_path(o, "outDir", "input", base)),
    )


def run(job: AlignJob) -> dict:
    require("align", "aligning")
    raise JobError("align is not built yet")


def main(argv: list[str] | None = None) -> int:
    return task.main("align", "Find a text's words in audio.", lambda inp, base: run(parse_job(inp, base)), argv)


if __name__ == "__main__":
    sys.exit(main())
