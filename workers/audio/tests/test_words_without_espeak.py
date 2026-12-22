"""Question 6: what Kokoro's English skips without the espeak fallback, and whether it can be said anyway.
These run the real misaki, so they need the speaking group; no model."""

import importlib.util
import sys
import types
import unicodedata
from pathlib import Path

import numpy as np
import pytest

import fv_audio.groups
import fv_audio.models
import fv_audio.speak
from fv_audio import phonemes, spoken
from fv_audio.audio_io import load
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
    "stderr printf println useDebounce config café naïve node.js"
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
        ("Then ?! again", "?!"),
        ("Set x=1 here", "x=1"),
        ("Write C# today", "C#"),
        ("Run it with --force", "--force"),
        ("Look in ~/docs today", "~/docs"),
        ("It costs $ much", "$"),
        ("Ask Müller", "Müller"),
        ("Ship it 🚀", "🚀"),
        ("An empty [] list", "[]"),
        ("[kubectl](/kjˈub/) now", "[kubectl](/kjˈub/)"),
    ],
)
def test_a_word_that_would_be_silent_or_partly_said_fails_by_name(english, line, word):
    with pytest.raises(JobError) as e:
        phonemes.words(english, line)
    assert repr(word) in str(e.value)
    assert "input.spoken" in str(e.value) and "spoken.json" not in str(e.value)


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


@pytest.mark.parametrize(
    "line, word",
    [
        ("It raised $1.5M in May.", "$1.5M"),
        ("A $5k prize.", "$5k"),
        ("Use half, 1/2, of it.", "1/2,"),
        ("Version v2.1 is out.", "v2.1"),
        ("The .NET runtime.", ".NET"),
        ("Call Array.map here.", "Array.map"),
        ("Open 192.168.1.1 now.", "192.168.1.1"),
        ("Release 1.0.0 today.", "1.0.0"),
        ("She is 5'6\" tall.", "5'6\""),
        ("A half \ud800 pair", "\ud800"),
    ],
)
def test_what_misaki_reads_wrongly_or_cannot_split_fails_by_name(english, line, word):
    with pytest.raises(JobError) as e:
        phonemes.words(english, line)
    assert f"the word {word!r}" in str(e.value)


@pytest.mark.parametrize(
    "line",
    ["Pi is 3.14, e.g. in the U.S. today.", "It costs $5.50.", "A Ph.D. at 9 a.m. sharp.", "Wait ... what?"],
)
def test_a_dot_that_is_said_or_never_is_is_not_refused(english, line):
    assert [w for w, _ in phonemes.words(english, line)] == line.split()


def test_every_word_that_cannot_be_said_is_named_at_once_in_script_order(english):
    film, bad = spoken.film({"Zzyzx": "qqzzk"})
    with pytest.raises(JobError) as e:
        phonemes.script(english, ["Run tmux on .NET now.", "Then tmux and zzyzx, or 5'6\"."], film, None, bad)
    message = str(e.value)
    named = ["'tmux'", "'.NET'", "'qqzzk' of 'zzyzx,'", "5\\'6"]
    assert [message.index(n) for n in named] == sorted(message.index(n) for n in named)
    assert message.count("'tmux'") == 1


def test_the_jobs_spoken_forms_win_over_the_table_and_keep_the_scripts_word(english):
    film, bad = spoken.film({"medellín": "Med a yin", "NGINX.": "/nˈu/", "5'6": "five foot six", "v2.1": "version two one"})
    assert not bad
    said = dict(phonemes.script(english, ["(Medellín), nginx, 5'6\" v2.1"], film)[0])
    assert list(said) == ["(Medellín),", "nginx,", "5'6\"", "v2.1"]
    assert said["(Medellín),"].startswith("(mˈɛd") and said["(Medellín),"].endswith("),")
    assert said["nginx,"] == "nˈu,"


@pytest.mark.parametrize("form", ["/zzz§/", "/", "//", "--", "Wikipedia"])
def test_a_spoken_form_that_cannot_be_said_is_refused(english, form):
    with pytest.raises(JobError, match="cannot be said"):
        phonemes.script(english, ["Ashburn"], spoken.film({"Ashburn": form})[0], {"n": 1, "ˈ": 2, "u": 3})


