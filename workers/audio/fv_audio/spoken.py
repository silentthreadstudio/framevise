"""The spoken forms of words Kokoro cannot say, and of every currency amount.

A job's input.spoken holds the same kind of entry as the table (spoken.json) and wins over it. A value is
either words to say instead (`engine X`) or `/phonemes/` in misaki's US alphabet. A key is matched without
case, in Unicode's NFC, against a script word, or several in a row, with the surrounding punctuation off.
words.json always keeps the script's words. A script's text is never read as misaki markup. A word with no
entry that is an hour with am, an ES version or a range is read by rule().

No currency amount is read by the voice: a script line that holds a currency sign or code needs a key of
input.spoken for the whole amount, and its words are what is said. speak and align answer with each such
line as it is said, because nothing can tell that a key stops short of its amount."""

import json
import re
import unicodedata
from decimal import Decimal
from functools import cache
from pathlib import Path

from .mix import JobError

TABLE = Path(__file__).with_name("spoken.json")
# A mark standing alone is a word of words.json with no length, and a pause in Kokoro's reading: each
# with the mark Kokoro is given for it.
# A pasted hyphen (U+2010) or non-breaking hyphen looks like a hyphen and is taken as one.
HYPHENS = str.maketrans("\u2010\u2011", "--")
MARKS = {"\u2010": "—", "\u2011": "—", "-": "—", "–": "—", "—": "—", "--": "—", "...": "…", "…": "…", **{c: c for c in ".,;:!?"}}
_OPENING = "[]{}()`\"'“”‘’"
_CLOSING = _OPENING + ".,;:!?…—–"
# Currency codes and letter signs, in any case. Those that are also a common word or name (ALL, TRY, TOP,
# PHP, RUB, CAD, SAR, ...) are left out.
CODES = frozenset(
    "aed ars aud bdt bhd brl btc chf clp cnh cny czk dkk egp eur gbp hkd huf idr ils inr isk jpy kes "
    "krw kwd lkr mxn myr ngn nok npr nzd pkr pln qar rmb sek sgd thb twd uah usd usdc usdt vnd zar "
    "kr rs zł".split()
)
# A number with a letter on it, such as 10m or 5 bn: a form for an amount says these in words.
SHORTENED = re.compile(r"\d[^\W\d_]|\d[\s-]*(?:k|g|m|mm|mn|b|bn|t|tn)\b", re.IGNORECASE)
# What rule() reads: an hour with am joined to it (misaki says "um"), ES and its number ("eez" in the US
# voice), and the shapes of a range, joined by a hyphen or an en dash (misaki runs them together). What could
# as well be a phone number, a score, an id or a date is in no shape, and so refused.
_HOUR = re.compile(r"(1[0-2]|0?[1-9])am", re.IGNORECASE)
_ES = re.compile(r"es(\d+)", re.IGNORECASE)
# Up to three digits, or more with their thousands grouped; one or two decimals; no leading 0.
_NUMBER = r"((?:[1-9]\d{0,2}(?:,\d{3})+|0|[1-9]\d{0,2})(?:\.\d{1,2})?)"
# The units a range may end in, with what is said for each, in this case only. "m", "s", "k" and "b" mean
# more than one thing.
_UNITS = {
    **dict.fromkeys(("min", "mins"), "minutes"),
    **dict.fromkeys(("h", "hr", "hrs"), "hours"),
    **dict.fromkeys(("sec", "secs"), "seconds"),
    "ms": "milliseconds",
    "km": "kilometers",
    "cm": "centimeters",
    "kg": "kilograms",
    "KB": "kilobytes",
    "MB": "megabytes",
    "GB": "gigabytes",
    "TB": "terabytes",
    "Hz": "hertz",
    "kHz": "kilohertz",
    "MHz": "megahertz",
    "GHz": "giga hertz",  # misaki has no "gigahertz"
    "kbps": "kilobits per second",
    "Mbps": "megabits per second",
    "Gbps": "gigabits per second",
    "dBm": "DBM",
}
# One number joined to a unit that misaki would leave out: 5GHz.
_MEASURE = re.compile(rf"{_NUMBER}(k?Hz|MHz|GHz|kbps|Mbps|Gbps|dBm)")
_PLAIN = re.compile(rf"{_NUMBER}[-–]{_NUMBER}(%|[xX]|{'|'.join(_UNITS)})?")
_PERCENTS = re.compile(rf"{_NUMBER}%[-–]{_NUMBER}%")
_YEARS = re.compile(r"((?:1[5-9]|20)\d\d)[-–]((?:1[5-9]|20)\d\d)")
_SEASON = re.compile(r"((?:19|20)\d\d)[-–](\d\d)")
_HOUR_END = r"(?:(1[0-2]|[1-9])(am|pm)?|(noon|midnight))"
_HOURS = re.compile(rf"{_HOUR_END}[-–]{_HOUR_END}", re.IGNORECASE)
_QUARTERS = re.compile(r"(Q)([1-4])[-–]Q([1-4])", re.IGNORECASE)
_FISCAL = re.compile(r"(FY)(\d\d|20\d\d)[-–]FY(\d\d|20\d\d)", re.IGNORECASE)
_NAMED = frozenset(("7-11", "9-11"))  # names that go up like a range
# A dashed number: a digit, what may be joined to it, a dash of any kind and, past a sign or a bracket, a
# digit again. Refused when rule() does not read it and nothing gives it a form: misaki says it with no "to"
# and no error.
_DASH_CHAR = r"[-‐‑‒–—―−]"
_DASH = _DASH_CHAR + "+"
_JOINED = re.compile(rf"\d(?:[^\W\d_]|[%°.)'\"’”′″])*{_DASH}[+~($#]*\d")
# The same with a word where a number would be: noon or midnight, two numbers with letters on them (H1-H2,
# v2-v4), a time with a word (5pm-late, dawn-5pm), and an open-ended time (9-late, noon-close, dawn-noon,
# noon-evening). An end word that a dash joins to another word is part of a compound (front-end-2,
# 2-late-stage) and ends no time. A part of the day follows a number as a count (5-evening), so it ends
# a time only beside noon or midnight, and in no longer compound (morning-noon-night). "Evening" is
# guarded on one side only: noon-evening and evening-noon end a time wherever the other side goes on.
_HOUR_OR_NOON = r"(?:\bnoon|\bmidnight|(?<![\w.,:])(?:2[0-4]|1\d|0?[1-9])(?::\d\d)?(?:\s?[ap]\.?m\.?)?)(?!\w)"
_END_WORD = r"(?:late|close|end|dusk|dawn|midday|sunset|sundown)"
# The word after an hour, and before one.
_LAST = rf"\b{_END_WORD}\b(?!{_DASH}[^\W\d_])"
_FIRST = rf"(?<![^\W\d_]{_DASH_CHAR})\b{_END_WORD}\b"
_NOON = r"\b(?:noon|midnight)\b"
_DAY_PART = r"(?:morning|afternoon|night)"  # evening has a rule of its own: it ends more compounds
_WORDED = re.compile(
    rf"{_HOUR_OR_NOON}{_DASH}{_LAST}|{_FIRST}{_DASH}{_HOUR_OR_NOON}"
    rf"|{_NOON}{_DASH}evening\b(?!{_DASH}[^\W\d_])|(?<![^\W\d_]{_DASH_CHAR})\bevening{_DASH}{_NOON}"
    rf"|{_NOON}{_DASH}\d|\d(?:[ap]\.?m\.?)?{_DASH}(?:noon|midnight)"
    rf"|[^\W\d_]\.?\d+{_DASH}#?[^\W\d_]+\.?\d"
    rf"|\d[ap]\.?m\.?{_DASH}[^\W\d_]|[^\W\d_]{_DASH}\d+(?::\d\d)?[ap]\.?m(?![^\W\d_])",
    re.IGNORECASE,
)
# Noon beside another part of the day, in no longer compound. It is looked for with each run of dashes as one
# hyphen: a look behind cannot span a run.
_BESIDE_NOON = re.compile(
    rf"(?<![^\W\d_]-)(?:{_NOON}-{_DAY_PART}|\b{_DAY_PART}-{_NOON})\b(?!-[^\W\d_])", re.IGNORECASE
)
# A number as a hint writes it out. A longer one is left to the person.
_WRITTEN = re.compile(r"(?:\d{1,3}(?:,\d{3}){1,4}|\d{1,12})(?:\.\d{1,4})?")
# A number with a sign, and what may be on it, as said_in_words() takes it apart.
_SIGNED = re.compile(r"([-−~±+])((?:[1-9][\d,]*|0)(?:\.\d+)?)(\D*)")
_SIGNS = {"-": "minus", "−": "minus", "~": "about", "±": "plus or minus", "+": "plus"}
# What is said for what is on such a number. Any other letters may mean more than one thing.
_SAID_ON = {
    "": "",
    "%": "percent",
    "x": "x",
    "X": "x",
    **{unit: unit for unit in ("C", "F", "K", "dB")},
    "°C": "degrees C",
    "°F": "degrees F",
    **_UNITS,
}
# A refusal quotes this much of a line or a word at most, and lists this many of them.
QUOTED = 120
LISTED = 5
_DATE = re.compile(r"(?:19|20)\d\d-\d\d?-\d\d?|\d\d?-\d\d?-(?:19|20)\d\d")
_MONTHS = "January February March April May June July August September October November December".split()
AMOUNT_HINT = (
    "in input.spoken, give the whole amount as the script writes it, with its scale, range and unit, and the "
    'words to say, such as {"$2.5 million": "two point five million dollars"}'
)


