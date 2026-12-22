"""Currency amounts: the voice reads none itself. Each is refused without a spoken form and, with one, said
as that form and nothing added. The tests that take `voice` run the real misaki, in both voices, so they
need the speaking group; no model."""

import re

import pytest

from fv_audio import phonemes, spoken
from fv_audio.mix import JobError

# A script line, with each amount that needs a form as {what the line writes|what is said}.
AMOUNTS = """
{$5|five dollars}
{$-5|minus five dollars}
{-$5|minus five dollars}
{−$5|minus five dollars}
{+$5|plus five dollars}
{~$5|about five dollars}
({$5|five dollars})
[{$5|five dollars}]
"{$5|five dollars}".
'{$5|five dollars}'
(about {$5|five dollars})
"{$5|five dollars},"
It costs {$5|five dollars}.
It costs {$5|five dollars}!
It costs {$5|five dollars}, maybe {$6|six dollars}.
{$5|five dollars}…
{$5|five dollars}?!
{$5|five dollars}, please!
{$5's|five dollars'} worth
{5$|five dollars}
{5 $|five dollars}
{$ 5|five dollars}
{$|dollars}
It costs {$|dollar} much
{$$5|five dollars}
{$5$|five dollars}
{US$5|five US dollars}
{C$5|five Canadian dollars}
{A$ 5|five Australian dollars}
{$1,000|one thousand dollars}
{$10,00|ten dollars}
{$0|zero dollars}
{$1|one dollar}
{$00|zero dollars}
{$007|seven dollars}
{$0.50|fifty cents}
{$.50|fifty cents} each
{$0.99|ninety nine cents} a month
{$0.01|one cent}
{$0.00|nothing}
{$-0.50|minus fifty cents}
{$0.50|fifty cents} per 100 calls
{$0.99|ninety nine cents}, 2 left
{$0.5|half a dollar}
{€0.30|thirty cents}
{£0.01|one penny}
{£0.99|ninety nine pence}
{£1.50|one pound fifty}
{€1.50|one euro fifty}
{$1.00|one dollar}
{$1.05|one dollar and five cents}
{$5.5|five dollars fifty}
{$5.999|five dollars and ninety nine cents}
{$5,000.50|five thousand dollars and fifty cents}
{$999,999,999.99|almost a billion dollars}
{$1999|nineteen ninety nine dollars}
{$1000000000000000|a quadrillion dollars}
{$0.50 million|half a million dollars}
{$1,000,000 million|a trillion dollars}
{¥5|five yen}
{¥500|five hundred yen}
{₹5|five rupees}
{5¢|five cents}
{50¢|fifty cents}
{€1|one euro} {£5|five pounds}
{$5|five dollars} and {$10|ten dollars} a month
({$5|five dollars}) [{$5|five dollars}] "{$5|five dollars}".
{$5 USD|five US dollars}
{USD 5|five US dollars}
{$5 US|five US} dollars
{$5 dollars|five dollars}
{$5 bucks|five bucks}
{$5|five dollars} a month
{$5 a month|five dollars a month}
{$5/month|five dollars a month}
{$5 / month|five dollars a month}
{$5 /month|five dollars a month}
{$5 per month|five dollars per month}
{$5+|over five dollars}
{$5+ million|over five million dollars}
{$5%|five percent}
{$5 % off|five dollars off}
{$5x|five times the money}
{$5 x 10|five dollars, ten times}
{$5 × 10|five dollars times ten}
{$5 + 10|five dollars plus ten}
{$5 = 10 euros|five dollars is ten euros}
{$5 & 10|five dollars and ten dollars}
{$5...10|five to ten dollars}
{$5,10|five dollars ten}
{$5:10|five to ten}
{$5-6|five to six dollars}.
{$1-2|one to two dollars}
{$5-10|five to ten dollars}
{€5-10|five to ten euros}
{$5-$10|five to ten dollars}
{$5–10|five to ten dollars}
{$5 - 10|five to ten dollars}
{$5 – 10|five to ten dollars}
{$5 to 10|five to ten dollars}
{$5 to 10 dollars|five to ten dollars}
{$5 to 10 each|five to ten dollars each}
{$5 - 10 a month|five to ten dollars a month}
{$5-10 million|five to ten million dollars}
{$5–10 million|five to ten million dollars}
{$5—10 million|five to ten million dollars}
{$5 - 10 million|five to ten million dollars}
{$5 – 10 million|five to ten million dollars}
{$5-$10 million|five to ten million dollars}
{£5-6 million|five to six million pounds}
{£5-10 billion|five to ten billion pounds}
{$5 to $10 million|five to ten million dollars}
{$5 to 10 million|five to ten million dollars}
{$5 to 10 million dollars|five to ten million dollars}
{$5 or 10 million|five or ten million dollars}
{$5 and 10 million|five and ten million dollars}
{$1 to 2 billion|one to two billion dollars}
{£5 to 6 million|five to six million pounds}
between {$5 and 10 million|five and ten million dollars}
from {$5 up to 10 million|five up to ten million dollars}
{$5 or so million|five million or so dollars}
{$5 odd million|five odd million dollars}
{$5 point two million|five point two million dollars}
{$5 US million|five million US dollars}
{$5 USD million|five million US dollars}
{$5 and a half million|five and a half million dollars}
{$2 and a half billion|two and a half billion dollars}
{$5 to 10m|five to ten million dollars}
{$5 to 10M|five to ten million dollars}
{$5 to 10k|five to ten thousand dollars}
{$5 to 10K|five to ten thousand dollars}
{$5 to 10bn|five to ten billion dollars}
{£5 to 10bn|five to ten billion pounds}
{$2 to 3tn|two to three trillion dollars}
{$5 to 10mm|five to ten million dollars}
{$5 to 10million|five to ten million dollars}
{$5 to 10-million|five to ten million dollars}
{$1 to 2-billion|one to two billion dollars}
{$5 or 10m|five or ten million dollars}
{$5 - 10m|five to ten million dollars}
{$5 – 10k|five to ten thousand dollars}
between {$5 and 10m|five and ten million dollars}
{$5 to 10m-plus|over five to ten million dollars}
{$5-10bn|five to ten billion dollars}
{$100-200k|one to two hundred thousand dollars}
{$5M-$10M|five to ten million dollars}
{$1.5k|fifteen hundred dollars}
{$1.5 k|fifteen hundred dollars}
{$5k|five thousand dollars}
{$1.5M|one point five million dollars}
{€3bn|three billion euros}
{€3 bn|three billion euros}
{$3 bn|three billion dollars}
{$2.5 million|two point five million dollars}
({$2.5 million|two point five million dollars}).
{$2.50 million|two and a half million dollars}
{$2.5 million|two point five million dollars}, or {$3|three dollars}.
{$2.5 million|two point five million dollars} and {€3 billion|three billion euros}
{$100 million dollars|a hundred million dollars}
a {$5 million|five million dollar} deal
a {$5-million|five million dollar} deal
a {$5 million-dollar|five million dollar} deal
a {$2.5 million-dollar|two and a half million dollar} deal
{$1 million|one million dollars}
{$2.5 grand|two and a half grand}
{$5 hundred thousand|five hundred thousand dollars}
{$ million|a million dollars}
{$ 2.5 million|two point five million dollars}
{$5 , million|five million dollars}
{$5. Million|five dollars. Million} dollar idea.
{$5 (million)|five million dollars}
{$5 "million"|five million dollars}
{$5 [million]|five million dollars}
{$5 `million`|five million dollars}
({$5) million|five million dollars}
{$5 ... million|five million dollars}
{$5 — million|five million dollars}
{$5 - million|five million dollars}
{$5 -- million|five million dollars}
{$5 _million_|five million dollars}
{$5 **million**|five million dollars}
{$5 *bn*|five billion dollars}
{$5 ~million|about five million dollars}
{$5 +million|over five million dollars}
{$5 Million|five million dollars}
{$5 MILLION|five million dollars}
{$5 millions|five millions of dollars}
{$5 million's|five million dollars'} worth
{$5, million|five million dollars}
{$5: million|five million dollars}
{$5; million|five million dollars}
{$5 mn|five million dollars}
{$5 MN|five million dollars}
{$5 m|five million dollars}
{$5 M.|five million dollars}
{$5 MM|five million dollars}
{$5 mm|five million dollars}
{$5 mill|five million dollars}
{$5 mil|five million dollars}
{$5 mio|five million dollars}
{$5 k|five thousand dollars}
{$5 T|five trillion dollars}
{$5 t|five trillion dollars}
{$5 tn|five trillion dollars}
{$5 tril|five trillion dollars}
{$5 Bn|five billion dollars}
{$5 G|five thousand dollars}
{$5 quadrillion|five quadrillion dollars}
{$5 lakh|five hundred thousand dollars}
{$5 crore|fifty million dollars}
{$5 dozen|five dozen dollars}
{$5 mln|five million dollars}
{$5 bln|five billion dollars}
{$5 tln|five trillion dollars}
{$5 thou|five thousand dollars}
{$5 lac|five hundred thousand dollars}
{$5 bio|five billion dollars}
{$5 MMs|five millions of dollars}
{$5 mns|five millions of dollars}
{$5 bns|five billions of dollars}
{$5 half-million|five half million dollar notes}
{$5 half-a-million|five or half a million dollars}
{$2 multimillion-dollar|two multimillion dollar}
{$5 hundred-strong|five hundred strong dollars}
{$5 m/year|five million dollars a year}
{$5 M/year|five million dollars a year}
{$5 k/month|five thousand dollars a month}
{$5 K/yr|five thousand dollars a year}
{$5 mm/year|five million dollars a year}
{$5 bn/year|five billion dollars a year}
{$5 m-plus|over five million dollars}
{$5 m’s|five million dollars'}
{$5 k-a-year|five thousand dollars a year}
{$5 G/month|five thousand dollars a month}
{$2.5 m/year|two point five million dollars a year}
{$2.5 M/year|two point five million dollars a year}
{$2.5 k/month|two and a half thousand dollars a month}
{$2.5 m-plus|over two point five million dollars}
{$2.5 mln|two point five million dollars}
{$2.5 MM|two point five million dollars}
{$2.5 quadrillion|two point five quadrillion dollars}
{$2.5 thousand million|two point five thousand million dollars}
{$5 thousand million|five thousand million dollars}
{£2.5 thousand million|two point five thousand million pounds}
{$2.5 million billion|two point five million billion dollars}
{$2.5 million million|two point five million million dollars}
{$2.5 thousand-million|two point five thousand million dollars}
{$2.5 million plus|over two point five million dollars}
{$2.5 million or so|two point five million dollars or so}
{$2.5 million and a half|two point five million dollars and a half}
{$2.5 million|two point five million dollars} in a billion-dollar market
{$2.5 to 10m|two point five to ten million dollars}
{$2.5 to 3 million|two point five to three million dollars}
{$2.5 - 3 million|two point five to three million dollars}
{$2.5 or 3 million|two point five or three million dollars}
{$2.5 and a half million|two point five and a half million dollars}
{$2.5 USD million|two point five million US dollars}
{$2.5 — million.|two point five million dollars.}
{$2.5 million-plus|over two point five million dollars}
{$2.5 million+|over two point five million dollars}
{$2.5 million/year|two point five million dollars a year}
{$2.5 million/yr.|two point five million dollars a year}
{$2.5 billion/month|two point five billion dollars a month}
{$2.5 million's|two point five million dollars'} worth
{$2.5 million’s|two point five million dollars'} worth
{$2.5 million*|two point five million dollars}
{$2.5 million_|two point five million dollars}
{$2.5 _million_|two point five million dollars}
{$2.5 million/\u200byear|two point five million dollars a year}
{$5 million/year|five million dollars a year}
{$5 100 times|five dollars, a hundred times}
{$100 1 day|a hundred dollars for one day}
{$5 one|five dollar one}
{$5 two-year plan|five dollar two-year plan}
{$5 half|five and a half dollars}
{$5 percent|five percent}
{$5, 10 of them|five dollars, ten of them}
{$5, maybe 10.|five dollars, maybe ten.}
{$5 2nd time|five dollars the second time}
{$5 for 10 people|five dollars for ten people}
{$5 in 2026|five dollars in twenty twenty six}
{$5 off 20 items|five dollars off twenty items}
{$5 1990s|five dollars in the nineteen nineties}
{$5 24/7|five dollars all day}
{$5 first|five dollars first}
{$5 a.m. run|five dollar morning run}
{$5 K-pop|five dollar K pop} fans
{$5 m-commerce|five dollar mobile commerce}
{$5-a-day|five dollars a day}
{$20-year-old|twenty year old dollar}
{$2.5 million|two point five million dollars} in 2026
{$2.5 million|two point five million dollars} over 3 years
{$2.5 million|two point five million dollars} for 100 people
{$2.5 million|two point five million dollars} and 2 offices
{$2.5 million|two point five million dollars}, 10 times
{$2.5 million|two point five million dollars}. 10 followed.
{$2.5 million|two point five million dollars} since May 5
{$2.5 million|two point five million dollars} (2026)
{$2.5 million|two point five million dollars} — 10 more
{$2.5 million|two point five million dollars} 2 times
{$2.5 million|two point five million dollars}, or {$2.5|two point five dollars}.
{$2.5 million|two point five million dollars} and {$2.5 billion|two point five billion dollars}.
{£2.5|two pounds fifty} and {$2.5 million|two point five million dollars}
{$2.5|two point five dollars}, {$3 million|three million dollars}
Set {$PATH|path} a few times.
echo {$HOME 5|home five}
"""


