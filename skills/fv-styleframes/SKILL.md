---
name: fv-styleframes
description: Shows the user one moment of a framevise film in two or three looks that differ in more than colour, each painted and rendered at full size, then writes the picked look down for the whole film. Six painted looks to copy, a way to give a look its own typeface, and what makes a frame look cheap. Use on the styleframes step, on the look step, or when the user sends notes on the look. Not for movement, story or painting every scene.
license: Apache-2.0
metadata:
  version: 0.3.0
---

# One moment, two or three looks

The user cannot choose a look from words, and you must never choose it for them. Show finished pictures
of the same second. The animatic is approved: its pages, `move.js`, times and words stay. You write only
paint, in `look/`. If the approved film must change for a good look, say what and why, and stop.

## 1. Invent looks that differ

Take the moment with the story's main thing, large, and its hardest thing to draw: the same `beat` and `t`
for every look. Then ask the story three questions. Each answer is one look.

- **What would this have been recorded on, in its time and place?** A plate in a book, a ticket, a wall.
- **What does the story do to its thing?** It hides it, wears it out, counts it, puts it together.
- **What would you feel if you touched it?** Cold plaster, soft paper, wet stone.

Write one line for each: "It is made of **(stuff)**, because **(something true in this story)**." The
user reads that line. Three for a fish that was seen once, by lamplight, in 1932:

- *Engraving:* "All that is left of it is a drawing in a book, so the film looks like that plate."
- *Night:* "Nobody saw more than the lamp reached, so you do not either."
- *Plaster:* "There was never a specimen, so it is a pale cast, and only what was alive has a colour."

"A dark one, a light one and a warm one" is one look three times. Two looks must differ in at least three
of these five: **material, line or mass, light, how full, typeface.** Drop the one you would make for
any film: cream paper with a serif, near-black with one neon, soft cards with soft shadows.

## 2. Make them

`looks/<look>/` is a whole copy of the scene's folder. Only its `look/` may differ: anything else is
refused, by name. [Looks to copy](references/looks.md) holds six painted ones, with what each costs.

```sh
mkdir -p looks/night
rsync -a --delete --exclude=/look/ beats/<scene>/ looks/night/
mkdir -p looks/night/look && cp <this skill>/looks/night/* looks/night/look/
node <this skill>/scripts/font.mjs "Newsreader" 500 looks/night/look
```

- **A recipe is a way to paint, not your picture.** In its `look.js` everything above `play(` is the
  material: keep it. Below, the example's parts are painted from back to front: write that part new, with
  the class names in your `move.js`. **A part that you do not paint is not seen:** go through all names, also
  those that are out of the frame at `t`. It needs the page of `fv-connect` or `fv-shapes`, `<svg id="s">`.
- **Paint may grow a thing a little,** by up to a third (petals, a rough edge, a glow), and add what belongs to
  the stuff: a torn edge, a hoop, a grain. No new actor, nothing that crosses a word. Tell the user.
- **Bend it to the story,** or make your own stuff: the best looks are rarely one of the six.
- **After any later change in the scene's folder, even one sound in `beat.json`, bring the copies up to
  date.** This keeps their paint: `for l in looks/*/; do rsync -a --delete --exclude=/look/ beats/<scene>/ "$l"; done`

`styleframes/plan.json`, two or three rows, `id` the same as `look`:

```json
{ "moments": [{ "id": "night", "look": "night", "beat": "deep", "t": 3.8, "why": "the lamp finds it" }] }
```

`{{profile.cli.name}} render styleframes --json`: `pending`, run it again; `failed`, mend the paint, never the
floor; exit 3, read the `hint`. "Could not tell whether this is text" is no miss where you painted no words.

**One second hides the others.** Before you offer, give all rows another `t` and render again: the longest
line of words, and the hour or place that differs most. Mend, then put the `t` back and render last.

## 3. Letters

- **One typeface with a character, two at most.** Its age and stuff belong to the look. Never the default.
- **A look brings its own file.** `font.mjs` fetches a family of Google Fonts, all free to use, with its
  licence, into `look/fonts/`, and says the line for `look.css`. A family
  that is only named there is not found. A font of the user goes there too, with an `@font-face`.
- **Nothing to be read is under 40 px at 1080 wide,** or under the format's `floors`: the render measures the
  capitals. Begin with the size of the animatic. Old faces, thin ones and old figures need more; a wide one
  gets too long for its box: take a narrower one, not smaller letters.
- **Text lies on calm ground.** No text on text, no line, edge or texture through a word.
- **Write `#s .words` in `look.css`,** as the recipes do: the page may name a typeface too, and wins otherwise.

## 4. Colour

Give each colour a job: ground, thing, shade, light, accent. Two with one job: drop one. **The accent
means one thing** and is on that thing only. Words against their ground: at least 4.5 to 1. Squint, or
turn the frame grey: the main thing must still come first.

## 5. Cheap, or made

| Cheap | Made |
|---|---|
| a small thing in a large empty frame | it fills half of the width, or goes off the edge |
| the default typeface, white, centred | letters of the same age and stuff as the picture |
| everything in the same middle grey | three steps: one dark, one middle, one light, unequal in area |
| a glow on everything | one or two lights, each a thing that shines |
| shadows that point in different directions | one light: say where it stands, and check each shadow |
| an outline round everything | shapes told apart by light and dark; a line only where it says more |
| perfect circles in "paper" | the stuff's own faults: a cut, a grain, a slip of the press |

**Open each picture itself, at full size, then 270 px wide.** What is seen first? Cover the words: is it
still this story? Does each thing look like its stuff? Then all looks side by side, small and grey: can you
still tell them apart? Mend the weakest first, by the picture, not its spacing. **Three tries for each look
at least:** the first is ordinary. One that stays ordinary is not offered: two good ones beat three.

## 6. Under 20 minutes

**The final render of 30 to 45 s stays under 20 minutes.** A style frame cannot say it: one picture is mostly
the start of the renderer, so tell no time beside the looks. Find the effects of each look in the table of
[looks](references/looks.md): wide soft light costs, not the number of things. 40 s at 30 frames a second are
1200 frames: 1 s for each, half of that in two formats. Is it near that, or not in the table? Time it before
you offer it, as `fv-directing` says ("How long the whole film takes to draw"). The motion test says the true
time later, as a range: its top holds only if every scene is as heavy.

## 7. Offer, then write it down

Submit offers each look once: `{{profile.cli.name}} submit styleframes --option night="<its line>"
--option plaster="<its line>" --json`. If this step was given to you, return the lines, the picture
paths instead. Asked which you would take, say it with one reason, after the pictures.

**Step `look`, after the choice** (`decisions/styleframes.json`). It renders nothing.

1. Copy `looks/<pick>/look/` over the scene's `look/`.
2. `stylesheet.md`, first line `The pick: <look>`. Then: the stuff and the reason; where the light stands;
   each colour with its job, and where the accent may not be; typeface, sizes; for each main thing of the
   film, the hardest first, what it is built from and what it must never look like.
3. `film.json`, only `world.tokens` (colours and type, names and strings) and `formats.<id>.floors`
   (`textPx`, `labelCapPx`, `codePx` when code is shown).

Light, shadow and drawn people: `fv-light`. One idea in the frame; screens, and small text in them that
nobody has to read: `fv-frame`.