@cache
def table() -> dict[str, str]:
    return {nfc(k): v for k, v in json.loads(TABLE.read_text(encoding="utf-8")).items()}


def nfc(text: str) -> str:
    """One spelling for the two ways an accented letter can be written: texts are compared in it."""
    return unicodedata.normalize("NFC", text)


def _key(word: str) -> str:
    return nfc(split(word)[1]).translate(HYPHENS).lower()


def shown(text: str) -> str:
    """A line or a word as a refusal quotes it: a long one is cut."""
    return text if len(text) <= QUOTED else f"{text[:QUOTED]}…"


def listed(items: list[str], between: str) -> str:
    """The first few, and how many more there are. They are not compared here: each is quoted cut, and two
    that read alike may be two faults. The caller gives each fault once, by the whole of what it quotes."""
    more = len(items) - LISTED
    return between.join(items[:LISTED]) + (f"{between}and {more} more" if more > 0 else "")


def split(word: str) -> tuple[str, str, str]:
    """A word as its leading punctuation, its core and its trailing punctuation."""
    # No pattern: one backtracks over a long run of marks, at each place in it.
    rest = word.lstrip(_OPENING)
    core = rest.rstrip(_CLOSING)
    return word[: len(word) - len(rest)], core, rest[len(core) :]


def lookup(word: str, film: dict[str, str]) -> str | None:
    """The spoken form of a script word, or None when neither the job nor the table has one."""
    key = _key(word)
    return film[key] if key in film else table().get(key) or rule(split(word)[1])


