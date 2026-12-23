"""The spoken forms of words Kokoro cannot say, and of every currency amount.

A job's input.spoken holds the same kind of entry as the table (spoken.json) and wins over it. A value is
either words to say instead (`engine X`) or `/phonemes/` in misaki's US alphabet. A key is matched without
case, in Unicode's NFC, against a script word, or several in a row, with the surrounding punctuation off.
words.json always keeps the script's words. A script's text is never read as misaki markup. A word with no
entry that is an hour with am, an ES version or a plain range is read by rule().

No currency amount is read by the voice: a script line that holds a currency sign or code needs a key of
input.spoken for the whole amount, and its words are what is said. speak and align answer with each such
line as it is said, because nothing can tell that a key stops short of its amount."""

import json
import re
import unicodedata
from functools import cache
from pathlib import Path

from .mix import JobError

TABLE = Path(__file__).with_name("spoken.json")
# A mark standing alone is a word of words.json with no length, and a pause in Kokoro's reading: each
# with the mark Kokoro is given for it.
MARKS = {"-": "—", "–": "—", "—": "—", "--": "—", "...": "…", "…": "…", **{c: c for c in ".,;:!?"}}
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
# voice), and the three shapes of a range, joined by a hyphen or an en dash (misaki runs them together).
_HOUR = re.compile(r"(1[0-2]|0?[1-9])am", re.IGNORECASE)
_ES = re.compile(r"es(\d+)", re.IGNORECASE)
_SHORT = r"(0|[1-9]\d?)"  # a number of one or two digits
_PLAIN = re.compile(rf"{_SHORT}[-–]{_SHORT}(%|x)?", re.IGNORECASE)
_PERCENTS = re.compile(rf"{_SHORT}%[-–]{_SHORT}%")
_YEARS = re.compile(r"((?:1[5-9]|20)\d\d)[-–]((?:1[5-9]|20)\d\d)")
_HOURS = re.compile(r"(1[0-2]|[1-9])(am|pm)?[-–](1[0-2]|[1-9])(am|pm)", re.IGNORECASE)
_NAMED = frozenset(("7-11", "9-11"))  # names that go up like a range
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
    return nfc(split(word)[1]).lower()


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
    if hour := _HOUR.fullmatch(core):
        return f"{hour[1]} a.m."
    if version := _ES.fullmatch(core):
        return f"E S {version[1]}"
    if hours := _HOURS.fullmatch(core):
        low, first, high, last = hours.groups()
        return f"{low}{_noon(first)} to {high}{_noon(last)}"
    if core in _NAMED:
        return None
    if found := _PLAIN.fullmatch(core):
        low, high, unit = found.groups()
        ends = ("", (unit or "").lower())
    elif found := _PERCENTS.fullmatch(core):
        (low, high), ends = found.groups(), ("%", "%")
    elif found := _YEARS.fullmatch(core):
        (low, high), ends = found.groups(), ("", "")
    else:
        return None
    return f"{low}{ends[0]} to {high}{ends[1]}" if int(low) < int(high) else None


def _noon(unit: str | None) -> str:
    """am or pm as it is said, after its hour."""
    return f" {unit[0].lower()}.m." if unit else ""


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
