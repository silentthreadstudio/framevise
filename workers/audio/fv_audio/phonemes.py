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
# A sign is said only as its unit's name, in the American and the British voice.
CURRENCIES = {"$": ("dˈɑləɹ", "dˈɒlə"), "£": ("pˈWnd",), "€": ("jˈʊɹ", "jˈʊəɹQ")}
# The words by which a spoken form names a currency itself.
CURRENCY_WORDS = "dollar dollars cent cents buck bucks pound pounds penny pence quid euro euros USD GBP EUR".split()
# The words misaki rightly says a currency after: $2.5 million is "two point five million dollars".
MAGNITUDES = frozenset("hundred thousand million billion trillion k m mn mil bn tn".split())
SENTENCE_END = frozenset(".!?…")
NO_CURRENCY = "is an amount that would be said without its currency, which misaki moves to the next word"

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


def sounds(phonemes: str) -> bool:
    """Whether there is a word in them: a piece of marks alone has none."""
    return any(c.isalpha() and c not in STRESS for c in phonemes)


def _misread(word: str, tokens: list) -> str | None:
    """Why misaki's reading of a word cannot be used, or None: silent, said only in part, or wrongly."""
    out = "".join(t.phonemes or "" for t in tokens)
    if AMOUNT_SUFFIX.search(word):  # first: whatever else is wrong with it, this is why
        return "is an amount with a letter after it, which is read wrongly"
    partly = "would be silent or only partly said"
    if UNKNOWN in out or not sounds(out) or re.match(r"-+[^\W\d]", word):
        return partly
    for t in tokens:
        # A punctuation or symbol token with no sound, inside or beside the word.
        if not t.phonemes and any(c not in SILENT and c not in CURRENCIES for c in t.text):
            return partly
    if any(sign in word and not any(u in out for u in units) for sign, units in CURRENCIES.items()):
        return NO_CURRENCY
    if FRACTION.search(word):
        return "has a fraction or a slash between digits, which is read as two numbers"
    if len(INNER_DOT.findall(INITIALS.sub("", CENTS.sub("", word)))) > len(SAID_DOT.findall(out)):
        return "would be said without its dot"
    return None


def _grouped(model, script: list[str], film: dict[str, str] | None) -> tuple[list[list], dict[int, str]]:
    """misaki's tokens for each word of a line, read in one piece so that context counts, and why a word
    it cannot be given, or that it splits or joins, is refused. Such a word is read as `x` in its place;
    one with a spoken form in `film` or the table is not refused. None: the words are a spoken form
    themselves, and none is looked up."""
    # Brackets and backticks around a word are punctuation misaki does not know.
    plain = [spoken.nfc(w.strip("[]{}`")) for w in script]
    why: dict[int, str] = {}
    for i, word in enumerate(script):
        if not plain[i] or spoken.broken(word):
            why[i] = "holds a broken character" if spoken.broken(word) else "has no sound"
            plain[i] = "x"
    while True:
        groups: list[list] = [[]]
        # preprocess=False: misaki's `[word](/phonemes/)` markup is never read from a script.
        for t in model(" ".join(plain), preprocess=False)[1]:
            groups[-1].append(t)
            if t.whitespace:
                groups.append([])
        heard = [spoken.nfc("".join(t.text for t in g)) for g in groups]
        if heard == plain:
            return groups, why
        i = next((i for i, (h, p) in enumerate(zip(heard, plain)) if h != p), min(len(heard), len(plain) - 1))
        if plain[i] == "x":
            raise JobError(f"could not match the sounds to the words of this line: {' '.join(script)!r}")
        if film is None or spoken.lookup(plain[i], film) is None:
            why[i] = "cannot be matched to its sounds"
        plain[i] = "x"


def _magnitude(word: str) -> bool:
    head = re.split(r"[-–—+]", spoken.split(word)[1].lower())[0]
    return head in MAGNITUDES or head.removesuffix("s") in MAGNITUDES


def _carried(words: list[str], groups: list[list]) -> dict[int, tuple[str, int, bool]]:
    """The words misaki says with the currency of an earlier amount: for each the sign, the amount's place,
    and whether the currency belongs there, after a magnitude the amount did not say it before."""
    carried = {}
    for i, group in enumerate(groups):
        sign = next((t._.currency for t in group if t._.currency), None)
        if sign is None or sign in words[i]:
            continue
        source = next((j for j in reversed(range(i)) if sign in words[j]), None)
        if source is not None:
            said_there = any(t._.currency for t in groups[source])
            carried[i] = sign, source, _magnitude(words[i]) and not said_there
    return carried


def _names_currency(model, said: str) -> bool:
    def bare(phonemes: str) -> list[str]:
        return re.sub(f"[{STRESS}]", "", phonemes.replace("ɾ", "T")).split()

    units = {u for w in CURRENCY_WORDS for u in bare(model(w, preprocess=False)[0])}
    # /phonemes/ may be the other accent's.
    units |= {u + plural for names in CURRENCIES.values() for name in names for u in bare(name) for plural in ("", "z")}
    return any(token.strip('.,;:!?…—“”"()') in units for token in bare(said))


