"""A long line is read or refused in under 2 seconds, in time that grows with its length, and the quick
reading of long words answers as misaki's own does. misaki only, no voice model."""

import random
import time

import pytest

from fv_audio import phonemes, spoken
from fv_audio.mix import JobError

pytest.importorskip("misaki", reason="needs the speaking install group")

# No script has a longest line in the worker or its spec: these are the longest a finding named.
LONGEST = 10_000
SHORTER = LONGEST // 4
SECONDS = 2.0
# Four times the line takes about four times as long; work that grows with its square takes sixteen.
GROWTH = 8
NOISE = 0.05  # seconds: under it, a ratio of two times says nothing

DASHES = ["-", "‐", "‑", "‒", "–", "—", "―", "−", "\u00ad", "--", "-–—", "- "]
OTHERS = [
    "1", "1,", "1.", " ", "\u00a0", '"', "'", "’", "“", "`", "(", ")", "[", "{", '" ', "( ",
    "a", "A", "Ab", "a.", "é.", "ａ", ".", "…", ",", "%", "+", "❓", "🙂",
    "noon-", "noon—", "noon…", "noon ", "noon-night ", "1-", "1 ", "1'1 ", "a'1 ", "$1 ", "$1", "usd ",
    "+44 ", "x-", "Q1-Q2-",
]  # fmt: skip
# Marks that are stripped off a word are looked at inside one too.
INSIDE = ['"', "(", "-", "—", ".", "$", ",", "…"]
LINES = [(unit, "", "") for unit in DASHES + OTHERS] + [(unit, "a", "b") for unit in INSIDE]


@pytest.fixture(scope="module")
def english():
    return phonemes.g2p(british=False)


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


def seconds(english, unit: str, before: str, after: str, length: int) -> float:
    """The processor time of one reading: a busy Mac stretches the clock far more than this."""
    line = before + (unit * length)[: length - len(before + after)] + after
    start = time.process_time()
    read(english, line)
    return time.process_time() - start


IDS = [ascii(unit) + ("-inside" if before else "") for unit, before, _ in LINES]


@pytest.mark.parametrize(("unit", "before", "after"), LINES, ids=IDS)
def test_a_long_line_is_answered_in_time_that_grows_with_it(english, unit, before, after):
    def measured():
        return (seconds(english, unit, before, after, n) for n in (SHORTER, LONGEST))

    short, long = measured()
    if long >= SECONDS or long >= GROWTH * max(short, NOISE):  # once more: another program may have run
        again_short, again_long = measured()
        short, long = max(short, again_short), min(long, again_long)

    assert long < SECONDS
    assert long < GROWTH * max(short, NOISE), f"{short:.2f} s for {SHORTER}, {long:.2f} s for {LONGEST}"


# Pieces that misaki cuts a word into, and the endings and shapes its lexicon knows.
PIECES = [
    "a", "A", "b", "s", "d", "ed", "ing", "es", "'s", "'", "’", "-", "—", "…", ".", ",", "1", "2", "0", "st",
    "th", "noon", "and", "the", "to", "used", "vs", "am", "I", "U", "S.", "Ph.", "D.", "é", "ａ", "½", "²",
    "\u0301", '"', "(", "$", "%", "&", "/", "?", "run", "NASA", "city", "ies", "bett", "cking", "AB", "cD",
]  # fmt: skip


def answer(model, text: str):
    try:
        out, tokens = model(text, preprocess=False)
    except Exception as error:
        return type(error).__name__
    return out, [(t.text, t.phonemes, t.whitespace, t._.rating) for t in tokens]


@pytest.mark.parametrize(("pieces", "count"), [((1, 14), 1500), ((25, 40), 40)], ids=["short", "long"])
def test_words_of_many_pieces_are_read_as_misaki_reads_them(english, pieces, count):
    from misaki import en

    misaki = en.G2P(trf=False, british=False, fallback=None, unk=phonemes.UNKNOWN)
    rng = random.Random(199)
    words = []
    for _ in range(count):
        few = rng.sample(PIECES, rng.randint(2, 6))
        words.append("".join(rng.choice(few if rng.random() < 0.7 else PIECES) for _ in range(rng.randint(*pieces))))

    differ = [word for word in words if answer(english, word) != answer(misaki, word)]

    assert differ == []


@pytest.mark.parametrize("unit", ["—", "–", ".", "..", "a.", "1+", "1km", "…", "%", "-", ")", '"', "°C."])
def test_long_runs_are_split_into_words_as_spacy_splits_them(english, unit):
    from misaki import en

    spacy_own = en.G2P(trf=False, british=False, fallback=None, unk=phonemes.UNKNOWN).nlp.tokenizer
    for n in (1, 63, 64, 65, 300):
        for line in (unit * n, "a" + unit * n, "5" + unit * n, unit * n + "b " + unit * n, "1" + unit * n + "km."):
            assert [t.text for t in english.nlp.tokenizer(line)] == [t.text for t in spacy_own(line)], (unit, n)
