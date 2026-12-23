"""A long line is read or refused in under 2 seconds, in both accents, in time that grows with its length;
a refusal stays short; and the quick reading of long words answers as misaki's own does. misaki only, no
voice model."""

import hashlib
import inspect
import random
import signal
import time
from importlib.metadata import version

import pytest

from fv_audio import phonemes, spoken, task
from fv_audio.mix import JobError

pytest.importorskip("misaki", reason="needs the speaking install group")

LONGEST = task.LONGEST_LINE
SHORTER = LONGEST // 4
SECONDS = 2.0
# Four times the line takes about four times as long; work that grows with its square takes sixteen.
GROWTH = 8
NOISE = 0.05  # seconds: under it, a ratio of two times says nothing
# By the clock, for each test here: work that has stopped growing with its line fails and does not hang.
LIMIT = 10


class TooSlow(BaseException):
    """Not an Exception, so that nothing on the way takes it for a fault of the line."""


@pytest.fixture(autouse=True)
def time_limit():
    def stop(*_):
        raise TooSlow(f"over {LIMIT} s")

    before = signal.signal(signal.SIGALRM, stop)
    signal.alarm(LIMIT)
    yield
    signal.alarm(0)
    signal.signal(signal.SIGALRM, before)


@pytest.fixture(scope="module")
def readers():
    """The reader of an accent, loaded when first asked for: the quick one, or misaki's own made of the same
    parts."""
    from misaki import en

    loaded = {}

    def reader(british: bool = False, quick: bool = True):
        if british not in loaded:
            loaded[british] = phonemes.g2p(british)
        if quick:
            return loaded[british]
        own = object.__new__(en.G2P)
        own.__dict__.update(loaded[british].__dict__)
        return own

    return reader


def read(english, line: str) -> None:
    """All that speak does with a script's words before it loads the voice; refusing is an answer."""
    film, keys = spoken.film({})
    try:
        for said in phonemes.script(english, [line], film, None, keys):
            phonemes.chunks(said)
    except JobError:
        return
    spoken.said_lines([line], film)
    spoken.said_lines([line], film, spoken.dashed)


def seconds(english, line: str) -> float:
    """The processor time of one reading: a busy Mac stretches the clock far more than this."""
    start = time.process_time()
    read(english, line)
    return time.process_time() - start


def timed(english, line) -> None:
    """`line` gives the line of a length. The shorter one is read only when the longer one took long enough
    for their ratio to say anything."""
    long = seconds(english, line(LONGEST))
    if long < GROWTH * NOISE:
        return
    short = seconds(english, line(SHORTER))
    if long >= SECONDS or long >= GROWTH * max(short, NOISE):  # once more: another program may have run
        short, long = max(short, seconds(english, line(SHORTER))), min(long, seconds(english, line(LONGEST)))

    assert long < SECONDS
    assert long < GROWTH * max(short, NOISE), f"{short:.2f} s for {SHORTER}, {long:.2f} s for {LONGEST}"


# A unit for each way through the reading, repeated to the longest line. Of those that go the same way only
# one is here: the other dashes spaCy takes off one by one go as the em dash does; ( ) and “ as "; ’ as the
# apostrophe; +, the question-mark sign and an emoji as %; "noon—", "noon…" and "x-" as "noon-". A mark
# inside a word goes through spoken.split, which has its own test.
UNITS = [
    "-", "‐", "—", "- ",
    "1", "1,", "1.", " ", "\u00a0", '"', "'", "`", "[", "{", '" ', "( ",
    "a", "A", "Ab", "a.", "é.", "ａ", ".", "…", ",", "%",
    "noon-", "noon ", "noon-night ", "1-", "1 ", "1'1 ", "a'1 ", "$1 ", "$1", "usd ", "+44 ", "Q1-Q2-",
]  # fmt: skip


def repeated(unit: str, before: str = "", after: str = ""):
    return lambda length: before + (unit * length)[: length - len(before + after)] + after


LINES = {ascii(unit): repeated(unit) for unit in UNITS}


@pytest.mark.parametrize("line", LINES.values(), ids=LINES)
def test_a_long_line_is_answered_in_time_that_grows_with_it(readers, line):
    timed(readers(), line)


# misaki's British voice says no -ing after a long vowel or a schwa, so no stretch of a long number or of
# long capitals answers, and each was asked: the one place where an accent goes its own way.
ENDINGS = {
    "number-with-ing-in-a-sentence": repeated(",", "We were 4,", "4ing all night."),
    "number-with-dots-and-ing": repeated(",.", "4", "4ing"),
    "digits-apart-with-ing": repeated("4" + "," * 199, "4,", "4ing"),
    "capitals-with-ing": repeated("Ⓡ", "", "ing"),
}


@pytest.mark.parametrize("british", [False, True], ids=["american", "british"])
@pytest.mark.parametrize("line", ENDINGS.values(), ids=ENDINGS)
def test_a_long_word_that_one_accent_cannot_end_is_answered_in_time(readers, line, british):
    timed(readers(british), line)


