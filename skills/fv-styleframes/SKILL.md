---
name: fv-styleframes
description: Shows the user one moment of a framevise film in two or three looks that differ in more than colour, each painted and rendered at full size, then writes the picked look down for the whole film. Six painted looks to copy, a way to give a look its own typeface, and what makes a frame look cheap. Use on the styleframes step, on the look step, or when the user sends notes on the look. Not for movement, story or painting every scene.
license: Apache-2.0
metadata:
  version: 0.3.0
---

# One moment, two or three looks

The user cannot choose a look from words, and you must never choose it for them: show finished pictures of the
same second. The animatic is approved: its pages, `move.js`, times and words stay. You write only paint, in
`look/`. If the film must change for a good look, say what and why, and stop.

## 1. Invent looks that differ

Take the moment with the story's main thing, large, and its hardest thing to draw: one `beat` and `t` for all
looks. Then ask the story three questions. Each answer is one look.

- **What would this have been recorded on, in its time and place?** A plate in a book, a ticket, a wall.
- **What does the story do to its thing?** It hides it, wears it out, counts it, puts it together.
- **What would you feel if you touched it?** Cold plaster, soft paper, wet stone.

Write the line that the user will read: "It is made of **(stuff)**, because **(something true in this
story)**." Three for a fish that was seen once, by lamplight, in 1932:

- *Engraving:* "All that is left of it is a drawing in a book, so the film looks like that plate."
- *Night:* "Nobody saw more than the lamp reached, so you do not either."
- *Plaster:* "There was never a specimen, so it is a pale cast, and only what was alive has a colour."

"A dark one, a light one and a warm one" is one look three times. Two looks must differ in at least three
of these five: **material, line or mass, light, how full, typeface.** Drop the one you would make for
any film: cream paper with a serif, near-black with one neon, soft cards.

## 2. Make them

`looks/<look>/` is a whole copy of the scene's folder. Only its `look/` may differ: anything else is
refused, by name. Six painted ones to copy: [looks](references/looks.md).

```sh
mkdir -p looks/night
rsync -a --delete --exclude=/look/ beats/<scene>/ looks/night/
mkdir -p looks/night/look && cp <this skill>/looks/night/* looks/night/look/
node <this skill>/scripts/font.mjs "Newsreader" 500 looks/night/look
```

- **A recipe is a way to paint, not your picture.** In its `look.js` everything above `play(` is the material:
  keep it. Below, write new, with the class names in your `move.js`, from back to front. **A part that you do
  not paint is not seen:** go through all names. It needs the page of `fv-connect` or `fv-shapes`, `<svg id="s">`.
- **Or make your own stuff:** the best looks are rarely one of the six. Copy `looks/night/look.css`, and begin
  `look.js` with `scripts/paint.js` (a canvas, and each part as it stands now), your own code in `{ }`.
- **Paint may grow a thing by up to a third,** not one whose size tells the story, and add what belongs to the
  stuff: a torn edge, a hoop, a grain. No new actor. Tell the user.
- **After any later change in the scene's folder, even a sound, bring the copies up to date.** This keeps their
  paint: `for l in looks/*/; do rsync -a --delete --exclude=/look/ beats/<scene>/ "$l"; done`

`styleframes/plan.json`, two or three rows, `id` the same as `look`:
`{ "moments": [{ "id": "night", "look": "night", "beat": "deep", "t": 3.8, "why": "the lamp finds it" }] }`

`{{profile.cli.name}} render styleframes --json`: `pending`, run it again; `failed`, mend the paint, never the
floor; exit 3, read the `hint`. A small "cap" where you have no words, or your number read far too small: specks
or thin lines there are taken for letters. Calm that place; keep grain at 5 in 100 or less.

## 3. See it move, before you offer it

Its faults show only in motion. Put each look into the scene once, and render all of it:

```sh
[ -d turns/look-before ] || { mkdir -p turns && cp -R beats/<scene>/look turns/look-before; }
rm -rf beats/<scene>/look && cp -R looks/night/look beats/<scene>/look
```

Then this line alone, again and again until it says `done` (`pending` means it still draws):

```sh
{{profile.cli.name}} render <scene> --format 16x9 --json
```

```sh
F='.fv/frames/<scene>/16x9.noindex/*.png'
ffmpeg -v error -y -pattern_type glob -i "$F" -vf "select=not(mod(n\,10)),scale=380:-1,tile=5x6" -frames:v 1 turns/night-all.png
ffmpeg -v error -y -pattern_type glob -i "$F" -vf "select=between(n\,60\,62),crop=640:640:400:300,tile=3x1" -frames:v 1 turns/night-near.png
ffmpeg -v error -y -framerate 30 -pattern_type glob -i "$F" -pix_fmt yuv420p turns/night.mp4
```

