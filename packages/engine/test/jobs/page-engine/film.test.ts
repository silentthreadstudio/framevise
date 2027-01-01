/**
 * Scenes of new pages filmed in the real browser: every picture is its own second, the same scene
 * twice is the same film, and each way it may go wrong. Skipped where the browser is absent.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import { GaveUp, PageStopped } from "../../../src/jobs/page-engine/browser.ts";
import { filmScene, type SceneFilming } from "../../../src/jobs/page-engine/film.ts";
import { localExec, withSignal } from "../../../src/media/exec.ts";
import { type Frames, frames, probe } from "../../../src/media/measure.ts";
import { test } from "../../helpers/deadline.ts";
import { ffmpeg, scratch } from "../../media/fixtures.ts";
import {
  broken,
  browsersOf,
  FAULTS,
  FIRST_PICTURE,
  HANGS,
  hangingFrom,
  onChip,
  onGpu,
  page,
  project,
  SIZE,
  stepping,
  VERSION,
} from "./helpers.ts";

const tmp = scratch("fv-page-film-");
after(tmp.cleanup);

/** Films two seconds of `index.html` of a new project of these files, ten pictures a second. */
async function film(
  files: Record<string, string | Buffer>,
  given: Partial<SceneFilming> = {},
): Promise<{ out: string; frames: number; notes: string[]; progress: number[] }> {
  const root = project(tmp.dir, files);
  const out = join(root, "scene.h264");
  const progress: number[] = [];
  const filmed = await filmScene(
    {
      ...{ root, page: "index.html", version: VERSION, ...SIZE, fps: 10, from: 0, to: 20, out },
      ...{ scratch: join(tmp.dir, "work"), ...given },
    },
    localExec,
    (fraction) => progress.push(fraction),
  );
  nothingLeft();
  return { ...filmed, out, progress };
}

/** Nothing of a filming is left: no folder of it, and no process. */
function nothingLeft(): void {
  assert.deepEqual(readdirSync(join(tmp.dir, "work")), []);
  assert.deepEqual(browsersOf(tmp.dir), []);
}

/** The sentence a scene stops with; it names nothing of this Mac or of ours. */
async function stopped(
  filming: Promise<unknown>,
  kind: new (...args: never[]) => PageStopped = PageStopped,
): Promise<string> {
  const e = await filming.then(
    () => assert.fail("it was filmed"),
    (e: unknown) => e,
  );
  assert.ok(e instanceof kind, String(e));
  assert.doesNotMatch(e.message, /\n|film\.localhost|\.fv|\/Users|\/private|\/var/);
  nothingLeft();
  return e.message;
}

/** All the pictures of a film. */
async function picturesOf(file: string): Promise<Frames & { count: number }> {
  const count = (await probe(file)).video?.frames ?? 0;
  return { ...(await frames(file, [...Array(count).keys()])), count };
}

/** How bright a picture is at a point, of 255. */
const lightAt = (p: Frames, picture: number, x: number, y: number) =>
  p.read(picture)[(y * p.w + x) * 3 + 1] ?? 0;

/** The number that eight squares of 40 pixels tell, the first the smallest, in a row at `y`. */
const numberAt = (p: Frames, picture: number, y: number) =>
  [...Array(8).keys()].reduce(
    (sum, i) => sum + (lightAt(p, picture, 20 + 40 * i, y) > 128 ? 2 ** i : 0),
    0,
  );

