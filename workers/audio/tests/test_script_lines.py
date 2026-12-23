"""Ordinary script lines, each with what is said or None for a refusal; what a listing shows; and that no
mix of digits and marks does anything but read or refuse. misaki only, no voice model."""

import itertools
import random

import pytest

from fv_audio import phonemes, spoken
from fv_audio.mix import JobError

pytest.importorskip("misaki", reason="needs the speaking install group")

# A script line, and the words it is read as ("=": as it is written). None: refused. A range of three-digit
# numbers, or a rising pair such as "0-2", cannot be told from a part number or a score by its text: it is
# read with "to", and listed in the result's `numbers`.
LINES = [
    ("Latency stays at 5-10ms under load.", "Latency stays at five to ten milliseconds under load."),
    ("We support Python 3.8-3.11 today.", None),
    ("Expect HTTP codes 200-299 on success.", "Expect HTTP codes 200 to 299 on success."),
    ("GPT-4 wrote the first draft.", "="),
    ("Print the A4-size poster.", "="),
    ("The card ships with 8-16GB of memory.", "The card ships with eight to sixteen gigabytes of memory."),
    ("It runs on x86-64 only.", "="),
    ("Use TLS 1.2-1.3 everywhere.", "Use TLS one point two to one point three everywhere."),
    ("The M1-M3 chips are covered.", None),
    ("Clock it at 2.5-3GHz.", "Clock it at two point five to three giga hertz."),
    ("They lost 3-5 at home.", "They lost three to five at home."),
    ("City are 0-2 down at the break.", "City are zero to two down at the break."),
    ("The Lakers won 101-105 on the road.", "The Lakers won 101 to 105 on the road."),
    ("They switched to a 4-3-3 shape.", None),
    ("He left the 7-10 split standing.", "He left the seven to ten split standing."),
    ("The set went to a 6-7 tie break.", "The set went to a six to seven tie break."),
    ("Run 8-12 reps per set.", "Run eight to twelve reps per set."),
    ("The car does 0-60 in three seconds.", "The car does zero to sixty in three seconds."),
    ("Margins sit at 15-20% this year.", "Margins sit at fifteen to twenty percent this year."),
    ("The index traded at 4,800-5,000 all month.", "The index traded at 4,800 to 5,000 all month."),
    ("Guidance for FY24-25 is unchanged.", None),
    ("Revenue grew across Q1-Q3.", "Revenue grew across Q one to Q three."),
    ("Compare H1-H2 before you decide.", None),
    ("The fed funds rate held at 5.25-5.50 all year.", None),
    ("Watch the 2-10 spread.", "Watch the two to ten spread."),
    ("File the 10-K before March.", "="),
    ("Retail investors follow the 80-20 rule.", None),
    ("The war of 1939-1945 changed borders.", "The war of 1939 to 1945 changed borders."),
    ("The 1914-18 war came first.", None),
    ("In 1066-1087 he ruled England.", None),
    ("The 2008-09 crash hit hard.", None),
    ("The 2023-24 season opens now.", "The 2023 to 24 season opens now."),
    ("Rome fought from 264-241 BC.", None),
    ("Take 1-2 tablets with water.", "Take one to two tablets with water."),
    ("A reading of 120-80 is normal.", None),
    ("Rest for 24-48h after the jab.", "Rest for twenty four to forty eight hours after the jab."),
    ("Try 4-7-8 breathing tonight.", None),
    ("Walk for 20-30mins daily.", "Walk for twenty to thirty minutes daily."),
    ("Kids aged 9-11 need more sleep.", None),
    ("Order part 123-456 from the depot.", "Order part 123 to 456 from the depot."),
    ("We flew on a Boeing 737-800 to Lisbon.", "We flew on a Boeing 737 to 800 to Lisbon."),
    ("The Boeing 737-900 is longer.", "The Boeing 737 to 900 is longer."),
    ("Fit the 205-555 tyre code.", "Fit the 205 to 555 tyre code."),
    ("Replace fuse 10-15 in the panel.", "Replace fuse ten to fifteen in the panel."),
    ("The LM317-500 regulator works.", None),
    ("Gates 12-14 are closed.", "Gates twelve to fourteen are closed."),
    ("Flight BA-117 leaves soon.", "="),
    ("Seats 21-24 board first.", "Seats twenty one to twenty four board first."),
    ("Open 9-5 on weekdays.", None),
    ("Drinks from 5pm-late on Friday.", None),
    ("Lunch is noon-2pm sharp.", "Lunch is noon to two PM sharp."),
    ("Call between 8-9pm tonight.", "Call between eight to nine PM tonight."),
    ("We answer 24-7 for members.", None),
    ("Counting down 3-2-1 now.", None),
    ("Doors 9.30-10.30 for press.", None),
    ("The fair runs May 3-5 this spring.", "The fair runs May three to five this spring."),
    ("Submit by 2024-01-05 at latest.", None),
    ("Closed for the 12-25 holiday.", "Closed for the twelve to twenty five holiday."),
    ("Ring 555-1234 for a quote.", None),
    ("Ring (212) 555-0199 today.", None),
    ("Ring 020-7946 in London.", None),
    ("Ring 0800-1111 for help.", None),
    ("Ring 03-1234-5678 in Tokyo.", None),
    ("Ring 98765-43210 in Delhi.", None),
    ("Ring 1-800 numbers free.", None),
    ("Ring +49-30-123456 in Berlin.", None),
    ("Dial 110-119 in Japan.", "Dial 110 to 119 in Japan."),
    ("Upgrade through v2-v4 in order.", None),
    ("Versions 3.10-3.12 pass.", None),
    ("The court split 5-4 again.", None),
    ("Visit 221-223 Baker Street.", "Visit 221 to 223 Baker Street."),
    ("Deliver to 37-12 Main Street.", None),
    ("Deliver to 12-34 Queens Boulevard.", "Deliver to twelve to thirty four Queens Boulevard."),
    ("Post to 90210-1234 please.", None),
    ("ISBN 978-3-16-148410-0 is listed.", None),
    ("Read pages 1-500 first.", None),
    ("Grab 2-4-1 pizzas.", None),
    ("See rows A1-A5 in the sheet.", None),
    ("Pages 101-105 cover it.", "Pages 101 to 105 cover it."),
    ("Budget $5-10 per head.", None),
]