def _case(row: str) -> tuple[str, dict[str, str], str]:
    """A row as the script line, its spoken forms and the line as it should be heard."""
    row = row.replace("\\u200b", "\u200b")
    forms = dict(re.findall(r"\{([^|{}]*)\|([^{}]*)\}", row))
    return (
        re.sub(r"\{([^|{}]*)\|[^{}]*\}", r"\1", row),
        forms,
        re.sub(r"\{[^|{}]*\|([^{}]*)\}", r"\1", row),
    )


CASES = [_case(row) for row in AMOUNTS.strip().split("\n")]


@pytest.fixture(scope="module", params=[False, True], ids=["american", "british"])
def voice(request):
    pytest.importorskip("misaki", reason="needs the speaking install group")
    return phonemes.g2p(british=request.param)


def _said(voice, line, forms):
    return phonemes.words(voice, line, spoken.film(forms)[0])


def _sounds(said):
    return "".join(c for _, ps in said for c in ps if c.isalpha() and c not in phonemes.STRESS)


@pytest.mark.parametrize("line, forms, heard", CASES)
def test_an_amount_with_no_form_is_refused_with_its_line(voice, line, forms, heard):
    with pytest.raises(JobError, match="has no spoken form") as e:
        _said(voice, line, {})
    assert f"in the line {line!r}" in str(e.value) and spoken.AMOUNT_HINT in str(e.value)