def rule(core: str) -> str | None:
    """The words for a time, an ES version, a number with its unit or a range that misaki says wrongly, or None. A range is read
    only in the shapes above, and all but a range of hours goes up. Any other numbers joined by a dash are
    refused (phonemes.py)."""
    core = core.translate(HYPHENS)
    if hour := _HOUR.fullmatch(core):
        return f"{hour[1]} a.m."
    if version := _ES.fullmatch(core):
        return f"E S {version[1]}"
    if measure := _MEASURE.fullmatch(core):
        number, unit = measure.groups()
        return f"{number} {_unit(number, unit)}"
    if (hours := _HOURS.fullmatch(core)) and (said := _hours(*hours.groups())):
        return said
    if core in _NAMED:
        return None
    if found := _QUARTERS.fullmatch(core) or _FISCAL.fullmatch(core):
        name, low, high = found.groups()
        second = core[-len(high) - len(name) : -len(high)]
        return f"{name}{low} to {second}{high}" if int(low) < int(high) else None
    if found := _SEASON.fullmatch(core):
        year, short = found.groups()
        # The year after. Up to 12 it could as well be a month: 2011-12.
        return f"{year} to {short}" if int(short) > 12 and int(short) == (int(year) + 1) % 100 else None
    if found := _PLAIN.fullmatch(core):
        low, high, unit = found.groups()
        if _other_than_a_range(low, high, unit):
            return None
        ends = ("", f" {_UNITS[unit]}" if unit in _UNITS else (unit or "").lower())
    elif found := _PERCENTS.fullmatch(core):
        (low, high), ends = found.groups(), ("%", "%")
    elif found := _YEARS.fullmatch(core):
        (low, high), ends = found.groups(), ("", "")
    else:
        return None
    goes_up = Decimal(low.replace(",", "")) < Decimal(high.replace(",", ""))
    return f"{low}{ends[0]} to {high}{ends[1]}" if goes_up else None


