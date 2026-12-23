# A scene of many small parts

`move.js` gets `place(i, t)`, which returns where part `i` is and draws nothing. `look/look.js`
clears one canvas and draws every part at `place(i, t)`.

For 5,000 grains, the page has one canvas the size of the format, before the words so they stay on
top:

```html
<canvas id="sand" data-k="sand" width="1080" height="1920"
        style="position: absolute; left: 0; top: 0; width: 1080px; height: 1920px"></canvas>
```

In `move.js`, which draws nothing:

```js
const GRAINS = 5000;
/** A number from 0 to 1 for part `i`, the same on every frame; `k` picks another. */
const chance = (i, k) => Math.abs(Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1;
/** Where grain `i` is at `t`, from `i` and `t` alone: frames are drawn in any order. */
function place(i, t) {
  const fall = Math.min(1, Math.max(0, t - 2 * chance(i, 0)));
  return { x: 240 + 600 * chance(i, 1), y: 300 + (900 + 100 * chance(i, 2)) * fall * fall };
}
```

In `look/look.js`:

```js
{
  const pen = document.getElementById("sand").getContext("2d");
  const paint = (t) => {
    pen.clearRect(0, 0, 1080, 1920);
    pen.fillStyle = "#8b929c";
    for (let i = 0; i < GRAINS; i += 1) {
      const { x, y } = place(i, t);
      pen.fillRect(x, y, 6, 6);
    }
  };
  window.addEventListener("hf-seek", (e) => paint(e.detail.time));
  paint(0);
}
```
