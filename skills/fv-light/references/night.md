# A picture built in layers: roofs at night

One worked picture for `fv-frame` and `fv-light`. Read it for the order of building. Do not reuse the roofs. The code is
ours: it ran once and we looked at one frame. No user has judged it. TO TEST.

The order, and what each step is for:
1. **The sky first.** It decides the hour. Its lower colour is the air, and everything far away moves towards it.
2. **Three layers, far to near.** One ink. Distance mixes it with the air, makes it smaller and moves it more slowly.
3. **Walls darker downwards, a thin pale edge on the roofs.** The only light outside is the sky.
4. **Windows.** About three in ten are lit, most warm, a few cool. The others are faint, not black: a wall with black
   holes looks dead.
5. **Each layer's lamplight after its walls,** as added light with a small spill, so that the blue does not tint it
   grey. The layer in front then covers it.
6. **A little air between the layers.**
7. **One texture over everything,** last, so that all of it is one material.

```js
const W = 1080, H = 1350;
const chance = (n) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5; return s - Math.floor(s); };
const mixed = (a, b, u) => a.map((v, i) => Math.round(v + (b[i] - v) * u));
const rgb = (c, a = 1) => `rgba(${c.join()},${a})`;
// One family for one hour. Every surface is one ink, moved towards the air by its distance.
const HOUR = { top: [14, 22, 52], air: [58, 74, 118], ink: [16, 20, 44], edge: [150, 178, 235] };
const WARM = [255, 204, 128], COOL = [150, 220, 255];
const LAYERS = [                                   // far to near: depth 1 is lost in the air
  { depth: 0.8, base: 760, tall: 150, wide: 90 }, { depth: 0.5, base: 930, tall: 250, wide: 150 },
  { depth: 0.12, base: 1180, tall: 390, wide: 250 },
];
function night(pen, t) {
  const sky = pen.createLinearGradient(0, 0, 0, 900);
  sky.addColorStop(0, rgb(HOUR.top)); sky.addColorStop(1, rgb(HOUR.air));
  pen.fillStyle = sky; pen.fillRect(0, 0, W, H);
  LAYERS.forEach(({ depth, base, tall, wide }, n) => {
    const lamps = [], face = mixed(HOUR.ink, HOUR.air, depth), shift = (1 - depth) * -26 * t;      // near ones pass faster
    for (let i = -1; i < W / wide + 2; i += 1) {
      const seed = n * 100 + i, x = i * wide + shift, w = wide * 0.98;
      const top = base - tall * (0.55 + 0.45 * chance(seed)), roof = wide * 0.3;
      const wall = pen.createLinearGradient(0, top, 0, base);                         // darker downwards
      wall.addColorStop(0, rgb(mixed(face, HOUR.air, 0.14))); wall.addColorStop(1, rgb(face));
      pen.fillStyle = wall; pen.beginPath();
      pen.moveTo(x, H); pen.lineTo(x, top); pen.lineTo(x + w / 2, top - roof); pen.lineTo(x + w, top); pen.lineTo(x + w, H); pen.fill();
      pen.strokeStyle = rgb(HOUR.edge, 0.5 * (1 - depth)); pen.lineWidth = 1 + 3 * (1 - depth);   // the sky on the roof
      pen.beginPath(); pen.moveTo(x, top); pen.lineTo(x + w / 2, top - roof); pen.lineTo(x + w, top); pen.stroke();
      const s = wide * 0.15;
      for (let k = 0; k < 9; k += 1) {
        const px = x + w * (0.17 + 0.26 * (k % 3)), py = top + wide * (0.14 + 0.32 * Math.floor(k / 3)), dice = chance(seed * 9 + k);
        const lit = dice < 0.3, colour = dice < 0.24 ? WARM : COOL;
        pen.fillStyle = lit ? rgb(mixed(colour, HOUR.air, 0.7 * depth)) : rgb(HOUR.edge, 0.09);   // unlit is faint, not black
        pen.fillRect(px, py, s, s * 1.35);
        if (lit) lamps.push({ x: px + s / 2, y: py + s * 0.7, r: s * 3.2, colour, a: 0.22 * (1 - depth) });
      }
    }
    pen.globalCompositeOperation = "lighter";                                         // each layer's light, over its tint
    for (const { x, y, r, colour, a } of lamps) {
      const spill = pen.createRadialGradient(x, y, 0, x, y, r);
      spill.addColorStop(0, rgb(colour, a)); spill.addColorStop(1, rgb(colour, 0));
      pen.fillStyle = spill; pen.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    pen.globalCompositeOperation = "source-over";
    const mist = pen.createLinearGradient(0, base - tall, 0, base + 90);              // air lies between the layers
    mist.addColorStop(0, rgb(HOUR.air, 0)); mist.addColorStop(1, rgb(HOUR.air, 0.45 * depth + 0.06));
    pen.fillStyle = mist; pen.fillRect(0, base - tall, W, H);
  });
  for (let i = 0; i < 9000; i += 1) {                                                 // one paper over everything
    pen.fillStyle = rgb(i % 2 ? [255, 255, 255] : [0, 0, 0], 0.05);
    pen.fillRect(chance(i) * W, chance(i + 0.5) * H, 2 + 10 * chance(i + 0.25), 1.5);
  }
}
```

`night(pen, t)` depends on `t` alone. In framevise, layer places and speeds are movement (`move.js`); colours, edges,
light and texture are paint (`look/look.js`). For another hour change `HOUR` first, then the share of lit windows.

**If it goes wrong.** Cover the windows: can you still tell near from far? If not, the layers are too alike. Turn it to
grey: the lit windows of the nearest layer must be the brightest things.