def _unit(number: str, unit: str) -> str:
    """A unit as it is said after its number: one megabit per second."""
    said = _UNITS[unit]
    return re.sub(r"s\b", "", said, count=1) if number == "1" else said


def _other_than_a_range(low: str, high: str, unit: str | None) -> bool:
    """Whether two numbers that look like a range may well be something else: a toll-free number (1-800), or
    a time of day written with a dot (9.30-12)."""
    if (low == "1" and re.fullmatch(r"[2-9]\d\d", high)) or (low, high) == ("8", "800"):
        return True
    return not unit and any(re.fullmatch(r"([1-9]|1\d|2[0-4])\.[0-5]\d", n) for n in (low, high))


def _hours(low, first, named, high, last, name) -> str | None:
    """A range of hours, one end of it at least with am or pm after a number, or named."""
    # "9-5" says neither, and "12-noon" is one time, not two.
    if not (last or name) or (low == "12" and not first and name):
        return None
    start = named.lower() if named else f"{low}{_noon(first)}"
    return f"{start} to {name.lower() if name else f'{high}{_noon(last)}'}"


def _noon(unit: str | None) -> str:
    """am or pm as it is said, after its hour."""
    return f" {unit[0].lower()}.m." if unit else ""


def dashed(word: str) -> bool:
    """Whether a word holds a digit and a dash of any kind, whatever its shape: each such word that is read
    is listed, so that none is read untold."""
    return _numbered(word) and any(map(_is_dash, word))


def _is_dash(char: str) -> bool:
    return unicodedata.category(char) == "Pd" or char in "−\u00ad"


def _lone_dash(word: str) -> bool:
    return all(map(_is_dash, word))


def _between_numbers(words: list[str]) -> bool:
    """Whether a dash stands alone between two numbers: it is a pause, where "to" may be meant."""
    return any(_lone_dash(b) and _numbered(a) and _numbered(c) for a, b, c in zip(words, words[1:], words[2:]))


# A dash before a number, past any opening punctuation.
_SIGN = re.compile(r"""^([\[({"'“‘]*)([-‐‑‒–—―−]+)(?=\.?\d)""")


def _heard(word: str) -> str:
    """A dashed number's word with no form, as it is listed: with what the voice makes of a dash that stands
    alone (a pause) or before the number ("minus" for a hyphen or a minus sign, else a pause)."""
    if _lone_dash(word):
        return MARKS.get(word, word)
    return _SIGN.sub(lambda m: m[1] + ("minus " if m[2].translate(HYPHENS) in ("-", "−") else "—"), word)


def joined(word: str) -> bool:
    """Whether a word holds numbers joined by a dash, or a range with a word for one of them."""
    plain = word.translate(HYPHENS)
    return bool(_JOINED.search(plain) or _WORDED.search(plain) or _BESIDE_NOON.search(re.sub(_DASH, "-", plain)))


def written_out(core: str) -> str:
    """What to do about a dashed number that is not read: the word itself written out, in each way that may
    be meant, and in none when no way is sure. It is a hint, so it is shown and never said."""
    offers, unsure = _meant(core.translate(HYPHENS).replace("–", "-"))
    if not offers:
        return f"write {shown(core)!r} out as it should be said"
    hint = f"write {shown(core)!r} " + ", or ".join(f"as '{said}'{f' {when}' if when else ''}" for said, when in offers)
    return f"{hint}, or else out as it should be said" if unsure else hint


def signed(core: str) -> re.Match | None:
    """A number with a sign, when it is one that can be said in words."""
    found = _SIGNED.fullmatch(core.translate(HYPHENS))
    return found if found and _WRITTEN.fullmatch(found[2]) and found[3] in _SAID_ON else None


def said_in_words(core: str, written: str | None = None) -> str:
    """What to do about a number the voice would leave out: it with its sign in words, when it can be.
    `written` is what those words replace, where it is more than `core`."""
    written = written or core
    if not (found := signed(core)):
        return f"write {shown(written)!r} out as it should be said"
    on = _SAID_ON[found[3]]
    if found[2] == "1":
        on = re.sub(r"s\b", "", on)  # one kilometer, one degree C
    said = " ".join(part for part in (_SIGNS[found[1]], _number(found[2]), on) if part)
    return f"write {shown(written)!r} as '{said}'"


