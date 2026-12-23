"""speak and align: a group that is not installed fails the job by name, a bad job fails naming its field,
and the hand checks give every sample job the verdict the spec's Zod schema gives (see test_parity.py)."""

import copy
import json
import subprocess
from pathlib import Path

import pytest

import fv_audio.align
import fv_audio.groups
import fv_audio.speak
from fv_audio import spoken

SPEC = Path(__file__).resolve().parents[3] / "packages" / "spec" / "src" / "workers" / "workers.ts"
TASKS = {"speak": fv_audio.speak, "align": fv_audio.align}
BASE = {
    "speak": {"lines": ["One two three."], "voice": "af_heart", "outDir": "out"},
    "align": {"audio": "take.wav", "lines": ["One two three."], "outDir": "out"},
}


def job(task: str, **fields) -> dict:
    return {"id": "job-1", "task": task, "input": {**copy.deepcopy(BASE[task]), **fields}}


def call(tmp_path: Path, task: str, value: dict) -> tuple[int, dict]:
    job_file, out = tmp_path / "job.json", tmp_path / "result.json"
    job_file.write_text(json.dumps(value))
    code = TASKS[task].main(["--in", str(job_file), "--out", str(out)])
    return code, json.loads(out.read_text())


def installed(monkeypatch, *modules: str) -> None:
    """As if exactly `modules` of the optional ones were installed."""
    monkeypatch.setattr(fv_audio.groups.importlib.util, "find_spec", lambda m: m if m in modules else None)


@pytest.mark.parametrize("task, group", [("speak", "speaking"), ("align", "aligning")])
def test_a_missing_group_is_an_error_result_naming_it_and_what_is_missing(tmp_path, monkeypatch, task, group):
    installed(monkeypatch)
    code, result = call(tmp_path, task, job(task))
    assert code == 1
    assert result["ok"] is False and result["id"] == "job-1" and result["credits"] == 0
    assert f"{task} needs the {group} install group, which is not installed" in result["error"]
    assert "mlx_audio" in result["error"]
    assert not (tmp_path / "out").exists()


def test_align_does_not_ask_for_the_speaking_group(tmp_path, monkeypatch):
    installed(monkeypatch, "mlx", "mlx_audio")
    monkeypatch.setenv("FRAMEVISE_HOME", str(tmp_path / "home"))
    assert "fetch-models aligning" in call(tmp_path, "align", job("align"))[1]["error"]
    assert "missing: misaki, spacy, num2words, en_core_web_sm" in call(tmp_path, "speak", job("speak"))[1]["error"]


def test_a_bad_job_is_refused_before_the_group_is_looked_for(tmp_path, monkeypatch):
    installed(monkeypatch)
    _, result = call(tmp_path, "speak", job("speak", voice="zf_xiaobei"))
    assert "input.voice" in result["error"] and "install group" not in result["error"]


def test_out_dir_may_not_be_a_file(tmp_path):
    (tmp_path / "out").write_text("")
    for task in TASKS:
        assert "input.outDir is a file" in call(tmp_path, task, job(task))[1]["error"]


@pytest.mark.parametrize("task", TASKS)
def test_a_line_over_10000_characters_is_refused_at_once(tmp_path, monkeypatch, task):
    installed(monkeypatch)
    _, result = call(tmp_path, task, job(task, lines=["a short line", "a" * 10_001]))
    assert result["error"] == (
        "input.lines[1] is 10,001 characters and one line may be 10,000 at most: split it into sentences, "
        "one line each"
    )
    _, result = call(tmp_path, task, job(task, lines=["a" * 10_000]))
    assert "install group" in result["error"]


# A letter may carry 30 marks, far past what any language writes; one more is refused, naming its place. A
# currency sign between two marks does not part them: it is taken out before the line is read.
STACKED = {
    "after-a-word": ("See a" + "\u0301" * 31, 5),
    "two-orders": ("a" + "\u0301\u0323" * 4_999, 1),
    "currency-signs-between": ("ok a" + "\u0301$" * 31, 4),
    "half-width-voiced-marks": ("\uff76" + "\uff9e" * 31, 1),
    "marks-and-no-letter": ("\u0300" * 31, 1),
    # misaki's splitter drops a lone apostrophe, so the marks on both sides of it are read as one letter's.
    "apostrophes-between": ("a" + ("\u0301" * 30 + "'") * 322, 1),
    "curly-apostrophes-between": ("a" + "\u0301\u2018\u0344\u2019" * 31, 1),
}


