"""Script lines to the phonemes Kokoro reads, word by word, with misaki and no espeak fallback.

misaki drops what it does not know without a word, so every script word is checked: one that would be
silent, or said only in part, fails the job by name."""

import re

from . import long_words, spoken
from .mix import JobError

UNKNOWN = "❓"  # misaki's mark for what neither its lexicon nor its rules can say
DIGITS = 100  # the most digits of one word: misaki raises on a number of a few hundred
CHUNK = 400  # the most phonemes read at once: Kokoro takes 510, which peaks over 4 GB
PACK = 200  # sentences share a chunk up to this; the model's memory grows fast with a chunk's length
STRESS = "ˈˌ"
# Characters whose silence loses nothing. Any other that gets no sound means the word is only partly said.
SILENT = frozenset(".,;:!?…—–-_/\"'“”‘’()[]{}`")
SENTENCE_END = frozenset(".!?…")

WRITE_HINT = "write it in the script as it is said"
HINT = f"give its spoken form in input.spoken, or {WRITE_HINT}"
# What misaki reads wrongly without a word: each gets no error from it, so the script word is looked at.
FRACTION = re.compile(r"\d/\d")  # 1/2 is read "one two"
INITIALS = re.compile(r"(?<![^\W_])(?:(?:Ph|[^\W\d_])\.)+(?:Ph|[^\W\d_])?(?![^\W_])")  # e.g. U.S. Ph.D.
INNER_DOT = re.compile(r"(?<!\.)\.(?=[^\W_])")  # a single dot before a digit or a letter
SAID_DOT = re.compile(r"pˈ?Ynt|dˈ?[ɑɒ]t")  # "point", "dot"
# Refused when spoken.rule() does not read it and nothing gives it a form: each is read with no error.
# A phone number written in words of its own after its country code: misaki drops a leading 0.
COUNTRY_CODE = re.compile(r"\(?\+(\d{1,3})\)?")
DASH_NAMES = frozenset(("x86-32", "x86-64"))  # names with such a dash that are read right
ONE_NUMBER = re.compile(r"\d,(?!\d{3}(?!\d))\d")  # 2,5 is read "twenty five"
UNDERSCORE = re.compile(r"\d_\d")
DURATION = re.compile(r"\d[hm]\d+[ms](?![^\W\d_])", re.IGNORECASE)  # 3m2s is read "three emtwoess"
# A doubled hyphen on a number is heard as nothing: no pause and no minus.
DOUBLED_HYPHEN = re.compile(r"--[$(+~.#]*\d|\d[^\W\d_]*[%°)]*--")
# What is still read when a space parts it from a doubled hyphen: a number or a word, in its punctuation.
STANDS_ALONE = re.compile(
    r"""[(\["'“‘]*(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|[^\W\d_]+)[%°)\]"'”’.,;:!?]*"""
)
JOINED_AM = re.compile(r"\dam(?![^\W\d_])", re.IGNORECASE)  # 9am-ish: "um"


def g2p(british: bool):
    """misaki's English G2P with no fallback. Never lets misaki fetch its spaCy model with pip."""
    import spacy
    from misaki import en

    if not spacy.util.is_package("en_core_web_sm"):
        raise JobError("speak needs the spaCy model en_core_web_sm, which is not installed")
    return long_words.speeded(en.G2P(trf=False, british=british, fallback=None, unk=UNKNOWN))


def sounds(phonemes: str) -> bool:
    """Whether there is a word in them: a piece of marks alone has none."""
    return any(c.isalpha() and c not in STRESS for c in phonemes)


def _pause(text: str) -> str:
    """The advice that makes a pause of a word's doubled hyphens, where the spaces it asks for do."""
    pieces = re.split(r"(--+)", text.translate(spoken.HYPHENS))
    words, runs = pieces[::2], pieces[1::2]
    if any(run != "--" for run in runs) or not all(STANDS_ALONE.fullmatch(word) for word in words if word):
        return ""
    sides = [side for side, held in (("before", words[:-1]), ("after", words[1:])) if any(held)]
    return f", or put a space {' and '.join(sides)} it for a pause"


