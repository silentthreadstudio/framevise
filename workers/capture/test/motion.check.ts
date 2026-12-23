/** Page animations run on the film's clock: the page reads them, and hears of them, when it would. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TapeStep } from "../../../packages/spec/src/workers/capture.ts";
import {
  app,
  BLACK,
  click,
  TAKES as EIGHT,
  hold,
  html,
  record,
  same,
  say,
  server,
  skip,
} from "./pages.ts";

/** Eight takes by hand; two in the gate. */
const TAKES = Number(process.env.TAKES ?? 2);
/** One frame and a little, at 30 frames a second. */
const FRAME = 40;

const STYLE = `<style>
@keyframes w{to{width:300px}}
.bar{width:40px;height:12px;background:#c33}
.run{animation:w 1s linear forwards}
#slide{width:40px;height:12px;background:#36c;transition:width 1s linear}
#slide.open{width:300px}
</style>`;

/**
 * A page whose button runs `on`. `at(ms, what)` says `what` that long after the click, `L` logs a
 * name with its time since, and `W` is a width.
 */
const page = (body: string, on: string) =>
  html(`${STYLE}<button id="go">go</button>${body}<script>
let t0;
const t = () => Math.round(performance.now() - t0);
const said = (what) => ${say("what")};
const L = (name) => said([name, t()]);
const W = (el) => Math.round(el.getBoundingClientRect().width);
const at = (ms, what) => setTimeout(() => said([ms, what()]), ms);
go.onclick = () => { t0 = performance.now(); ${on} };</script>`);

const take = async (body: string, on: string, ms: number, motion?: "instant") => {
  const run = await same(
    { "index.html": page(body, on), "server.mjs": server("") },
    [...click("#go"), hold(ms)],
    motion ? { motion } : {},
    TAKES,
  );
  // By name, the first of each: an iteration is told of again and again.
  return { ...run, told: new Map((run.said as [string | number, unknown][]).toReversed()) };
};

const near = (got: unknown, want: number, by: number, what: string) =>
  assert.ok(Math.abs((got as number) - want) <= by, `${what}: ${got}, not ${want} ± ${by}`);
/** A width that grows 260 px a second, one frame either way. */
const PIXELS = (260 * FRAME) / 1000;