describe("a scene filmed by the graphics chip", () => {
  test("shows in each picture its own second, on the page, a canvas and a clip", onChip, (t) =>
    onGpu(t, async () => {
      const clip = join(tmp.dir, "numbers.mp4");
      const bit = "255*mod(floor(N/pow(2\\,floor(X/40)))\\,2)";
      await ffmpeg([
        ...[
          "-f",
          "lavfi",
          "-i",
          "color=black:s=320x40:r=30:d=4",
          "-vf",
          `geq=lum='${bit}':cb=128:cr=128`,
        ],
        ...["-c:v", "libx264", "-g", "999", "-pix_fmt", "yuv420p", clip],
      ]);
      const html = page(
        `a.remove();
const row = document.getElementById("row");
row.innerHTML = "<b></b>".repeat(8);
const flat = c.getContext("2d");
const deep = d.getContext("webgl2");
window.draw = (t) => {
  const n = Math.round(t * 30);
  for (let i = 0; i < 8; i++) {
    const on = (n >> i) & 1;
    row.children[i].style.background = on ? "#fff" : "#000";
    flat.fillStyle = on ? "#fff" : "#000";
    flat.fillRect(40 * i, 0, 40, 40);
    deep.enable(deep.SCISSOR_TEST);
    deep.scissor(40 * i, 0, 40, 40);
    deep.clearColor(on, on, on, 1);
    deep.clear(deep.COLOR_BUFFER_BIT);
  }
  v.currentTime = (n + 0.5) / 30;
};`,
        {
          css: "b { flex: 1 } #row { display: flex; height: 40px } canvas, video { display: block; margin-top: 10px }",
          body: `<div id="row"></div><canvas id="c" width="320" height="40"></canvas>
<canvas id="d" width="320" height="40"></canvas><video id="v" src="numbers.mp4" muted></video>`,
        },
      );
      const files = { "index.html": html, "numbers.mp4": readFileSync(clip) };
      const { out, ...said } = await film(files, { fps: 30, from: 15, to: 78 });
      assert.deepEqual([said.frames, said.notes], [63, []]);
      const all = await picturesOf(out);
      const wanted = [...Array(63).keys()].map((i) => i + 15);
      const rows = [20, 70, 120, 170].map((y) => wanted.map((_, i) => numberAt(all, i, y)));
      all.close();
      assert.deepEqual([all.w, all.h, all.count], [320, 240, 63]);
      for (const row of rows) assert.deepEqual(row, wanted);
      // Told ten pictures at a time.
      assert.deepEqual(
        said.progress,
        [10, 20, 30, 40, 50, 60, 63].map((n) => n / 63),
      );
    }),
  );

  test("comes out the same when it is filmed again, in the page's own colours", onChip, (t) =>
    onGpu(t, async () => {
      const html = page("window.draw = (t) => { b.style.rotate = t * 90 + 'deg'; };", {
        css: `#b { position: fixed; left: 90px; top: 90px; width: 140px; height: 90px; filter: blur(3px); background: linear-gradient(red, blue) }`,
        body: '<div id="b"></div>',
      });
      const [one, two] = [await film({ "index.html": html }), await film({ "index.html": html })];
      const [first, again] = [await picturesOf(one.out), await picturesOf(two.out)];
      let most = 0;
      for (let i = 0; i < 20; i++) {
        const other = again.read(i);
        for (const [k, value] of first.read(i).entries()) {
          most = Math.max(most, Math.abs(value - (other[k] ?? 0)));
        }
      }
      const [r = 0, g = 0, b = 0] = first.read(10).subarray(3 * (230 * 320 + 310));
      first.close();
      again.close();
      assert.ok(most <= 3, `${most} of 255 apart`);
      const off = Math.max(Math.abs(r - 0x20), Math.abs(g - 0x40), Math.abs(b - 0x60));
      assert.ok(off <= 3, `${[r, g, b]}`);
    }),
  );

  test("stands still where the page does: fine grain does not jump", onChip, (t) =>
    onGpu(t, async () => {
      const html = page("window.draw = (t) => { b.style.translate = t * 20 + 'px'; };", {
        css: "svg { position: fixed; inset: 0; opacity: .18 } #b { position: fixed; left: 0; top: 220px; width: 20px; height: 20px; background: red }",
        body: `<svg width="320" height="240"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2"/></filter>
<rect width="320" height="240" filter="url(#n)"/></svg><div id="b"></div>`,
      });
      const { out } = await film({ "index.html": html }, { fps: 30, to: 135 });
      const all = await picturesOf(out);
      const still = 3 * 320 * 200;
      const steps: number[] = [];
      for (let i = 1; i < all.count; i++) {
        const [before, now] = [all.read(i - 1), all.read(i)];
        let sum = 0;
        for (let k = 0; k < still; k++) sum += Math.abs((now[k] ?? 0) - (before[k] ?? 0));
        steps.push(sum / still);
      }
      all.close();
      const most = Math.max(...steps);
      t.diagnostic(`the most a still picture changes: ${most.toFixed(3)} of 255`);
      assert.ok(most <= 0.6, `${most} at picture ${steps.indexOf(most) + 1}`);
    }),
  );
});

/** A page that shows how many pictures it has drawn, in eight squares: it remembers. */
const COUNTING = (film: string) =>
  page(
    `${film}
a.remove();
const row = document.getElementById("row");
row.innerHTML = "<b></b>".repeat(8);
let n = 0;
window.draw = () => {
  n++;
  for (let i = 0; i < 8; i++) row.children[i].style.background = (n >> i) & 1 ? "#fff" : "#000";
};`,
    { css: "b { flex: 1 } #row { display: flex; height: 40px }", body: '<div id="row"></div>' },
  );

