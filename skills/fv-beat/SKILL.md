---
name: fv-beat
description: Paints a framevise film's approved look over its approved movement - first the motion test, 3 to 10 finished seconds of the hardest scene or join, then every other scene - and renders each one. Use on the beat and build steps, or when the user sends notes on the motion test or a painted scene. Not for the animatic, for choosing the look, the stills or the finished film.
license: Apache-2.0
metadata:
  version: 0.4.0
---

# The motion test, then every scene

The picture was approved still, the movement was approved flat. Here both meet. On the `beat` step: **the
hardest 3 to 10 s, finished,** and the user judges them in motion. On the `build` step: the other scenes.

## The work list of the motion test

Write it down before you paint. All commands with `--json`, again while `pending`.

1. **Which seconds?** `Riskiest:` in `script.md` names them: a part of one scene, or a join of two.
2. **Start from the picked look, never from an empty `look/`.** The `look` step put it into the scene of the style
   frame. `Riskiest` is another scene? Copy it there: `looks/<pick>/look/` from the pick in
   `decisions/styleframes.json`. Did the user wish something with the pick ("paper, but redder")? Then copy the `look/` of
   the style frame's scene, where the wish is already painted. A join: both scenes get it.
3. **Give every name its paint.** `look.css` needs a rule for each class that this scene's page and `move.js` use; take out
   what it has not.
4. **Paint the riskiest seconds first.** `cues build`, `render <scene>`, open those frames beside the picked still. Mend
   until they are right.
5. **Then the rest of that scene.** The whole scene is painted, however long: it goes into the film as it is.
6. `mix --beat <scene>` when it has sound, `assemble --beat <scene>`, `check all`.
7. **One polish round:** 0 and 1 of `beat`, as `fv-eye` says. The first round looks too at what the animatic's last round
   still calls weak.
8. `submit beat`, `gate open beat`.

**What the user gets:** 3 to 10 s, cut out for the phone: the riskiest seconds with one second before and after
([how](../fv-directing/references/commands.md#a-copy-for-the-phone)). Label TEST.

| `Riskiest` is | Draw | Cut the copy from |
|---|---|---|
| in one scene | that scene; step 6 | `beats/<scene>/renders/`; its seconds count from the scene's start |
| a join | both scenes: `render all`, `mix`, `assemble`; then `mix --beat` and `assemble --beat` for each | `film/renders/`: only this video has the join in it |

Say in the message how long the whole film will take to draw, and what moved since the animatic.

## The time

`render` says it once the scene is painted; before that, flat pages draw fast and it says too little. **Over 20 minutes:**

1. Make the paint of the same look lighter: fewer and smaller blurs, less grain, a smaller canvas. Render again.
2. Lay it beside the picked still. The same look? Go on.
3. It looks different? Then the user decides: back to the style frames with the lighter picture (`fv-directing`).

## What may change

| Yes | No |
|---|---|
| `look/`, `intendedStill`, effects (`sfx`) | pages, `move.js`, cue times, lengths, words |

**Movement opens in a scene that a polish round names** in `weakest`, or once the user has pressed "changes" at this gate:
then no round is needed. Only at `beat` and `film`, never at `build`. Then `cues build` again, and tell them what moved.
Lengths and words open only with their "changes", and only as they asked. They ask for a change:
[what to do in each case](../fv-directing/references/commands.md#the-user-asks-for-a-change). The look cannot work on this
movement? Stop and say why.

## Paint

Open first what the scene's `techniques` in `film.json` name: a card of `fv-techniques`, an example of `fv-connect` or
`fv-shapes`. Light, shadow and blur that follow movement: `fv-light`.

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
- **Look at what you painted,** in the loop of `fv-eye`: is it the picked still, does the light follow, is every word
  readable? A `floors` miss on texture, not on words: report it and leave the picture.

**It is refused.** A note on one thing: mend its seconds. The look is what fails: **go back to the style frames**
(`fv-directing`), do not tune it.

## The other scenes

For each scene that is not painted yet, copy the motion test's `look/` into it, then steps 3 to 5 of the work list. Lay its
strip beside the motion test's and beside its neighbours': one film, one light.

`submit build` asks for a render of every scene as its files are now, and names no gate: go straight on to the whole
film. A scene that cannot take the look without new movement: say which and why.

**Delegated?** Return the videos' paths, the minutes for the whole film, and the weakest second that you see. The main
session submits.