def _meant(word: str) -> tuple[list[tuple[str, str]], bool]:
    """The wordings a dashed number may stand for, each with when it is the one, and whether there may be
    another."""
    plain = word.replace("(", "").replace(")", "")
    sign = "plus " if plain.startswith("+") else ""
    parts = plain.removeprefix("+").split("-")
    if len(parts) == 2 and _lettered_or_late(*parts):
        return [(f"{parts[0]} to {parts[1]}", "if it is a range")], True
    if len(parts) < 2 or not all(map(_WRITTEN.fullmatch, parts)):
        return [], True
    digits = ", ".join(map(_digits, parts))
    if sign:
        return [(sign + digits, "")], False
    if len(parts) > 2:
        if _DATE.fullmatch(plain):
            return [], True
        if any(len(p) > 2 for p in parts):
            return [(digits, "")], False
        return [(digits, "if it is said digit by digit")], True
    return _pair(*parts)


def _lettered_or_late(first: str, second: str) -> bool:
    """A rising pair with the same letters, or a time and "late": either may be a range."""
    a, b = (re.fullmatch(r"([^\W\d_]+)(\d{1,4})", part) for part in (first, second))
    if a and b:
        return a[1] == b[1] and int(a[2]) < int(b[2])
    return second.lower() == "late" and bool(re.fullmatch(r"\d\d?[ap]m|noon|midnight", first, re.IGNORECASE))


def _pair(first: str, second: str) -> tuple[list[tuple[str, str]], bool]:
    """The wordings of two numbers with a dash between them."""
    if offers := _years(first, second):
        return offers, False
    zero = any(p[0] == "0" and p[1:2].isdigit() for p in (first, second))
    whole = first.isdigit() and second.isdigit()
    toll_free = (first == "1" and len(second) == 3) or (first, second) == ("8", "800")
    # A phone number, a zip code or a part number, read digit by digit.
    phone = len(second) == 4 and len(first) in (3, 4)
    shaped = whole and (zero or toll_free or phone or max(len(first), len(second)) > 4)
    digits = f"{_digits(first)}, {_digits(second)}"
    values = [Decimal(p.replace(",", "")) for p in (first, second)]
    # No "to" for a falling pair, and none for what has a leading 0 or too many decimals to be a number.
    rising = values[0] < values[1] and not zero and all(len(p.partition(".")[2]) < 3 for p in (first, second))
    times = [re.fullmatch(r"([1-9]|1\d|2[0-4])\.([0-5]\d)", p) for p in (first, second)]
    if rising and any(times) and all(t or p.isdigit() for t, p in zip(times, (first, second))):
        clock = " to ".join(_clock(t) if t else _number(p) for t, p in zip(times, (first, second)))
        return [(clock, "if these are times"), (f"{_number(first)} to {_number(second)}", "if numbers")], True
    offers = [(digits, "")] if shaped else []
    if rising:
        offers.append((f"{_number(first)} to {_number(second)}", "if it is a range" if shaped or toll_free else ""))
        if (first, second) in (("7", "11"), ("9", "11")):
            offers.append((f"{_number(first)} {_number(second)}", "if it is a name"))
    # A falling pair of years may be a phone number too: both are offered, neither with "to".
    years = [p for p in (first, second) if re.fullmatch(r"1\d\d\d|20\d\d", p)]
    if len(years) == 2 and values[0] >= values[1]:
        offers.append((" ".join(_year(int(p)) for p in years), "if these are years"))
        return offers, True
    if not offers and whole and len(first) <= 2 and len(second) <= 2:
        return [(f"{_number(first)} {_number(second)}", "if it is said as two numbers")], True
    return offers, not offers


