"""The voice tasks' side of the worker contract (S5): `<task> --in job.json --out result.json`, and the
checks their inputs share. The job's shapes are in packages/spec (src/workers/voice.ts); these hand checks
hold the same bounds, and tests/test_voice_jobs.py runs sample jobs through both."""

import argparse
import json
import re
import sys
from collections.abc import Callable
from pathlib import Path

from .mix import JOB_FIELDS, JobError, _list, _obj


def lines(o: dict) -> list[str]:
    """input.lines: the script, one string per line, none blank."""
    v = _list(o, "lines", "input", required=True)
    for i, line in enumerate(v):
        if not isinstance(line, str) or not re.search(r"\S", line):
            raise JobError(f"input.lines[{i}] must be a line of text")
    return v


def out_dir(path: Path) -> Path:
    if path.exists() and not path.is_dir():
        raise JobError(f"input.outDir is a file, not a folder: {path}")
    return path


def main(task: str, description: str, run: Callable[[object, Path], dict], argv: list[str] | None) -> int:
    """Reads the job, hands its input and folder to `run`, and writes the result. Any failure is an
    `ok:false` result and exit 1; a job file that can't be read exits 2 with no result."""
    ap = argparse.ArgumentParser(prog=task, description=description)
    ap.add_argument("--in", dest="inp", required=True, type=Path, help="job.json")
    ap.add_argument("--out", required=True, type=Path, help="result.json")
    args = ap.parse_args(argv)
    try:
        job = json.loads(args.inp.read_text())
        job_id = job["id"]
        if not isinstance(job_id, str) or not job_id:
            raise ValueError("id must be a non-empty string")
    except (OSError, ValueError, KeyError, TypeError) as e:
        print(f"{task}: cannot read the job {args.inp}: {e}", file=sys.stderr)
        return 2
    try:
        _obj(job, "the job", JOB_FIELDS)
        if job.get("task") != task:
            raise JobError(f"task must be {task}, not {job.get('task')!r}")
        output = run(job.get("input"), args.inp.resolve().parent)
        result = {"id": job_id, "ok": True, "output": output, "credits": 0}
    except JobError as e:
        result = {"id": job_id, "ok": False, "error": str(e), "credits": 0}
    except Exception as e:  # anything else still ends in a result the engine can read
        result = {"id": job_id, "ok": False, "error": f"{type(e).__name__}: {e}", "credits": 0}
    args.out.write_text(json.dumps(result, indent=2) + "\n")
    return 0 if result["ok"] else 1
