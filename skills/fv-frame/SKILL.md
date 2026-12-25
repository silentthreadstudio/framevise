---
name: fv-frame
description: Composes each picture of a framevise film around one large idea, with few words that act as things, one accent colour and one highlight. Use when planning views, writing text on screen, or when a frame looks like a page or a dashboard. Not for camera moves, light or the film's palette as a whole.
license: Apache-2.0
metadata:
  version: 0.3.0
---

# One strong picture, few words

A page lets the reader choose. A film's picture is soon gone, so it must choose for the viewer. This
is about each picture; how many a story needs is in `fv-plot`.

## Rules

1. **Must: one idea on screen at a time, and it is big.** With two, the viewer starts both and finishes
   neither. It fills about half of the frame's width, or more.
2. **Good: text is an object in the scene.** It lands, is cut, becomes something. Captions stay quiet:
   they serve the voice.
3. **Must: text never crosses text, and no line, edge or moving thing crosses a word,** in any frame.
   Look at the first, the middle and the last frame of every text at full size.
4. **Try: words enter from behind an edge,** a slot or a fold, not by a fade. Large words in a paper film:
   0.55 s in, 0.30 s out. A word in an interface: 0.36 s.
5. **Must: one accent colour, and it means one thing.** Then the colour itself says "look, this again". A
   shape too: one ring for customers, money and zeros confused people.
6. **Must: one thing lit at a time in any interface.** Dim the rest: the viewer does not know the screen as
   you do.
7. **Must: one real screen with real content before animating it.** Real names are longer than stand-ins and
   break the layout late. Open [interfaces](references/interface.md) before you draw any screen.
8. **Must: nothing to be read under 40 px** at 1080 wide. On a phone it is a grey line. A higher floor in
   `film.json` wins.

**Size follows from what the picture has to do,** in films that worked: a typed command that is the picture,
176 px; one amount of money, 344 px; a closing name, 250 px over a line of 76 px; a title over a huge
picture, only 58 px.

**In layers.** Far, middle, near: a place and not a surface. Each nearer step a little larger, its shadow
wider; in cut paper 2.8 % and 16 px of blur. Far layers paler, nearer to the air's colour (`fv-light`).

**What did not happen** can be shown: first the thing that was ready for it. Hold on the sign that should
have changed and does not, in silence; then the ready thing is put away.

## What failed, and what cured it

| Fault | What the viewer feels | Cure |
|---|---|---|
| The accent colour as the whole background, with black bars | strange | quiet page, deep objects; the accent only for light and the live value |
| Charts shown whole, in a frame | could be better | a close view of each, data that rebuilds itself, one highlight |
| All dark; then one strong colour everywhere | stiff; then hard to read | one calm wall, a darker floor, the warm colour only as light |
| A name on a card with boxes | ugly, foreign to the film | no card: the name was sewn into the wall |

## Do this

1. For each view write: "The viewer looks at **(one thing)** to get **(one thought)**." If you need
   "and", make two views.
2. Cross out every word the picture already says. Give the others a place in the scene, and
   something that happens to them.
3. Draw the frame in grey, with the real content, at final size. Try the main thing twice as large
   as feels right.
4. Look at it 270 px wide. If you do not see your one thing first, change size before colour.

**Worked example,** one view of a longer film. A museum closes a wing: 212 paintings move, 9 stay.
- *A page:* a headline, two numbers in two cards, all of one size.
- *A picture:* `212` fills the width, hung like frames on a wall. They are carried off, digit by
  digit, and leave pale marks. On the empty wall, small and lit, hang `9`. Do not reuse the wall.
  Find what your own number is made of.

## How to see that it went wrong

- **At the frame where each text can first be read, is it still moving?** Measure from its landing:
  it should hardly move for as long as it takes to read.
- **Count the places that carry the accent colour in one frame.** Three is two too many.
- **Count what is bright, large or moving at once.** More than one, and they compete.
- **Look at one frame a second.** Is it a web page being scrolled?

**Tell the user:** "I checked size and place in frames. I cannot tell you where your eye went first.
Where did it go?"
