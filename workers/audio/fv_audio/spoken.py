"""The spoken forms of code and tool names Kokoro's lexicon does not hold (spoken.json).

A value is either words to say instead (`engine X`) or `/phonemes/` in misaki's US alphabet. The key is
matched without case against a script word with its surrounding punctuation off. words.json always keeps
the script's word. Only this file holds phonemes: a script's text is never read as misaki markup."""

import json
import re
from functools import cache
from pathlib import Path

TABLE = Path(__file__).with_name("spoken.json")
_CORE = re.compile(r"""^([\[\]{}()`"'“”‘’]*)(.*?)([\[\]{}()`"'“”‘’.,;:!?…—–]*)$""")


@cache
def table() -> dict[str, str]:
    return json.loads(TABLE.read_text(encoding="utf-8"))


def split(word: str) -> tuple[str, str, str]:
    """A word as its leading punctuation, its core and its trailing punctuation."""
    return _CORE.match(word).groups()


def lookup(word: str) -> str | None:
    """The spoken form of a script word, or None when the table has none."""
    return table().get(split(word)[1].lower())
