"""Every piece of advice the voice gives is followed, and what that gives reads. The words are those the
other tests refuse. A reason or an advice that is not known here fails: add how to follow it. misaki only,
no voice model."""

import ast
import re

import pytest

import test_amounts
import test_script_lines
import test_times
import test_words_without_espeak
from fv_audio import phonemes, spoken
from fv_audio.mix import JobError

pytest.importorskip("misaki", reason="needs the speaking install group")

# Stands for words only the person knows: "as it should be said".
OWN = "these words"

# Each reason a word is refused for, without its advice.
REASONS = (
    "would be silent or only partly said",
    "has no sound",
    "holds a broken character",
    "holds a number too long to say",
    "cannot be matched to its sounds",
    "has a fraction or a slash between digits, which is read as two numbers",
    "joins numbers with a dash and is no range that is read here",
    "would be said without its dot",
    "has a comma between digits that does not group thousands, which would be run together",
    "has an underscore between digits, which would be run together",
    "joins units of time to numbers, which would be run together",
    "would have its am said as um",
    "has a doubled hyphen on a number, which is not heard",
    "would lose its number",
    "is part of a phone number and would lose its leading zero",
)
_QUOTED = r"""'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*\""""
_REASON = re.compile(rf"the word ({_QUOTED}) ({'|'.join(map(re.escape, REASONS))})(?:: (.*))?", re.DOTALL)
_PAUSE = re.compile(r", or put a space (after|before|before and after) it for a pause$")
_WRITE = re.compile(rf"write ({_QUOTED}) (.*)", re.DOTALL)
_OFFER = r"as '[^']*'(?: if [^,']+)?"
_OFFERS = re.compile(rf"{_OFFER}(?:, or {_OFFER})*(, or else out as it should be said)?")


def _plain(text: str) -> str:
    return text.translate(spoken.HYPHENS).replace("–", "-")


def _own(word: str) -> str:
    lead, core, tail = spoken.split(word)
    return lead + OWN + tail if core else OWN


def followed(word: str, advice: str) -> list[str]:
    """What the word becomes by each way the advice names."""
    out = []
    if pause := _PAUSE.search(advice):
        before, after = "before" in pause[1], "after" in pause[1]
        out.append(re.sub(r"[-\u2010\u2011]{2}", f"{' ' * before}--{' ' * after}", word).strip())
        advice = advice[: pause.start()]
    if advice == "write it as it is said":
        return out + [_own(word)]
    if advice == "write it digit by digit":
        return out + [" ".join(spoken._digits(c) for c in word if c.isdigit())]
    write = _WRITE.fullmatch(advice)
    assert write, f"an advice that is not followed here: {advice!r}"
    named, rest = ast.literal_eval(write[1]), write[2]
    if rest == "out as it should be said":
        return out + [_own(word)]
    offers = _OFFERS.fullmatch(rest)
    assert offers, f"an advice that is not followed here: {advice!r}"
    start = _plain(word).find(_plain(named))
    assert start >= 0, f"the advice names {named!r}, which is not in {word!r}"
    for said in re.findall(r"as '([^']*)'", rest):
        out.append(word[:start] + said + word[start + len(named) :])
    return out + ([_own(word)] if offers[1] else [])


def follow(english, line: str) -> None:
    """Refuses the line, then follows each piece of advice the message gives."""
    with pytest.raises(JobError) as e:
        phonemes.words(english, line)
    message = str(e.value)
    if message.endswith(spoken.AMOUNT_HINT):
        follow_amounts(english, line, message)
    else:
        follow_words(english, line, message)


def follow_words(english, line: str, message: str) -> None:
    assert message.endswith(f": {phonemes.HINT}"), message
    found = []
    for part in re.split(r"; (?=the word )", message.removesuffix(f": {phonemes.HINT}")):
        reason = _REASON.fullmatch(part)
        assert reason, f"not a known reason: {part!r}"
        word, advice = ast.literal_eval(reason[1]), reason[3]
        assert word in line, message
        found.append((word, reason[2], advice))
    # "or write it in the script as it is said", and what the reason itself says to do: every way of each word
    # is tried, the others written in as they are said.
    ways = {word: [_own(word)] + (followed(word, advice) if advice else []) for word, _, advice in found}
    for word in ways:
        for way in ways[word]:
            new = line
            for other in ways:
                new = new.replace(other, way if other == word else ways[other][0], 1)
            assert phonemes.words(english, new), new
    # "give its spoken form in input.spoken"
    film, keys = spoken.film({word: OWN for word, _, _ in found})
    if not keys and not any("too long to say" in why for _, why, _ in found):
        assert phonemes.script(english, [line], film, None, keys), line