@pytest.mark.parametrize("mark", list(spoken.MARKS))
def test_a_mark_standing_alone_is_a_pause(english, mark):
    said = phonemes.words(english, f"One {mark} two")
    assert said[1] == (mark, spoken.MARKS[mark])


@pytest.mark.parametrize("symbol", ["=>", "/", "~", "|", "<"])
def test_any_other_symbol_still_fails(english, symbol):
    with pytest.raises(JobError, match="would be silent"):
        phonemes.words(english, f"One {symbol} two")


def test_a_script_of_marks_alone_is_refused(english):
    with pytest.raises(JobError, match="only punctuation"):
        phonemes.script(english, ["— ...", "?"])


@pytest.mark.parametrize(
    "word, form, why",
    [
        ("C#", "C #", "the word '#' would be silent"),
        ("Foo", "this ~ that", "the word '~' would be silent"),
        ("$2.5", "$2.5", "without its dot"),
        ("1/2", "1/2 cup", "a fraction"),
        ("$1.5M", "$1.5M", "an amount with a letter after it"),
        ("v2.1", "v 2.1 v2.1", "the word 'v2.1' would be said without its dot"),
        ("Foo", "-- ...", "it holds no word"),
    ],
)
def test_the_words_of_a_spoken_form_pass_the_checks_of_a_scripts_words(english, word, form, why):
    with pytest.raises(JobError) as e:
        phonemes.script(english, [f"Say {word} now."], spoken.film({word: form})[0])
    assert f"the spoken form {form!r} of {word!r} cannot be said" in str(e.value) and why in str(e.value)


def test_a_form_in_the_table_is_read_by_the_same_checks(english, monkeypatch):
    monkeypatch.setitem(spoken.table(), "nginx", "engine #")
    with pytest.raises(JobError, match="the spoken form 'engine #' of 'nginx' cannot be said"):
        phonemes.words(english, "Run nginx now.")


@pytest.mark.parametrize(
    "line, why",
    [
        ("Pay $2.5 million.", "without its currency"),
        ("It costs $5.50 two times.", "without its currency"),
        ("A €2B fund.", "an amount with a letter after it"),
    ],
)
def test_the_reason_fits_an_amount(english, line, why):
    with pytest.raises(JobError, match=why):
        phonemes.words(english, line)


def test_a_british_voice_gives_the_amounts_reason_too():
    with pytest.raises(JobError, match="an amount with a letter after it"):
        phonemes.words(phonemes.g2p(british=True), "It raised $1.5M in May.")


@pytest.mark.parametrize("script_form, key_form", [("NFD", "NFC"), ("NFC", "NFD")])
def test_an_accent_written_either_way_is_the_same_word(english, script_form, key_form):
    name, cafe = unicodedata.normalize(script_form, "Medellín"), unicodedata.normalize(script_form, "café")
    film, keys = spoken.film({unicodedata.normalize(key_form, "Medellín"): "Med a yin"})
    said = phonemes.script(english, [f"{name} has a {cafe}."], film, None, keys)[0]
    assert [w for w, _ in said] == [name, "has", "a", f"{cafe}."]  # as the script wrote them
    assert said[0][1].startswith("mˈɛd") and said[3][1] == "kæfˈA."


def test_the_advice_about_a_word_is_not_given_for_the_maps_own_errors(english):
    film, keys = spoken.film({"Go": "go", "go.": "goh", "—": "dash"})
    with pytest.raises(JobError) as e:
        phonemes.script(english, ["Go now."], film, None, keys)
    assert "another key" in str(e.value) and "punctuation" in str(e.value)
    assert phonemes.HINT not in str(e.value)


@pytest.fixture
def kokoro(monkeypatch, tmp_path):
    """speak with a stand-in for Kokoro that keeps what it is given and answers 0.1 s of sound."""
    pieces: list[str] = []

    class Model:
        vocab = type("All", (), {"__contains__": lambda *_: True})()

        def __call__(self, ps, _ref, _speed, return_output):
            pieces.append(ps)
            return types.SimpleNamespace(audio=np.full(2400, 0.5))

    monkeypatch.setattr(fv_audio.groups.importlib.util, "find_spec", lambda m: m)
    monkeypatch.setattr(fv_audio.models, "release_freed_memory", lambda: None)
    folder = tmp_path / "model"
    (folder / "voices").mkdir(parents=True)
    (folder / "voices" / "af_heart.safetensors").write_text("")
    (folder / "config.json").write_text("{}")
    monkeypatch.setattr(fv_audio.models, "installed", lambda _group: folder)
    core = types.SimpleNamespace(load=lambda _p: {"voice": range(511)})
    monkeypatch.setitem(sys.modules, "mlx", types.SimpleNamespace(core=core))
    monkeypatch.setitem(sys.modules, "mlx.core", core)
    monkeypatch.setitem(sys.modules, "mlx_audio", types.ModuleType("mlx_audio"))
    monkeypatch.setitem(sys.modules, "mlx_audio.tts", types.ModuleType("mlx_audio.tts"))
    monkeypatch.setitem(sys.modules, "mlx_audio.tts.utils", types.SimpleNamespace(load_model=lambda *_a, **_k: Model()))
    return pieces


