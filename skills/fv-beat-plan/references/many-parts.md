# A scene of many small parts

In the page, the canvas comes before the words, so they stay on top:

```html
<div id="table" data-k="table" class="table"
     style="position: absolute; left: 0px; top: 1330px; width: 1080px; height: 590px"></div>
<div id="spout" data-k="spout" class="box"
     style="position: absolute; left: 410px; top: 500px; width: 260px; height: 120px"></div>
<canvas id="sand" data-k="sand" width="1080" height="1920"
        style="position: absolute; left: 0; top: 0; width: 1080px; height: 1920px"></canvas>
```

In `move.js`:

```js
const GRAINS = 5000;
/** From 0 to 1 for part `i`, the same on every frame. */
const chance = (i, k) => Math.abs(Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1;
/** Grain `i` at `t`; null until it leaves. */
function place(i, t) {
  const turn = chance(i, 0);
  const since = t - T.cues.fall - 1.6 * turn;
  if (since < 0) return null;
  const fallen = Math.min(1, since / 0.7) ** 2;
  const size = Math.sqrt(turn);
  const side = 2 * chance(i, 1) - 1;
  const rest = 1324 - 340 * size * (1 - Math.abs(side));
  const x = 537 + 40 * (chance(i, 2) - 0.5);
  return { x: x + 420 * size * side * fallen ** 3, y: 620 + (rest - 620) * fallen };
}
```

`T` is the scene's times, as at the top of the example's `move.js`; `fall` is a cue in `beat.json`.

In `look/look.js`:

```js
{
  const pen = document.getElementById("sand").getContext("2d");
  const paint = (t) => {
    pen.clearRect(0, 0, 1080, 1920);
    pen.fillStyle = "#e8a33d";
    for (let i = 0; i < GRAINS; i += 1) {
      const at = place(i, t);
      if (at) pen.fillRect(at.x, at.y, 6, 6);
    }
  };
  window.addEventListener("hf-seek", (e) => paint(e.detail.time));
  paint(0);
}
```

Across a join, `place(i, 0)` in the next scene gives where the last scene left each part.