@pytest.mark.parametrize("task", TASKS)
@pytest.mark.parametrize(("line", "at"), STACKED.values(), ids=STACKED)
def test_a_letter_with_more_marks_than_any_language_writes_is_refused(tmp_path, monkeypatch, task, line, at):
    installed(monkeypatch)
    _, result = call(tmp_path, task, job(task, lines=["a short line", line]))
    assert result["error"] == (
        f"input.lines[1]: the letter at character {at} carries more than 30 accents or marks, more than any "
        "language writes: delete the extra ones"
    )


@pytest.mark.parametrize("task", TASKS)
def test_a_letter_with_30_marks_is_taken(tmp_path, monkeypatch, task):
    installed(monkeypatch)
    _, result = call(tmp_path, task, job(task, lines=[("a" + "\u0301" * 30 + " ") * 100]))
    assert "install group" in result["error"]


@pytest.mark.parametrize("task", TASKS)
def test_a_stacked_letter_in_a_spoken_form_or_its_key_is_refused(tmp_path, monkeypatch, task):
    installed(monkeypatch)
    stacked = "a" + "\u0301" * 31
    cut = spoken.shown("b" * 500)
    for entry, where in (
        ({"two": stacked}, "input.spoken['two']"),
        ({stacked: "two"}, f"the key {stacked!r} of input.spoken"),
        ({"b" * 500: stacked}, f"input.spoken[{cut!r}]"),
        ({stacked + "b" * 500: "two"}, f"the key {spoken.shown(stacked + 'b' * 500)!r} of input.spoken"),
    ):
        _, result = call(tmp_path, task, job(task, spoken=entry))
        assert result["error"].startswith(f"{where}: the letter at character 1 carries more than 30")


# A key is looked for at every word of a line, at each number of words some key has.
@pytest.mark.parametrize("task", TASKS)
def test_a_key_of_more_than_20_words_is_refused(tmp_path, monkeypatch, task):
    installed(monkeypatch)
    _, result = call(tmp_path, task, job(task, spoken={" ".join(["no"] * 20): "yes"}))
    assert "install group" in result["error"]
    key = " ".join(["no"] * 500)
    _, result = call(tmp_path, task, job(task, spoken={key: "yes"}))
    assert result["error"] == (
        f"input.spoken: the key {spoken.shown(key)!r} is 500 words and a key may be 20 at most: give the words "
        "that are said differently a key of their own"
    )


@pytest.mark.parametrize("task", TASKS)
def test_a_refusal_quotes_a_long_key_cut(tmp_path, monkeypatch, task):
    installed(monkeypatch)
    for entry in ({"b" * 5_000: " "}, {"b" * 5_000 + "  c": "d"}):
        _, result = call(tmp_path, task, job(task, spoken=entry))
        assert "bbb…" in result["error"] and len(result["error"]) < 300


def test_a_job_that_cannot_be_read_exits_2_with_no_result(tmp_path):
    out = tmp_path / "result.json"
    assert fv_audio.speak.main(["--in", str(tmp_path / "none.json"), "--out", str(out)]) == 2
    assert not out.exists()