describe("animations on the film's clock", { skip }, () => {
  test("a keyframe, a transition and an element.animate are read where they are", async () => {
    const { told } = await take(
      `<div class="bar" id="key"></div><div id="slide"></div><div class="bar" id="made"></div>`,
      `key.classList.add("run"); slide.classList.add("open");
       made.animate({ width: ["40px", "300px"] }, { duration: 1000, fill: "forwards" });
       at(500, () => [W(key), W(slide), W(made)]);`,
      900,
    );
    for (const width of told.get(500) as number[]) near(width, 170, PIXELS, "half way");
  });

  test("each event comes when its animation ends, a chain link by link", async () => {
    const { told } = await take(
      `<div class="bar" id="a"></div><div class="bar" id="b"></div><div id="slide"></div>
<style>.c{animation:w 400ms linear forwards}</style>`,
      `a.className = "bar c"; slide.classList.add("open");
       a.onanimationend = () => { L("first"); b.className = "bar c"; };
       b.onanimationend = () => L("second");
       slide.ontransitionend = () => L("slide");
       a.animate([], 1200).finished.then(() => L("finished"));
       const toast = document.body.appendChild(document.createElement("div"));
       toast.className = "bar"; toast.style.animation = "w 3s linear";
       toast.onanimationend = () => { L("toast"); toast.remove(); };`,
      3400,
    );
    near(told.get("first"), 400, FRAME, "first");
    near(told.get("second"), 800, 2 * FRAME, "second");
    near(told.get("slide"), 1000, FRAME, "transition");
    near(told.get("finished"), 1200, FRAME, "finished");
    near(told.get("toast"), 3000, FRAME, "toast");
  });

  test("a paused one waits where it is, and an endless one goes on", async () => {
    const { told } = await take(
      `<div class="bar" id="p" style="animation:w 1s linear forwards paused"></div>
<div class="bar" id="e"></div>`,
      `e.style.animation = "w 400ms linear infinite";
       e.onanimationiteration = () => L("again");
       setTimeout(() => (p.style.animationPlayState = "running"), 200);
       setTimeout(() => (p.style.animationPlayState = "paused"), 700);
       at(100, () => W(p)); at(600, () => W(p)); at(900, () => W(p)); at(1300, () => W(p));
       at(1000, () => W(e));`,
      1500,
    );
    near(told.get(100), 40, 1, "before it runs");
    near(told.get(600), 144, PIXELS, "running");
    near(told.get(900), 170, PIXELS, "paused again");
    assert.equal(told.get(1300), told.get(900), "it stays");
    near(told.get(1000), 170, (260 * FRAME) / 400, "the third time round");
    near(told.get("again"), 400, FRAME, "iteration");
  });

  test("a transition taken back half way ends when the browser's would", async () => {
    const { told } = await take(
      `<div id="slide"></div>`,
      `slide.classList.add("open");
       setTimeout(() => slide.classList.remove("open"), 500);
       slide.ontransitionend = () => L("back");
       at(750, () => W(slide));`,
      1400,
    );
    near(told.get(750), 105, 2 * PIXELS, "half way back");
    near(told.get("back"), 1000, 2 * FRAME, "back");
  });

  test("the page's own reverse, rates, pause, play, finish and cancel hold", async () => {
    const bars = ["rev", "rate", "upd", "halt", "fin", "drop", "seek"];
    const { told, errors } = await take(
      bars.map((id) => `<div class="bar" id="${id}"></div>`).join(""),
      `const start = (el) =>
         el.animate({ width: ["40px", "300px"] }, { duration: 1000, fill: "forwards" });
       const a = Object.fromEntries([rev, rate, upd, halt, fin, drop, seek].map((el) => [el.id, start(el)]));
       a.rev.finished.then(() => L("reversed"));
       a.rate.finished.then(() => L("doubled"));
       said(["reads", a.rev.playbackRate]);
       setTimeout(() => {
         a.rev.reverse(); a.rate.playbackRate = 2; a.upd.updatePlaybackRate(0.5);
         a.halt.pause(); a.fin.finish(); a.drop.cancel(); a.seek.currentTime = 800;
       }, 400);
       setTimeout(() => said(["turned", a.rev.playbackRate]), 500);
       at(600, () => [W(rev), W(rate), W(upd), W(halt), W(fin), W(drop), W(seek)]);
       setTimeout(() => a.halt.play(), 700);
       at(900, () => W(halt));
       setTimeout(async () => { await a.rev.finished; a.rev.reverse(); }, 1000);
       at(1500, () => W(rev));`,
      1700,
    );
    assert.deepEqual(errors, []);
    assert.equal(told.get("reads"), 1);
    assert.equal(told.get("turned"), -1);
    const widths = told.get(600) as number[];
    for (const [i, want] of [92, 248, 170, 144, 300, 40, 300].entries()) {
      near(widths[i], want, 2 * PIXELS, bars[i] as string);
    }
    near(told.get(900), 196, 2 * PIXELS, "played on");
    near(told.get("reversed"), 800, 2 * FRAME, "reversed");
    near(told.get("doubled"), 700, 2 * FRAME, "doubled");
    near(told.get(1500), 170, 2 * PIXELS, "a finished one turned back");
  });

  test("instant ends each on the frame after it starts", async () => {
    const { told } = await take(
      `<div class="bar" id="a"></div>`,
      `a.classList.add("run"); a.onanimationend = () => L("ended");`,
      400,
      "instant",
    );
    near(told.get("ended"), 0, FRAME, "at once");
  });
});

const splash = html(
  `<style>@keyframes f{from{opacity:0}}</style><p style="animation:f 1.2s"
onanimationend="location.href='/home.html'">logo</p>`,
);
const gone = (events: { kind: string; url?: string; frame: number }[], url: string) =>
  events.find((e) => e.kind === "navigate" && e.url === url)?.frame ?? Number.NaN;

