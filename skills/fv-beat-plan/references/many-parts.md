# Thousands of small parts: grains, drops, a crowd

`move.js` says where each part is, `look/look.js` draws them all on one canvas. In the page, before the words:

```html
<canvas id="sand" data-k="sand" width="1080" height="1920"
        style="position: absolute; left: 0; top: 0; width: 1080px; height: 1920px"></canvas>
```

In `move.js` (`fall` is a cue in `beat.json`):

```js
const { chance, clamp } = fvMotion;
const T = window.TIMES[document.getElementById("root").dataset.format];
const GRAINS = 5000;
/** Grain `i` at `t`; null until it leaves. */
function place(i, t) {
  const turn = chance(i, 0);
  const since = t - T.cues.fall - 1.6 * turn;
  if (since < 0) return null;
  const fallen = clamp(since / 0.7) ** 2;
  const size = Math.sqrt(turn);
  const side = 2 * chance(i, 1) - 1;
  const rest = 1324 - 340 * size * (1 - Math.abs(side));
  const x = 537 + 40 * (chance(i, 2) - 0.5);
  return { x: x + 420 * size * side * fallen ** 3, y: 620 + (rest - 620) * fallen };
}
```

In `look/look.js`, where the paint may change later:

```js
{
  const pen = document.getElementById("sand").getContext("2d");
  const paint = (t) => {
    pen.clearRect(0, 0, 1080, 1920);
    pen.fillStyle = "#b4b4b4";
    for (let i = 0; i < GRAINS; i += 1) {
      const at = place(i, t);
      if (at) pen.fillRect(at.x, at.y, 6, 6);
    }
  };
  window.addEventListener("hf-seek", (e) => paint(e.detail.time));
  paint(0);
}
```

Across a join, `place(i, 0)` in the next scene is where the last scene left each part.