def test_a_piece_with_no_word_is_silence_and_never_reaches_the_model(kokoro, tmp_path):
    job = fv_audio.speak.parse_job({"lines": ["...", "One.", "— ?"], "voice": "af_heart", "outDir": "out"}, tmp_path)
    out = fv_audio.speak.run(job)
    assert len(kokoro) == 1 and phonemes.sounds(kokoro[0])
    take = load(Path(out["take"]), rate=fv_audio.speak.RATE)
    quiet = int(fv_audio.speak.PAUSE * fv_audio.speak.RATE)
    assert len(take) == quiet + 2400 + quiet
    assert not take[:quiet].any() and not take[-quiet:].any() and take[quiet:-quiet].all()


@pytest.mark.parametrize("sign,unit", [("$", "dˈɑləɹz"), ("€", "jˈʊɹOz"), ("£", "pˈWndz")])
def test_an_amount_before_a_magnitude_says_its_currency_once(english, sign, unit):
    said = phonemes.words(english, f"{sign}2.5 million", spoken.film({f"{sign}2.5": "two point five"})[0])
    assert said == [(f"{sign}2.5", "tˈu pˈYnt fˈIv"), ("million", f"mˈɪljᵊn {unit}")]


@pytest.mark.parametrize("form", ["two point five dollars", "two bucks", "2 USD", "$2", "/tˈu dˈɑləɹz/"])
def test_a_form_that_would_say_the_currency_twice_is_refused_by_name(english, form):
    film = spoken.film({"$2.5": form})[0]
    with pytest.raises(JobError, match=r"'\$2\.5' cannot be said.*after 'million', so leave the currency out"):
        phonemes.words(english, "It cost $2.5 hundred million.", film)


def test_the_refusal_of_a_bare_amount_says_to_leave_the_currency_out(english):
    with pytest.raises(JobError, match="after 'million', so its spoken form leaves the currency out"):
        phonemes.words(english, "It cost $5 million.")


@pytest.mark.parametrize("form,said", [("mil", "mˈɪl dˈɑləɹz."), ("million dollars", "mˈɪljᵊn dˈɑləɹz.")])
def test_a_form_for_the_magnitude_keeps_the_currency_once(english, form, said):
    film = spoken.film({"$2.5": "two point five", "million": form})[0]
    assert phonemes.words(english, "$2.5 million.", film)[1][1] == said


@pytest.mark.parametrize(
    "line,word,alone",
    [
        ("$5 one-time fee", "$5", "one-time fee"),
        ("$5 2026 budget", "$5", "2026 budget"),
        ("$5 — million", "$5", "— million"),
        ("$ 5 now", "$", "5 now"),
    ],
)
def test_a_formed_amount_leaves_no_currency_on_another_word(english, line, word, alone):
    said = phonemes.words(english, line, spoken.film({word: "five dollars"})[0])
    assert [ps for _, ps in said[1:]] == [ps for _, ps in phonemes.words(english, alone)]


def test_the_british_voice_says_dollar_and_euro_amounts():
    english = phonemes.g2p(british=True)
    assert [ps for _, ps in phonemes.words(english, "$5 or €5")] == ["fˈIv dˈɒləz", "ɔː", "fˈIv jˈʊəɹQz"]


@pytest.mark.parametrize("line", ["$5, 10 of them", "($5) million", "$5 — million"])
def test_an_amount_that_says_its_currency_leaves_none_on_a_later_number(english, line):
    said = " ".join(ps for _, ps in phonemes.words(english, line))
    assert said.count("dˈɑləɹ") == 1
