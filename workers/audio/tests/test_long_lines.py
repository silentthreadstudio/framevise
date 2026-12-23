"""A long line is read or refused, in both accents, in time that grows with its length;
a refusal stays short; and the quick reading of long words answers as misaki's own does. misaki only, no
voice model."""

import hashlib
import inspect
import random
import re
import signal
import time
from importlib.metadata import version

import pytest

from fv_audio import align, phonemes, spoken, task
from fv_audio.mix import JobError

pytest.importorskip("misaki", reason="needs the speaking install group")

LONGEST = task.LONGEST_LINE
SHORTER = LONGEST // 4
# Neither bar measures the 2 seconds a line may take on the Mac this is made for: one that a busy or slowed
# down Mac keeps cannot. The growth does not depend on the speed; these catch a hang.
SECONDS = 10.0
# Four times the line takes about four times as long; work that grows with its square takes sixteen.
GROWTH = 8
NOISE = 0.05  # seconds: under it, a ratio of two times says nothing
# By the clock, for each test here: work that has stopped growing with its line fails and does not hang.
LIMIT = 120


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
# Every letter with as many marks as one may carry (task.py refuses more): the longest units there are.
MOST = "a" + "\u0301\u0323" * (task.MARKS_ON_A_LETTER // 2)
LINES["letters-with-the-most-marks"] = repeated(MOST)
LINES["words-with-the-most-marks"] = repeated(MOST + " ")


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


# A letter and its mark that the lexicon sees as one letter, though misaki cuts them apart: full-width or
# circled, then an accent. The long shapes are looked for in the letters as the lexicon sees them.
COMPOSED = {
    "full-width-mark-before-a-number": repeated(",", "We were ａ\u03014,", "4ing all night."),
    "circled-mark-before-capitals": repeated("Ⓡ", "Ⓐ\u0301", "ing"),
}
# Every case of the first kind in the British voice, which alone can fail it, and two in the American one.
ACCENTED = [(name, line, True) for name, line in (ENDINGS | COMPOSED).items()]
ACCENTED += [(name, ENDINGS[name], False) for name in ("number-with-ing-in-a-sentence", "capitals-with-ing")]


@pytest.mark.parametrize(
    ("line", "british"),
    [(line, british) for _, line, british in ACCENTED],
    ids=[f"{name}-{'british' if british else 'american'}" for name, _, british in ACCENTED],
)
def test_a_long_word_that_one_accent_cannot_end_is_answered_in_time(readers, line, british):
    timed(readers(british), line)


def test_the_punctuation_of_a_very_long_word_is_split_off_at_once():
    start = time.process_time()
    word = "a" + '"' * 30_000 + "b"  # marks with more word after them: a pattern tries each as the end
    assert spoken.split(word) == ("", word, "")
    assert time.process_time() - start < 1.5  # the pattern this replaced took over 2 s on an idle Mac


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
ENDED += ["ａ\u03014," + "," * 60 + "4ing", "4," + "," * 30 + "Ⓐ\u03014" + "," * 30 + "4ing"]
ENDED += ["ａ\u0316\u0301" + "R" * 60 + "ing", "4," + "," * 60 + "４\u0301ing", "ⓐ\u0301.ｂ\u0301." * 4]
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


# A lone sign says one sentence however often it stands in a line: it takes one place of the five.
@pytest.mark.parametrize(
    ("line", "others"),
    [
        ("a $ b $ c $ d $ e $ f $ g 1/2 h 3/4", 2),
        ("Set $PATH first. Then $PATH and $PATH or $PATH but $PATH nor $PATH again, save 1/2 now.", 1),
    ],
    ids=["signs", "code-words"],
)
def test_a_fault_is_said_once_and_leaves_room_for_the_others(readers, monkeypatch, line, others):
    monkeypatch.setattr(align, "tokenizer", lambda: lambda text: re.findall(r"\w+", text))
    heard = line + " ?!"  # the aligner hears 1/2: a word with no sound is its other fault
    with pytest.raises(JobError) as voice:
        phonemes.script(readers(), [line, line])
    with pytest.raises(JobError) as aligner:
        align.told([heard, heard], {}, {})

    said, aligned = str(voice.value), str(aligner.value)
    assert said.count("the amount") == 1 and said.count("the word '") == others and "more" not in said
    assert aligned.count("the amount") == 1 and "the word '?!' has no sound to align" in aligned


def test_a_word_repeated_in_a_spoken_form_leaves_room_for_its_other_faults(readers):
    with pytest.raises(JobError) as refused:
        phonemes.script(readers(), ["see it"], {"it": "1/2 " * 6 + "3/4"})

    message = str(refused.value)
    assert message.count("the word '1/2'") == 1 and "the word '3/4'" in message and "more" not in message


# The marks on a letter are counted on the script as written, before misaki splits it. A character its
# splitter drops joins the marks on its two sides, so the count must not start again there.
def test_every_character_misaki_drops_between_two_marks_is_counted_across():
    from misaki import en

    mark = "\u0301"
    chars = [chr(p) for p in range(0x20, 0x30000) if not (0xD800 <= p <= 0xDFFF or chr(p).isspace())]
    # One word of them all, each between two marks: far quicker than a word for each.
    word = mark + "".join(c + mark for c in chars)
    kept = set("".join(en.subtokenize(spoken.unsigned(word))))
    dropped = [c for c in chars if c not in kept and spoken.unsigned(c)]
    assert "'" in dropped  # the splitter was asked
    # Currency signs are taken out before the splitter sees the word.
    dropped += [c for c in chars if not spoken.unsigned(c)]
    taken = []
    for c in dropped:
        try:
            task.lines({"lines": ["a" + (mark * 16 + c) * 2]})
            taken.append(hex(ord(c)))
        except JobError:
            pass

    assert taken == []


# Words that are cut to the same quote are still different words: each is counted.
def test_faults_that_are_quoted_alike_are_each_counted(readers, monkeypatch):
    monkeypatch.setattr(align, "tokenizer", lambda: lambda text: re.findall(r"\w+", text))
    stem = "https://example.com/" + "a" * spoken.QUOTED
    links = [f"{stem}/{n}/{n + 1}" for n in range(1, 8)]
    silent = ["?!" * 61 + "..." * n for n in range(1, 8)]
    for refusing in (
        lambda: phonemes.script(readers(), [" ".join(links)]),
        lambda: phonemes.script(readers(), ["see it"], {"it": " ".join(links)}),
        lambda: align.told([" ".join(silent)], {}, {}),
    ):
        with pytest.raises(JobError) as refused:
            refusing()

        assert "; and 2 more" in str(refused.value)


# One key mends every use of an amount, whatever follows it: it takes one place of the five.
def test_an_amount_used_again_leaves_room_for_the_other_faults(readers, monkeypatch):
    monkeypatch.setattr(align, "tokenizer", lambda: lambda text: re.findall(r"\w+", text))
    line = "It is $5 now, $5 later, $5 then, $5 soon, $5 again, $5 there, then 1/2 ?!"
    with pytest.raises(JobError) as voice:
        phonemes.script(readers(), [line, "Or $5 here."])
    with pytest.raises(JobError) as aligner:
        align.told([line, "Or $5 here."], {}, {})

    said, aligned = str(voice.value), str(aligner.value)
    assert said.count("the amount") == 1 and "the word '1/2'" in said and "more;" not in said
    assert aligned.count("the amount") == 1 and "the word '?!'" in aligned and "more;" not in aligned