@pytest.fixture(scope="module", params=[False, True], ids=["us", "gb"])
def english(request):
    return phonemes.g2p(british=request.param)


def heard(english, line: str) -> str:
    said = " ".join(ps for _, ps in phonemes.words(english, line))
    return "".join(c for c in said if c not in phonemes.STRESS + " ")


def test_there_are_eighty_lines():
    assert len({line for line, _ in LINES}) == len(LINES) == 80


@pytest.mark.parametrize("line, words", LINES)
def test_a_script_line_is_read_or_refused(english, line, words):
    if words is None:
        with pytest.raises(JobError):
            phonemes.words(english, line)
    else:
        assert heard(english, line) == heard(english, line if words == "=" else words)


def test_every_dashed_number_that_was_read_is_listed():
    film = spoken.film({"9-5": "nine to five", "$5-10": "five to ten dollars"})[0]
    lines = [
        "Pages 101-105, then Q1-Q4 and noon-5pm.",
        "Open 9-5 on x86-64 for $5-10.",
        "GPT-4 and a 24-hour A4-size plan, 5 - 10.",
        "A 10\u201120 lot, then 3-1.",
    ]
    assert spoken.said_lines(lines, film, spoken.dashed) == [
        {"line": lines[0], "said": "Pages 101 to 105, then Q1 to Q4 and noon to 5 p.m.."},
        {"line": lines[1], "said": "Open nine to five on x86-64 for five to ten dollars."},
        {"line": lines[2], "said": "GPT-4 and a 24-hour A4-size plan, 5 — 10."},
        {"line": lines[3], "said": "A 10 to 20 lot, then 3-1."},
    ]


