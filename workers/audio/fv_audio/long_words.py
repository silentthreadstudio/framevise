"""Long words with no space, read by misaki and spaCy in time that grows with their length.

Two steps of theirs grow much faster than a word does. misaki cuts a word at its marks and asks its
lexicon about every stretch of the pieces, joining each one first: n pieces make n³ work, and "noon-"
100 times took 11 seconds. spaCy takes one mark at a time off the end of a word and searches all that is
left for the next: n² work, and 10,000 long dashes took 10 seconds. Here both ask the same questions and
get the same answers: only those whose answer is known beforehand are not asked."""

import string
import unicodedata

# The endings the lexicon takes off a word before it looks it up (en.py's stems and numbers).
NUMBER_ENDINGS = ("", "ing", "'d", "ed", "'s", "st", "nd", "rd", "th", "s")
CAPITAL_ENDINGS = ("", "s", "es", "'s", "s'", "'", "d", "ed")
# The words the lexicon knows by name, not from its dictionaries.
NAMED = ("a", "am", "an", "i", "by", "to", "in", "the", "used", "vs", "vs.")
LETTERS = frozenset(string.ascii_letters)
UPPER = frozenset(string.ascii_uppercase)
IN_NUMBER = frozenset(string.digits + ",.")
SUFFIX_WINDOW = 64  # longer than any suffix spaCy splits off, a run of dots aside


def _plain(text: str) -> str:
    """A piece as misaki's lexicon sees it (Lexicon.__call__)."""
    from misaki.en import Lexicon

    text = unicodedata.normalize("NFKC", text.replace("\u2018", "'").replace("\u2019", "'"))
    return "".join(map(Lexicon.numeric_if_needed, text))


class Stretches:
    """Which stretches of one word's pieces the lexicon may know: every other it answers with nothing.

    It knows a dictionary word, alone or with an ending, and three shapes of any length: a number,
    letters with dots between them (U.S.) and capitals."""

    def __init__(self, pieces: list, keys: frozenset[str], longest: int, nameable: frozenset[str]):
        self.keys = keys
        self.raw = [p.text for p in pieces]
        plain = [_plain(t) for t in self.raw]
        self.text = "".join(plain)
        # Where each piece starts in the text, and the end.
        self.at = [0]
        for p in plain:
            self.at.append(self.at[-1] + len(p))
        # Unless a mark composes across two pieces, a stretch reads as its pieces do, one after another.
        self.joins = _plain("".join(self.raw)) == self.text
        self.longest = longest if self.joins else 4 * longest
        self.number, self.dotted, self.capital = [0], [0], [0]  # where each shape's run up to here starts
        self.letter, self.digit, self.dot = [0], [0], [0]  # just past the last of each up to here
        letters = 0
        for i, c in enumerate(self.text):
            self.number.append(self.number[i] if c in IN_NUMBER else i + 1)
            self.capital.append(self.capital[i] if c in UPPER else i + 1)
            named = c.isalpha() and c.upper() in nameable  # the lexicon spells no other letter
            letters = letters + 1 if named else 0
            start = self.dotted[i]
            if c != "." and not named:
                start = i + 1
            elif letters > 2:  # U.S. and Ph.D. have no longer run of letters
                start = i - 1
            self.dotted.append(start)
            self.letter.append(i + 1 if named else self.letter[i])
            self.digit.append(i + 1 if c in string.digits else self.digit[i])
            self.dot.append(i + 1 if c == "." else self.dot[i])

    def shape_start(self, right: int) -> int:
        """The first place in the text from which the stretch up to piece `right` may have a shape."""
        text, end = self.text, self.at[right]
        start = end
        for ending in NUMBER_ENDINGS:
            if text.endswith(ending, 0, end):
                body = end - len(ending)
                first = self.number[body]
                if first and text[first - 1] == "-":
                    first -= 1
                if first < self.digit[body]:  # a number holds a digit
                    start = min(start, first)
        # A dot with a letter before it and one after: the letter before must be inside the stretch.
        last = self.letter[end]
        dot = self.dot[last - 1] if last else 0
        if dot and self.letter[dot - 1] > self.dotted[end]:
            start = min(start, self.dotted[end])
        ends = [len(e) for e in CAPITAL_ENDINGS if text.endswith(e, 0, end)]
        if text.endswith("ing", 0, end):
            ends += [3, 4]
        for n in ends:
            if n <= end:
                first = self.capital[end - n]
                if first and text[first - 1] in LETTERS:
                    first -= 1
                if first < end - n:
                    start = min(start, first)
        return start

    def known(self, left: int, right: int) -> bool:
        """Whether the stretch may be a dictionary word, with an ending or without."""
        if self.joins:
            word = self.text[self.at[left] : self.at[right]].lower()
        else:
            word = _plain("".join(self.raw[left:right])).lower()
        keys = self.keys
        if word in keys:
            return True
        # Each ending only off a word that has it: a run of one sign is otherwise asked about as a plural.
        if word.endswith("s"):
            if word[:-1] in keys or (word.endswith(("es", "'s")) and word[:-2] in keys):
                return True
            return word.endswith("ies") and word[:-3] + "y" in keys
        if word.endswith("'"):
            return word[:-1] in keys or (word.endswith("s'") and word[:-2] + "'s" in keys)
        if word.endswith("d"):
            return word[:-1] in keys or (word.endswith("ed") and word[:-2] in keys)
        return word.endswith("ing") and (word[:-3] in keys or word[:-3] + "e" in keys or word[:-4] in keys)

    def lefts(self, right: int):
        """The starts, first to last, of the stretches ending before piece `right` that may be known."""
        shape = self.shape_start(right)
        reach = min(shape, self.at[right] - self.longest)
        low = right - 1
        while low and self.at[low - 1] >= reach:
            low -= 1
        for left in range(low, right):
            # A piece alone is always asked about: a sign or a symbol has a name.
            if left == right - 1 or self.at[left] >= shape or self.known(left, right):
                yield left