describe("a splash screen on the film's clock", { skip }, () => {
  test("is filmed for its length as a first page", async () => {
    const run = await same({ "index.html": splash, "home.html": BLACK }, [hold(1500)], {}, TAKES);
    near(gone(run.events, "/home.html"), 36, 2, "frames");
  });

  test("is filmed for its length after a click", async () => {
    const files = {
      "index.html": html(`<a id="go" href="/splash.html">go</a>`),
      "splash.html": splash,
      "home.html": BLACK,
    };
    const run = await same(files, [...click("#go"), hold(1500)], {}, TAKES);
    near(gone(run.events, "/home.html") - gone(run.events, "/splash.html"), 36, 2, "frames");
  });

  test("that comes back again and again ends the take with a sentence", async () => {
    const files = {
      "index.html": html(
        `<style>@keyframes f{from{opacity:0}}</style><p style="animation:f 100ms"
onanimationend="location.reload()">wait</p>`,
      ),
    };
    await assert.rejects(record(app(files), [hold(5000)]), {
      message:
        /this page reloads itself again and again .*10 times with no step .*split a long hold/,
    });
  });
});

describe("a transition in one of the browser's own parts of an element", { skip }, () => {
  const PARTS = `<style>:root{interpolate-size:allow-keywords}
details::details-content{height:0;overflow:clip;
transition:height .5s linear,content-visibility .5s allow-discrete}
details[open]::details-content{height:auto}details p{height:120px;margin:0;background:#8cf}
input::placeholder{opacity:1;transition:opacity .4s linear}input.on::placeholder{opacity:0}
progress{appearance:none;width:400px;height:30px;display:block}
progress::-webkit-progress-value{background:#c33;transition:width .5s linear}</style>
<input id="words" placeholder="words"><progress id="bar" max="100" value="10"></progress>
<details id="more"><summary>more</summary><p>inside</p></details>`;
  const ON = `more.open = true; words.className = "on"; bar.value = 90;
    const read = (ms) => at(ms, () => [Math.round(more.getBoundingClientRect().height),
      Number(getComputedStyle(words, "::placeholder").opacity)]);
    read(200); read(800);`;

  test("runs on the film's clock as any other", async () => {
    const { told } = await take(PARTS, ON, 1100);
    const [half, opacity] = told.get(200) as [number, number];
    const [full, gone] = told.get(800) as [number, number];
    near(half - (full - 120), 48, (240 * FRAME) / 1000, "the accordion on its way");
    near(opacity, 0.5, (FRAME / 400) * 1, "the placeholder on its way");
    assert.ok(full > 120, `open: ${full}`);
    assert.equal(gone, 0);
  });

  test("is at its end on the next frame under instant", async () => {
    const { told } = await take(PARTS, ON, 1100, "instant");
    assert.deepEqual(told.get(200), told.get(800));
    assert.ok(Number((told.get(200) as number[])[0]) > 120, `open: ${told.get(200)}`);
    assert.equal((told.get(200) as number[])[1], 0);
  });
});

describe("the page's own animation frames", { skip }, () => {
  test("come at a screen's rate, and one cancelled does not come", async () => {
    const { told, errors } = await take(
      "",
      `let n = 0;
       let last = 0;
       const step = (time) => { n++; last = time; requestAnimationFrame(step); };
       requestAnimationFrame(step);
       cancelAnimationFrame(requestAnimationFrame(() => L("cancelled")));
       requestAnimationFrame(() => cancelAnimationFrame(later));
       const later = requestAnimationFrame(() => L("cancelled by the one before"));
       at(500, () => [n, Math.round(performance.now() - last)]);`,
      700,
    );
    const [calls, behind] = told.get(500) as [number, number];
    near(calls, 30, 3, "calls in half a second");
    near(behind, 0, FRAME, "the last one's time");
    assert.equal(told.get("cancelled"), undefined);
    assert.equal(told.get("cancelled by the one before"), undefined);
    assert.deepEqual(errors, []);
  });
});