@pytest.mark.parametrize(
    "line, said",
    [
        ("Seats 5 - 10 are free.", "Seats 5 — 10 are free."),
        ("Seats 5 \u2013 10, or (7) -- 9.", "Seats 5 — 10, or (7) — 9."),
        ("Pay 5% \u2014 10% now.", "Pay 5% — 10% now."),
        ("It is 5 -10.", "It is 5 minus 10."),
        ("From \u2011.5 to (-10) here.", "From minus .5 to (minus 10) here."),
        ("Drop to \u201310 now.", "Drop to —10 now."),
    ],
)
def test_a_dash_at_a_number_is_listed_as_it_is_said(english, line, said):
    assert phonemes.words(english, line)
    assert spoken.said_lines([line], {}, spoken.dashed) == [{"line": line, "said": said}]


@pytest.mark.parametrize("line", ["Wait - 10 more.", "Take 5 - then go.", "Ten - five.", "5 , 10"])
def test_a_dash_that_is_not_between_two_numbers_lists_nothing(line):
    assert spoken.said_lines([line], {}, spoken.dashed) == []


def test_a_form_for_the_whole_stretch_is_what_is_listed():
    film = spoken.film({"5 - 10": "five to ten"})[0]
    assert spoken.said_lines(["Seats 5 - 10."], film, spoken.dashed) == [{"line": "Seats 5 - 10.", "said": "Seats five to ten."}]


LOST = [
    ("At -10C degrees", "-10C", "minus ten C"),
    ("Gain of -10dB here.", "-10dB", "minus ten dB"),
    ("At ~10C degrees", "~10C", "about ten C"),
    ("At \u00b15% here.", "\u00b15%", "plus or minus five percent"),
    ('"id": "job-2",', '"job-2",', None),
]


@pytest.mark.parametrize("line, word, offer", LOST)
def test_a_number_that_would_not_be_heard_is_refused_with_a_wording(english, line, word, offer):
    with pytest.raises(JobError) as e:
        phonemes.words(english, line)
    assert f"the word {word!r} would" in str(e.value)
    if offer:
        assert f"as '{offer}'" in str(e.value)
        assert phonemes.words(english, f"At {offer} degrees")
    else:
        assert "out as it should be said" in str(e.value)


@pytest.mark.parametrize("sign", ["-", "\u2212", "~", "\u00b1", "+"])
@pytest.mark.parametrize("unit", ["", "%", "x", "C", "F", "K", "dB", "\u00b0C", "km", "KB", "GHz", "min"])
def test_every_wording_offered_for_a_lost_number_reads(english, sign, unit):
    offers = spoken.said_in_words(f"{sign}2.5{unit}").split("as '")[1:]
    assert len(offers) == 1
    assert phonemes.words(english, f"At {offers[0].split(chr(39))[0]} then.")


def test_a_signed_number_that_is_heard_is_still_read(english):
    assert phonemes.words(english, "It is 5 -10C.")
    film = spoken.film({"-10C": "minus ten C"})[0]
    assert phonemes.words(english, "At -10C degrees", film)


DOUBLED = [("--10", "minus ten"), ("--1,000", "minus one thousand"), ("\u2010\u201110", "minus ten"), ("10--", None)]


@pytest.mark.parametrize("word, offer", DOUBLED)
def test_a_doubled_hyphen_on_a_number_is_refused(english, word, offer):
    with pytest.raises(JobError, match="doubled hyphen") as e:
        phonemes.words(english, f"It is 5 {word}.")
    if offer:
        assert f"as '{offer}'" in str(e.value)
        assert phonemes.words(english, f"It is 5 {offer}.")
    assert phonemes.words(english, "It is 5 -- 10.")


@pytest.mark.parametrize("word", ["afternoon-late", "afternoon-2", "2-afternoon", "morning-2", "evening-late"])
def test_the_other_parts_of_the_day_are_read(english, word):
    assert phonemes.words(english, f"At {word}, then.")


