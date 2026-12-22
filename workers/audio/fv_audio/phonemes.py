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

HINT = "give its spoken form in input.spoken, or write it in the script as it is said"
# What misaki reads wrongly without a word: each gets no error from it, so the script word is looked at.
AMOUNT_SUFFIX = re.compile(r"[$£€]\d[\d,]*(?:\.\d+)?[^\W\d_]")  # $1.5M is read as dollars and cents, then M
FRACTION = re.compile(r"\d/\d")  # 1/2 is read "one two"
CENTS = re.compile(r"[$£€]\d[\d,]*\.\d\d(?!\d)")  # said as cents, so its dot is not lost
INITIALS = re.compile(r"(?<![^\W_])(?:(?:Ph|[^\W\d_])\.)+(?:Ph|[^\W\d_])?(?![^\W_])")  # e.g. U.S. Ph.D.
INNER_DOT = re.compile(r"(?<!\.)\.(?=[^\W_])")  # a single dot before a digit or a letter
SAID_DOT = re.compile(r"pˈ?Ynt|dˈ?[ɑɒ]t")  # "point", "dot"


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


def _misread(word: str, said: str) -> str | None:
    """Why misaki's reading of a word it did answer is wrong, or None."""
    if AMOUNT_SUFFIX.search(word):
        return "is an amount with a letter after it, which is read wrongly"
    if FRACTION.search(word):
        return "has a fraction or a slash between digits, which is read as two numbers"
    if len(INNER_DOT.findall(INITIALS.sub("", CENTS.sub("", word)))) > len(SAID_DOT.findall(said)):
        return "would be said without its dot"
    return None


def _respelled(model, word: str, form: str, vocab) -> str | None:
    """A spoken form in the word's own punctuation, or None when it cannot be said."""
    lead, _, tail = spoken.split(word)
    if form.startswith("/"):
        said = form[1:-1] if len(form) > 2 and form.endswith("/") else ""
    else:
        said = "".join((t.phonemes if t.phonemes is not None else UNKNOWN) + t.whitespace for t in _tokens(model, form))
    said = said.strip().replace("ɾ", "T")
    if UNKNOWN in said or not _sounds(said) or (vocab is not None and any(c not in vocab for c in said)):
        return None
    keep = '.,;:!?…—“”"()'
    return "".join(c for c in lead if c in keep) + said + "".join(c for c in tail if c in keep)


def _grouped(model, script: list[str], film: dict[str, str]) -> tuple[list[list], dict[int, str]]:
    """misaki's tokens for each word of a line, read in one piece so that context counts, and why each
    refused word of it is refused. A word misaki cannot be given, or that it splits or joins, is read as
    `x` in its place; it is refused unless it has a spoken form."""
    # Brackets and backticks around a word are punctuation misaki does not know.
    plain = [w.strip("[]{}`") for w in script]
    why: dict[int, str] = {}
    for i, word in enumerate(script):
        if not plain[i] or spoken.broken(word):
            why[i] = "holds a broken character" if spoken.broken(word) else "has no sound"
            plain[i] = "x"
    while True:
        groups: list[list] = [[]]
        for t in _tokens(model, " ".join(plain)):
            groups[-1].append(t)
            if t.whitespace:
                groups.append([])
        heard = ["".join(t.text for t in g) for g in groups]
        if heard == plain:
            return groups, why
        i = next((i for i, (h, p) in enumerate(zip(heard, plain)) if h != p), min(len(heard), len(plain) - 1))
        if plain[i] == "x":
            raise JobError(f"could not match the sounds to the words of this line: {' '.join(script)!r}")
        if spoken.lookup(plain[i], film) is None:
            why[i] = "cannot be matched to its sounds"
        plain[i] = "x"


def script(model, lines: list[str], film: dict[str, str] | None = None, vocab=None, bad=None) -> list[list]:
    """Each line's words with their phonemes. A word is a run of characters with no space. `film` is the
    job's spoken forms (spoken.film), `vocab` the sounds the voice reads. Every word that cannot be said,
    after what `bad` already holds, is named in one JobError, each once, in script order."""
    film, bad = film or {}, dict(bad or {})
    out = []
    for line in lines:
        words = line.split()
        said_line = []
        groups, refused = _grouped(model, words, film)
        for i, (word, group) in enumerate(zip(words, groups)):
            if i in refused:
                bad.setdefault(word, f"the word {word!r} {refused[i]}")
                continue
            if word in spoken.MARKS:
                said_line.append((word, spoken.MARKS[word]))
                continue
            if word in bad:
                continue
            p = word.strip("[]{}`")
            form = spoken.lookup(p, film)
            if form is not None:
                said = _respelled(model, p, form, vocab)
                if said is None:
                    bad[word] = f"the spoken form {form!r} of {word!r} cannot be said"
                    continue
            else:
                said = _said(group, p)
                why = "would be silent or only partly said" if said is None else _misread(p, said)
                if why:
                    bad[word] = f"the word {word!r} {why}"
                    continue
            # As mlx-audio's pipeline writes the American flap.
            said_line.append((word, said.replace("ɾ", "T")))
        out.append(said_line)
    if bad:
        raise JobError(f"{'; '.join(bad.values())}: {HINT}")
    if all(word in spoken.MARKS for line in out for word, _ in line):
        raise JobError("the script is only punctuation: there is nothing to say")
    return out


def words(model, line: str, film: dict[str, str] | None = None) -> list[tuple[str, str]]:
    """One line's words with their phonemes (see script)."""
    return script(model, [line], film)[0]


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
