"""The voice tasks' side of the worker contract (S5): `<task> --in job.json --out result.json`, and the
checks their inputs share. The job's shapes are in packages/spec (src/workers/voice.ts); these hand checks
hold the same bounds, and tests/test_voice_jobs.py runs sample jobs through both."""

import argparse
import errno
import json
import os
import re
import sys
import unicodedata
import uuid
from collections.abc import Callable
from pathlib import Path

from .mix import JOB_FIELDS, JobError, _list, _obj
from .spoken import shown, unsigned

LONGEST_LINE = 10_000  # characters of one line of a script
# The most marks one letter may carry. Real writing stays under ten: two in Vietnamese, four in polytonic
# Greek, about six in pointed Hebrew with its cantillation, eight in the tallest Tibetan stacks. 30 is where
# Unicode's Stream-Safe Text Format draws the line (UAX #15). Reading a letter takes time that grows with the
# square of its marks: thousands of them took seconds.
MARKS_ON_A_LETTER = 30
# misaki's splitter drops one of these when no letter follows it, and reads the marks on its two sides as
# one letter's. A test goes through the characters for any other it drops.
DROPPED = "'\u2018\u2019"
# The most words of one key of input.spoken: each number of words that a key has is looked for at every word
# of a line.
KEY_WORDS = 20


def _mark(c: str) -> bool:
    """Whether it stacks on the letter before it. The half-width voiced marks are letters until NFKC."""
    return unicodedata.category(c)[0] == "M" or unicodedata.combining(unicodedata.normalize("NFKD", c)[0]) != 0


def _not_stacked(text: str, where: str) -> None:
    """Refuses a letter with more than MARKS_ON_A_LETTER marks, before any step that reads it."""
    letter, marks = 0, 0
    for i, c in enumerate(text):
        if _mark(c):
            marks += 1
            if marks > MARKS_ON_A_LETTER:
                raise JobError(
                    f"{where}: the letter at character {letter + 1:,} carries more than {MARKS_ON_A_LETTER} "
                    "accents or marks, more than any language writes: delete the extra ones"
                )
        # The count goes on over what the reading takes out: a currency sign (unsigned) and a dropped mark.
        elif unsigned(c) and c not in DROPPED:
            letter, marks = i, 0


def lines(o: dict) -> list[str]:
    """input.lines: the script, one string per line, none blank, over LONGEST_LINE or with a letter under
    too many marks."""
    v = _list(o, "lines", "input", required=True)
    for i, line in enumerate(v):
        if isinstance(line, str) and len(line) > LONGEST_LINE:
            raise JobError(
                f"input.lines[{i}] is {len(line):,} characters and one line may be {LONGEST_LINE:,} at most: "
                "split it into sentences, one line each"
            )
        if not isinstance(line, str) or not re.search(r"\S", line):
            raise JobError(f"input.lines[{i}] must be a line of text")
        _not_stacked(line, f"input.lines[{i}]")
    return v


def spoken(o: dict) -> dict[str, str]:
    """input.spoken's shape; what its keys and values mean is checked against the script (spoken.py)."""
    v = o.get("spoken", {})
    if not isinstance(v, dict):
        raise JobError("input.spoken must be an object of words and their spoken forms")
    for key, form in v.items():
        quoted = repr(shown(key))
        _not_stacked(key, f"the key {quoted} of input.spoken")
        if not re.fullmatch(r"\S+(?: \S+)*", key) or key == "__proto__":
            raise JobError(f"input.spoken: the key {quoted} must be a word, or words with one space between them")
        if (words := key.count(" ") + 1) > KEY_WORDS:
            raise JobError(
                f"input.spoken: the key {quoted} is {words:,} words and a key may be {KEY_WORDS} at most: give "
                "the words that are said differently a key of their own"
            )
        if not isinstance(form, str) or not re.search(r"\S", form):
            raise JobError(f"input.spoken[{quoted}] must be words or /phonemes/")
        _not_stacked(form, f"input.spoken[{quoted}]")
    return v


def create(path: Path, write: Callable[[Path], object], holds: str) -> None:
    """Makes a new file whole or not at all, and never over one that is there: `write` fills a file
    beside it, which is then put into place."""
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_name(f".{path.name}.{uuid.uuid4().hex}.part")
    try:
        write(part)
        _place(part, path)
    except FileExistsError:
        raise JobError(f"{path} already holds {holds}: give this one another folder") from None
    finally:
        part.unlink(missing_ok=True)


def _place(part: Path, path: Path) -> None:
    """Gives the finished file its name, raising FileExistsError when the name is taken."""
    try:
        os.link(part, path)
    except OSError as e:
        if e.errno not in (errno.ENOTSUP, errno.EOPNOTSUPP):
            raise
        # No hard links here (exFAT): take the name with an empty file, then move the finished one onto it.
        os.close(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o666))
        try:
            os.replace(part, path)
        except BaseException:
            path.unlink(missing_ok=True)
            raise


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