# What a person may mean by the word, each offered only where it is right. None: no wording is offered.
HINTS = [
    ("3-1", ["three one"]),
    ("9-5", ["nine five"]),
    ("120-80", None),
    ("Q4-Q1", None),
    ("264-241", None),
    ("7-11", ["seven to eleven", "seven eleven"]),
    ("2-4-1", ["two, four, one"]),
    ("555-1234", ["five five five, one two three four", "five hundred and fifty five to one thousand two hundred and thirty four"]),
    ("555-0199", ["five five five, zero one nine nine"]),
    ("98765-43210", ["nine eight seven six five, four three two one zero"]),
    ("90210-1234", ["nine zero two one zero, one two three four"]),
    ("1-800", ["one, eight zero zero", "one to eight hundred"]),
    ("8-800", ["eight, eight zero zero", "eight to eight hundred"]),
    ("500-1000", ["five zero zero, one zero zero zero", "five hundred to one thousand"]),
    ("1914-18", ["nineteen fourteen to eighteen"]),
    ("2008-09", ["two thousand and eight to oh nine", "September two thousand and eight"]),
    ("1999-00", ["nineteen ninety nine to two thousand"]),
    ("2011-12", ["twenty eleven to twelve", "December twenty eleven"]),
    ("2024-01", ["January twenty twenty four"]),
    ("1066-1087", ["ten sixty six to ten eighty seven", "one thousand and sixty six to one thousand and eighty seven"]),
    ("9.30-10.30", ["nine thirty to ten thirty", "nine point three zero to ten point three zero"]),
    ("2024-01-05", None),
    ("3.8-3.11", None),
    ("1.000-2.000", None),
    ("5k-10k", None),
    ("5000-10000", ["five zero zero zero, one zero zero zero zero", "five thousand to ten thousand"]),
    ("2020-2010", ["two zero two zero, two zero one zero", "twenty twenty twenty ten"]),
    ("1" * 40 + "-2", None),
    ("H1-H2", ["H1 to H2"]),
    ("5pm-late", ["5pm to late"]),
]


@pytest.mark.parametrize("word, offers", HINTS, ids=[word[:20] for word, _ in HINTS])
def test_a_hint_offers_only_what_may_be_meant(english, word, offers):
    hint = spoken.written_out(word)
    found = [part.split("'")[0] for part in hint.split("as '")[1:]]
    assert found == (offers or [])
    if offers is None:
        assert hint == f"write '{word}' out as it should be said"
    for offer in found:
        assert phonemes.words(english, f"At {offer} then.")


NO_RANGE = (
    "M1-M3 A1-A5 B12-B14 M25-M1 v2-v4 p.1-p.3 Q1-FY24 5pm-late 10am-late noon-late dawn-5pm 9am-midday 5'-6' #1-#3".split()
    + ["3.8-3.11", "3.9-3.12", "1.5-1.25", "2.0-1.10", "3.2\u20133.10", "100-12.5", "3.8-2024", "5.0-4.99", "v3.8-3.11"]
)


@pytest.mark.parametrize("word", NO_RANGE)
def test_no_range_is_read_without_its_to(english, word):
    with pytest.raises(JobError) as e:
        phonemes.words(english, f"At {word}, then.")
    assert f"the word {word + ','!r}" in str(e.value)


@pytest.mark.parametrize("line", ["Count " + "7" * 101 + " now.", "It is 1," + "000," * 120 + "000 big."])
def test_a_number_too_long_to_say_is_refused(english, line):
    with pytest.raises(JobError, match="too long to say"):
        phonemes.words(english, line)


OPEN_ENDED = (
    "noon-close 9-late 9-close midnight-close 9-dusk dawn-noon noon-late 9-end 3-end 9-dawn 11-midday 5-sunset".split()
    + "noon-evening noon-sundown midnight-evening evening-noon sundown-midnight 9-sundown".split()
    + ["dusk-midnight", "17-late", "9pm-close", "noon\u2013Close", "9\u2011late"]
)


@pytest.mark.parametrize("word", OPEN_ENDED)
def test_an_open_ended_time_is_refused(english, word):
    with pytest.raises(JobError) as e:
        phonemes.words(english, f"Open {word}, daily.")
    assert f"the word {word + ','!r}" in str(e.value)


@pytest.mark.parametrize("word", [
        "9-closer",
        "late-90s",
        "2020-present",
        "GPT-3-GPT-5",
        "Q1-end",
        "3-A5",
        "end-user",
        "front-end-2",
        "front\u2013end-2",
        "5-end-user",
        "20-close-ups",
        "2-late-stage",
        "back-end-5",
        "5-evening",
        "afternoon-evening",
        "noon-evening-news",
    ],
)
def test_what_is_no_time_is_still_read(english, word):
    assert phonemes.words(english, f"At {word}, then.")