def test_the_punctuation_of_a_very_long_word_is_split_off_at_once():
    start = time.process_time()
    word = "a" + '"' * 30_000 + "b"  # marks with more word after them: a pattern tries each as the end
    assert spoken.split(word) == ("", word, "")
    assert time.process_time() - start < 0.2


# Pieces that misaki cuts a word into, and the endings and shapes its lexicon knows.
PIECES = [
    "a", "A", "b", "s", "d", "ed", "ing", "es", "'s", "'", "’", "-", "—", "…", ".", ",", "1", "2", "4", "0",
    "st", "th", "noon", "and", "the", "to", "used", "vs", "am", "I", "U", "R", "Ⓡ", "S.", "Ph.", "D.", "é",
    "ａ", "½", "²", "\u0301", '"', "(", "$", "%", "&", "/", "?", "run", "NASA", "city", "ies", "bett",
    "cking", "AB", "cD",
]  # fmt: skip
# Words the random ones seldom make: an ending the dictionary check takes off, and long numbers and
# capitals before -ing, which only one accent says.
ENDED = ["baha'ising", "argus-eyeding", "4" + "," * 60 + "4ing", "4" + ",." * 30 + "4ing", "R" * 60 + "ing"]
ENDED += ["O" * 60 + "ing", "40" + "," * 60 + "ing", "-4" + "," * 60 + "ing", "4." + "," * 60 + "5ing"]


def answer(model, text: str):
    try:
        out, tokens = model(text, preprocess=False)
    except Exception as error:
        return type(error).__name__
    return out, [(t.text, t.phonemes, t.whitespace, t._.rating) for t in tokens]


@pytest.mark.parametrize(
    ("british", "short", "long"), [(False, 500, 25), (True, 150, 8)], ids=["american", "british"]
)
def test_words_of_many_pieces_are_read_as_misaki_reads_them(readers, british, short, long):
    rng = random.Random(199)
    words = list(ENDED)
    for pieces, count in (((1, 14), short), ((25, 40), long)):
        for _ in range(count):
            few = rng.sample(PIECES, rng.randint(2, 6))
            length = rng.randint(*pieces)
            words.append("".join(rng.choice(few if rng.random() < 0.7 else PIECES) for _ in range(length)))
    quick, misaki = readers(british), readers(british, quick=False)

    assert [word for word in words if answer(quick, word) != answer(misaki, word)] == []


def test_long_runs_are_split_into_words_as_spacy_splits_them(readers):
    import spacy

    quick, spacy_own = readers().nlp.tokenizer, spacy.load("en_core_web_sm", enable=[]).tokenizer
    for unit in ["—", ".", "..", "a.", "1+", "1km", "…", "%", '"', "°C."]:
        for n in (1, 63, 64, 65, 300):
            for line in (unit * n, "a" + unit * n, "5" + unit * n, unit * n + "b " + unit * n, "1" + unit * n + "km."):
                assert [t.text for t in quick(line)] == [t.text for t in spacy_own(line)], (unit, n)


# fv_audio/long_words.py holds a changed copy of the first of these and takes the answers of the rest as
# given: which stretches can answer, and what an answer depends on.
COPIED = ["G2P.__call__", "G2P.retokenize", "merge_tokens"] + [
    f"Lexicon.{name}"
    for name in (
        "__call__", "get_word", "get_special_case", "is_known", "lookup", "get_NNP", "stem_s", "stem_ed",
        "stem_ing", "_s", "_ed", "_ing", "is_number", "get_number",
    )
]  # fmt: skip
SOURCE = "7a00432fb789a30ad0adc1f22a1ad2aae1c8bf39c9f54af7ffdbd002c8672c89"


def test_misaki_is_the_one_long_words_was_copied_from():
    from misaki import en

    digest = hashlib.sha256()
    for name in COPIED:
        thing = en
        for part in name.split("."):
            thing = getattr(thing, part)
        digest.update(inspect.getsource(thing).encode())

    assert (version("misaki"), digest.hexdigest()) == ("0.9.4", SOURCE), (
        "misaki changed: compare G2P.__call__ and the Lexicon methods with fv_audio/long_words.py, which "
        "copies the first and relies on the rest, then set the version and the hash here"
    )


@pytest.mark.parametrize(
    "line",
    [
        " ".join(f"${n}" for n in range(1, 2000))[:LONGEST],
        " ".join(f"{n}/{n}" for n in range(1, 2000))[:LONGEST],
        "%" * LONGEST,
        "1/" * (LONGEST // 2),
    ],
    ids=["amounts", "words", "one-long-word", "one-refused-word"],
)
def test_a_refusal_of_a_long_line_stays_short(readers, line):
    with pytest.raises(JobError) as refused:
        for said in phonemes.script(readers(), [line]):
            phonemes.chunks(said)

    assert len(str(refused.value)) < 2500


def test_a_refusal_lists_the_first_few_and_counts_the_rest(readers):
    with pytest.raises(JobError) as refused:
        phonemes.script(readers(), [" ".join(f"{n}/{n}" for n in range(1, 13))])

    message = str(refused.value)
    assert "'5/5'" in message and "'6/6'" not in message and "; and 7 more" in message