# name: (task, job, whether it is valid)
CASES = {
    "speak": ("speak", job("speak"), True),
    "speed at 0.5": ("speak", job("speak", speed=0.5), True),
    "speed at 2": ("speak", job("speak", speed=2), True),
    "speed under 0.5": ("speak", job("speak", speed=0.49), False),
    "speed over 2": ("speak", job("speak", speed=2.01), False),
    "speed as a boolean": ("speak", job("speak", speed=True), False),
    "speed null": ("speak", job("speak", speed=None), False),
    "a British male voice": ("speak", job("speak", voice="bm_george"), True),
    "a voice of another language": ("speak", job("speak", voice="zf_xiaobei"), False),
    "a voice that is a path": ("speak", job("speak", voice="../af_heart"), False),
    "a voice with a trailing line feed": ("speak", job("speak", voice="af_heart\n"), False),
    "no lines": ("speak", job("speak", lines=[]), False),
    "a blank line": ("speak", job("speak", lines=["one", "  "]), False),
    "a line that is not text": ("speak", job("speak", lines=[3]), False),
    "speak with no outDir": ("speak", job("speak", outDir=""), False),
    "speak with spoken forms": ("speak", job("speak", spoken={"Medellín": "Med a yin", "nginx": "/nˈu/"}), True),
    "align with spoken forms": ("align", job("align", spoken={"Medellín": "Med a yin"}), True),
    "no spoken forms": ("speak", job("speak", spoken={}), True),
    "spoken null": ("speak", job("speak", spoken=None), False),
    "spoken as a list": ("align", job("align", spoken=["a"]), False),
    "a spoken form that is not text": ("speak", job("speak", spoken={"a": 1}), False),
    "a blank spoken form": ("align", job("align", spoken={"a": " "}), False),
    "a spoken key of two words": ("speak", job("speak", spoken={"a b": "c"}), True),
    "a spoken key with two spaces": ("speak", job("speak", spoken={"a  b": "c"}), False),
    "a spoken key that ends in a space": ("align", job("align", spoken={"a ": "c"}), False),
    "an empty spoken key": ("align", job("align", spoken={"": "c"}), False),
    "a spoken key named __proto__": ("speak", job("speak", spoken={"__proto__": "c"}), False),
    "speak naming a model": ("speak", job("speak", model="kokoro"), False),
    "another task": ("speak", {**job("speak"), "task": "mix"}, False),
    "an unknown job field": ("speak", {**job("speak"), "extra": 1}, False),
    "align": ("align", job("align"), True),
    "align a window": ("align", job("align", window={"from": 0, "to": 2.5}), True),
    "an empty window": ("align", job("align", window={"from": 1, "to": 1}), False),
    "a window that ends before it starts": ("align", job("align", window={"from": 2, "to": 1}), False),
    "a window before 0": ("align", job("align", window={"from": -1, "to": 1}), False),
    "a window with no end": ("align", job("align", window={"from": 1}), False),
    "window null": ("align", job("align", window=None), False),
    "align with no audio": ("align", job("align", audio=""), False),
    "align with blank text": ("align", job("align", lines=[""]), False),
    "align naming a voice": ("align", job("align", voice="af_heart"), False),
}

# Reads {task, job} pairs on stdin and prints whether that task's schema accepts each.
ZOD_VERDICTS = """
const spec = await import(process.argv[1]);
const schema = { speak: spec.SpeakJob, align: spec.AlignJob };
let text = "";
for await (const chunk of process.stdin) text += chunk;
console.log(JSON.stringify(JSON.parse(text).map(([t, job]) => schema[t].safeParse(job).success)));
"""


@pytest.fixture(scope="module")
def zod_verdicts() -> dict[str, bool]:
    out = subprocess.run(
        ["node", "--input-type=module", "-e", ZOD_VERDICTS, SPEC.as_uri()],
        input=json.dumps([[task, value] for task, value, _ in CASES.values()]),
        capture_output=True,
        text=True,
        check=True,
    )
    return dict(zip(CASES, json.loads(out.stdout), strict=True))


@pytest.mark.parametrize("case", CASES, ids=list(CASES))
def test_zod_and_the_worker_agree(tmp_path, monkeypatch, zod_verdicts, case):
    task, value, valid = CASES[case]
    monkeypatch.setattr(TASKS[task], "run", lambda _job: {"stubbed": True})
    code, result = call(tmp_path, task, value)
    assert (zod_verdicts[case], code == 0 and result["ok"]) == (valid, valid)


def test_zod_takes_the_results_that_list_amounts():
    amounts = spoken.said_lines(["It raised $5 million.", "No money."], {"$5": "five dollars"})
    numbers = spoken.said_lines(["Pages 5-10."], {}, spoken.dashed)
    pinned = {"model": "org/model", "revision": "a" * 40, "amounts": amounts, "numbers": numbers}
    results = [
        ["SpeakResult", {"take": "/abs/take.wav", **pinned}],
        ["AlignResult", {"words": "/abs/words.json", "count": 6, **pinned}],
    ]
    script = """
    const spec = await import(process.argv[1]);
    let text = "";
    for await (const chunk of process.stdin) text += chunk;
    for (const [name, output] of JSON.parse(text)) spec[name].parse({ id: "j", ok: true, output, credits: 0 });
    """
    subprocess.run(
        ["node", "--input-type=module", "-e", script, SPEC.as_uri()],
        input=json.dumps(results),
        capture_output=True,
        text=True,
        check=True,
    )
