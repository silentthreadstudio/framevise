---
name: fv-beat
description: Paints a framevise film's approved look over its approved movement - first the motion test, 3 to 10 finished seconds of the hardest scene or join, then every other scene - and renders each one. Use on the beat and build steps, or when the user sends notes on the motion test or a painted scene. Not for the animatic, for choosing the look, the stills or the finished film.
license: Apache-2.0
metadata:
  version: 0.3.0
---

# The motion test, then every scene

The picture was approved still, the movement was approved flat. Here both meet. On the `beat` step: **the
hardest 3 to 10 s, finished,** and the user judges them in motion. On the `build` step: the other scenes.

## Read first

- `script.md`: the scene or join that `Riskiest:` names is the motion test.
- `stylesheet.md` (it begins with `The pick: <look>`), the picked still in `styleframes/`, and the scene's own files.
- What the scene's `techniques` in `film.json` name: a card of `fv-techniques`, an example of `fv-connect` or
  `fv-shapes`. Light, shadow and blur that follow movement: `fv-light`.

## What you may change

| Yes | No |
|---|---|
| `look/`, `intendedStill`, effects (`sfx`) | pages, `move.js`, cue times, lengths, words |

Movement opens only in a scene that a polish round names (`critique/rounds/beat/<n>.json`), or when the user's
note asks for it: write their wish as a round too. Then `cues build` again, and tell them what
moved. Lengths and words stay locked. The look cannot work on this movement? Stop and say why.

## Paint

- `look/look.css` paints the named parts: colour, type, line. Never `left`, `top`, `width`, `height` or
  `transform`: that is movement.
- `look/look.js` adds light, shadow, material as a function of time, and reads where each part stands after
  `move.js` has drawn it. For a canvas it calls `move.js`'s `place(i, t)`; it never works out a place.
- 3D (*try*): `look.js` draws the thing on a canvas of its own, at the place, size and turn that `move.js` gives.

```js
{
  const root = document.getElementById("root");
  const paint = (t) => {
    /* read the parts of #s, then draw on them, for time t */
  };
  window.addEventListener("hf-seek", (e) => paint(e.detail.time));
  paint(0);
}
```

Keep the braces: `move.js` uses the same names, and without them nothing of yours is drawn and the render still
says `done`.

- A page reads only its own folder. **Copy** each font and picture into `look/` and name it by a relative path; a
  link or `../` draws nothing, without a word.
- No network, no clock, no `Math.random()`, no CSS animation.

## The motion test

Each command with `--json`; again while `pending`.

1. `{{profile.cli.name}} cues build`, `{{profile.cli.name}} render <scene>`. The answer says how long the **whole
   film** takes to draw. Over 20 minutes: a lighter look first (`fv-styleframes`), before you paint anything else.
2. `{{profile.cli.name}} mix --beat <scene>` when it has sound, `{{profile.cli.name}} assemble --beat <scene>`.
3. **Look,** in the loop of `fv-eye`: strips at each join, landing and text, one frame a second for the rest. Is it
   the picked still, does the light follow, is every word readable, is anything cut off?
4. `{{profile.cli.name}} check all`: mend what fails in your scene. A rest that it calls still gets its `intendedStill`.
   A `floors` miss on texture, not on words: report it and leave the picture.
5. **One polish round,** with 2 done first: round 0 from a new viewer, its three weakest moments redone, the
   better version kept, whatever the scores. What is still weak: tell the user in one line (`fv-eye`; the files:
   [polish rounds](../fv-directing/references/commands.md#polish-rounds)).
6. `{{profile.cli.name}} submit beat`, `{{profile.cli.name}} gate open beat`. Label TEST. Tell them the minutes for the
   whole film, and what moved since the animatic.

**A join** needs both scenes, each with its own `look/`: `render all`, `mix`, `assemble`, and `assemble --beat` for
both. Say from which second to which to watch.

**It is refused.** A note on one thing: mend its seconds. The look is what fails: **go back to the style frames**
(`fv-directing`), do not tune it.

## The other scenes

For each scene that is not painted yet, copy the motion test's `look/` into it. Then change only what its parts need:
`look.css` has a rule for every name that its `move.js` and its page use. Render it, and lay its strip beside the
motion test's and beside its neighbours': one film, one light.

`submit build` asks for a render of every scene as its files are now, and names no gate: go straight on to the whole
film. A scene that cannot take the look without new movement: say which and why.

## Hand it back

Delegated: return the videos' paths, the minutes for the whole film (over 20: first), and the weakest second that you
see. The main session submits.