def _years(first: str, second: str) -> list[tuple[str, str]]:
    """The wordings of a pair that starts with a year, as years are said; none when it is no such pair."""
    if not re.fullmatch(r"1\d\d\d|20\d\d", first) or not re.fullmatch(r"\d\d|1\d\d\d|20\d\d", second):
        return []
    year, end = int(first), int(second)
    if len(second) == 4:
        if end <= year:
            return []
        offers = [(f"{_year(year)} to {_year(end)}", "if these are years")]
        # Before 1500 they look as much like any two numbers.
        if year < 1500:
            offers.append((f"{_number(first)} to {_number(second)}", "if numbers"))
        return offers
    following = end == (year + 1) % 100
    offers = []
    if following or end > year % 100:
        last = year + (end - year % 100) % 100
        said = _year(last) if end == 0 else ("oh " if end < 10 else "") + _number(str(end))
        offers.append((f"{_year(year)} to {said}", "if these are years"))
    if 1 <= end <= 12:
        offers.append((f"{_MONTHS[end - 1]} {_year(year)}", "if it is a month"))
    return offers


def _year(year: int) -> str:
    from num2words import num2words

    return num2words(year, to="year").replace(",", "").replace("-", " ")


def _clock(time: re.Match) -> str:
    hour, minutes = _number(time[1]), int(time[2])
    if not minutes:
        return hour
    return f"{hour} {'oh ' if minutes < 10 else ''}{_number(str(minutes))}"


def _digits(number: str) -> str:
    from num2words import num2words  # installed with the speaking group, as misaki is

    return " ".join("point" if c == "." else num2words(int(c)) for c in number if c != ",")


def _number(number: str) -> str:
    from num2words import num2words

    whole, _, decimals = number.replace(",", "").partition(".")
    said = num2words(int(whole)).replace(",", "").replace("-", " ")
    return f"{said} point {_digits(decimals)}" if decimals else said


def codes(text: str) -> list[str]:
    """The currency codes and letter signs in it, joined to anything or not."""
    # NFKC makes full-width letters plain.
    plain = "".join(c for c in unicodedata.normalize("NFKC", text) if unicodedata.category(c) != "Cf")
    return [run for run in re.findall(r"[^\W\d_]+", plain) if run.lower() in CODES]


def money(text: str) -> bool:
    """Whether it holds a currency sign or code, in any script."""
    # NFKC takes the sign out of a few signs, so both are looked at.
    return any(unicodedata.category(c) == "Sc" for c in text + unicodedata.normalize("NFKC", text)) or bool(codes(text))


def unsigned(word: str) -> str:
    """A word without its currency signs, which misaki would say on a later number."""
    return "".join(c for c in word if unicodedata.category(c) != "Sc")


def units(words: list[str], film: dict[str, str]) -> list[tuple[int, int, str | None]]:
    """A line's words in the stretches that are said as one, each with where it starts, where it ends and
    its spoken form: a key of several words as the script writes them, the longest first, else one word."""
    longest = max((len(key.split()) for key in film), default=1)
    # Only the numbers of words that some key has, by the spaces between them, which a looked up stretch keeps.
    sizes = sorted({n for key in film if 1 < (n := key.count(" ") + 1) <= longest}, reverse=True)
    out, i = [], 0
    while i < len(words):
        for j in (i + n for n in sizes if i + n <= len(words)):
            form = film.get(_key(" ".join(words[i:j])))
            if form is not None:
                break
        else:
            j, form = i + 1, lookup(words[i], film)
        out.append((i, j, form))
        i = j
    return out


def unformed(words: list[str], line_units: list[tuple[int, int, str | None]]) -> list[tuple[str, str]]:
    """The amounts of a line that no spoken form covers, each as written and with the words that follow it.
    An amount is a word with a currency sign or code and, when that word has no number of its own, the
    numbers right beside it."""
    missing = []
    # Where the stretch with a form that holds each word starts: looked up once, not once for each amount.
    formed = {i: a for a, b, form in line_units if form is not None for i in range(a, b)}
    for i, word in enumerate(words):
        if not money(word):
            continue
        first = last = i
        if not _numbered(word):
            if i and _numbered(words[i - 1]):
                first = i - 1
            if i + 1 < len(words) and _numbered(words[i + 1]):
                last = i + 1
        if first not in formed or formed[first] != formed.get(last):
            missing.append((" ".join(words[first : last + 1]), " ".join(words[last + 1 : last + 4])))
    return missing


def _numbered(text: str) -> bool:
    return any(c.isnumeric() for c in text)