def follow_amounts(english, line: str, message: str) -> None:
    named = [ast.literal_eval(a) for a in re.findall(rf"the amount ({_QUOTED}) in the line", message)]
    assert named, message
    words = [ast.literal_eval(w) for w in re.findall(rf"the word ({_QUOTED}) ", message)]
    # "give the whole amount", with each other word's own form beside it; and where the message says the key
    # takes more words in, those.
    for keys in (words, re.findall(r'the key takes them in: "(.*?)"\)(?:;|:)', message)):
        if keys or not words:
            film = spoken.film(dict.fromkeys([*named, *keys], OWN))[0]
            assert phonemes.words(english, line, film), film


WORDS = sorted(
    {
        *(written for written, words in test_times.TABLE if words is None),
        *(word for word, offers in test_script_lines.HINTS if offers is None or len(word) < 40),
        *test_script_lines.OPEN_ENDED,
        *test_script_lines.NO_RANGE,
        *(word for word, _ in test_script_lines.DOUBLED),
        "--10,",
        "(--10)",
        "--10--",
        "10--.",
        "10--and",
        "ten--2",
        "5%--",
        "2,5",
        "1_000",
        "3m2s",
        "9am-ish",
        "1/2",
        "v2.1",
        "7" * 101,
    }
)
LINES = sorted(
    {
        *(line for line, words in test_script_lines.LINES if words is None),
        *(line for line, _, _ in test_script_lines.LOST),
        *test_script_lines.LOST_ZEROS,
        *(line for line, _ in test_words_without_espeak.UNSAYABLE),
        "Call +44 (0)20 now.",
        "Call +353 01 555 now.",
    }
)


@pytest.fixture(scope="module", params=[False, True], ids=["us", "gb"])
def english(request):
    return phonemes.g2p(british=request.param)


def _refused(english, line: str) -> bool:
    try:
        phonemes.words(english, line)
    except JobError:
        return True
    return False


@pytest.mark.parametrize("word", WORDS, ids=[word[:20] for word in WORDS])
def test_the_advice_about_a_refused_word_reads(english, word):
    line = f"It is 5 {word} now."
    # Some of these words are read where the hint test puts them.
    if _refused(english, line):
        follow(english, line)
    else:
        assert word not in dict(test_times.TABLE) and word not in test_script_lines.OPEN_ENDED


@pytest.mark.parametrize("line", LINES)
def test_the_advice_about_a_refused_line_reads(english, line):
    follow(english, line)


@pytest.mark.parametrize("line, forms, heard", test_amounts.CASES)
def test_the_advice_about_an_amount_reads(english, line, forms, heard):
    follow(english, line)


def test_the_example_in_the_advice_for_an_amount_reads(english):
    example = ast.literal_eval(spoken.AMOUNT_HINT[spoken.AMOUNT_HINT.index("{") :])
    assert phonemes.words(english, f"It costs {next(iter(example))}.", spoken.film(example)[0])


def test_the_example_in_the_advice_for_a_code_word_reads(english):
    with pytest.raises(JobError) as e:
        phonemes.words(english, "Set $PATH first.")
    example = ast.literal_eval(re.search(r"needs one too: (\{.*?\})", str(e.value))[1])
    assert phonemes.words(english, "Set $PATH first.", spoken.film(example)[0])


@pytest.mark.parametrize("form", ["--10", "10--", "9-5", "2,5"])
def test_the_advice_about_a_refused_spoken_form_reads(english, form):
    with pytest.raises(JobError) as e:
        phonemes.words(english, "Say cash now.", spoken.film({"cash": form})[0])
    inner = re.search(r"cannot be said \((.*)\)", str(e.value))[1]
    reason = _REASON.fullmatch(inner)
    assert reason, inner
    for new in followed(form, reason[3]):
        assert phonemes.words(english, "Say cash now.", spoken.film({"cash": new})[0]), new
