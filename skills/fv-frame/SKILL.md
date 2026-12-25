---
name: fv-frame
description: Composes each picture of a framevise film around one large idea, with few words that act as things, one accent colour and one highlight. Use when planning views, writing text on screen, or when a frame looks like a page or a dashboard. Not for camera moves, light or the film's palette as a whole.
license: Apache-2.0
metadata:
  version: 0.2.0
---

# One strong picture, few words

A page lets the reader choose. A film's picture is soon gone, so it must choose for the viewer. This
is about each picture; how many a story needs is in `fv-plot`.

**Marks.** These rules come from one person's films. CONFIRMED: he said it. PROPOSED: films he
approved do it, and the rule is our reading of why. TO TEST: no approved film proves it. *Craft*:
use it for anyone. *Taste*: offer it, and let the user choose. Advice with no mark is ours and
untested. A number is one case that worked, in a picture 1080 px wide: take the reason, and work out
your own number.

## Rules

1. **One idea on screen at a time, and it is big.** PROPOSED, craft. With two, the viewer starts
   both and finishes neither.
2. **Text is an object in the scene.** PROPOSED, craft for a title. It lands, is cut, becomes
   something, so it is no label. Keep captions quiet: they serve the voice.
3. **Words enter from behind an edge.** PROPOSED, taste. They come out of a slot; a fade comes from
   nowhere. Worked, for large words in a paper film: 0.55 s in, 0.30 s out. For an interface,
   quicker: 0.36 s for a word.
4. **One accent colour, and it means one thing.** CONFIRMED in spirit, craft. Then the colour itself
   says "look, this again". A shape too: one ring for customers, money and zeros confused people
   (PROPOSED).
5. **Highlight one thing at a time in any interface.** PROPOSED, craft. Dim the rest. The viewer
   does not know the screen as you do.
6. **Design one real screen with real content before animating it.** PROPOSED, craft. Real names are
   longer than stand-ins, and break the layout late. A drawn device has to be believed: real menus
   and states, a keyboard that types, a clock and dates that agree:
   [interfaces](references/interface.md). Open it before you draw any screen.
7. **Nothing readable under 40 px** at 1080 wide. PROPOSED, craft. On a phone it is a grey line. If
   `film.json` has a higher floor, keep that.

**Size follows from what the picture has to do**
- The words are the picture: a typed command at 176 px; one amount of money at 344 px, stretched to
  1.5 times its height.
- The words close the film: a name at 250 px over a line at 76 px.
- The picture is huge: a title at only 58 px.

## Building a picture

PROPOSED, craft: films he approved are built so. The rules are our reading.
- **In layers.** Far, middle, near, so that there is a place and not a surface. Each step nearer is
  a little larger, and its shadow wider. Worked, in cut paper: 2.8 % larger and 16 px more blur a
  step.
- **Letters.** A normal font where words are read. Draw letters from strokes only where they must
  move or turn into something.

- **What did not happen.** TO TEST: first show the thing that was ready for it. Hold on the sign
  that should have changed and does not, in silence; then the ready thing is put away.

TO TEST: far layers paler, nearer to the sky's colour; three are enough to start with. One picture
built from sky to texture, with code: [roofs at night](../fv-light/references/night.md).

## What failed, and what cured it

| Fault | What the viewer feels | Cure |
|---|---|---|
| The accent colour as the whole background, with black bars | strange | quiet page, deep objects; the accent only for light and the live value |
| Charts shown whole, in a frame | could be much better | a close view of each, data that rebuilds itself, one highlight |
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
