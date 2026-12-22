"""Script lines to the phonemes Kokoro reads, word by word, with misaki and no espeak fallback.

misaki drops what it does not know without a word, so every script word is checked: one that would be
silent, or said only in part, fails the job by name."""

import re

from . import spoken
from .mix import JobError

UNKNOWN = "❓"  # misaki's mark for what neither its lexicon nor its rules can say
CHUNK = 400  # the most phonemes read at once: Kokoro takes 510, which peaks over 4 GB
PACK = 200  # sentences share a chunk up to this; the model's memory grows fast with a chunk's length
STRESS = "ˈˌ"
# Characters whose silence loses nothing. Any other that gets no sound means the word is only partly said.
SILENT = frozenset(".,;:!?…—–-_/\"'“”‘’()[]{}`")
CURRENCIES = {"$": "dˈɑləɹ", "£": "pˈWnd", "€": "jˈʊɹ"}  # a sign is said only as its unit's name
SENTENCE_END = frozenset(".!?…")

HINT = f"add its spoken form to workers/audio/fv_audio/{spoken.TABLE.name}, or write it in the script as it is said"


def g2p(british: bool):
    """misaki's English G2P with no fallback. Never lets misaki fetch its spaCy model with pip."""
    import spacy
    from misaki import en

    if not spacy.util.is_package("en_core_web_sm"):
        raise JobError("speak needs the spaCy model en_core_web_sm, which is not installed")
    return en.G2P(trf=False, british=british, fallback=None, unk=UNKNOWN)


def _tokens(model, text: str) -> list:
    # preprocess=False: misaki's `[word](/phonemes/)` markup is never read from a script.
    return model(text, preprocess=False)[1]


def _sounds(phonemes: str) -> bool:
    return any(c.isalpha() and c not in STRESS for c in phonemes)


def _said(tokens: list, word: str) -> str | None:
    """The word's phonemes, or None when it would be silent or said in part."""
    out = "".join(t.phonemes or "" for t in tokens)
    if UNKNOWN in out or not _sounds(out) or re.match(r"-+[^\W\d]", word):
        return None
    for t in tokens:
        if not t.phonemes and any(c not in SILENT and c not in CURRENCIES for c in t.text):
            return None
    if any(sign in word and unit not in out for sign, unit in CURRENCIES.items()):
        return None
    return out


def _respelled(model, word: str, form: str) -> str:
    """The table's form in the word's own punctuation."""
    lead, _, tail = spoken.split(word)
    if form.startswith("/"):
        said = form.strip("/")
    else:
        tokens = _tokens(model, form)
        said = "".join((t.phonemes or UNKNOWN) + t.whitespace for t in tokens).strip()
        if UNKNOWN in said:
            raise JobError(f"the spoken form {form!r} of {word!r} cannot be said: {HINT}")
    keep = '.,;:!?…—“”"()'
    return "".join(c for c in lead if c in keep) + said + "".join(c for c in tail if c in keep)


def words(model, line: str) -> list[tuple[str, str]]:
    """Each word of a script line with its phonemes. A word is a run of characters with no space."""
    script = line.split()
    # Brackets and backticks around a word are punctuation misaki does not know.
    plain = [w.strip("[]{}`") for w in script]
    empty = next((w for w, p in zip(script, plain) if not p), None)
    if empty is not None:
        raise JobError(f"the word {empty!r} has no sound: {HINT}")
    text = " ".join(plain)
    groups: list[list] = [[]]
    for t in _tokens(model, text):
        groups[-1].append(t)
        if t.whitespace:
            groups.append([])
    heard = ["".join(t.text for t in g) for g in groups]
    if heard != plain:
        raise JobError(f"could not match the sounds to the words of this line: {line!r}")
    out = []
    for word, p, group in zip(script, plain, groups):
        form = spoken.lookup(p)
        said = _respelled(model, p, form) if form is not None else _said(group, p)
        if said is None:
            raise JobError(f"the word {word!r} would be silent or only partly said: {HINT}")
        # As mlx-audio's pipeline writes the American flap.
        out.append((word, said.replace("ɾ", "T")))
    return out


def chunks(said: list[tuple[str, str]]) -> list[str]:
    """The line's phonemes in the pieces Kokoro reads. A piece ends with a sentence: short sentences
    share one, and only a sentence over CHUNK phonemes is cut, between words."""
    sentences: list[str] = []
    open_sentence = False
    for word, ps in said:
        if len(ps) > CHUNK:
            raise JobError(f"the word {word!r} is too long to say")
        if open_sentence and len(sentences[-1]) + 1 + len(ps) <= CHUNK:
            sentences[-1] += " " + ps
        else:
            sentences.append(ps)
        open_sentence = ps.rstrip('"”)')[-1:] not in SENTENCE_END
    out: list[str] = []
    for sentence in sentences:
        if out and len(out[-1]) + 1 + len(sentence) <= PACK:
            out[-1] += " " + sentence
        else:
            out.append(sentence)
    return out
