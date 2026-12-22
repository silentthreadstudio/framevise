"""Question 6: what Kokoro's English skips without the espeak fallback, and whether it can be said anyway.
These run the real misaki, so they need the speaking group; no model."""

import importlib.util

import pytest

from fv_audio import phonemes, spoken
from fv_audio.mix import JobError

pytestmark = pytest.mark.skipif(
    importlib.util.find_spec("misaki") is None, reason="needs the speaking install group"
)

# The code and tool names misaki 0.9.4 (US) cannot say, so would drop without a word.
SKIPPED = (
    "var enum struct goroutine mutex int uint stdout stdin npm npx pnpm kubectl nginx sudo chmod sqlite "
    "postgres redis json yaml toml html css jsx tsx javascript webpack vite eslint debounce memoize webhook "
    "api cli sdk url uri http https oauth jwt uuid localhost iterator tuple dict vec impl nullable framevise "
    "hyperframes kokoro mlx ffmpeg kubernetes dockerfile github gitlab upsert hashmap params args kwargs "
    "stderr printf println useDebounce"
).split()


@pytest.fixture(scope="module")
def english():
    return phonemes.g2p(british=False)


def test_misaki_alone_cannot_say_the_listed_code_words(english):
    said = [w for w in SKIPPED if phonemes.UNKNOWN not in english(f"Run {w} now.", preprocess=False)[0]]
    assert said == []


def test_the_table_says_every_one_of_them_and_keeps_the_scripts_word(english):
    assert sorted(spoken.table()) == sorted(w.lower() for w in SKIPPED)
    for word in SKIPPED:
        ((text, ps),) = phonemes.words(english, word)
        assert text == word and ps and phonemes.UNKNOWN not in ps, word


def test_the_tables_form_keeps_the_words_punctuation_and_ignores_case(english):
    said = phonemes.words(english, 'Then (nginx), "Redis"?')
    assert [w for w, _ in said] == ["Then", "(nginx),", '"Redis"?']
    assert said[1][1].startswith("(") and said[1][1].endswith("),")
    assert said[2][1].endswith('"?')


@pytest.mark.parametrize(
    "line, word",
    [
        ("Open tmux now", "tmux"),
        ("It is useReducerzz here", "useReducerzz"),
        ("Then a => b", "=>"),
        ("One — two", "—"),
        ("Set x=1 here", "x=1"),
        ("Write C# today", "C#"),
        ("Run it with --force", "--force"),
        ("Look in ~/docs today", "~/docs"),
        ("It costs $ much", "$"),
        ("A café opens", "café"),
        ("Ship it 🚀", "🚀"),
        ("An empty [] list", "[]"),
        ("[kubectl](/kjˈub/) now", "[kubectl](/kjˈub/)"),
    ],
)
def test_a_word_that_would_be_silent_or_partly_said_fails_by_name(english, line, word):
    with pytest.raises(JobError) as e:
        phonemes.words(english, line)
    assert repr(word) in str(e.value)
    assert "spoken.json" in str(e.value)


@pytest.mark.parametrize("line", ["useState() returns [a, b];", "It costs $5.", 'She said "yes" (twice)...', "Use `map` and/or a snake_case name."])
def test_punctuation_that_has_no_sound_is_not_a_skipped_word(english, line):
    assert [w for w, _ in phonemes.words(english, line)] == line.split()


def test_a_currency_sign_is_said_by_its_name(english):
    for line, unit in [("$5", "dˈɑləɹ"), ("£5", "pˈWnd"), ("€5", "jˈʊɹ")]:
        assert unit in phonemes.words(english, line)[0][1]


def test_short_sentences_share_a_chunk_and_none_is_cut(english):
    said = phonemes.words(english, "This is one short sentence about a cache. " * 30)
    pieces = phonemes.chunks(said)
    assert len(pieces) > 1 and all(len(p) <= phonemes.PACK for p in pieces)
    assert all(p.endswith(".") for p in pieces)
    assert " ".join(pieces) == " ".join(ps for _, ps in said)


def test_a_sentence_over_the_models_limit_is_cut_between_words(english):
    said = phonemes.words(english, "and a cache " * 100)
    pieces = phonemes.chunks(said)
    assert len(pieces) > 1 and all(len(p) <= phonemes.CHUNK for p in pieces)
    assert " ".join(pieces) == " ".join(ps for _, ps in said)
