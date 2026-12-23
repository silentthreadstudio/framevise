"""Times, versions and ranges. Each of the common ones reads as the words beside it, in both accents, or is
refused by name. These run the real misaki, so they need the speaking group; no model."""

import importlib.util

import pytest

from fv_audio import phonemes, spoken
from fv_audio.mix import JobError

needs_misaki = pytest.mark.skipif(importlib.util.find_spec("misaki") is None, reason="needs the speaking install group")

# What the script writes, and the words it is read as. None: refused by name, in both accents.
TABLE = [
    ("9am", "nine AM"),
    ("9AM", "nine AM"),
    ("12am", "twelve AM"),
    ("9pm", "nine PM"),
    ("5pm", "five PM"),
    ("12pm", "twelve PM"),
    ("9a.m.", "nine AM"),
    ("9p.m.", "nine PM"),
    ("9:00am", None),
    ("9:30am", None),
    ("9.30am", None),
    ("9:05", None),
    ("12:00", None),
    ("17:30", None),
    ("00:00", None),
    ("1:02:03", None),
    ("250ms", None),
    ("2hrs", None),
    ("90s", "nineties"),
    ("1990s", "nineteen nineties"),
    ("v1", "V one"),
    ("v2", "V two"),
    ("v10", "V ten"),
    ("v2.1", None),
    ("v1.0.0", None),
    ("2.0", None),
    ("1.2.3", None),
    ("3.14", "three point one four"),
    ("ES5", "E S five"),
    ("ES6", "E S six"),
    ("es6", "E S six"),
    ("ES2015", "E S twenty fifteen"),
    ("Python3", "Python three"),
    ("HTML5", "HTML five"),
    ("10-20", "ten to twenty"),
    ("10–20", "ten to twenty"),
    ("1-2", "one to two"),
    ("3-5", "three to five"),
    ("0-10", "zero to ten"),
    ("2.5-3", None),
    ("100-200", None),
    ("1,000-2,000", None),
    ("2020-2025", "twenty twenty to twenty twenty five"),
    ("5-10%", "five to ten percent"),
    ("5%-10%", "five percent to ten percent"),
    ("3-4x", "three to four x"),
    ("9am-5pm", "nine AM to five PM"),
    ("9-5pm", "nine to five PM"),
    ("2pm-4pm", "two PM to four PM"),
    ("11am–1pm", "eleven AM to one PM"),
    ("10-20ms", None),
    ("9:00-17:00", None),
    ("9-5", None),
    ("24-7", None),
    ("3-1", None),
    ("1990-95", None),
    ("2024-01-05", None),
    ("10—20", None),
    ("24/7", None),
    ("9am-ish", None),
    ("555-1234", None),
    ("0-100", None),
    ("1-800", None),
    ("9-11", None),
    ("7-11", None),
    ("-5-10", None),
    ("+5-10%", None),
    ("~10-20", None),
    ("+1-800-555-0100", None),
    ("(555)-123-4567", None),
    ("101-105", None),
    ("5k-10k", None),
    ("10-20k", None),
    ("10MB-20MB", None),
    ("10ms-20ms", None),
    ("2x-4x", None),
    ("20th-25th", None),
    ("1st-3rd", None),
    ("1990s-2000s", None),
    ("2023-24", None),
    ("9001-2015", None),
    ("4-4-2", None),
    ("10\u201120", None),
    ("10\u221220", None),
    ("10\u201220", None),
    ("UTF-8-1", None),
    ("3D-2", None),
    ("2,5", None),
    ("1.000,5", None),
    ("1_000", None),
    ("3m2s", None),
]


def test_the_table_holds_sixty_or_more():
    assert len({written for written, _ in TABLE}) == len(TABLE) >= 60


@pytest.fixture(scope="module", params=[False, True], ids=["us", "gb"])
def english(request):
    return phonemes.g2p(british=request.param)


def unstressed(said: str) -> str:
    return said.translate(str.maketrans("", "", phonemes.STRESS))


def sounds(english, line: str) -> str:
    return " ".join(ps for _, ps in phonemes.words(english, line))


@needs_misaki
@pytest.mark.parametrize("written, words", [row for row in TABLE if row[1]])
def test_it_reads_as_its_words(english, written, words):
    said, meant = (sounds(english, f"At {line}, then.") for line in (written, words))
    assert unstressed(said) == unstressed(meant)


@needs_misaki
@pytest.mark.parametrize("written", [written for written, words in TABLE if words is None])
def test_it_is_refused_by_name(english, written):
    with pytest.raises(JobError) as e:
        phonemes.words(english, f"At {written} then.")
    assert f"the word {written!r}" in str(e.value) and "input.spoken" in str(e.value)


@needs_misaki
@pytest.mark.parametrize("written", ["9-5", "24-7", "555-1234"])
def test_a_refused_dash_says_how_to_write_it_out(english, written):
    with pytest.raises(JobError) as e:
        phonemes.words(english, f"Call {written}.")
    assert 'such as "nine to five", "twenty four seven" or "five five five, one two three four"' in str(e.value)


@needs_misaki
def test_the_jobs_own_form_wins_over_the_rule(english):
    film, keys = spoken.film({"9-5": "nine to five", "10-20": "ten twenty"})
    said = dict(phonemes.script(english, ["A 9-5 of 10-20."], film, None, keys)[0])
    assert said["9-5"] == sounds(english, "nine to five")
    assert said["10-20."] == sounds(english, "ten twenty.")


@pytest.mark.parametrize(
    "word",
    "9 am 5pm 9pm 90s 24-hour 3-part 1-on-1 GPT-4 UTF-8 SHA-256 COVID-19 x86-64 H2O 4K v2 ES -5 $5-10 10+".split(),
)
def test_the_rule_leaves_any_other_word_alone(word):
    assert spoken.lookup(word, {}) is None


@needs_misaki
@pytest.mark.parametrize("word", ["x86-64", "x86-32", "B12-B14", "1-on-1", "COVID-19", "24-hour", "1,000", "2,000,000", "1920x1080"])
def test_what_read_right_before_is_still_read(english, word):
    assert phonemes.words(english, f"At {word}, then.")


@pytest.mark.parametrize(
    "word, form",
    [("9am,", "9 a.m."), ("(ES6),", "E S 6"), ("10-20", "10 to 20"), ("9AM-5PM", "9 a.m. to 5 p.m.")],
)
def test_the_rule_gives_words_for_the_aligner_too(word, form):
    assert spoken.lookup(word, {}) == form
