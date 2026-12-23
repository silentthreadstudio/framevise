"""Long words with no space, read by misaki and spaCy in time that grows with their length.

Two steps of theirs grow much faster than a word does. misaki cuts a word at its marks and asks its
lexicon about every stretch of the pieces, joining each one first: n pieces make n³ work, and "noon-"
100 times took 11 seconds. spaCy takes one mark at a time off the end of a word and searches all that is
left for the next: n² work, and 10,000 long dashes took 10 seconds. Here both ask the same questions and
get the same answers: only those whose answer is known beforehand are not asked."""

import re
import string
import unicodedata
from bisect import bisect_left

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
    """Text as misaki's lexicon sees it (Lexicon.__call__). All that is looked at here is in this form."""
    from misaki.en import Lexicon

    text = unicodedata.normalize("NFKC", text.replace("\u2018", "'").replace("\u2019", "'"))
    return "".join(map(Lexicon.numeric_if_needed, text))


class Stretches:
    """Which stretches of one word's pieces the lexicon may know: every other it answers with nothing.

    It knows a dictionary word, alone or with an ending, and three shapes of any length: a number,
    letters with dots between them (U.S.) and capitals.

    A letter and a mark after it may become one letter as the lexicon sees them, though they are two
    pieces. Such pieces are one unit here: a stretch of whole units reads as their texts, one after
    another. The stretches are asked about from the word's end, so where one ends inside a unit, the text
    is cut to it and given what the pieces up to there read as."""

    def __init__(self, pieces: list, keys: frozenset[str], longest: int, nameable: frozenset[str]):
        self.keys, self.longest, self.nameable = keys, longest, nameable
        self.raw = [p.text for p in pieces]
        self.unit = []  # for each piece, the first of its unit
        self.at = [0] * (len(self.raw) + 1)  # where each piece that starts a unit starts in the text
        texts, first, whole, size = [], 0, "", 0
        for i, raw in enumerate(self.raw):
            alone = _plain(raw)
            # A mark never starts a unit; anything else does unless it composes with what is before it.
            if i and not unicodedata.combining(alone[0]) and _plain(joined := self._raw(first, i + 1)) == whole + alone:
                first = i
            elif i:
                joined = None
            if first == i:
                texts.append(whole)
                size += len(whole)
                self.at[i], whole = size, alone
            else:
                whole = _plain(joined or self._raw(first, i + 1))
            self.unit.append(first)
        texts.append(whole)
        # The text so far, and for each place in it what the text before that place says: where each shape's
        # run up to there starts; just past the last letter, digit and dot; how many digits, commas and dots.
        self.text = ""
        self.number, self.dotted, self.capital, self.run = [0], [0], [0], [0]
        self.letter, self.digit, self.dot, self.counts = [0], [0], [0], [(0, 0, 0)]
        self.others: list[int] = []  # the places that hold no comma
        self._extend("".join(texts))
        self.at[len(self.raw)] = len(self.text)

    def _raw(self, left: int, right: int) -> str:
        return "".join(self.raw[left:right])

    def _extend(self, more: str) -> None:
        for i, c in enumerate(more, len(self.text)):
            digits, commas, dots = self.counts[i]
            self.counts.append((digits + (c in string.digits), commas + (c == ","), dots + (c == ".")))
            self.number.append(self.number[i] if c in IN_NUMBER else i + 1)
            self.capital.append(self.capital[i] if c in UPPER else i + 1)
            named = c.isalpha() and c.upper() in self.nameable  # the lexicon spells no other letter
            run = self.run[i] + 1 if named else 0
            start = self.dotted[i]
            if c != "." and not named:
                start = i + 1
            elif run > 2:  # U.S. and Ph.D. have no longer run of letters
                start = i - 1
            self.run.append(run)
            self.dotted.append(start)
            self.letter.append(i + 1 if named else self.letter[i])
            self.digit.append(i + 1 if c in string.digits else self.digit[i])
            self.dot.append(i + 1 if c == "." else self.dot[i])
            if c != ",":
                self.others.append(i)
        self.text += more

    def _cut(self, size: int) -> None:
        if size < len(self.text):
            self.text = self.text[:size]
            arrays = (self.number, self.dotted, self.capital, self.run, self.letter, self.digit, self.dot)
            for array in (*arrays, self.counts):
                del array[size + 1 :]
            del self.others[bisect_left(self.others, size) :]

    def _end_at(self, right: int) -> None:
        """Makes the text end where piece `right` starts. `right` only goes down."""
        if right == len(self.raw):
            return
        first = self.unit[right]
        start = self.at[first]
        tail = _plain(self._raw(first, right)) if first < right else ""
        if not self.text.startswith(tail, start):
            self._cut(start)
            self._extend(tail)
        self._cut(start + len(tail))

    def shape_starts(self) -> tuple[int, int, int]:
        """For each shape, number, capitals and dotted letters, the first place in the text from which the
        rest of it may have it; its end for none."""
        text, end = self.text, len(self.text)
        number = capital = dotted = end
        for ending in NUMBER_ENDINGS:
            if text.endswith(ending, 0, end):
                body = end - len(ending)
                first = self.number[body]
                if first and text[first - 1] == "-":
                    first -= 1
                if first < self.digit[body]:  # a number holds a digit
                    number = min(number, first)
        # A dot with a letter before it and one after: the letter before must be inside the stretch.
        last = self.letter[end]
        dot = self.dot[last - 1] if last else 0
        if dot and self.letter[dot - 1] > self.dotted[end]:
            dotted = self.dotted[end]
        ends = [len(e) for e in CAPITAL_ENDINGS if text.endswith(e, 0, end)]
        if text.endswith("ing", 0, end):
            ends += [3, 4]
        for n in ends:
            if n <= end:
                first = self.capital[end - n]
                if first and text[first - 1] in LETTERS:
                    first -= 1
                if first < end - n:
                    capital = min(capital, first)
        return number, capital, dotted

    def digits(self, left: int) -> tuple:
        """All of a long number's stretch that its answer depends on, given where it ends: its digits,
        whether it has a comma, no, one or more dots, and what it starts with."""
        start, end = self.at[left], len(self.text)
        (digits, commas, dots), (to_digits, to_commas, to_dots) = self.counts[start], self.counts[end]
        first = self.text[self.others[bisect_left(self.others, start)]] == "."
        sign = self.text[start] == "-"
        return to_digits - digits, to_commas > commas, min(to_dots - dots, 2), first, sign

    def short_number(self, left: int) -> str:
        """A long number's stretch with what its answer does not depend on taken out: a run of commas, and
        of dots."""
        word = self.text[self.at[left] :]
        body = word.rstrip(string.ascii_lowercase + "'")
        short = re.sub(r"\.+", ".", body.replace(",", ""))
        if body.count(".") > 1 and short.count(".") < 2:
            short = short.replace(".", "..", 1)
        return short + ("," if "," in body else "") + word[len(body) :]

    def known(self, left: int, right: int) -> bool:
        """Whether the stretch may be a dictionary word, with an ending or without."""
        word = self.text[self.at[left] :].lower()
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

    def lefts(self, right: int, answers):
        """The starts, first to last, of the stretches ending before piece `right` that may be known.
        `answers` says whether the lexicon knows a text that stands for the long stretch from a piece."""
        self._end_at(right)
        number, capital, dotted = self.shape_starts()
        shape, end = min(number, capital, dotted), len(self.text)
        reach = min(shape, end - self.longest)
        low = right - 1
        while low and self.at[self.unit[low - 1]] >= reach:
            low -= 1
        told: dict = {}
        for left in range(low, right):
            # A piece alone is always asked about: a sign or a symbol has a name.
            if left == right - 1:
                yield left
                continue
            # A stretch from inside a unit starts with what composes onto a letter: no word and no shape.
            if self.unit[left] != left:
                continue
            start = self.at[left]
            if end - start <= self.longest:
                if start >= shape or self.known(left, right):
                    yield left
            elif start < shape:
                continue
            # A long stretch with a shape: a shorter text answers for it, so none is put together for nothing.
            # One accent says no -ing after some sounds, and then not one of a long run answers.
            elif start >= number:
                key = (left == 0, *self.digits(left))  # only a word's first piece heads it
                if key not in told:
                    told[key] = answers(left, self.short_number(left))
                if told[key]:
                    yield left
            elif start >= capital:
                # Capitals this long are spelled letter by letter: the last of them decide.
                tail = self.text[end - self.longest - 1 :]
                key = (left == 0, tail)
                if key not in told:
                    told[key] = answers(left, tail)
                if told[key]:
                    yield left
            else:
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
            # A currency changes how a number is said: then a shorter text stands for no other.
            money = any(t._.currency for t in w)

            def answers(left: int, text: str) -> bool:
                if money:
                    return True
                try:
                    return self.lexicon(en.replace(w[right - 1], text=text, _=w[left]._), ctx)[0] is not None
                except Exception:
                    return True  # the stretch itself is asked, and fails as it fails

            right = len(w)
            while right:
                while said and said[-1] >= right:
                    said.pop()
                for left in stretches.lefts(right, answers):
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