def speeded(english):
    """misaki's G2P, given here, with its two slow steps replaced."""
    from misaki import en

    class Quick(en.G2P):
        def __call__(self, text: str, preprocess=True):
            """en.G2P.__call__ of misaki 0.9.4 (hexgrad, Apache-2.0) with no fallback, but for which stretches
            it asks about."""
            preprocess = en.G2P.preprocess if preprocess == True else preprocess  # noqa: E712 (as misaki)
            text, tokens, features = preprocess(text) if preprocess else (text, [], {})
            tokens = self.tokenize(text, tokens, features)
            tokens = self.fold_left(tokens)
            tokens = en.G2P.retokenize(tokens)
            ctx = en.TokenContext()
            for _, w in reversed(list(enumerate(tokens))):
                if isinstance(w, list):
                    ctx = self._pieces(w, ctx)
                    en.G2P.resolve_tokens(w)
                    continue
                if w.phonemes is None:
                    w.phonemes, w.rating = self.lexicon(en.replace(w, _=w._), ctx)
                ctx = en.G2P.token_context(ctx, w.phonemes, w)
            tokens = [en.merge_tokens(tk, unk=self.unk) if isinstance(tk, list) else tk for tk in tokens]
            for tk in tokens:
                if tk.phonemes:
                    tk.phonemes = tk.phonemes.replace("ɾ", "T").replace("ʔ", "t")
            result = "".join((self.unk if tk.phonemes is None else tk.phonemes) + tk.whitespace for tk in tokens)
            return result, tokens

        def _pieces(self, w: list, ctx):
            """Gives the pieces of one word their sounds, from its end: the longest known stretch first."""
            stretches = Stretches(w, self.keys, self.longest, self.nameable)
            said = [i for i, t in enumerate(w) if t._.alias is not None or t.phonemes is not None]
            right = len(w)
            while right:
                while said and said[-1] >= right:
                    said.pop()
                for left in stretches.lefts(right):
                    if said and left <= said[-1]:
                        continue
                    tk = en.merge_tokens(w[left:right])
                    ps, rating = self.lexicon(tk, ctx)
                    if ps is not None:
                        w[left].phonemes = ps
                        w[left]._.rating = rating
                        for x in w[left + 1 : right]:
                            x.phonemes = ""
                            x.rating = rating
                        ctx = en.G2P.token_context(ctx, ps, tk)
                        right = left
                        break
                else:
                    right -= 1
                    tk = w[right]
                    if tk.phonemes is None and all(c in en.SUBTOKEN_JUNKS for c in tk.text):
                        tk.phonemes = ""
                        tk._.rating = 3
            return ctx

    english.__class__ = Quick
    words = (*english.lexicon.golds, *english.lexicon.silvers)
    english.keys = frozenset((*(w.lower() for w in words), *NAMED, *string.ascii_lowercase, *en.SYMBOLS))
    english.nameable = frozenset(english.lexicon.golds)
    # A dictionary word and its longest ending.
    english.longest = max(map(len, english.keys)) + 4
    _end_search(english.nlp.tokenizer)
    return english


def _end_search(tokenizer) -> None:
    """Has spaCy look for a suffix at the end of what is left of a word, not all through it. Every suffix
    pattern ends at the end of the text, and a lookbehind still sees what is before the window."""
    pattern = tokenizer.suffix_search.__self__

    def search(text: str):
        window = SUFFIX_WINDOW
        while window < len(text):
            found = pattern.search(text, len(text) - window)
            # A match that starts where the window does may start before it.
            if found is None or found.start() > len(text) - window:
                return found
            window *= 4
        return pattern.search(text)

    tokenizer.suffix_search = search