describe("what only the browser hands over, or keeps by a clock of its own", { skip }, () => {
  test("a closed shadow root the markup declares is filmed as an open one", async () => {
    const root = (mode: string) =>
      html(`<div><template shadowrootmode="${mode}"><style>@keyframes f{from{opacity:0}}
p{animation:f .4s linear;background:#c33;height:80px}</style><p>words</p></template></div>`);
    for (const motion of [undefined, "instant"] as const) {
      const film = async (mode: string) =>
        (await same({ "index.html": root(mode) }, [hold(700)], motion ? { motion } : {}, TAKES))
          .hashes.frames;
      assert.equal(await film("closed"), await film("open"), motion ?? "film");
    }
  });

  const SVG = `<svg width="500" height="100"><rect id="box" width="40" height="40" fill="#c33">
<animate attributeName="x" from="0" to="400" dur="1s" fill="freeze"/></rect></svg>`;
  const WHERE = "at(500, () => Math.round(box.x.animVal.value));";

  test("an SVG animate runs on the film's clock", async () => {
    // Beside a CSS animation of the same length, started on the same first frame.
    const css = `<style>@keyframes s{from{width:0}to{width:400px}}
#beside{height:12px;background:#36c;animation:s 1s linear forwards}</style><div id="beside"></div>`;
    const { told } = await take(
      SVG + css,
      "at(300, () => [Math.round(box.x.animVal.value), W(beside)]);",
      700,
    );
    const [svg, beside] = told.get(300) as [number, number];
    assert.ok(beside > 100 && beside < 390, `on its way: ${beside}`);
    near(svg, beside, (400 * FRAME) / 1000, "beside it");
  });

  test("an SVG animate is at its end under instant", async () => {
    const { told } = await take(SVG, WHERE, 700, "instant");
    assert.equal(told.get(500), 400);
  });

  test("an animation given its start time ends when that says", async () => {
    const { told } = await take(
      `<div class="bar" id="made"></div>`,
      `const a = made.animate({ width: ["40px", "300px"] }, { duration: 1000, fill: "both" });
       a.startTime = document.timeline.currentTime - 600;
       a.finished.then(() => L("done"));`,
      900,
    );
    near(told.get("done"), 400, FRAME, "done");
  });
});

describe("a page that slides by transform", { skip }, () => {
  // Eight takes even in the gate: what the moving edge is drawn from was chance.
  test("is filmed the same each time", async () => {
    const box = (id: string) => `<div class="box" id="${id}">${id}</div>`;
    await same(
      {
        "index.html": html(`<style>.box{width:200px;height:40px;background:#36c}
#menu,#hov{transition:transform .4s}#menu.on,#hov:hover{transform:translateX(60px)}
@keyframes in{to{transform:translateX(60px)}}#key.on{animation:in .4s forwards}
#drawer{transform:translateX(-100%);transition:transform .35s cubic-bezier(.2,.8,.2,1)}
#drawer.on{transform:none}</style><button id="go">go</button>
${["menu", "key", "drawer", "made", "hov"].map(box).join("")}<script>go.onclick = () => {
  for (const el of [menu, key, drawer]) el.classList.add("on");
  made.animate({ transform: ["none", "translateX(60px)"] }, { duration: 400, fill: "forwards" });
};</script>`),
      },
      [...click("#go"), hold(600), { do: "move", to: { page: "#hov" }, ms: 200 }, hold(600)],
      {},
      EIGHT,
    );
  });
});

const notShown = async (files: Record<string, string>, more: TapeStep[], motion?: "instant") => {
  const run = await same(files, more, motion ? { motion } : {}, TAKES);
  return run.notShown ?? [];
};
/** A sandboxed frame, which the recorder cannot reach, that runs `script`. */
const sandboxed = (script: string) =>
  html(`<iframe sandbox="allow-scripts" srcdoc="<style>@keyframes f{from{opacity:0}}</style>
<p id=p>in</p><script>${script}</script>"></iframe>`);

