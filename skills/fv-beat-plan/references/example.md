# A whole grey film

Two scenes, hook and answer, in 9x16. These files are all of it but `times.js`, which
`cues build` writes into each scene's folder. Before this step `film.json` had, where `beats` is now:

```
"composition": { "roots": { "9x16": "vertical.html" }, "windows": [{ "id": "film", "from": 0, "to": 1 }] }
```

Delete that key and `vertical.html` is not needed.

## `film.json`

```json
{
  "$schema": "film.v0.json",
  "specVersion": 0,
  "id": "bread",
  "title": "bread",
  "fps": 30,
  "runners": { "hyperframes": "0.10.52" },
  "formats": {
    "9x16": {
      "w": 1080,
      "h": 1920,
      "safe": {
        "title": { "x": 75.6, "y": 134.4, "w": 928.8, "h": 1651.2 },
        "action": { "x": 0, "y": 0, "w": 1080, "h": 1920 },
        "captions": { "x": 75.6, "y": 1536, "w": 928.8, "h": 249.6 },
        "decorationBelowY": 1330
      },
      "floors": { "textPx": 54, "labelCapPx": 54 },
      "camera": { "minScale": 0.62 }
    }
  },
  "world": {
    "seed": 0,
    "tokens": {},
    "text": {
      "question": { "en": "Why does bread rise?" },
      "answer": { "en": "Yeast makes gas. The dough traps it." },
      "dough-name": { "en": "dough" }
    }
  },
  "beats": [
    {
      "id": "hook",
      "dur": 4,
      "dir": "beats/hook",
      "carries": [{ "element": "dough", "how": "it stays spilled over the tin, then domes up" }]
    },
    { "id": "answer", "dur": 4, "dir": "beats/answer" }
  ],
  "intendedStill": [{ "from": 6.2, "to": 8, "reason": "the risen loaf is held so the answer can be read" }],
  "sound": {
    "mix": { "targetLufs": { "film": -16, "share": -16, "short": -14 }, "maxDbtp": -2, "bed": false }
  }
}
```

## `beats/hook/beat.json`

```json
{
  "id": "hook",
  "triggers": {},
  "cues": { "over": { "t": 1.8 } },
  "sfx": [],
  "text": [
    { "id": "question", "on": { "t": 0.2 }, "off": { "t": 4 } },
    { "id": "dough-name", "on": { "t": 0 }, "off": { "t": 4 } }
  ],
  "roots": { "9x16": "beats/hook/9x16.html" }
}
```

## `beats/hook/9x16.html`

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <link rel="stylesheet" href="look/look.css">
    <script src="times.js"></script>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-no-timeline data-format="9x16"
         data-start="0" data-duration="4" data-width="1080" data-height="1920"
         style="position: relative; width: 1080px; height: 1920px; overflow: hidden">
      <div id="table" data-k="table" class="table"
           style="position: absolute; left: 0px; top: 1330px; width: 1080px; height: 590px"></div>
      <div id="dough" data-k="dough" class="box"
           style="position: absolute; left: 260px; top: 1110px; width: 560px; height: 220px"><span>dough</span></div>
      <div id="tin" data-k="tin" class="tin"
           style="position: absolute; left: 240px; top: 930px; width: 600px; height: 400px"></div>
      <div id="question" data-k="question" class="words"
           style="position: absolute; left: 90px; top: 280px; width: 900px">Why does bread rise?</div>
    </div>
    <script src="move.js"></script>
    <script src="look/look.js"></script>
  </body>
</html>
```

## `beats/hook/move.js`

```js
// Where each box is at t seconds into this scene. Times come from times.js; nothing reads a clock.
const root = document.getElementById("root");
const T = window.TIMES[root.dataset.format];
const el = (id) => document.getElementById(id);
const clamp = (v) => Math.min(1, Math.max(0, v));
/** From 0 at `from` to 1 at `to`, slowing as it arrives. */
const arrive = (t, from, to) => 1 - (1 - clamp((t - from) / (to - from))) ** 3;
/** From 0 at `from` to 1 at `to`, easing at both ends: for travel and wind-ups. */
const travel = (t, from, to) => {
  const p = clamp((t - from) / (to - from));
  return p * p * (3 - 2 * p);
};
/** Shows `node` while the text `id` of beat.json is on, rising into place from `below` px. */
const enter = (node, id, t, below) => {
  const on = T.text[id].find((s) => t >= s.on && t < s.off);
  node.style.opacity = on ? 1 : 0;
  if (on) node.style.transform = `translateY(${below * (1 - arrive(t, on.on, on.on + 0.4))}px)`;
};
/** The dough stands on the floor of the tin, `w` wide and `h` high. */
const dough = (w, h) => {
  const s = el("dough").style;
  s.left = `${540 - w / 2}px`;
  s.width = `${w}px`;
  s.top = `${1330 - h}px`;
  s.height = `${h}px`;
};