def _misread(text: str, tokens: list) -> str | None:
    """Why misaki's reading of a word cannot be used, or None: silent, said only in part, or wrongly."""
    word = spoken.nfc(text.strip("[]{}`")).translate(spoken.HYPHENS)
    out = "".join(t.phonemes or "" for t in tokens)
    core = spoken.split(word)[1]
    partly = "would be silent or only partly said"
    # A sign before a number is often why: it can be said in words.
    if spoken.signed(core):
        partly += f": {spoken.said_in_words(core)}"
    if UNKNOWN in out or not sounds(out) or re.match(r"-+[^\W\d]", word):
        return partly
    for t in tokens:
        # A punctuation or symbol token with no sound, inside or beside the word.
        if not t.phonemes and any(c not in SILENT for c in t.text):
            return partly
    if FRACTION.search(word):
        return "has a fraction or a slash between digits, which is read as two numbers"
    if spoken.joined(word) and core.lower() not in DASH_NAMES:
        return f"joins numbers with a dash and is no range that is read here: {spoken.written_out(core)}"
    if len(INNER_DOT.findall(INITIALS.sub("", word))) > len(SAID_DOT.findall(out)):
        return "would be said without its dot"
    for pattern, fault in (
        (ONE_NUMBER, "has a comma between digits that does not group thousands"),
        (UNDERSCORE, "has an underscore between digits"),
        (DURATION, "joins units of time to numbers"),
    ):
        if pattern.search(word):
            return f"{fault}, which would be run together: write it as it is said"
    if JOINED_AM.search(word):
        return "would have its am said as um"
    if DOUBLED_HYPHEN.search(word):
        hint = spoken.said_in_words(core.removeprefix("-"), core)
        return f"has a doubled hyphen on a number, which is not heard: {hint}{_pause(text)}"
    # A token with a number that got only the sound of a mark: the number would not be said.
    if any(spoken._numbered(t.text) and not sounds(t.phonemes or "") for t in tokens):
        return f"would lose its number: {spoken.said_in_words(core)}"
    return None


def _lost_zeros(words: list[str]) -> set[int]:
    """The words of a phone number, after its country code, that start with a 0: it would not be said. It
    has the shape of one with a code of two digits or more, seven digits after the code, or a "(0)"; "+3
    007" has none of these."""
    lost = set()
    for i, word in enumerate(words):
        if not (code := COUNTRY_CODE.fullmatch(word)):
            continue
        end = i + 1
        while end < len(words) and re.fullmatch(r"[\d().,;:-]+", words[end]):
            end += 1
        rest = words[i + 1 : end]
        if len(code[1]) > 1 or sum(c.isdigit() for c in "".join(rest)) >= 7 or any("(0)" in w for w in rest):
            lost |= {j for j in range(i + 1, end) if re.match(r"\(?0\)?\d", words[j])}
    return lost


def _grouped(model, script: list[str], film: dict[str, str] | None) -> tuple[list[list], dict[int, str]]:
    """misaki's tokens for each word of a line, read in one piece so that context counts, and why a word
    it cannot be given, or that it splits or joins, is refused. Such a word is read as `x` in its place;
    one with a spoken form in `film` or the table is not refused. None: the words are a spoken form
    themselves, and none is looked up. Currency signs are not given: an amount is said only as its form."""
    # Brackets and backticks around a word are punctuation misaki does not know.
    plain = [spoken.nfc(spoken.unsigned(w.strip("[]{}`"))).translate(spoken.HYPHENS) for w in script]
    why: dict[int, str] = {}
    for i, word in enumerate(script):
        if not plain[i] or spoken.broken(word):
            why[i] = "holds a broken character" if spoken.broken(word) else "has no sound"
            plain[i] = "x"
        elif sum(c.isdigit() for c in word) > DIGITS:
            why[i] = "holds a number too long to say"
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
        wrong = [i for i, (h, p) in enumerate(zip(heard, plain)) if h != p]
        # With as many groups as words, each that differs is its own word's: all go in one reading. With
        # more or fewer, only the first is sure.
        if len(heard) != len(plain):
            wrong = wrong[:1] or [min(len(heard), len(plain) - 1)]
        for i in wrong:
            if plain[i] == "x":
                line = spoken.shown(" ".join(script))
                raise JobError(f"could not match the sounds to the words of this line: {line!r}")
            if film is None or spoken.lookup(plain[i], film) is None:
                why[i] = "cannot be matched to its sounds"
            plain[i] = "x"