@pytest.mark.parametrize("line, forms, heard", CASES)
def test_an_amount_with_a_form_is_said_as_the_form_and_nothing_added(voice, line, forms, heard):
    said = _said(voice, line, forms)
    assert " ".join(text for text, _ in said) == " ".join(line.split())
    assert _sounds(said) == _sounds(_said(voice, heard, {}))


@pytest.mark.parametrize(
    "written",
    [
        *("$ £ € ¥ ₹ ¢ ₩ ₽ ₺ ₿ ＄ ￥ ￡ ￠ ﹩ ₨ ﷼ ƒ₣ $5 5$ US$5 R$5 HK$5".split()),
        *("USD usd Usd EUR GBP JPY CNY RMB INR CHF AUD BTC USDC kr Kr Rs rs zł".split()),
        *("USD5 5USD 5usd USD/month USD-pegged (USD) **EUR** <b>GBP</b> ＵＳＤ U\u200bSD 10kr Rs500 RS-232".split()),
        *("&euro;5EUR \\$5 `$5` <$5> $\u200b5".split()),
    ],
)
def test_what_counts_as_currency(written):
    assert spoken.money(written)


@pytest.mark.parametrize(
    "written",
    "5 10m 50p 99c 1080p dollars euros cents bucks TRY try PHP RUB CAD cad SAR sar ALL top cup Rust krispy 100% #5 &amp;".split(),
)
def test_what_does_not_count_as_currency(written):
    assert not spoken.money(written)


