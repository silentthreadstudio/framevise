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
    ("2.5-3", "two point five to three"),
    ("100-200", "one hundred to two hundred"),
    ("1,000-2,000", "one thousand to two thousand"),
    ("2020-2025", "twenty twenty to twenty twenty five"),
    ("5-10%", "five to ten percent"),
    ("5%-10%", "five percent to ten percent"),
    ("3-4x", "three to four x"),
    ("9am-5pm", "nine AM to five PM"),
    ("9-5pm", "nine to five PM"),
    ("2pm-4pm", "two PM to four PM"),
    ("11am–1pm", "eleven AM to one PM"),
    ("10-20ms", "ten to twenty milliseconds"),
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
    ("0-100", "zero to one hundred"),
    ("1-800", None),
    ("9-11", None),
    ("7-11", None),
    ("-5-10", None),
    ("+5-10%", None),
    ("~10-20", None),
    ("+1-800-555-0100", None),
    ("(555)-123-4567", None),
    ("101-105", "one hundred one to one hundred five"),
    ("5k-10k", None),
    ("10-20k", None),
    ("10MB-20MB", None),
    ("10ms-20ms", None),
    ("2x-4x", None),
    ("20th-25th", None),
    ("1st-3rd", None),
    ("1990s-2000s", None),
    ("2023-24", "twenty twenty three to twenty four"),
    ("9001-2015", None),
    ("4-4-2", None),
    ("10\u201120", "ten to twenty"),
    ("10\u221220", None),
    ("10\u201020", "ten to twenty"),
    ("10\u201220", None),
    ("UTF-8-1", None),
    ("3D-2", None),
    ("2,5", None),
    ("1.000,5", None),
    ("1_000", None),
    ("3m2s", None),
    ("0-1,000", "zero to one thousand"),
    ("500-1,000", "five hundred to one thousand"),
    ("0.5-1", "zero point five to one"),
    ("1.5-2.5x", "one point five to two point five x"),
    ("0-100%", "zero to one hundred percent"),
    ("50%-100%", "fifty percent to one hundred percent"),
    ("1-100", "one to one hundred"),
    ("5-10min", "five to ten minutes"),
    ("5-10mins", "five to ten minutes"),
    ("24-48h", "twenty four to forty eight hours"),
    ("1-2hr", "one to two hours"),
    ("1-2hrs", "one to two hours"),
    ("10-30sec", "ten to thirty seconds"),
    ("10-30secs", "ten to thirty seconds"),
    ("5-10km", "five to ten kilometers"),
    ("5-10cm", "five to ten centimeters"),
    ("5-10kg", "five to ten kilograms"),
    ("1-2KB", "one to two kilobytes"),
    ("1-2MB", "one to two megabytes"),
    ("8-16GB", "eight to sixteen gigabytes"),
    ("1-2TB", "one to two terabytes"),
    ("10-20MHz", "ten to twenty megahertz"),
    ("2.5-3GHz", "two point five to three giga hertz"),
    ("noon-5pm", "noon to five PM"),
    ("9-noon", "nine to noon"),
    ("9am-noon", "nine AM to noon"),
    ("noon-midnight", "noon to midnight"),
    ("Q1-Q4", "Q one to Q four"),
    ("Q1\u2013Q2", "Q one to Q two"),
    ("FY23-FY25", "FY twenty three to FY twenty five"),
    ("1-500", None),
    ("1-888", None),
    ("8-800", None),
    ("500-1000", None),
    ("2345-6789", None),
    ("05-10", None),
    ("100-0100", None),
    ("9.30-10.30", None),
    ("9.30-12", None),
    ("1.000-2.000", None),
    ("2011-12", None),
    ("1999-00", None),
    ("2023-25", None),
    ("5-10m", None),
    ("5-10s", None),
    ("5-10MIN", None),
    ("5-10Mb", None),
    ("100-50", None),
    ("20-20", None),
    ("noon-5", None),
    ("12-noon", None),
    ("9:30-noon", None),
    ("5-midnight", "five to midnight"),
    ("Q4-Q1", None),
    ("FY2023-FY2025", "FY twenty twenty three to FY twenty twenty five"),
    ("B12-B14", None),
    ("Q1\u2014Q4", None),
    ("FY25-FY23", None),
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
@pytest.mark.parametrize(
    "written, hint",
    [
        ("3-1", "write '3-1' as 'three one' if it is said as two numbers, or else out as it should be said"),
        ("24-7", "write '24-7' as 'twenty four seven' if it is said as two numbers, or else out as it should be said"),
        ("555-1234", "write '555-1234' as 'five five five, one two three four'"),
        ("1-800", "write '1-800' as 'one, eight zero zero', or as 'one to eight hundred' if it is a range"),
        ("+1-800-555-0100", "write '+1-800-555-0100' as 'plus one, eight zero zero, five five five, zero one zero zero'"),
        ("4-4-2", "write '4-4-2' as 'four, four, two' if it is said digit by digit, or else out as it should be said"),
        ("500-1000", "or as 'five hundred to one thousand' if it is a range"),
        ("9.30-10.30", "write '9.30-10.30' as 'nine thirty to ten thirty' if these are times, or as"),
        ("5k-10k", "write '5k-10k' out as it should be said"),
    ],
)
def test_the_hint_writes_out_the_persons_own_word(english, written, hint):
    with pytest.raises(JobError) as e:
        phonemes.words(english, f"Call ({written}), then.")
    assert hint in str(e.value)


@needs_misaki
@pytest.mark.parametrize(
    "line, lost",
    [
        ("Call +44 20 7946 0958 now.", "0958"),
        ("Call +44 (0)20 now.", "(0)20"),
        ("Call +353 01 555 now.", "01"),
    ],
)
def test_a_phone_number_after_its_country_code_keeps_its_zeros_or_is_refused(english, line, lost):
    with pytest.raises(JobError, match="leading zero") as e:
        phonemes.words(english, line)
    assert f"the word {lost!r}" in str(e.value)


@needs_misaki
@pytest.mark.parametrize("line", ["Call +44 20 7946 now 007.", "Agent 007 at 0800.", "Gain +5 0.5 now."])
def test_a_leading_zero_elsewhere_is_read_as_before(english, line):
    assert phonemes.words(english, line)


@needs_misaki
def test_a_pasted_non_breaking_hyphen_is_a_hyphen(english):
    assert sounds(english, "A sign\u2011up here.") == sounds(english, "A sign-up here.")
    assert [word for word, _ in phonemes.words(english, "A 10\u201120 lot.")][1] == "10\u201120"
    assert spoken.lookup("x86\u201164", {}) is None and phonemes.words(english, "On x86\u201164 now.")
    film, keys = spoken.film({"9-5": "nine to five"})
    assert phonemes.script(english, ["A 9\u20115 job."], film, None, keys)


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
@pytest.mark.parametrize("word", ["x86-64", "x86-32", "1-on-1", "COVID-19", "24-hour", "1,000", "2,000,000", "1920x1080"])
def test_what_read_right_before_is_still_read(english, word):
    assert phonemes.words(english, f"At {word}, then.")


@pytest.mark.parametrize(
    "word, form",
    [("9am,", "9 a.m."), ("(ES6),", "E S 6"), ("10-20", "10 to 20"), ("9AM-5PM", "9 a.m. to 5 p.m.")],
)
def test_the_rule_gives_words_for_the_aligner_too(word, form):
    assert spoken.lookup(word, {}) == form