describe("a page that remembers what it drew", () => {
  test("is stopped where that is plain to see, and told what to write", onChip, (t) =>
    onGpu(t, async () => {
      assert.match(
        await stopped(film({ "index.html": COUNTING("") })),
        /^the page looks different at second 1 when it starts there \(\d+\.\d % of the picture\), as it remembers what it drew before: draw each second from the second alone, or write .* window\.film = \{ before: 2 \}$/,
      );
    }),
  );

  test("runs before the scene for as long as it says, but never before its start", onChip, (t) =>
    onGpu(t, async () => {
      const counted = async (from: number) => {
        const files = { "index.html": COUNTING("window.film = { before: 0.5 };") };
        // One picture: its witness runs as long before it as the film does.
        const { out } = await film(files, { from, to: from + 1 });
        const all = await picturesOf(out);
        const n = numberAt(all, 0, 20);
        all.close();
        return n;
      };
      assert.deepEqual([await counted(20), await counted(2)], [6, 3]);
      const files = { "index.html": COUNTING("window.film = { before: 'long' };") };
      assert.match(await stopped(film(files)), /^the page's window\.film\.before is no number/);
    }),
  );
});

describe("the witness, the browser's own picture", () => {
  /** A page that knows the stage, as Chrome may paint one otherwise there. */
  const twoFaced = (w: number, h: number) =>
    page('window.draw = () => {}; if (top !== window) b.style.background = "#fff";', {
      css: `#b { position: fixed; left: 100px; top: 100px; width: ${w}px; height: ${h}px }`,
      body: '<div id="b"></div>',
    });
  const big = { w: 640, h: 480 };

  test("stops a film in which over 1 % of the picture is clearly off", onChip, (t) =>
    onGpu(t, async () => {
      assert.match(
        await stopped(film({ "index.html": twoFaced(80, 40) }, big)),
        /^the film would not show the page as the browser does: at second 1, 1\.0 % of the picture is clearly off: look at the canvases/,
      );
    }),
  );

  test("notes a smaller part that a person can see, and nothing at an edge", onChip, (t) =>
    onGpu(t, async () => {
      const seen = await film({ "index.html": twoFaced(54, 54) }, big);
      assert.equal(seen.notes.length, 1);
      assert.match(
        seen.notes[0] ?? "",
        /^at second 1 a part of the picture is not as the browser shows it: watch the film there/,
      );
      const edge = await film({ "index.html": twoFaced(300, 2) }, big);
      assert.deepEqual(edge.notes, []);
    }),
  );

  test("finds a canvas away from the corner whole, which Chrome 158 cuts", onChip, (t) =>
    onGpu(t, async () => {
      const html = page(
        'const g = c.getContext("2d"); window.draw = () => { g.fillStyle = "#fff"; g.fillRect(0, 0, 200, 100); };',
        {
          css: "canvas { position: absolute; left: 100px; top: 100px }",
          body: '<canvas id="c" width="200" height="100"></canvas>',
        },
      );
      const { out, notes } = await film({ "index.html": html });
      const all = await picturesOf(out);
      const light = [lightAt(all, 10, 104, 104), lightAt(all, 10, 294, 194)];
      all.close();
      assert.ok(Math.min(...light) > 250, `${light}`);
      assert.deepEqual(notes, []);
    }),
  );
});

describe("a broken page ends its film in one sentence, with", () => {
  // The scene is long enough that its middle is well: the fault is met while it is filmed.
  for (const [name, script, says] of FAULTS) {
    test(name, onChip, (t) =>
      onGpu(t, async () => {
        assert.match(await stopped(film(broken(script))), says("1.3"));
      }),
    );
  }
  for (const [name, script, says, step] of HANGS) {
    test(name, onChip, (t) =>
      onGpu(t, async () => {
        const filming = () => film(broken(script));
        assert.match(await stopped(hangingFrom(step.film, filming)), says("1.3"));
      }),
    );
  }

  test("a background it asks for only when it is to be seen", onChip, (t) =>
    onGpu(t, async () => {
      const html = page("window.draw = (t) => { if (t > 1.2) b.className = 'on'; };", {
        css: "#b { height: 90px } .on { background: url(late.svg) }",
        body: '<div id="b"></div>',
      });
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>';
      assert.match(
        await stopped(film({ "index.html": html, "late.svg": svg })),
        /^the page asks for late\.svg only when it is to be seen, at second 1\.3, .*window\.ready wait until it is loaded$/,
      );
      // One that the page loads itself before it is ready is there in time.
      const loaded = html.replace(
        "window.ready = Promise.resolve()",
        "const early = new Image(); early.src = 'late.svg'; window.ready = early.decode()",
      );
      assert.equal((await film({ "index.html": loaded, "late.svg": svg })).frames, 20);
    }),
  );

  test("a size no video has", onChip, (t) =>
    onGpu(t, async () => {
      const files = { "index.html": page("window.draw = () => {};") };
      await assert.rejects(
        film(files, { w: 322 }),
        /^Error: a video of 322 x 240 cannot be packed: /,
      );
      assert.match(
        await stopped(film(files, { w: 8000, h: 8000 })),
        /^Chrome cannot pack a video of this size on this Mac: give the format another size in film\.json/,
      );
    }),
  );

  test("a chip that cannot pack", onChip, (t) =>
    onGpu(t, async () => {
      const script = `window.draw = (t) => {
  if (t > 1.2) top.VideoEncoder.prototype.encode = () => { throw Error("no more"); };
};`;
      assert.match(
        await stopped(film(broken(script)), GaveUp),
        /^the video chip gave up at second 1\.3 \(no more\): try again$/,
      );
    }),
  );

  test("a chip that never answers", onChip, (t) =>
    onGpu(t, async () => {
      const script = `window.draw = (t) => {
  if (t > 1.2) top.VideoEncoder.prototype.flush = () => new Promise(() => {});
};`;
      // The chip has half of this to answer: no time at all for the ten pictures before.
      assert.match(
        await stopped(film(broken(script), { limits: { noPictureMs: 20_000 } }), GaveUp),
        /^the video chip gave up at second 1\.9 \(it did not answer\): try again$/,
      );
    }),
  );
});

test("a page has the whole limit for each picture", onChip, (t) =>
  onGpu(t, async () => {
    // Ten pictures are asked for at a time, and the limit begins anew for each.
    await stepping(async (steps) => {
      const { frames } = await film({ "index.html": page("window.draw = () => {};") });
      assert.equal(frames, 20);
      assert.ok(steps.count() >= FIRST_PICTURE + 20, `${steps.count()}`);
    });
  }),
);

describe("a film whose page is asked for its run-up ends, though the page", () => {
  const asked = (does: string) => ({
    "index.html": page(
      `window.draw = () => {}; Object.defineProperty(window, "film", { get() { ${does} } });`,
    ),
  });
  /** The step that asks the page for its run-up. */
  const RUN_UP = 3;

  test("never answers", onChip, (t) =>
    onGpu(t, async () => {
      const said = await stopped(hangingFrom(RUN_UP, () => film(asked("for (;;);"))));
      assert.match(
        said,
        /^the page stood still for 60 s before its first picture: .* window\.film /,
      );
    }),
  );

  test("opens a dialog", onChip, (t) =>
    onGpu(t, async () => {
      assert.match(
        await stopped(film(asked('alert("hi");'))),
        /^the page opens a dialog \(alert\) /,
      );
    }),
  );

  for (const [name, end, says] of [
    ["loses its browser", "kill", /^the browser closed by itself before its first picture$/],
    ["is cancelled", "cancel", /the person stopped it/],
  ] as const) {
    test(name, onChip, (t) =>
      onGpu(t, async () => {
        const cancel = new AbortController();
        await stepping(async (steps) => {
          const over = withSignal(cancel.signal, () => film(asked("for (;;);"))).then(
            () => assert.fail("it was filmed"),
            (e: Error) => e.message,
          );
          await steps.begun(RUN_UP);
          if (end === "cancel") cancel.abort(new Error("the person stopped it"));
          else {
            for (const { pid, type } of browsersOf(tmp.dir)) {
              if (type === "browser") process.kill(pid, "SIGKILL");
            }
          }
          assert.match(await over, says);
        });
        nothingLeft();
      }),
    );
  }
});

/** The step that draws second 1.2 of the film above, its middle being drawn first. */
const AT_1_2 = 23;

test("a page cannot make its time longer by telling of pictures nobody asked for", onChip, (t) =>
  onGpu(t, async () => {
    const script = `window.draw = (t) => {
  if (t < 1.2) return;
  let n = 13;
  setInterval(() => window.__fvTell(String(n++)), 100);
  return new Promise(() => {});
};`;
    await hangingFrom(AT_1_2, async (steps) => {
      await stopped(film(broken(script)));
      // Eight more of the ten asked for at a time, at most, though it tells of more without end.
      assert.ok(steps.count() <= AT_1_2 + 8, `${steps.count()}`);
    });
  }),
);

test("a page cannot make its time longer by telling of pictures it does not draw", onChip, (t) =>
  onGpu(t, async () => {
    const script = `window.draw = (t) => {
  if (t < 1.2) return;
  setInterval(() => window.__fvTell("5"), 100);
  return new Promise(() => {});
};`;
    assert.match(
      await stopped(hangingFrom(AT_1_2, () => film(broken(script)))),
      /^the page stood still for 60 s at second 1\.2: /,
    );
  }),
);
