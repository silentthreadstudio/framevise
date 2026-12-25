# A page: another name, length or frame

**Another name:** the folder, `beat.json` (twice) and `film.json`. **Another length:** `dur` in `film.json` and
`data-duration` in the page, together.

## A wide page, 1920 by 1080

1. Copy `9x16.html` as `16x9.html`, beside it, and change these and nothing else:

```html
<div id="root" … data-format="16x9" … data-width="1920" data-height="1080"
     style="position: relative; width: 1920px; height: 1080px; overflow: hidden">
  <svg id="s" … viewBox="0 0 1920 1080" width="1920" height="1080" …></svg>
```

2. In `beat.json` name it: `"roots": { "9x16": "beats/window/9x16.html", "16x9": "beats/window/16x9.html" }`.
   Only wide? Delete `9x16.html` and its root.
3. The format must stand in `formats` of `film.json` too, with its own safe areas and smallest text.
4. **Compose anew, never crop.** Both pages load the one `move.js`. Give each frame its own places, and let all
   else follow from them, as `examples/window` does:

```js
const { night, CUP } = {
  "9x16": { night: { moon: { x: 560, y: 545, r: 170 } }, CUP: { x: 520, y: 1040, r: 246 } },
  "16x9": { night: { moon: { x: 1240, y: 270, r: 142 } }, CUP: { x: 800, y: 632, r: 246 } },
}[document.getElementById("root").dataset.format];
```

In a tall frame things stand over each other; in a wide one they stand side by side, with empty ground between.

## To see it

`framevise cues build` writes `times.js` beside the page. In a browser, open `16x9.html#play`: it plays by itself, and
a missing `times.js` does no harm there. A render never uses `#play`.