describe("what a take cannot time", { skip }, () => {
  test("an animation in a sandboxed frame is ended at once and named once", async () => {
    const said = await notShown(
      {
        "index.html": sandboxed(
          "p.style.animation = 'f 1s infinite'; document.body.animate({opacity:[0,1]}, 2000)",
        ),
      },
      [hold(300)],
    );
    assert.equal(said.length, 1, said.join(" "));
    assert.match(said[0] as string, /sandboxed frame.*ended at once/);
  });

  test("a view transition there is named too, on either clock", async () => {
    const files = { "index.html": sandboxed("document.startViewTransition(() => {})") };
    for (const motion of [undefined, "instant"] as const) {
      const said = await notShown(files, [hold(300)], motion);
      assert.equal(said.length, 1, `${motion}: ${said.join(" ")}`);
      assert.match(said[0] as string, /view transition is not shown/);
    }
  });
});

describe("the page's animation frames", { skip }, () => {
  const run = (script: string, more: { fps?: number } = {}) =>
    same(
      {
        "index.html": html(`<button id="go">go</button><script>
const said = (what) => ${say("what")};
${script}</script>`),
        "two.html": BLACK,
        "server.mjs": server(""),
      },
      [...click("#go"), hold(1200)],
      more,
      TAKES,
    );

  for (const fps of [24, 50]) {
    test(`they run 60 times a second at ${fps} frames a second`, async () => {
      const { said } = await run(
        `let calls = 0;
const f = () => { calls++; requestAnimationFrame(f); };
go.onclick = () => { requestAnimationFrame(f); setTimeout(() => said(calls), 1000); };`,
        { fps },
      );
      near(said[0], 60, 3, "in a second");
    });
  }

  // A click that awaits an answer: what it starts begins at the time of a frame, after the page
  // has read it.
  const CANVAS = '<canvas id="c" width="300" height="300"></canvas>';
  test("one started by an answer drops nothing born just before it", async () => {
    const { said } = await run(`
document.body.insertAdjacentHTML("beforeend", '${CANVAS}');
const x = c.getContext("2d");
let sparks = [];
// Sparks live for 500 ms; one whose age is outside that is thrown out.
const f = () => {
  const now = performance.now();
  sparks = sparks.filter((s) => now - s.born >= 0 && now - s.born < 500);
  x.clearRect(0, 0, 300, 300);
  for (const s of sparks) x.fillRect(s.x, 0, 20, 20);
  requestAnimationFrame(f);
};
requestAnimationFrame(f);
go.onclick = async () => {
  await fetch("/data");
  for (let i = 0; i < 5; i++) sparks.push({ x: i * 30, born: performance.now() });
  setTimeout(() => said(sparks.length), 200);
};`);
    assert.deepEqual(said, [5]);
  });

  test("one started by an answer adds each letter once", async () => {
    const { said } = await run(`
const word = "Saved to the library";
go.onclick = async () => {
  await fetch("/data");
  const start = performance.now();
  let shown = 0, written = "";
  const f = () => {
    const letters = Math.floor((performance.now() - start) / 40);
    if (letters !== shown) {
      written += word.slice(shown, letters);
      shown = letters;
    }
    if (shown < word.length) requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
  setTimeout(() => said(written), 900);
};`);
    assert.deepEqual(said, ["Saved to the library"]);
  });

  for (const fps of [24, 30, 60]) {
    test(`no clock reads less than it did, at ${fps} frames a second`, async () => {
      const { said } = await run(
        `
const last = [0, 0, 0];
let reads = 0;
const back = [], stood = [];
const read = (where, given) => {
  const now = [performance.now(), Date.now(), new Date().getTime()];
  reads++;
  // The time a callback is given is one of \`performance.now()\`, no later than it reads.
  if (given !== undefined && (given < last[0] - 0.001 || given > now[0] + 0.001)) {
    back.push([where, "given", last[0], given, now[0]]);
  }
  now.forEach((value, i) => {
    if (value < last[i] - 0.001) back.push([where, i, last[i], value]);
    last[i] = value;
  });
};
const from = (where) => {
  read(where);
  const asked = performance.now();
  requestAnimationFrame((time) => {
    read("first after " + where, time);
    if (!(performance.now() > asked)) stood.push(where);
  });
};
const loop = (time) => { read("loop", time); requestAnimationFrame(loop); };
requestAnimationFrame(loop);
go.onclick = async () => {
  from("click");
  for (let after = 90; after <= 160; after += 3) setTimeout(() => from("timer " + after), after);
  setTimeout(() => said({ reads, back, stood }), 700);
  for (let i = 0; i < 6; i++) {
    await fetch("/data");
    from("answer " + i);
    await new Promise((done) => setTimeout(done, 37));
  }
};`,
        { fps },
      );
      const [{ reads, back, stood }] = said as [{ reads: number; back: []; stood: [] }];
      assert.ok(reads > 60, `${reads} reads`);
      assert.deepEqual({ back, stood }, { back: [], stood: [] });
    });
  }

  const at = "/#there";
  for (const [to, navigations] of [
    ["two.html", [["GET", "/two.html"]]],
    ["#there", []],
    ["?page=2", [["GET", "/?page=2"]]],
  ] as const) {
    test(`an address set in one is read against the page's own: ${to}`, async () => {
      const took = await run(
        `go.onclick = () => {
  requestAnimationFrame(() => { location.href = "${to}"; });
  // Not heard when the page was left: the document that asked is gone.
  setTimeout(() => said(location.pathname + location.search + location.hash), 300);
};`,
      );
      assert.deepEqual(took.navigations, navigations);
      // A part of the page is the one address that keeps the document.
      if (to === "#there") assert.deepEqual(took.said, [at]);
    });
  }

  test("a page brought in on a frame is filmed before its callbacks take it away", async () => {
    const { events } = await same(
      {
        "index.html": html(
          `<script>setTimeout(() => { location.href = "b.html"; }, 700);</script>`,
        ),
        "b.html": html(
          `b<script>requestAnimationFrame(() => { location.href = "two.html"; });</script>`,
        ),
        "two.html": BLACK,
        "server.mjs": server(""),
      },
      [hold(900)],
      {},
      TAKES,
    );
    const [first, next] = events.filter((e) => e.kind === "navigate").map((e) => e.frame);
    assert.equal(next, (first as number) + 1);
  });

  test("time passes from each to the next, on every clock of the page", async () => {
    const { said } = await run(`
let last, calls = 0, still = 0, apart = 0;
const f = (time) => {
  const now = [performance.now(), Date.now(), new Date().getTime()];
  if (last) still += now.filter((value, i) => !(value > last[i])).length;
  if (Math.abs(now[0] - time) > 0.01) apart++;
  last = now;
  calls++;
  requestAnimationFrame(f);
};
requestAnimationFrame(f);
setTimeout(() => said({ calls, still, apart }), 1000);`);
    const [{ calls, still, apart }] = said as [{ calls: number; still: number; apart: number }];
    assert.ok(calls > 50, `${calls} calls`);
    assert.deepEqual({ still, apart }, { still: 0, apart: 0 });
  });

  test("a loop that awaits each frame runs as fast as one that does not", async () => {
    const { said } = await run(`
const next = () => new Promise(requestAnimationFrame);
// As a page's helpers do, one awaiting another.
const later = async () => { await next(); };
let plain = 0, awaited = 0, still = 0;
const f = () => { plain++; requestAnimationFrame(f); };
go.onclick = async () => {
  requestAnimationFrame(f);
  setTimeout(() => said({ plain, awaited, still }), 500);
  for (let last = 0; ; awaited++) {
    await later();
    if (performance.now() <= last) still++;
    last = performance.now();
  }
};`);
    const [{ plain, awaited, still }] = said as [Record<string, number>];
    assert.ok((plain as number) >= 28, `${plain} steps`);
    assert.ok((plain as number) - (awaited as number) <= 1, `${awaited} awaited, ${plain} plain`);
    assert.equal(still, 0);
  });
});