@pytest.mark.parametrize(
    "line",
    "GPT-4 24-hour 2020-present GPT-3-GPT-5 Q1-end 3-A5 x86-64 COVID-19 A4-size".split()
    + ["It took 5 -10 days."],
)
def test_a_dashed_word_with_a_digit_that_is_read_is_listed(english, line):
    assert phonemes.words(english, line)
    assert [entry["line"] for entry in spoken.said_lines([line], {}, spoken.dashed)] == [line]


def test_no_reading_of_a_dashed_word_with_a_digit_is_missing_from_the_list(english):
    rng = random.Random(1846)
    words = "noon midnight late close end dawn GPT v Q FY A hour size present x s am pm k".split()
    dashes = "-\u2010\u2011\u2012\u2013\u2014\u2015\u2212\uff0d\u00ad"
    read = 0
    for _ in range(6000):
        parts = [rng.choice([str(rng.randint(0, 10 ** rng.randint(1, 4))), rng.choice(words)]) for _ in range(3)]
        word = rng.choice(["", "", "+", "(", "$"]) + parts[0] + rng.choice(dashes) + rng.choice(["", parts[1]])
        word += rng.choice(["", "", rng.choice(dashes) + parts[2], parts[2], "%", ",", "."])
        if not any(c.isdigit() for c in word):
            continue
        line = f"At {rng.choice(['', '5 '])}{word} then."
        try:
            phonemes.words(english, line)
        except JobError:
            continue
        read += 1
        assert [entry["line"] for entry in spoken.said_lines([line], {}, spoken.dashed)] == [line], word
    assert read > 500, "too few were read to prove anything"


@pytest.mark.parametrize("word", ["FY2023-FY2025", "after-noon", "midnight-blue", "9-to-5"])
def test_a_word_beside_these_is_still_read(english, word):
    assert phonemes.words(english, f"At {word}, then.")


@pytest.mark.parametrize(
    "line", ["Bond is +1, 007 fans say.", "Gain +3 007 now.", "Up +2 05 points."]
)
def test_a_plus_that_is_no_phone_number_is_read_as_before(english, line):
    assert phonemes.words(english, line)


LOST_ZEROS = ["Call +44 020 now.", "Call +44 (0) 020 now.", "Call (+44) 07700 900077 now.", "Call +1 800 055 0100 now."]


@pytest.mark.parametrize("line", LOST_ZEROS)
def test_a_phone_number_that_would_lose_a_zero_is_refused(english, line):
    with pytest.raises(JobError, match="leading zero"):
        phonemes.words(english, line)


PIECES = [*"0123456789" * 4, *".,-" * 5, *"\u2013\u2014\u2011\u2212", *" %()+':/#$\"\u2019\u00b0_"]
PIECES += ["am", "pm", "noon", "late", "Q", "FY", "H", "v", "k", "h", "min", "GB", "x", "s", "th", "20", "19", "000"]


def test_no_mix_of_digits_and_marks_does_anything_but_read_or_refuse(english):
    rng = random.Random(184)
    mixes = ["".join(rng.choices(PIECES, k=rng.randint(1, 10))) for _ in range(3000)]
    for _ in range(3000):  # the shapes a range has, which chance seldom gives
        left, right = (
            str(rng.randint(0, 10 ** rng.randint(1, 6))) + rng.choice(["", "", f".{rng.randint(0, 999)}", ",000"])
            for _ in range(2)
        )
        unit = rng.choice(["", "", "%", "h", "k", "pm"])
        mixes.append(rng.choice(["", "", "+", "$", "v"]) + left + rng.choice("-\u2013\u2011") + right + unit)
    mixes += ["1" * n + "-2" for n in (50, 400, 5000)] + ["2-" + "9" * 5000, "9" * 5000, "1-" * 500 + "1"]
    for mix in mixes:
        try:
            phonemes.words(english, f"At {mix} then.")
        except JobError:
            pass
        except Exception as e:  # named, so that the failing mix is in the report
            raise AssertionError(f"{mix[:80]!r} raised {type(e).__name__}: {str(e)[:200]}") from e


