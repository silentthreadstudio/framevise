"""The spoken forms of code and tool names Kokoro's lexicon does not hold (spoken.json).

A job's input.spoken holds the same kind of entry and wins over the table. A value is either words to say instead (`engine X`) or `/phonemes/` in misaki's US alphabet. The key is
matched without case, in Unicode's NFC, against a script word with its surrounding punctuation off. words.json always keeps
the script's word. A script's text is never read as misaki markup."""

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
