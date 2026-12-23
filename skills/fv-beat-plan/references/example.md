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
      "dur": 2,
      "dir": "beats/hook",
      "carries": [{ "element": "dough", "how": "it keeps its place and size, then swells more" }]
    },
    { "id": "answer", "dur": 4, "dir": "beats/answer" }
  ],
  "intendedStill": [{ "from": 5, "to": 6, "reason": "the last line is held to be read" }],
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
  "cues": { "in": { "t": 0 }, "ask": { "t": 0.2 } },
  "sfx": [],
  "text": [
    { "id": "question", "on": { "mark": "beat:hook.cue:ask" }, "off": { "t": 2 } },
    { "id": "dough-name", "on": { "t": 0 }, "off": { "t": 2 } }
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
         data-start="0" data-duration="2" data-width="1080" data-height="1920"
         style="position: relative; width: 1080px; height: 1920px; overflow: hidden">
      <div id="dough" data-k="dough" class="box"
           style="position: absolute; left: 240px; top: 760px; width: 600px; height: 400px"><span id="name">dough</span></div>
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
/** Shows `node` while the text `id` of beat.json is on. */
const show = (node, id, t) => {
  node.style.opacity = T.text[id].some((s) => t >= s.on && t < s.off) ? 1 : 0;
};

function renderAt(t) {
  const up = arrive(t, T.cues.in, T.cues.in + 1);
  // Ends at 1.1: where the next scene starts it.
  const swell = 1 + 0.1 * clamp((t - 1) / (T.dur - 1));
  el("dough").style.transform = `translateY(${(1 - up) * 800}px) scale(${swell})`;
  show(el("name"), "dough-name", t);
  show(el("question"), "question", t);
}
window.addEventListener("hf-seek", (e) => renderAt(e.detail.time));
renderAt(0);
```

## `beats/answer/beat.json`

```json
{
  "id": "answer",
  "triggers": {},
  "cues": { "gas": { "t": 0.5 }, "rest": { "t": 3 } },
  "sfx": [],
  "text": [
    { "id": "answer", "on": { "mark": "beat:answer.cue:gas" }, "off": { "t": 4 } },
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
      <div id="dough" data-k="dough" class="box"
           style="position: absolute; left: 240px; top: 760px; width: 600px; height: 400px"><span id="name">dough</span></div>
      <div id="gas1" data-k="gas1" class="gas"
           style="position: absolute; left: 280px; top: 1040px; width: 90px; height: 90px"></div>
      <div id="gas2" data-k="gas2" class="gas"
           style="position: absolute; left: 720px; top: 1040px; width: 90px; height: 90px"></div>
      <div id="gas3" data-k="gas3" class="gas"
           style="position: absolute; left: 810px; top: 1040px; width: 90px; height: 90px"></div>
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
/** Shows `node` while the text `id` of beat.json is on. */
const show = (node, id, t) => {
  node.style.opacity = T.text[id].some((s) => t >= s.on && t < s.off) ? 1 : 0;
};

function renderAt(t) {
  const swell = 1.1 + 0.4 * arrive(t, 0, T.cues.rest);
  el("dough").style.transform = `scale(${swell})`;
  ["gas1", "gas2", "gas3"].forEach((id, i) => {
    const from = T.cues.gas + i * 0.4;
    const risen = arrive(t, from, T.cues.rest);
    el(id).style.opacity = t >= from ? 1 : 0;
    el(id).style.transform = `translateY(${-220 * risen}px) scale(${0.4 + 0.6 * risen})`;
  });
  show(el("name"), "dough-name", t);
  show(el("answer"), "answer", t);
}
window.addEventListener("hf-seek", (e) => renderAt(e.detail.time));
renderAt(0);
```

## `beats/hook/look/look.css` and `beats/answer/look/look.css`

```css
/* Grey film: paint only. Places, sizes and movement are in the page and in move.js. */
body { margin: 0; }
#root { background: #16181d; color: #eceef1; font: 84px/1.25 Helvetica, Arial, sans-serif; }
.box { background: #3a3f47; border: 6px solid #8b929c; border-radius: 200px; box-sizing: border-box;
  display: grid; place-items: center; }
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
- hook · leads: the beat itself · stays: the dough; it swells · next: carried
- answer · leads: the beat itself · stays: the dough; gas lifts it · next: end
Riskiest: the join hook into answer: the dough must not jump.
Rests: the end of answer, so the last line can be read.
Glance: none.
```
