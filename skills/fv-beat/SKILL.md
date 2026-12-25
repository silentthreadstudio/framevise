---
name: fv-beat
description: Builds a framevise film's hardest scene or join in the approved look, over the approved grey film, and renders it for the owner to judge in motion. Use on the beat step, or when the owner sends notes on that scene. Not for the grey film, the look, the stills or the other scenes.
license: Apache-2.0
metadata:
  version: 0.2.0
---

# The beat step: the hardest scene, finished

The owner approved the grey film, then the look. Show the owner the riskiest scene or join finished.

## Read first

- `script.md`: the line `Riskiest:` names your scene or join. Keep to it.
- `stylesheet.md`, the stills in `styleframes/`, and each of your scene's files.
- The scene's `techniques` in `film.json`: open what each one names, a card in `fv-techniques` or a
  pattern of `fv-connect` or `fv-shapes`, **before** you write. How light, shadow and blur follow
  movement: `fv-light`.

## What you may change

| Change | Never change |
|---|---|
| `look/`, `intendedStill` in `film.json`, effects (`sfx`) in `beat.json` | the pages, `move.js`, cue times, lengths, words |

Movement and words were approved in grey. If the look cannot work without changing them, stop and
say what and why. If the owner's own notes ask for it, make it, run
`{{profile.cli.name}} cues build`, and tell the owner what moved.

## Put the look on

- `look.css` paints: the stylesheet's colours and type. Keep the background on `#root`. Never
  `left`, `top`, `width`, `height` or `transform` on a box.
- `look.js` draws **inside** the boxes, as a function of time; the box stays where `move.js` puts
  it.
- A page copied from `fv-connect` or `fv-shapes` has no boxes, only drawn parts, each with its
  name as its class. `look.css` paints them by name; `look.js` adds light and shadow to
  `<svg id="s">`, reading where each part stands after `move.js` has drawn it.
- A name painted by `::after` in the grey `look.css` is a stand-in: take it out.
- For a canvas of many parts, call `move.js`'s `place(i, t)`; never work out a place here.

```js
{
  const root = document.getElementById("root");
  const T = window.TIMES[root.dataset.format];
  const paint = (t) => {
    /* fill the boxes for time t */
  };
  window.addEventListener("hf-seek", (e) => paint(e.detail.time));
  paint(0);
}
```

Keep the braces: `move.js` already uses these names, and without them the render draws nothing of
yours and still succeeds.

- A page reads only its own folder: **copy** each font, image and shared file into `look/` and name
  it by a relative path. A link or a `../` path renders as nothing, and the render still succeeds.
- No network, no clock, no `Math.random()`, no CSS animation.

## Render and look

Each command with `--json`; fix a failure before the next one.

1. `{{profile.cli.name}} cues build`
2. `{{profile.cli.name}} render <scene>`, again while `pending`.
3. `{{profile.cli.name}} mix --beat <scene>` when it has sound, then
   `{{profile.cli.name}} assemble --beat <scene>`.
4. Open the frames in `.fv/frames/<scene>/<format>.noindex/`: as strips of 8 to 12 neighbouring
   frames at each join, landing and text (`fv-eye`), and one a second for the rest. Work in the loop
   of `fv-eye`: at least three turns. Is it the approved still's look, is every word readable, is
   anything clipped?
5. `{{profile.cli.name}} check all`: fix what fails in your scene. Run it again after changing a
   scene's `glanceAreas` (the parts whose small text nobody has to read, never text a viewer must:
   see `fv-styleframes`). A rest it calls still gets an `intendedStill` in `film.json`, starting
   about 0.8 s before the last move ends. For a join, `still for … % of the film` is not fixed by
   that: draw what changes larger or thicker in `look.js`, or stop and tell the owner the movement
   must change. A `floors` miss that points at texture, such as grains, not at words: report it and
   leave the picture as it is.

**A join**: finish both scenes whole, each in its own `look/`: never copy one over the other. Then
`{{profile.cli.name}} render all`, `mix` when the film has sound, `{{profile.cli.name}} assemble`,
and `assemble --beat` for each of the two. Tell the owner to watch `film/renders/` from one second
before the join to one second after, with both times.

## Hand it back

Delegated: return the video paths, what you drew, the seconds that a frame took to draw and what
that makes for the whole film (over 20 minutes: say so first), and the weakest part you see. The
main session submits and opens the gate.

**Sent back a second time:** before any more tuning, offer two new ideas of what the scene is, one
line each. Tune instead if the owner asks for that.
