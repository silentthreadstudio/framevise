"""Script lines to the phonemes Kokoro reads, word by word, with misaki and no espeak fallback.

misaki drops what it does not know without a word, so every script word is checked: one that would be
silent, or said only in part, fails the job by name."""

import re
import unicodedata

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
CENTS = {"$": "sˈɛnt", "£": "pˈɛn", "€": "sˈɛnt"}  # all that an amount under one unit is said in
SENTENCE_END = frozenset(".!?…")

HINT = "give its spoken form in input.spoken, or write it in the script as it is said"
# What misaki reads wrongly without a word: each gets no error from it, so the script word is looked at.
# A word with a currency sign is read only in a shape known to come out right: these two allow lists.
CLOSE = r"""[\])}"”'’`.,;:!?…]*"""
AMOUNT = re.compile(
    rf"""[\[({{"“'‘`]*[$£€]-?(?P<whole>\d{{1,3}}(?:,\d{{3}})+|\d+)"""
    rf"""(?:\.(?P<decimals>\d+))?(?P<close>{CLOSE})""", re.ASCII
)
# The reader is given no decimals or two. An amount near a scale is said only right before one of these,
# written plainly, and with a form of numbers: $2.5 million, "two point five".
MAGNITUDE = re.compile(rf"(?:thousand|million|billion|trillion){CLOSE}", re.IGNORECASE | re.ASCII)
NUMBERS = frozenset(
    "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen "
    "seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand "
    "point and".split()
)
# A scale: a word that begins with one of the long ones, or is one of the short ones.
SCALES = ("thousand", "million", "billion", "trillion", "quadrillion", "mill", "lakh", "crore", "hundred", "grand")
SHORT_SCALES = frozenset("k g m mm mn mil mio b bn bil t tn tril".split())
NEAR = 4  # the words after an amount that are looked at for a scale
UNSAFE = (
    "has a currency sign and cannot be said safely: write it in the script in words, as it is said, such as "
    '"five to ten million dollars". Right before a plain "million", a spoken form of numbers for the amount '
    "works too"
)
FRACTION = re.compile(r"\d/\d")  # 1/2 is read "one two"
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
    partly = "would be silent or only partly said"
    if UNKNOWN in out or not sounds(out) or re.match(r"-+[^\W\d]", word):
        return partly
    for t in tokens:
        # A punctuation or symbol token with no sound, inside or beside the word.
        if not t.phonemes and any(c not in SILENT for c in t.text):
            return partly
    if FRACTION.search(word):
        return "has a fraction or a slash between digits, which is read as two numbers"
    if len(INNER_DOT.findall(INITIALS.sub("", word))) > len(SAID_DOT.findall(out)):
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


def _signed(word: str) -> bool:
    return any(unicodedata.category(c) == "Sc" for c in word)


def _scale(word: str) -> bool:
    """Whether it is a scale, whatever quotes, brackets or markup are around it."""
    bare = re.sub(r"<[^>]*>", "", unicodedata.normalize("NFKC", word))
    bare = re.sub(r"^[\W_]+|[\W_]+$", "", bare).lower()
    return bare.startswith(SCALES) or bare in SHORT_SCALES


def _proved(words: list[str], i: int, groups: list[list], film: dict[str, str] | None) -> bool:
    """Whether the amount at `i` is known to be said right, with the words near it."""
    word, near = words[i], words[i + 1 : i + 1 + NEAR]
    after = near[0] if near else ""
    amount = AMOUNT.fullmatch(word)
    form, after_form = (None if film is None else spoken.lookup(w.strip("[]{}`"), film) for w in (word, after))
    if any(map(_scale, near)):
        return bool(
            amount
            and not amount["close"]
            and MAGNITUDE.fullmatch(after)
            and form is not None
            # Digits or number words, a space or a hyphen apart.
            and all(
                part in NUMBERS or re.fullmatch(r"[0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?", part)
                for part in re.split(r"\s+|(?<=[a-z])-(?=[a-z])", form.strip().lower())
            )
            and after_form is None
            and any(t._.currency for t in groups[i + 1])
        )
    if form is not None:
        return True
    if not amount or len(amount["decimals"] or "00") != 2:
        return False
    said = "".join(t.phonemes or "" for t in groups[i])
    sign = next(c for c in word if c in CURRENCIES)
    units = CURRENCIES[sign]
    if amount["whole"] == "0" and amount["decimals"]:
        units += (CENTS[sign],)
    return UNKNOWN not in said and any(unit in said for unit in units)


def _read(model, words: list[str], film: dict[str, str] | None, vocab) -> list[tuple[str | None, str | None]]:
    """The one reading of text for Kokoro, of a script line and of a spoken form in words alike (film
    None): for each word its phonemes, or why it is refused."""
    if not words:
        return []
    groups, unmatched = _grouped(model, words, film)
    # misaki says an amount's currency on a later number. Only a magnitude right after the amount takes
    # it: any other word is read as in the line without its signs.
    stray = [
        i
        for i, group in enumerate(groups)
        if any(t._.currency for t in group)
        and not _signed(words[i])
        and not (i and _signed(words[i - 1]) and MAGNITUDE.fullmatch(words[i]))
    ]
    if stray:
        bare = ["".join(c for c in w if not _signed(c)) for w in words]
        without = _grouped(model, bare, film)[0]
        groups = [without[i] if i in stray else group for i, group in enumerate(groups)]
    read = []
    for i, (word, group) in enumerate(zip(words, groups)):
        said, why = None, None
        if i in unmatched:
            why = f"the word {word!r} {unmatched[i]}"
        elif word in spoken.MARKS:
            said = spoken.MARKS[word]
        elif _signed(word) and not _proved(words, i, groups, film):
            why = f"the word {word!r} {UNSAFE}"
        else:
            plain = word.strip("[]{}`")
            form = None if film is None else spoken.lookup(plain, film)
            if form is not None:
                said, why = _form(model, word, form, vocab)
            elif not _signed(word) and (reason := _misread(spoken.nfc(plain), group)):
                why = f"the word {word!r} {reason}"
            else:
                said = "".join(t.phonemes or "" for t in group)
        # As mlx-audio's pipeline writes the American flap.
        read.append((None if said is None else said.replace("ɾ", "T"), why))
    return read


def _form(model, word: str, form: str, vocab) -> tuple[str | None, str | None]:
    """A word's spoken form as phonemes in the word's own punctuation, or why it cannot be said."""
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
                plain_word |= why.startswith("the word") and not why.endswith(UNSAFE)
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
