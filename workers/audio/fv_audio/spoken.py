"""The spoken forms of code and tool names Kokoro's lexicon does not hold (spoken.json).

A job's input.spoken holds the same kind of entry and wins over the table. A value is either words to say instead (`engine X`) or `/phonemes/` in misaki's US alphabet. The key is
matched without case, in Unicode's NFC, against a script word, or several in a row, with the surrounding punctuation off.
words.json always keeps the script's words. A script's text is never read as misaki markup.

No currency amount is read by the voice: a script line that holds a currency sign or code needs a key of
input.spoken for the whole amount, and its words are what is said."""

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
# PHP, RUB, ...) are left out.
CODES = frozenset(
    "aed ars aud bdt bhd brl btc cad chf clp cnh cny czk dkk egp eur gbp hkd huf idr ils inr isk jpy kes "
    "krw kwd lkr mxn myr ngn nok npr nzd pkr pln qar rmb sar sek sgd thb twd uah usd usdc usdt vnd zar "
    "kr rs zł".split()
)
# A number with a letter on it, such as 10m or 5 bn: a form for an amount says these in words.
SHORTENED = re.compile(r"\d[^\W\d_]|\d[\s-]*(?:k|g|m|mm|mn|b|bn|t|tn)\b", re.IGNORECASE)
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
    return film[key] if key in film else table().get(key)


def money(text: str) -> bool:
    """Whether it holds a currency sign or code, in any script, joined to anything or not."""
    # NFKC makes full-width letters plain, and takes the sign out of a few signs, so both are looked at.
    plain = "".join(c for c in unicodedata.normalize("NFKC", text) if unicodedata.category(c) != "Cf")
    return any(unicodedata.category(c) == "Sc" for c in text + plain) or any(
        run.lower() in CODES for run in re.findall(r"[^\W\d_]+", plain)
    )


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


def unformed(words: list[str], line_units: list[tuple[int, int, str | None]]) -> list[str]:
    """The amounts of a line, as written, that no spoken form covers. An amount is a word with a currency
    sign or code and, when that word has no number of its own, the numbers right beside it."""
    missing = []
    for i, word in enumerate(words):
        if not money(word):
            continue
        first = last = i
        if not any(c.isnumeric() for c in word):
            if i and any(c.isnumeric() for c in words[i - 1]):
                first = i - 1
            if i + 1 < len(words) and any(c.isnumeric() for c in words[i + 1]):
                last = i + 1
        if not any(a <= first and last < b and form is not None for a, b, form in line_units):
            missing.append(" ".join(words[first : last + 1]))
    return missing


def no_form(amount: str, line: str) -> str:
    return f"the amount {amount!r} in the line {line!r} has no spoken form"


def form_fault(form: str, amount: bool) -> str | None:
    """Why a spoken form cannot be used, or None. `amount` is whether it is said for a currency amount."""
    phonemes = form.startswith("/")
    if amount and (phonemes or money(form) or SHORTENED.search(unicodedata.normalize("NFKC", form))):
        return (
            "an amount's form is the words as they are said, with no currency sign or code, no number with a "
            "letter and no /phonemes/"
        )
    if unsigned(form) != form or (not phonemes and money(form)):
        return "it holds a currency sign or code"
    return None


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