def no_form(amount: str, after: str, line: str) -> str:
    why = f"the amount {shown(amount)!r} in the line {shown(line)!r} has no spoken form"
    if not _numbered(amount):
        if any(c.isalpha() for c in amount):
            why += ' (a code word such as `$PATH` needs one too: {"$PATH": "path"})'
    elif after:
        # So that the key is not made for the first word alone.
        why += f' (if words after it belong to it, the key takes them in: "{shown(split(f"{amount} {after}")[1])}")'
    return why


def form_fault(form: str, written: str) -> str | None:
    """Why a spoken form cannot be used for what the script writes, or None."""
    phonemes, amount = form.startswith("/"), money(written)
    fault = None
    if sign := next((c for c in form if unicodedata.category(c) == "Sc"), None):
        fault = f"the currency sign {sign!r}"
    elif phonemes:
        if amount and _numbered(written):
            fault = "/phonemes/, which a number cannot be checked in"
    else:
        words = unicodedata.normalize("NFKC", form).split()
        # A code with a number is an amount again; alone, it is letters being spelled.
        for i, word in enumerate(words):
            if codes(word) and _numbered(" ".join(words[max(i - 1, 0) : i + 2])):
                fault = f"the currency code {codes(word)[0]!r} beside a number"
                break
        if not fault and amount and (short := SHORTENED.search(" ".join(words))):
            fault = f"the number with a letter {short[0]!r}"
    if fault and amount:
        return f"an amount's form is the words as they are said, and this one holds {fault}"
    return f"it holds {fault}" if fault else None


def around(written: str, said: str) -> str:
    """What is said for a word or stretch, in the punctuation around it that the voice hears."""
    lead, _, tail = split(written.strip("[]{}`"))
    keep = '.,;:!?…—“”"()'
    return "".join(c for c in lead if c in keep) + said + "".join(c for c in tail if c in keep)


def said_lines(lines: list[str], film: dict[str, str], wanted=money) -> list[dict[str, str]]:
    """Each line that holds a wanted word, an amount or a dashed number, as written and as it is said: where
    a form that stops short of its amount shows, and a part number read as a range."""
    out = []
    for line in lines:
        words = line.split()
        numbers = wanted is dashed
        if not (any(map(wanted, words)) or numbers and _between_numbers(words)):
            continue
        said = []
        for start, end, form in units(words, film):
            text = " ".join(words[start:end])
            if form is not None:
                said.append(around(text, form))
            else:
                said.append(_heard(text) if numbers else text)
        out.append({"line": line, "said": " ".join(said)})
    return out


def film(spoken: dict[str, str]) -> tuple[dict[str, str], dict[str, str]]:
    """input.spoken keyed as words are looked up, and what is wrong with any of its keys."""
    forms: dict[str, str] = {}
    bad: dict[str, str] = {}
    for word, form in spoken.items():
        key = _key(word)
        quoted = repr(shown(word))
        if word in MARKS or not key:
            bad[word] = f"the key {quoted} of input.spoken is punctuation, which is read as a pause or not at all"
        elif key in forms:
            bad[word] = f"the key {quoted} of input.spoken names the same word as another key"
        elif broken(word) or broken(form):
            bad[word] = f"the entry {quoted} of input.spoken holds a broken character"
        forms[key] = form
    return forms, bad


def refusal(keys: dict[str, str], words: dict[str, str], hint: str | None) -> JobError:
    """One error for all that cannot be used: what is wrong with input.spoken's keys, then with the words,
    then what to do about a word."""
    reasons = listed([*keys.values(), *words.values()], "; ")
    return JobError(f"{reasons}: {hint}" if hint else reasons)


def takes_form(word: str) -> bool:
    """Whether a key of input.spoken can name the word: not one of punctuation alone, or broken."""
    return not film({word: ""})[1]


def word_hint(words: dict[str, bool], either: str, written: str) -> str:
    """What to do about the refused words, each with whether input.spoken can give it a form: `either` offers
    a form or the script, `written` the script alone."""
    closed = [word for word, takes in words.items() if not takes]
    if not closed:
        return either
    if len(closed) == len(words):
        return written
    named = listed([repr(shown(word)) for word in closed], ", ")
    return f"for {named}, {written}; for any other word, {either}"


def broken(text: str) -> bool:
    """Half of a surrogate pair: JSON can carry one, and no file or library takes it."""
    return any("\ud800" <= c <= "\udfff" for c in text)