def _read(model, words: list[str], film: dict[str, str] | None, vocab) -> list[tuple[str | None, str | None]]:
    """The one reading of text for Kokoro, of a script line and of a spoken form in words alike (film
    None): for each word its phonemes, or why it is refused."""
    if not words:
        return []
    groups, unmatched = _grouped(model, words, film)
    formed: set[int] = set()
    carried: dict[int, tuple[str, int, bool]] = {}
    if film is not None:
        formed = {
            i
            for i, w in enumerate(words)
            if w not in spoken.MARKS and spoken.lookup(w.strip("[]{}`"), film) is not None
        }
        carried = _carried(words, groups)
    # The amounts whose currency is said on a later word, after the form that replaces them.
    after = {source: i for i, (_, source, belongs) in carried.items() if belongs}
    # Anywhere else it is said twice, after a form or the amount's own reading, or on a word it does not
    # belong to: that word is read without it.
    stray = {i: source for i, (_, source, belongs) in carried.items() if not belongs}
    if stray:
        bare = list(words)
        for source in set(stray.values()):
            bare[source] = "".join(c for c in bare[source] if c not in CURRENCIES)
        without = _grouped(model, bare, film)[0]
        for i in stray:
            groups[i] = without[i]
    read = []
    for i, (word, group) in enumerate(zip(words, groups)):
        said, why = None, None
        if i in unmatched:
            why = f"the word {word!r} {unmatched[i]}"
        elif word in spoken.MARKS:
            said = spoken.MARKS[word]
        else:
            plain = word.strip("[]{}`")
            form = None if film is None else spoken.lookup(plain, film)
            if form is not None:
                sign, _, belongs = carried.get(i, ("", 0, False))
                # The form of a magnitude keeps the currency misaki says after it.
                unit = model.lexicon.append_currency("", sign).strip() if belongs else ""
                said, why = _form(model, word, form, vocab, unit)
                if i in after and said is not None and _names_currency(model, said):
                    said, why = None, (
                        f"the spoken form {form!r} of {word!r} cannot be said: its currency is said after "
                        f"{spoken.split(words[after[i]])[1]!r}, so leave the currency out of the form, or "
                        "write the amount in the script as it is said"
                    )
            elif reason := _misread(spoken.nfc(plain), group):
                if i in after and reason == NO_CURRENCY:
                    reason = (
                        "is an amount that would be said without its currency, which is said after "
                        f"{spoken.split(words[after[i]])[1]!r}, so its spoken form leaves the currency out"
                    )
                why = f"the word {word!r} {reason}"
            else:
                said = "".join(t.phonemes or "" for t in group)
        # As mlx-audio's pipeline writes the American flap.
        read.append((None if said is None else said.replace("ɾ", "T"), why))
    return read


def _form(model, word: str, form: str, vocab, unit: str = "") -> tuple[str | None, str | None]:
    """A word's spoken form as phonemes in the word's own punctuation, or why it cannot be said. `unit` is
    a currency said after the word, added when the form does not name one."""
    cannot = f"the spoken form {form!r} of {word!r} cannot be said"
    if form.startswith("/"):
        said = form[1:-1].strip().replace("ɾ", "T") if len(form) > 2 and form.endswith("/") else ""
        if UNKNOWN in said or not sounds(said) or (vocab is not None and any(c not in vocab for c in said)):
            return None, f"{cannot}: it is not /phonemes/ Kokoro reads"
    else:
        read = _read(model, form.split(), None, vocab)
        reasons = [why for _, why in read if why]
        if reasons:
            return None, f"{cannot} ({'; '.join(reasons)})"
        said = " ".join(ps for ps, _ in read)
        if not sounds(said):
            return None, f"{cannot}: it holds no word"
    if unit and not _names_currency(model, said):
        said += f" {unit}"
    lead, _, tail = spoken.split(word.strip("[]{}`"))
    keep = '.,;:!?…—“”"()'
    return "".join(c for c in lead if c in keep) + said + "".join(c for c in tail if c in keep), None


def script(model, lines: list[str], film: dict[str, str] | None = None, vocab=None, keys=None) -> list[list]:
    """Each line's words with their phonemes. A word is a run of characters with no space. `film` is the
    job's spoken forms and `keys` what is wrong with its keys (spoken.film), `vocab` the sounds the voice
    reads. Everything that cannot be said is named in one JobError: the keys, then each word once, in
    script order."""
    film = film or {}
    out, bad, plain_word = [], {}, False
    for line in lines:
        words = line.split()
        said_line = []
        for word, (said, why) in zip(words, _read(model, words, film, vocab)):
            if why is None:
                said_line.append((word, said))
            elif spoken.nfc(word) not in bad:
                bad[spoken.nfc(word)] = why
                plain_word |= why.startswith("the word")
        out.append(said_line)
    if keys or bad:
        raise spoken.refusal(keys or {}, bad, HINT if plain_word else None)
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