The scene, three pictures a second, up to 10 s (longer: `15` for `10` in the first line); three neighbouring frames at
full size (`60` to `62` and `crop` are examples: choose where something moves or grows, inside the scene, or no picture
comes); a film for the user. Look for:

- **Texture that crawls.** It is fixed to what stands still, or rides whole with its thing. Its slant, gaps and
  number never follow a size that changes: a growing bar uncovers more of a hatching that begins at its foot.
- **Paint that tells too early.** A ring, a tag, the accent: nothing added comes before the turn it gives away.
- **A line behind words,** in any second: a grid, a horizon, hatching. End it before them.
- **A part that is missing;** words out of their place, or run together with their neighbour ("20 25 min").

Mend, render again. At the end: `rm -rf beats/<scene>/look && mv turns/look-before beats/<scene>/look`.

## 4. Letters

- **One typeface with a character, two at most.** Its age and stuff belong to the look. Never the default.
- **A look brings its own file.** `font.mjs` fetches a family of Google Fonts, all free to use, with its licence,
  into `look/fonts/`, and says the line for `look.css`. A family that is only named is not found. A font of the
  user goes there too, with an `@font-face`.
- **Nothing to be read is under 40 px at 1080 wide,** or under the format's `floors`: the render measures the
  capitals. Begin with the size of the animatic. Old faces, thin ones and old figures need more; a wide one
  gets too long for its box: take a narrower one, not smaller letters.
- **Text lies on calm ground.** No text on text, no edge or texture through a word.
- **`#s text` in `look.css` shows and colours all words;** then each class of words in your `move.js` gets its
  size, as `#s .words`. "0 text lines" in the render's answer, where the scene has words, means that they are
  not seen: it says `done` all the same. On a thing that changes its light, `look.js` may change their `fill`.

## 5. Colour

Give each colour a job: ground, thing, shade, light, accent. Two with one job: drop one. **The accent
means one thing** and is on that thing only. Words against their ground: at least 4.5 to 1. Squint, or
turn the frame grey: the main thing must still come first.

## 6. Cheap, or made

| Cheap | Made |
|---|---|
| a small thing in a large empty frame | it fills half of the width, or goes off the edge |
| the default typeface, white, centred | letters of the same age and stuff as the picture |
| everything in the same middle grey | three steps: one dark, one middle, one light, unequal in area |
| a glow on everything | one or two lights, each a thing that shines |
| shadows that point in different directions | one light: say where it stands, and check each shadow |
| an outline round everything | shapes told apart by light and dark; a line only where it says more |
| perfect circles in "paper" | the stuff's own faults: a cut, a slip of the press |

**Open each picture itself, at full size, then 270 px wide.** What is seen first? Cover the words: is it
still this story? Then all looks side by side, small and grey: can you
still tell them apart? Mend the weakest first, by the picture, not its spacing. **Three tries for each look
at least:** the first is ordinary. One that stays ordinary is not offered: two good ones beat three.

## 7. Under 20 minutes

The final render of 30 to 45 s stays under that. Tell no time beside the looks: one picture is mostly the start
of the renderer. But know it. 40 s are 1200 frames: 1 s for each, half of that in two formats. The render of
section 3 shows if a look comes near: `fv-directing`, `references/commands.md`, "How long the whole film takes to
draw". Then lighten it with the table in [looks](references/looks.md). The motion test tells the true time later,
as a range: its top holds only if every scene is as heavy.

## 8. Offer, then write it down

Submit offers each look once: `{{profile.cli.name}} submit styleframes --option night="<its line>" --option
plaster="<its line>" --json`. If this step was given to you, return the lines and picture paths instead. Asked
for your pick, say it with one reason, after the pictures.

**Step `look`, after the choice** (`decisions/styleframes.json`). It renders nothing.

1. Copy `looks/<pick>/look/` over the scene's `look/`.
2. `stylesheet.md`, first line `The pick: <look>`. Then the stuff and its reason, where the light stands, each
   colour with its job, typeface and sizes, and for each main thing of the film, the hardest first, what it is
   built from and what it must never look like.
3. `film.json`, only `world.tokens` (colours and type, names and strings) and `formats.<id>.floors`
   (`textPx`, `labelCapPx`, `codePx` when code is shown).

Light, shadow and drawn people: `fv-light`. One idea in the frame; screens, and small text in them that
nobody has to read: `fv-frame`.
