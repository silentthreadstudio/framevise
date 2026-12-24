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

// Such a page may draw a moving edge differently from take to take beside a CSS movement, so one
// take each: what is asked is that the film is right.
describe("a page that moves by its own animation frames", { skip }, () => {
  const run = async (script: string, ms: number, more: { answerMs?: { "/part": number } } = {}) => {
    const page = html(`<button id="go">go</button><div id="b" style="width:0;height:40px;
background:#c33"></div><script>const said = (what) => ${say("what")};
${script}</script>`);
    const files = { "index.html": page, "two.html": BLACK, "server.mjs": server("") };
    const took = await record(app(files), [...click("#go"), hold(ms)], more);
    assert.deepEqual(took.errors, []);
    return took;
  };

  // What a click that awaits an answer starts begins on a frame, just after the page has read
  // the time.
  test("one started by an answer drops nothing born just before it", async () => {
    const { said } = await run(
      `let sparks = [];
// Sparks live for 500 ms; one whose age is outside that is thrown out.
const f = () => {
  const now = performance.now();
  sparks = sparks.filter((born) => now - born >= 0 && now - born < 500);
  b.style.width = sparks.length * 30 + "px";
  requestAnimationFrame(f);
};
requestAnimationFrame(f);
go.onclick = async () => {
  await fetch("/data");
  for (let i = 0; i < 5; i++) sparks.push(performance.now());
  setTimeout(() => said(sparks.length), 200);
};`,
      500,
    );
    assert.deepEqual(said, [5]);
  });

  test("one started by an answer adds each letter once", async () => {
    const { said } = await run(
      `const word = "Saved to the library";
go.onclick = async () => {
  await fetch("/data");
  const start = performance.now();
  let shown = 0;
  const f = () => {
    const letters = Math.floor((performance.now() - start) / 40);
    if (letters !== shown) {
      b.textContent += word.slice(shown, letters);
      shown = letters;
    }
    if (shown < word.length) requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
  setTimeout(() => said(b.textContent), 900);
};`,
      1200,
    );
    assert.deepEqual(said, ["Saved to the library"]);
  });

  test("a bar redrawn as each answer comes fills while they come", async () => {
    const { said } = await run(
      `let id, answered = 0, drawn = 0;
go.onclick = async () => {
  setTimeout(() => said({ answered, drawn }), 600);
  for (let k = 1; k <= 20; k++) {
    await fetch("/part");
    answered = k;
    cancelAnimationFrame(id);
    id = requestAnimationFrame(() => { drawn = k; b.style.width = k * 16 + "px"; });
  }
};`,
      900,
      { answerMs: { "/part": 33 } },
    );
    const [{ answered, drawn }] = said as [{ answered: number; drawn: number }];
    assert.ok(answered > 10, `${answered} answers`);
    near(drawn, answered, 1, "drawn");
  });

  const SPRING = `let x = 0, v = 0, steps = 0;
const spring = () => {
  v = (v + (300 - x) * 0.01) * 0.94;
  x += v;
  steps++;
  b.style.width = x + "px";
  requestAnimationFrame(spring);
};`;
  for (const [beside, work] of [
    ["nothing", ""],
    ["a stream of answers", `for (let k = 0; k < 35; k++) { await fetch("/part"); READ }`],
    [
      "an answer polled",
      `for (let k = 0; k < 9; k++) {
    await fetch("/part");
    READ
    await new Promise((done) => setTimeout(done, 60));
  }`,
    ],
  ] as const) {
    test(`a spring steps about 60 times a second beside ${beside}`, async () => {
      const { said } = await run(
        `${SPRING}
go.onclick = async () => {
  requestAnimationFrame(spring);
  setTimeout(() => said(steps), 1000);
  // Each answer is shown with the time it came at.
  ${work.replace("READ", "go.textContent = performance.now();")}
};`,
        1500,
        work ? { answerMs: { "/part": 33 } } : {},
      );
      near(said[0], 61, 5, "steps");
    });
  }

  test("a loop that awaits each frame runs as fast as one that does not", async () => {
    const { said } = await run(
      `let plain = 0, awaited = 0;
const f = () => { plain++; requestAnimationFrame(f); };
go.onclick = async () => {
  requestAnimationFrame(f);
  setTimeout(() => said({ plain, awaited }), 500);
  for (;;) {
    await new Promise(requestAnimationFrame);
    awaited++;
  }
};`,
      700,
    );
    const [{ plain, awaited }] = said as [{ plain: number; awaited: number }];
    near(plain, 31, 3, "in half a second");
    near(awaited, plain, 1, "awaited");
  });

  for (const [to, path, navigations] of [
    ["#there", "/#there", []],
    ["?page=2", "/?page=2", [["GET", "/?page=2"]]],
  ] as const) {
    test(`an address set in one stays on the page's own: ${to}`, async () => {
      const took = await run(
        `go.onclick = () => {
  requestAnimationFrame(() => { location.href = "${to}"; });
  // Not heard when the page was left: the document that asked is gone.
  setTimeout(() => said(location.pathname + location.search + location.hash), 300);
};`,
        900,
      );
      assert.deepEqual(took.navigations, navigations);
      // A part of the page is the one address that keeps the document.
      if (to === "#there") assert.deepEqual(took.said, [path]);
    });
  }
});
