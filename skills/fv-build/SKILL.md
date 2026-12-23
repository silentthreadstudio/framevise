---
name: fv-build
description: Puts a framevise film's approved look on each remaining scene, over the approved grey film, and renders each one. Use on the build step. Not for the grey film, the look, the stills or the hardest scene.
license: Apache-2.0
metadata:
  version: 0.1.0
---

# The build step: the look on every other scene

The hardest scene is approved. The other scenes still wear grey. Dress each one like it, one at a
time.

## Per scene

1. Read its page, `move.js` and `beat.json`, the approved scene's `look/`, `stylesheet.md`, and the
   entries its `techniques` name in `film.json` (open them with `fv-techniques` before you write).
2. Copy the approved scene's `look/` into this one, then change only what this scene's boxes need.
   Change nothing outside `look/`: no page, no `move.js`, no time, no word.
3. In `look.css`, paint only. In `look.js`, draw inside the boxes as a function of time:

```js
{
  const paint = (t) => {
    /* fill the boxes for time t */
  };
  window.addEventListener("hf-seek", (e) => paint(e.detail.time));
  paint(0);
}
```

Keep the braces: `move.js` already uses these names.

4. A page reads only its own folder: **copy** every file it needs into `look/`. A link or a `../`
   path renders as nothing.
5. `{{profile.cli.name}} cues build`, then `{{profile.cli.name}} render <scene>` until it is not `pending`.
6. Open its frames in `.fv/frames/<scene>/<format>.noindex/`: first, middle, last. Set them beside the
   approved scene's and the frames on each side of its joins: one film, nothing clipped, every word
   readable.

If a scene cannot take the look without new movement, stop and say which and why.

## Finish

Delegated: return each scene, and its weakest part. The main session runs
`{{profile.cli.name}} submit <step> --json` when every scene is dressed.