def _read(model, words: list[str], film: dict[str, str] | None, vocab) -> list[tuple[str, str | None, str | None]]:
    """The one reading of text for Kokoro, of a script line and of a spoken form in words alike (film
    None): each stretch said as one (spoken.units), with its phonemes or why it is refused. A currency
    amount with no form is left out: the caller names it."""
    if not words:
        return []
    groups, unmatched = _grouped(model, words, film)
    stretches = [(i, i + 1, None) for i in range(len(words))] if film is None else spoken.units(words, film)
    lost = set() if film is None else _lost_zeros(words)
    read = []
    for start, end, form in stretches:
        text, said, why = " ".join(words[start:end]), None, None
        money = spoken.money(text)
        if money and form is None and film is not None:
            continue
        if not (money and form is not None) and end == start + 1 and start in unmatched:
            why = f"the word {spoken.shown(text)!r} {unmatched[start]}"
        elif text in spoken.MARKS:
            said = spoken.MARKS[text]
        elif form is not None:
            said, why = _form(model, text, form, vocab)
        elif start in lost:
            fault = "is part of a phone number and would lose its leading zero: write it digit by digit"
            why = f"the word {spoken.shown(text)!r} {fault}"
        elif reason := _misread(text, groups[start]):
            why = f"the word {spoken.shown(text)!r} {reason}"
        else:
            said = "".join(t.phonemes or "" for t in groups[start])
        # As mlx-audio's pipeline writes the American flap.
        read.append((text, None if said is None else said.replace("ɾ", "T"), why))
    return read


def _form(model, word: str, form: str, vocab) -> tuple[str | None, str | None]:
    """A word's or stretch's spoken form as phonemes in its own punctuation, or why it cannot be said."""
    cannot = f"the spoken form {spoken.shown(form)!r} of {spoken.shown(word)!r} cannot be said"
    if fault := spoken.form_fault(form, word):
        return None, f"{cannot}: {fault}"
    if form.startswith("/"):
        said = form[1:-1].strip().replace("ɾ", "T") if len(form) > 2 and form.endswith("/") else ""
        if UNKNOWN in said or not sounds(said) or (vocab is not None and any(c not in vocab for c in said)):
            return None, f"{cannot}: it is not /phonemes/ Kokoro reads"
    else:
        read = _read(model, form.split(), None, vocab)
        reasons = list({spoken.nfc(text): why for text, _, why in read if why}.values())  # each word once
        if reasons:
            return None, f"{cannot} ({spoken.listed(reasons, '; ')})"
        said = " ".join(ps for _, ps, _ in read)
        if not sounds(said):
            return None, f"{cannot}: it holds no word"
    return spoken.around(word, said), None


def script(model, lines: list[str], film: dict[str, str] | None = None, vocab=None, keys=None) -> list[list]:
    """Each line's words with their phonemes. A word is a run of characters with no space; words said as
    one by a spoken form come as one, with their spaces. `film` is the job's spoken forms and `keys` what
    is wrong with its keys (spoken.film), `vocab` the sounds the voice reads. Everything that cannot be
    said is named in one JobError: the keys, then each word and amount once, in script order."""
    film = film or {}
    out, bad, amount = [], {}, False
    refused: dict[str, bool] = {}  # each word, with whether input.spoken can give it a form
    for line in lines:
        words = line.split()
        for missing, after in spoken.unformed(words, spoken.units(words, film)):
            # By the amount: one key mends it wherever it stands, whatever follows it.
            bad.setdefault(("amount", spoken.nfc(missing)), spoken.no_form(missing, after, line))
            amount = True
        said_line = []
        for text, said, why in _read(model, words, film, vocab):
            if why is None:
                said_line.append((text, said))
            elif spoken.nfc(text) not in bad:
                bad[spoken.nfc(text)] = why
                if why.startswith("the word"):
                    too_long = sum(c.isdigit() for c in text) > DIGITS
                    refused[text] = spoken.takes_form(text) and not too_long
        out.append(said_line)
    if keys or bad:
        hints = [spoken.word_hint(refused, HINT, WRITE_HINT)] if refused else []
        hints += [spoken.AMOUNT_HINT] if amount else []
        raise spoken.refusal(keys or {}, bad, "; ".join(hints) or None)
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
            raise JobError(f"the word {spoken.shown(word)!r} is too long to say")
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
