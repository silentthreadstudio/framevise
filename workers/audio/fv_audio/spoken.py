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
_CORE = re.compile(r"""^([\[\]{}()`"'“”‘’]*)(.*?)([\[\]{}()`"'“”‘’.,;:!?…—–]*)$""")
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
    "MHz": "megahertz",
    "GHz": "giga hertz",  # misaki has no "gigahertz"
}
_PLAIN = re.compile(rf"{_NUMBER}[-–]{_NUMBER}(%|[xX]|{'|'.join(_UNITS)})?")
_PERCENTS = re.compile(rf"{_NUMBER}%[-–]{_NUMBER}%")
_YEARS = re.compile(r"((?:1[5-9]|20)\d\d)[-–]((?:1[5-9]|20)\d\d)")
_SEASON = re.compile(r"((?:19|20)\d\d)[-–](\d\d)")
_HOUR_END = r"(?:(1[0-2]|[1-9])(am|pm)?|(noon|midnight))"
_HOURS = re.compile(rf"{_HOUR_END}[-–]{_HOUR_END}", re.IGNORECASE)
_QUARTERS = re.compile(r"(Q)([1-4])[-–]Q([1-4])", re.IGNORECASE)
_FISCAL = re.compile(r"(FY)(\d\d|20\d\d)[-–]FY(\d\d|20\d\d)", re.IGNORECASE)
_NAMED = frozenset(("7-11", "9-11"))  # names that go up like a range
# A number as the hint writes it out.
_WRITTEN = re.compile(r"(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?")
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


def split(word: str) -> tuple[str, str, str]:
    """A word as its leading punctuation, its core and its trailing punctuation."""
    return _CORE.match(word).groups()


def lookup(word: str, film: dict[str, str]) -> str | None:
    """The spoken form of a script word, or None when neither the job nor the table has one."""
    key = _key(word)
    return film[key] if key in film else table().get(key) or rule(split(word)[1])


def rule(core: str) -> str | None:
    """The words for a time, an ES version or a range that misaki says wrongly, or None. A range is read
    only in the shapes above, and all but a range of hours goes up. Any other numbers joined by a dash are
    refused (phonemes.py)."""
    core = core.translate(HYPHENS)
    if hour := _HOUR.fullmatch(core):
        return f"{hour[1]} a.m."
    if version := _ES.fullmatch(core):
        return f"E S {version[1]}"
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


def written_out(core: str) -> str:
    """What to do about numbers joined by a dash that are not read: the word itself written out, each way it
    can be meant. It is a hint, so it is shown and never said."""
    plain = core.translate(HYPHENS).replace("–", "-").replace("(", "").replace(")", "")
    sign = "plus " if plain.startswith("+") else ""
    parts = plain.removeprefix("+").split("-")
    if len(parts) < 2 or not all(map(_WRITTEN.fullmatch, parts)):
        return f"write {core!r} out as it is said"
    first, second = parts[0], parts[1]
    number = (
        sign
        or len(parts) > 2
        or any(p[0] == "0" and p[1:2].isdigit() for p in parts)
        or (len(second) == 4 and len(first) == 3)
        or (first == "1" and len(second) == 3)
    )
    if number:
        hint = f"write {core!r} as '{sign}{', '.join(map(_digits, parts))}'"
        # 500-1000 has the shape of a phone number, and may still be meant as a range.
        shape = not sign and len(parts) == 2 and (len(first), len(second)) == (3, 4) and first[0] != "0"
        if shape and int(first) < int(second):
            hint += f", or as '{_number(first)} to {_number(second)}' if it is a range"
        return hint
    low, high = map(_number, parts)
    hint = f"write {core!r} as '{low} to {high}'"
    if plain in _NAMED or Decimal(first.replace(",", "")) >= Decimal(second.replace(",", "")):
        hint += f", or as '{low} {high}' if it is not a range"
    return hint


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
    out, i = [], 0
    while i < len(words):
        for j in range(min(len(words), i + longest), i + 1, -1):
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
    for i, word in enumerate(words):
        if not money(word):
            continue
        first = last = i
        if not _numbered(word):
            if i and _numbered(words[i - 1]):
                first = i - 1
            if i + 1 < len(words) and _numbered(words[i + 1]):
                last = i + 1
        if not any(a <= first and last < b and form is not None for a, b, form in line_units):
            missing.append((" ".join(words[first : last + 1]), " ".join(words[last + 1 : last + 4])))
    return missing


def _numbered(text: str) -> bool:
    return any(c.isnumeric() for c in text)


def no_form(amount: str, after: str, line: str) -> str:
    why = f"the amount {amount!r} in the line {line!r} has no spoken form"
    if not _numbered(amount):
        if any(c.isalpha() for c in amount):
            why += ' (a code word such as `$PATH` needs one too: {"$PATH": "path"})'
    elif after:
        # So that the key is not made for the first word alone.
        why += f' (if words after it belong to it, the key takes them in: "{split(f"{amount} {after}")[1]}")'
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


def said_lines(lines: list[str], film: dict[str, str]) -> list[dict[str, str]]:
    """Each line that holds an amount, as written and as it is said: where a form that stops short of its
    amount shows."""
    out = []
    for line in lines:
        words = line.split()
        if not any(map(money, words)):
            continue
        said = []
        for start, end, form in units(words, film):
            text = " ".join(words[start:end])
            said.append(text if form is None else around(text, form))
        out.append({"line": line, "said": " ".join(said)})
    return out


def film(spoken: dict[str, str]) -> tuple[dict[str, str], dict[str, str]]:
    """input.spoken keyed as words are looked up, and what is wrong with any of its keys."""
    forms: dict[str, str] = {}
    bad: dict[str, str] = {}
    for word, form in spoken.items():
        key = _key(word)
        if word in MARKS or not key:
            bad[word] = f"the key {word!r} of input.spoken is punctuation, which is read as a pause or not at all"
        elif key in forms:
            bad[word] = f"the key {word!r} of input.spoken names the same word as another key"
        elif broken(word) or broken(form):
            bad[word] = f"the entry {word!r} of input.spoken holds a broken character"
        forms[key] = form
    return forms, bad


def refusal(keys: dict[str, str], words: dict[str, str], hint: str | None) -> JobError:
    """One error for all that cannot be used: what is wrong with input.spoken's keys, then with the words,
    then what to do about a word."""
    reasons = "; ".join([*keys.values(), *words.values()])
    return JobError(f"{reasons}: {hint}" if hint else reasons)


def broken(text: str) -> bool:
    """Half of a surrogate pair: JSON can carry one, and no file or library takes it."""
    return any("\ud800" <= c <= "\udfff" for c in text)
