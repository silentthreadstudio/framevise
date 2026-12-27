---
name: fv-drawn
description: "Makes a video look drawn by a hand: ink, pencil, brush, paper, lines that grow or tremble. Use for hand-made looks, sketches that live, and handwriting."
metadata:
  version: 1.0.0
---

# Hand-drawn

## What it is

A drawing shows that somebody was there. What makes it believable are the decisions of a hand: a heavy start, a thin end, a line that is not quite closed, an empty place. A computer's line with a rough edge is not a drawing.

It is good for memories, jokes, thoughts, how something works, one person's view. It is weak for exact products and for much text.

## Decide three things

1. **The tool:** brush, nib, pencil, marker, chalk, cut paper. It decides the width, the end of the lines and how black black is.
2. **The ground:** which paper, which wall. The grain belongs to the ground. When the camera moves, it moves too.
3. **Who draws, and do we see it?** Lines that grow say "this is being told". A finished drawing that trembles says "this lives". A cut from drawing to drawing says "this is a book". Choose one.

## Making it move

- **12 drawings a second** for bodies and things, 8 a second for a trembling line. Camera and light 60 a second. `beat(t)` and `alive(t)` in `scripts/pen.js`.
- **The line trembles, the thing does not wander.** 1 to 2 pixels on a picture 1080 wide. More looks nervous, and small text must not tremble at all.
- **A line grows like ink runs:** it may only begin where ink has already arrived. Heavy lines first, then the thin ones. About 1,400 pixels a second, slower in bends. The first line alone and slow; when it is quick from the start, people see a glitch.
- **Use the drawing world for the joins.** The border of the picture can be climbed. A line can be pulled out and become the next drawing. A page can be torn. Ink can run out.
- **One colour with one meaning.** Black and one red have carried whole films.

## Looks that are believed

- **Ink:** width from the pressure, `thin + (heavy - thin) * down^1.7`: down strokes heavy, up strokes thin. `press: 1` in `ink()`. Darker where a line ends.
- **Colour on paper** is a clear film, not a shape on top: `paper * pow(colour, thickness)`. The paper is seen through it.
- **Handwriting** is made of strokes in the order of writing, not of a font with holes. Up to about fifteen words it is worth it, because they can be *written* in front of us (`scripts/letters.js`). For more take a font.
- **Colour and line do not meet exactly.** Move the fill 2 to 4 pixels, let it stop short somewhere.
- **Large areas** with a broad brush: a few wide strokes with torn ends. Night can be painted over the day, one stroke for each hour.
- **Hands:** draw the whole hand in ink, then the same again a little thinner in the colour of the paper. One clean outline in every pose. A mitten is enough.

## How it goes wrong

| What you see | Try |
|---|---|
| A clean picture under a paper filter | put the hand into the lines, not over the picture |
| Every line has the same width | two or three widths: outline, inside, detail |
| It trembles everywhere | only what lives |
| The grain swims over the picture | tie it to the page |
| Cream paper with brown ink | everybody has it. What does this subject lie on, in its own world? A sugar bag, a school board, a parcel, a wet wall |
| Lines are drawn one by one for ten seconds | groups; the important line alone |
| Sketch look, serious subject | does the subject have a hand in it? If not, another look |

## Open next

| When | Use |
|---|---|
| you draw lines, shapes, ovals, growing lines | `scripts/pen.js` |
| a few words are written by hand | `scripts/letters.js` |
| somebody acts | `fv-character` |
| a shape becomes another | `fv-svg` |