@pytest.mark.parametrize(
    "line, forms, amount",
    [
        ("It costs $ 5 today.", {"$": "dollars"}, "$ 5"),
        ("It costs 5 € today.", {"€": "euros"}, "5 €"),
        ("It costs USD 5 today.", {"USD": "US dollars"}, "USD 5"),
        ("We raised 5 USD.", {"USD": "US dollars"}, "5 USD."),
        ("It is $5. Million dollar idea.", {"$5 million": "five million dollars"}, "$5."),
        ("It costs $5\nmillion", {"$5 million": "five million dollars"}, "$5"),
        ("We price in USD.", {}, "USD."),
    ],
)
def test_a_form_that_does_not_take_in_the_amount_is_no_form_for_it(voice, line, forms, amount):
    lines = line.split("\n")
    with pytest.raises(JobError) as e:
        phonemes.script(voice, lines, spoken.film(forms)[0])
    assert f"the amount {amount!r} in the line {lines[0]!r}" in str(e.value)


@pytest.mark.parametrize(
    "form",
    ["$5", "five $", "5 USD", "10m dollars", "10 m dollars", "5 bn", "5-bn", "$5 million", "/fˈIv/"],
)
def test_an_amounts_form_is_words_as_they_are_said(voice, form):
    with pytest.raises(JobError, match="an amount's form is the words") as e:
        _said(voice, "Pay $5 now.", {"$5": form})
    assert f"the spoken form {form!r} of '$5' cannot be said" in str(e.value)