@pytest.mark.parametrize(
    "word, side",
    [("10--", "before"), ("5%--", "before"), ("--10", "after"), ("10--and", "before and after"), ("ten--2", "before and after")],
)
def test_the_doubled_hyphens_advice_says_where_the_space_goes(english, word, side):
    with pytest.raises(JobError) as e:
        phonemes.words(english, f"It is 5 {word} now.")
    assert f"or put a space {side} it for a pause" in str(e.value)


@pytest.mark.parametrize("word", ["(--10)", "10--)"])
def test_no_pause_is_advised_where_a_space_would_not_give_one(english, word):
    with pytest.raises(JobError, match="doubled hyphen") as e:
        phonemes.words(english, f"It is 5 {word} now.")
    assert "for a pause" not in str(e.value)


@pytest.mark.parametrize(
    "word, offer",
    [
        ("-1km", "minus one kilometer"),
        ("-1min", "minus one minute"),
        ("~1h", "about one hour"),
        ("+1sec", "plus one second"),
        ("\u00b11ms", "plus or minus one millisecond"),
        ("-1cm", "minus one centimeter"),
        ("-1kg", "minus one kilogram"),
        ("-1KB", "minus one kilobyte"),
        ("-1MB", "minus one megabyte"),
        ("-1GB", "minus one gigabyte"),
        ("-1TB", "minus one terabyte"),
        ("-1\u00b0C", "minus one degree C"),
        ("-1\u00b0F", "minus one degree F"),
        ("-1MHz", "minus one megahertz"),
        ("-1%", "minus one percent"),
        ("-1.5km", "minus one point five kilometers"),
        ("-11km", "minus eleven kilometers"),
        ("-21h", "minus twenty one hours"),
    ],
)
def test_one_of_a_unit_is_offered_in_the_singular(english, word, offer):
    assert spoken.said_in_words(word) == f"write {word!r} as '{offer}'"
    assert phonemes.words(english, f"At {offer} then.")


@pytest.mark.parametrize(
    "word",
    [f"{a}-{b}" for part in ("morning", "afternoon", "evening", "night") for noon in ("noon", "midnight") for a, b in ((noon, part), (part, noon))]
    + ["Noon\u2013Night"],
)
def test_noon_beside_a_part_of_the_day_is_refused(english, word):
    with pytest.raises(JobError, match="is no range") as e:
        phonemes.words(english, f"Open {word}, daily.")
    assert f"the word {word + ','!r}" in str(e.value)


@pytest.mark.parametrize("word", ["morning-night", "noon-nightfall", "noon-night-shift", "mid-morning-noonday", "fortnight-noon"])
def test_a_part_of_the_day_elsewhere_is_still_read(english, word):
    assert phonemes.words(english, f"At {word}, then.")


@pytest.mark.parametrize(
    "line",
    [
        "morning-noon-and-night",
        "A morning-noon-and-night job.",
        "It's a morning-noon-night routine.",
        "We work night-noon-and-morning.",
        "afternoon-noon-ish",
        "night-midnight-snack",
        "Morning--noon--night.",
        "night--noon--morning",
    ],
)
def test_a_longer_compound_with_a_part_of_the_day_and_noon_is_still_read(english, line):
    assert phonemes.words(english, line)


def test_evening_and_noon_in_a_longer_compound_stay_refused(english):
    with pytest.raises(JobError, match="is no range"):
        phonemes.words(english, "An evening-noon-and-night job.")


def test_noon_and_a_part_of_the_day_are_refused_only_with_no_word_joined_on_either_side():
    dashes = [char * width for char in "-\u2010\u2011\u2012\u2013\u2014\u2015\u2212" for width in (1, 2, 3)]
    dashes += ["-\u2013", "\u2014-"]
    befores, afters = ["", *(f"and{dash}" for dash in dashes)], ["", *(f"{dash}and" for dash in dashes)]
    pairs = [
        pair for noon in ("noon", "Midnight") for part in ("morning", "Afternoon", "night") for pair in ((noon, part), (part, noon))
    ]
    wrong = [
        word
        for (first, second), middle, before, after in itertools.product(pairs, dashes, befores, afters)
        if spoken.joined(word := f"{before}{first}{middle}{second}{after}") != (not before and not after)
    ]
    assert not wrong, (len(wrong), wrong[:10])
