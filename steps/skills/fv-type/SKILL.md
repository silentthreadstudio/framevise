---
name: fv-type
description: "Chooses letters and makes words readable and alive: fonts, titles, captions, reading time, moving words. Use whenever words appear in a video."
metadata:
  version: 1.0.0
---

# Type

## What it is

People see a word before they read it. The letters already say who speaks: loud, careful, cheap, old. Then they read, and that needs time and peace.

## Choosing a font

1. Say in three words who speaks. *Greasy, proud, fast.*
2. Set **the real words** in three fonts that differ in kind, at the real size, on the real ground. Names of fonts help nobody; let the user choose from the picture.
3. One loud family for the big words, at most one quiet one for the rest. Often one is enough.
4. Look at the letters that this text has: accents, numbers, the one letter that will act.
5. **Licence:** may it be used in a video and sent with the project? Open Font License is safe; keep the licence file beside it. Fonts of the computer may not be passed on.

Refuse the first one that comes to mind: everybody's video has it.

## Size and time

- **On a phone:** picture 1080 wide, important words at least 64 px high, small ones not under 36. Look at the frame at the size of a phone in your hand.
- **To read:** half a second to find the words, then 0.3 s for each word. Nothing important moves meanwhile. Count from the moment when all of it stands.
- **Six words at once,** better four. More is a page.
- **Place:** on tall videos the top and the lowest fifth lie under buttons of the app.
- Over a photo or a film: on its calm, dark part, or on a soft shade from below. Check the lightest place that passes behind the words.
- Never over the thing that matters, and check every text against every line that moves.

## Words that move

- **Meaning first:** "falls" falls, "heavy" lands. One word in a sentence acts, the others stand.
- **Words that fly keep their order and their distance.** Look at the fastest picture: if letters pile up or leave the frame, move the line as one piece, or let it be read first and fly afterwards.
- **By word** for speech, **by line** for calm, **by letter** only for one big word or a name.
- In is quick (0.2 to 0.4 s, from a small distance), then still. Out quicker than in, or a cut.
- **Never scale a line through many sizes slowly;** the edges tremble. Move it, or cut to the size.
- Numbers: figures of one width, or they jump while counting.
- Typing is uneven: fast in known words, a rest before the important one, one mistake at most.

## Captions

For speech, when the user wants them. Two to five words, broken where one breathes, on screen from the first sound to a little after the last. They never tell the joke before the voice does. If the picture already has big words, no captions there.

## How it goes wrong

| What you see | Try |
|---|---|
| Fine on the desk, tiny on the phone | fewer words, twice the size |
| Everything flies in | one word acts |
| Two texts at once | one after another |
| It looks like a template | letters from the subject's world: shop signs, tickets, tools |
| Words appear before the font is loaded | wait for `document.fonts.load('800 80px Name', 'the words')` |
| Gaps between letters look wrong when split | measure each letter where it stands in the whole word, then move it |

## Open next

A letter that becomes a thing: `fv-svg`. Songs, voices and fonts side by side: `fv-audition`.