@pytest.mark.parametrize("form", ["5 dollars", "1,000 dollars", "2.5 million dollars", "five to 10 million dollars"])
def test_a_form_may_hold_digits_that_are_said_as_they_are(voice, form):
    assert _sounds(_said(voice, "$5", {"$5": form})) == _sounds(_said(voice, form, {}))


@pytest.mark.parametrize(
    "form, holds",
    [("$5", r"the currency sign '\$'"), ("5 USD", "the currency code 'USD'"), ("/fˈIv$/", r"the currency sign '\$'")],
)
def test_no_other_words_form_holds_an_amount(voice, form, holds):
    with pytest.raises(JobError, match=f"cannot be said: it holds {holds}"):
        _said(voice, "Pay cash now.", {"cash": form})


@pytest.mark.parametrize("line", ["CAD software is old.", "Run sar on it."])
def test_a_word_that_is_also_a_rare_code_is_read(voice, line):
    assert [word for word, _ in _said(voice, line, {})] == line.split()


@pytest.mark.parametrize(
    "line, key, form",
    [
        ("Use RS-232 here.", "RS-232", "RS two three two"),
        ("Edit main.rs now.", "main.rs", "main dot RS"),
        ("We price in USD.", "USD", "USD"),
        ("Set $PATH first.", "$PATH", "/pˈæθ/"),
        ("Add actix-rs now.", "actix-rs", "/ˈæktɪks ˌɑɹˈɛs/"),
    ],
)
def test_a_code_word_takes_letters_or_phonemes(voice, line, key, form):
    said = _said(voice, line, {key: form})
    assert key in [word.rstrip(".") for word, _ in said]


@pytest.mark.parametrize("line, key", [("Pay $5 now.", "$5"), ("Pay USD 5 now.", "USD 5")])
def test_an_amount_with_a_digit_takes_no_phonemes(voice, line, key):
    with pytest.raises(JobError, match="holds /phonemes/"):
        _said(voice, line, {key: "/fˈIv/"})


@pytest.mark.parametrize(
    "line, clause",
    [
        ("It raised $5 million.", 'the key takes them in: "$5 million"'),
        ("From $5 to 10m.", 'the key takes them in: "$5 to 10m"'),
        ("Set $PATH first.", 'a code word such as `$PATH` needs one too: {"$PATH": "path"}'),
        ("Edit main.rs now.", "a code word such as `$PATH` needs one too"),
    ],
)
def test_the_refusal_says_what_the_key_may_need(voice, line, clause):
    with pytest.raises(JobError) as e:
        _said(voice, line, {})
    assert clause in str(e.value)


def test_the_list_of_amounts_shows_what_each_line_says():
    film = spoken.film({"$5 million": "five million dollars", "nginx": "engine X", "$PATH": "/pˈæθ/"})[0]
    lines = ["(Nginx raised $5 million).", "No money, nginx.", "Set $PATH."]
    assert spoken.said_lines(lines, film) == [
        {"line": lines[0], "said": "(engine X raised five million dollars)."},
        {"line": lines[2], "said": "Set /pˈæθ/."},
    ]


def test_every_amount_is_named_once_in_one_error(voice):
    with pytest.raises(JobError) as e:
        phonemes.script(voice, ["Pay $5 and €6.", "Pay $5 and €6."])
    message = str(e.value)
    assert message.count("the amount '$5'") == message.count("the amount '€6.'") == 1
    assert message.count(spoken.AMOUNT_HINT) == 1 and phonemes.HINT not in message


def test_the_longest_key_wins_and_keeps_the_stretchs_punctuation(voice):
    said = _said(voice, "(Pay $5 million).", {"$5": "five", "$5 million": "five million dollars"})
    assert [text for text, _ in said] == ["(Pay", "$5 million)."]
    assert said[1][1].endswith(").")


def test_a_key_of_several_words_works_for_any_words(voice):
    said = _said(voice, "Visit New York today.", {"new york": "the city"})
    assert [text for text, _ in said] == ["Visit", "New York", "today."]
    assert _sounds(said) == _sounds(_said(voice, "Visit the city today.", {}))