function renderAt(t) {
  // It climbs all the way. Just before `over` it gathers in; then it spills, the fastest move.
  const gather = travel(t, T.cues.over - 0.35, T.cues.over);
  const spill = arrive(t, T.cues.over, T.cues.over + 0.3);
  dough(560 - 40 * gather + 240 * spill, 220 + 100 * t);
  // The question is in place before the spill.
  enter(el("question"), "question", t, 80);
}
window.addEventListener("hf-seek", (e) => renderAt(e.detail.time));
renderAt(0);
```

## `beats/answer/beat.json`

```json
{
  "id": "answer",
  "triggers": {},
  "cues": { "gas": { "t": 0.2 }, "say": { "t": 0.3 }, "dome": { "t": 2.6 } },
  "sfx": [],
  "text": [
    { "id": "answer", "on": { "mark": "beat:answer.cue:say" }, "off": { "t": 4 } },
    { "id": "dough-name", "on": { "t": 0 }, "off": { "t": 4 } }
  ],
  "roots": { "9x16": "beats/answer/9x16.html" }
}
```

## `beats/answer/9x16.html`

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <link rel="stylesheet" href="look/look.css">
    <script src="times.js"></script>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-no-timeline data-format="9x16"
         data-start="0" data-duration="4" data-width="1080" data-height="1920"
         style="position: relative; width: 1080px; height: 1920px; overflow: hidden">
      <div id="table" data-k="table" class="table"
           style="position: absolute; left: 0px; top: 1330px; width: 1080px; height: 590px"></div>
      <div id="dough" data-k="dough" class="box"
           style="position: absolute; left: 160px; top: 710px; width: 760px; height: 620px"><span>dough</span></div>
      <div id="tin" data-k="tin" class="tin"
           style="position: absolute; left: 240px; top: 930px; width: 600px; height: 400px"></div>
      <div id="gas1" data-k="gas1" class="gas"
           style="position: absolute; left: 250px; top: 1200px; width: 110px; height: 110px"></div>
      <div id="gas2" data-k="gas2" class="gas"
           style="position: absolute; left: 690px; top: 1200px; width: 110px; height: 110px"></div>
      <div id="gas3" data-k="gas3" class="gas"
           style="position: absolute; left: 800px; top: 1200px; width: 110px; height: 110px"></div>
      <div id="answer" data-k="answer" class="words"
           style="position: absolute; left: 90px; top: 280px; width: 900px">Yeast makes gas. The dough traps it.</div>
    </div>
    <script src="move.js"></script>
    <script src="look/look.js"></script>
  </body>
</html>
```

## `beats/answer/move.js`

```js
// Where each box is at t seconds into this scene. Times come from times.js; nothing reads a clock.
const root = document.getElementById("root");
const T = window.TIMES[root.dataset.format];
const el = (id) => document.getElementById(id);
const clamp = (v) => Math.min(1, Math.max(0, v));
/** From 0 at `from` to 1 at `to`, slowing as it arrives. */
const arrive = (t, from, to) => 1 - (1 - clamp((t - from) / (to - from))) ** 3;
/** From 0 at `from` to 1 at `to`, easing at both ends: for travel and wind-ups. */
const travel = (t, from, to) => {
  const p = clamp((t - from) / (to - from));
  return p * p * (3 - 2 * p);
};
/** Shows `node` while the text `id` of beat.json is on, rising into place from `below` px. */
const enter = (node, id, t, below) => {
  const on = T.text[id].find((s) => t >= s.on && t < s.off);
  node.style.opacity = on ? 1 : 0;
  if (on) node.style.transform = `translateY(${below * (1 - arrive(t, on.on, on.on + 0.4))}px)`;
};
/** The dough stands on the floor of the tin, `w` wide and `h` high. */
const dough = (w, h) => {
  const s = el("dough").style;
  s.left = `${540 - w / 2}px`;
  s.width = `${w}px`;
  s.top = `${1330 - h}px`;
  s.height = `${h}px`;
};

function renderAt(t) {
  // Three bubbles of gas rise from the bottom and stay under the top, which gives way a little.
  const lands = [0, 1, 2].map((i) => T.cues.gas + 0.6 * i + 1);
  const pushed = lands.reduce((sum, at) => sum + 30 * arrive(t, at, at + 0.2), 0);
  // The join: it was climbing 100 px a second, so it goes on and slows to rest.
  const coast = 40 * (1 - (1 - clamp(t / 0.8)) ** 2);
  const sink = travel(t, T.cues.dome - 0.25, T.cues.dome);
  const dome = arrive(t, T.cues.dome, T.cues.dome + 0.35);
  const high = 620 + coast + pushed - 30 * sink + 90 * dome;
  dough(760 + 80 * dome, high);
  lands.forEach((at, i) => {
    const risen = arrive(t, at - 1, at);
    const under = 1330 - high + 40;
    el(`gas${i + 1}`).style.opacity = t >= at - 1 ? 1 : 0;
    el(`gas${i + 1}`).style.transform = `translateY(${(under - 1200) * risen}px)`;
  });
  enter(el("answer"), "answer", t, 80);
}
window.addEventListener("hf-seek", (e) => renderAt(e.detail.time));
renderAt(0);
```

## `beats/hook/look/look.css` and `beats/answer/look/look.css`

```css
/* Grey film: paint only. Places, sizes and movement are in the page and in move.js. */
body { margin: 0; }
#root { background: #16181d; color: #eceef1; font: 84px/1.25 Helvetica, Arial, sans-serif; }
.table { background: #3a3f47; border-top: 6px solid #8b929c; box-sizing: border-box; }
.tin { border: 6px dashed #8b929c; border-top: 0; box-sizing: border-box; }
.box { background: #3a3f47; border: 6px solid #8b929c; border-radius: 120px 120px 30px 30px;
  box-sizing: border-box; display: grid; place-items: center; }
.words { text-align: center; }
.gas { background: #e8a33d; border-radius: 50%; }
```

## `beats/hook/look/look.js` and `beats/answer/look/look.js`

```js
// Grey film: nothing is drawn inside the boxes yet. The look writes here, never in the page.
```

## `script.md`

```markdown
Why does bread rise?
Yeast makes gas. The dough traps it.

## Plan
- hook · leads: the beat itself · stays: the dough and its tin · change: the dough spills over the tin, near the middle · until then: it climbs · next: carried
- answer · leads: the beat itself · stays: the dough · change: the loaf domes up, near the end · until then: gas rises and stays under its top · next: end
Riskiest: the join hook into answer: the dough must not jump.
Rests: the end of answer, so the last line can be read.
Glance: none.
```
