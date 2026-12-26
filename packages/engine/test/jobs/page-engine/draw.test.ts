/**
 * New pages drawn in the real browser: the same picture twice, every way a page may break, and what
 * a page of a stranger can reach. Skipped where the browser is absent, so look that it ran.
 */
import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import { readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { type AddressInfo, connect, createServer as listener, type Socket } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { after, before, describe } from "node:test";
import { type DrawnPage, drawPage, PageStopped } from "../../../src/jobs/page-engine/draw.ts";
import { type Exec, localExec, withoutSignal, withSignal } from "../../../src/media/exec.ts";
import { frames } from "../../../src/media/measure.ts";
import { test } from "../../helpers/deadline.ts";
import { ffmpeg, scratch } from "../../media/fixtures.ts";
import {
  browsersOf,
  CHROME,
  colourAt,
  draw,
  onGpu,
  page,
  project,
  real,
  SIZE,
  VERSION,
  words,
} from "./helpers.ts";

const tmp = scratch("fv-page-engine-");
after(tmp.cleanup);

/** Nothing of a drawing is left: no folder of it, and no process. */
function nothingLeft(): void {
  assert.deepEqual(readdirSync(join(tmp.dir, "work")), []);
  assert.deepEqual(browsersOf(tmp.dir), []);
}

/** The sentence a page stops with; it names nothing of this Mac and holds no stack. */
async function stopped(drawing: Promise<unknown>): Promise<string> {
  const e = await drawing.then(
    () => assert.fail("it was drawn"),
    (e: unknown) => e,
  );
  assert.ok(e instanceof PageStopped, String(e));
  assert.doesNotMatch(e.message, /\n|\bat .*:\d+:\d+|film\.localhost|\/Users|\/private|\/var/);
  nothingLeft();
  return e.message;
}

const FONT = "/System/Library/Fonts/Supplemental/Courier New.ttf";
const SECONDS = "window.draw = (t) => { a.textContent = t.toFixed(2); };";

describe("a new page drawn in the browser", () => {
  test("shows each second asked for, in the order asked", real, (t) =>
    onGpu(t, async () => {
      const script = `const drawn = [];
window.draw = (t) => {
  drawn.push(t);
  a.textContent = drawn.join(" ");
  document.body.style.background = t < 1 ? "#ff0000" : "#0000ff";
};`;
      const all = await draw(tmp.dir, { "index.html": page(script) }, { seconds: [2, 0.5, 2] });
      // Time went forward, and no second was drawn twice.
      assert.deepEqual(all.map(words), ["0.5 2", "0.5", "0.5 2"]);
      assert.deepEqual(await colourAt(tmp.dir, all[1] as DrawnPage, 300, 200), [255, 0, 0]);
      assert.deepEqual(await colourAt(tmp.dir, all[2] as DrawnPage, 300, 200), [0, 0, 255]);
      nothingLeft();
    }),
  );

  test("tells the page to leave its canvas letters out of the text copy alone", real, (t) =>
    onGpu(t, async () => {
      const files = {
        "index.html": page("window.draw = (t, o) => { a.textContent = JSON.stringify(o); };"),
      };
      const [text] = await draw(tmp.dir, files, { unpaint: "text" });
      const [shapes] = await draw(tmp.dir, files, { unpaint: "shapes" });
      assert.deepEqual([words(text), words(shapes)], ['{"text":false}', '{"text":true}']);
    }),
  );

  test("holds CSS animations at the second", real, (t) =>
    onGpu(t, async () => {
      const css = `@keyframes go { from { background: #000 } to { background: #fff } }
#b { position: fixed; left: 0; top: 100px; width: 320px; height: 100px; animation: go 2s linear }`;
      const html = page("window.draw = () => {};", { css, body: '<div id="b"></div>' });
      const [half] = await draw(tmp.dir, { "index.html": html });
      const [r = 0] = await colourAt(tmp.dir, half as DrawnPage, 160, 150);
      assert.ok(Math.abs(r - 128) <= 2, `${r}`);
    }),
  );

  test("waits for a font and a background that come late", real, (t) =>
    onGpu(t, async () => {
      const script = `window.draw = () => {
  a.textContent = "iiii";
  a.style.fontFamily = "Late";
  b.style.background = "url(green.svg)";
};`;
      const html = page(script, {
        css: `@font-face { font-family: Late; src: url(late.ttf) }
#a { margin: 0; width: max-content }
#b { position: fixed; top: 100px; left: 0; width: 64px; height: 64px }`,
        body: '<div id="b"></div>',
      });
      const files = {
        "index.html": html,
        "green.svg":
          '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><path fill="#0f0" d="M0 0h8v8H0z"/></svg>',
        "late.ttf": readFileSync(FONT),
      };
      const [drawn] = (await draw(tmp.dir, files)) as [DrawnPage];
      // Four letters of 0.6 em: this wide only in the font that came late.
      const [left = 0, , right = 0] = drawn.elements[0]?.box ?? [];
      assert.ok(Math.abs((right - left) * SIZE.w - 4 * 0.6 * 40) < 1, `${right - left}`);
      assert.deepEqual(await colourAt(tmp.dir, drawn, 32, 132), [0, 255, 0]);
    }),
  );

  test("draws again what it drew without a file it had just asked for", real, (t) =>
    onGpu(t, async () => {
      const script = `let word;
window.draw = () => {
  a.textContent = word ?? "none";
  if (!word) fetch("word.txt").then((r) => r.text()).then((read) => { word = read; });
};`;
      const [drawn] = await draw(tmp.dir, { "index.html": page(script), "word.txt": "late" });
      assert.equal(words(drawn), "late");
    }),
  );

  test("shows a clip at the second, however far that is into it", real, (t) =>
    onGpu(t, async () => {
      // Red but for its end, far from the one picture that is whole.
      const clip = join(tmp.dir, "clip.mp4");
      await ffmpeg([
        ...["-f", "lavfi", "-i", "color=c=red:s=1920x1080:r=30:d=4"],
        ...["-vf", "drawbox=color=blue:t=fill:enable='gte(t,3.85)'"],
        ...["-c:v", "libx264", "-g", "999", "-pix_fmt", "yuv420p", clip],
      ]);
      const html = page("window.draw = (t) => { b.currentTime = t; };", {
        css: "#b { position: fixed; inset: 0; width: 320px }",
        body: '<video id="b" src="clip.mp4" muted></video>',
      });
      const files = { "index.html": html, "clip.mp4": readFileSync(clip) };
      const seconds = [0.5, 3.95];
      const [red, blue] = (await draw(tmp.dir, files, { seconds })) as [DrawnPage, DrawnPage];
      const [r = 0, , noBlue = 255] = await colourAt(tmp.dir, red, 160, 90);
      const [noRed = 255, , b = 0] = await colourAt(tmp.dir, blue, 160, 90);
      assert.ok(r > 200 && noBlue < 80 && noRed < 80 && b > 200, `${[r, noBlue, noRed, b]}`);
    }),
  );
});

test("a picture of many megabytes comes over whole", real, (t) =>
  onGpu(t, async () => {
    // Grain, the same in every browser, which no PNG makes small.
    const html = page(
      `const g = document.querySelector("canvas").getContext("2d");
window.draw = () => {
  const grain = g.createImageData(1080, 1920);
  let dice = 1;
  for (let i = 0; i < grain.data.length; i++) {
    dice = (dice * 48271) % 2147483647;
    grain.data[i] = i % 4 === 3 ? 255 : dice % 256;
  }
  g.putImageData(grain, 0, 0);
};`,
      { body: '<canvas width="1080" height="1920" style="position: fixed; inset: 0"></canvas>' },
    );
    const [drawn] = (await draw(tmp.dir, { "index.html": html }, { w: 1080, h: 1920 })) as [
      DrawnPage,
    ];
    assert.ok(drawn.png.length > 5_000_000, `only ${drawn.png.length} bytes`);
    const file = join(tmp.dir, "grain.png");
    writeFileSync(file, drawn.png);
    const picture = await frames(file, [0]);
    assert.deepEqual([picture.w, picture.h], [1080, 1920]);
    picture.close();
  }),
);

describe("a page drawn twice", () => {
  test("gives the same picture each time it is asked", real, (t) =>
    onGpu(t, async () => {
      const files = {
        "index.html": page(SECONDS, {
          css: "#b { width: 200px; height: 90px; filter: blur(9px); background: linear-gradient(red, blue); rotate: 9deg }",
          body: '<div id="b"></div>',
        }),
      };
      const [one] = (await draw(tmp.dir, files)) as [DrawnPage];
      const [two] = (await draw(tmp.dir, files)) as [DrawnPage];
      assert.ok(one.png?.equals(two.png), "two calls gave two pictures");
    }),
  );

  test("says that a page which shows the clock cannot be told", real, (t) =>
    onGpu(t, async () => {
      const html = page("window.draw = (t) => { a.textContent = t < 1 ? 'still' : Date.now(); };");
      const [still, clock] = await draw(tmp.dir, { "index.html": html }, { seconds: [0, 1] });
      assert.equal(words(still), "still");
      assert.deepEqual(clock, { why: "it came out different when drawn a second time" });
      nothingLeft();
    }),
  );

  // The second browser finds another shade in a file of the page, as a chip may round it.
  const corner = "left: 200px; top: 200px; width: 9px; height: 9px";
  for (const [what, shade, where, trusted] of [
    ["one a shade off in a corner, as nobody sees, is trusted", 102, corner, true],
    ["one that is seen to be off there is not", 120, corner, false],
    ["one a few shades off all over is not", 106, "inset: 0", false],
  ] as const) {
    test(what, real, (t) =>
      onGpu(t, async () => {
        const html = page(
          `window.draw = async () => {
  const shade = await (await fetch("shade.txt")).text();
  b.style.background = "rgb(" + shade + "," + shade + "," + shade + ")";
};`,
          {
            css: `#b { position: fixed; ${where} }`,
            body: '<div id="b"></div>',
          },
        );
        const root = project(tmp.dir, { "index.html": html, "shade.txt": "100" });
        let started = 0;
        const exec: Exec = (argv, options) => {
          if (argv[0] === CHROME && ++started === 2) {
            writeFileSync(join(root, "shade.txt"), String(shade));
          }
          return localExec(argv, options);
        };
        const [drawn] = await draw(tmp.dir, {}, { root, exec });
        assert.equal(started, 2);
        assert.equal(words(drawn) === "start", trusted, JSON.stringify(words(drawn)));
        if (trusted) {
          assert.deepEqual(await colourAt(tmp.dir, drawn as DrawnPage, 204, 204), [100, 100, 100]);
        }
      }),
    );
  }
});

/** A page that is one canvas with two words on it, and what else its script sets. */
const canvasPage = (script: string) =>
  page(
    `const g = document.querySelector("canvas").getContext("2d");
a.remove();
window.draw = (t) => {
  g.clearRect(0, 0, 320, 240);
  g.fillStyle = "#fff";
  g.font = "40px Arial";
  g.fillText("on canvas", 20, 100);
};
${script}`,
    { body: '<canvas width="320" height="240" style="display: block"></canvas>' },
  );

describe("a page that draws its letters on a canvas", () => {
  const listed = async (script: string, seconds = [1]) => {
    const drawn = await draw(tmp.dir, { "index.html": canvasPage(script) }, { seconds });
    return (drawn as DrawnPage[]).map(({ elements }) =>
      elements.map(({ kind, tag, label, box }) => [kind, tag, label, ...box]),
    );
  };
  const CANVAS = ["media", "canvas", null, 0, 0, 1, 1];

  test("lists the lines it names, each second's own", real, (t) =>
    onGpu(t, async () => {
      const long = "x".repeat(130);
      const script = `window.texts = (t) => t < 1
  ? [{ text: " on\\n canvas ", x: 16, y: 60, w: 160, h: 48 }, { text: "outside", x: 400, y: 0, w: 9, h: 9 }]
  : [{ text: "${long}", x: 160, y: 120, w: 320, h: 24 }];`;
      const [first, second] = await listed(script, [0.5, 1.5]);
      assert.deepEqual(first, [CANVAS, ["text", "canvas", "on canvas", 0.05, 0.25, 0.55, 0.45]]);
      // Cut where every label is, and to what the frame holds of it.
      const label = `${"x".repeat(119)}\u2026`;
      assert.deepEqual(second, [CANVAS, ["text", "canvas", label, 0.5, 0.5, 1, 0.6]]);
    }),
  );

  test("is only a canvas where it names none", real, (t) =>
    onGpu(t, async () => {
      assert.deepEqual(await listed(""), [[CANVAS]]);
    }),
  );

  test("is told what it has to give where it gives something else", real, (t) =>
    onGpu(t, async () => {
      for (const given of ["undefined", '["words"]', "[{ text: 'a', x: 0, y: 0, w: 9 }]"]) {
        assert.match(
          await stopped(
            draw(tmp.dir, { "index.html": canvasPage(`window.texts = () => ${given};`) }),
          ),
          /^the page's script failed at second 1: window\.texts has to give a list of \{ text, x, y, w, h \}, the last four in pixels\. Mend/,
        );
      }
    }),
  );
});

/** What is wrong, the page's script, and its sentence. */
const FAULTS: [name: string, script: string, says: RegExp][] = [
  [
    "an error in draw",
    `window.draw = (t) => {
  if (t > 1.2) nothing.here();
};`,
    /^the page's script failed at second 1\.5 \(index\.html, line 9\): ReferenceError: nothing is not defined\. Mend/,
  ],
  [
    "an error in a timer",
    `window.draw = (t) => {
  if (t > 1.2) setTimeout(() => { throw Error("oh no"); }, 0);
};`,
    /^the page's script failed at second 1\.5 \(index\.html, line 9\): oh no\. Mend/,
  ],
  [
    "an error in ready",
    "window.ready = Promise.reject(Error(location.href + ' is broken')); window.draw = () => {};",
    /^the page's script failed before its first picture \(index\.html, line 8\): index\.html is broken\./,
  ],
  [
    "a script that is no script",
    "let x = ;",
    /^the page's script failed before its first picture \(index\.html, line 8\): SyntaxError: /,
  ],
  ["no draw", "", /^the page has no window\.draw, seen before its first picture: .*add it$/],
  [
    "no ready",
    "delete window.ready; window.draw = () => {};",
    /^the page has no window\.ready, seen before its first picture: .*add it$/,
  ],
  [
    "a font file that is not there",
    "window.draw = (t) => { if (t > 1.2) a.style.fontFamily = 'Gone'; };",
    /^the page asks for fonts\/gone\.ttf at second 1\.5, which is not in the film: put the file there/,
  ],
  [
    "a font file that is no font",
    "window.draw = (t) => { if (t > 1.2) a.style.fontFamily = 'Junk'; };",
    /^the font Junk could not be read at second 1\.5: put a whole font file there$/,
  ],
  [
    "a font that is nowhere",
    "window.draw = (t) => { if (t > 1.2) a.style.fontFamily = 'Nowhere Sans, Arial'; };",
    /^the font Nowhere Sans is neither in the film nor on this Mac, seen at second 1\.5: put its file/,
  ],
  [
    "a picture that is no picture",
    "window.draw = (t) => { if (t > 1.2 && !window.b) a.innerHTML = '<img id=b src=junk.png>'; };",
    /^the picture junk\.png could not be shown at second 1\.5: put a whole file there$/,
  ],
  [
    "a clip that is no clip",
    "window.draw = (t) => { if (t > 1.2 && !window.b) a.innerHTML = '<video id=b src=junk.mp4></video>'; };",
    /^the clip junk\.mp4 could not be shown at second 1\.5: put a whole file there$/,
  ],
  [
    "an address outside",
    "window.draw = (t) => { if (t > 1.2) new Image().src = 'https://example.com/a.png'; };",
    /^the page asks for something at example\.com at second 1\.5, and a page reaches nothing outside its film/,
  ],
  [
    "a chip that gives up",
    `const g = a.appendChild(document.createElement("canvas")).getContext("webgl2");
window.draw = (t) => { if (t > 1.2) g.getExtension("WEBGL_lose_context").loseContext(); };`,
    /^the graphics chip gave up on the page's 3D at second 1\.5: try again/,
  ],
  [
    "a page that goes away",
    "window.draw = (t) => { if (t > 1.2) { location.href = 'other.html'; return new Promise(() => {}); } };",
    /^the page went to another address or loaded itself anew at second 1\.5: take out what does that$/,
  ],
  ...["alert", "confirm", "prompt"].map((dialog): (typeof FAULTS)[number] => [
    `a dialog, ${dialog}`,
    `window.draw = (t) => { if (t > 1.2) ${dialog}("Go on?"); };`,
    new RegExp(
      `^the page opens a dialog \\(${dialog}\\) at second 1\\.5, and nobody is there to answer it: take it out$`,
    ),
  ]),
];

/** The same, where nothing comes back: the limit ends it. */
const HANGS: typeof FAULTS = [
  [
    "a loop that never ends",
    "window.draw = (t) => { while (t > 1.2); };",
    /^the page stood still for 2 s at second 1\.5: look for a loop that never ends, or a window\.draw that never settles$/,
  ],
  [
    "a draw that never ends",
    "window.draw = (t) => t > 1.2 ? new Promise(() => {}) : 0;",
    /^the page stood still for 2 s at second 1\.5: /,
  ],
  [
    "a ready that never comes",
    "window.ready = new Promise(() => {}); window.draw = () => {};",
    /^the page stood still for 2 s before its first picture: .*window\.ready that never settles$/,
  ],
];

const OWN_FONTS =
  "@font-face { font-family: Gone; src: url(fonts/gone.ttf) } @font-face { font-family: Junk; src: url(junk.ttf) }";
const files = (script: string) => ({
  "index.html": page(script, { css: OWN_FONTS }),
  "other.html": "elsewhere",
  "junk.ttf": "no font",
  "junk.png": "no picture",
  "junk.mp4": "no clip",
});

describe("a broken page ends in one sentence, with", () => {
  for (const [name, script, says] of FAULTS) {
    test(name, real, (t) =>
      onGpu(t, async () => {
        const began = performance.now();
        assert.match(await stopped(draw(tmp.dir, files(script), { seconds: [0.5, 1.5] })), says);
        // At once, not at the limit.
        assert.ok(performance.now() - began < 10_000);
      }),
    );
  }
  for (const [name, script, says] of HANGS) {
    test(name, real, (t) =>
      onGpu(t, async () => {
        const given = { seconds: [0.5, 1.5], limits: { noPictureMs: 2_000 } };
        assert.match(await stopped(draw(tmp.dir, files(script), given)), says);
      }),
    );
  }

  test("no page in the film", real, (t) =>
    onGpu(t, async () => {
      assert.match(
        await stopped(draw(tmp.dir, { "other.html": "x" })),
        /^the page asks for index\.html before its first picture, which is not in the film/,
      );
    }),
  );
});

/** `localExec`, which kills the first `times` browsers a while after they start to draw. */
function killing(times: number, type: "browser" | "renderer") {
  const seen = { started: 0 };
  const exec: Exec = async (argv, options) => {
    if (argv[0] !== CHROME) return localExec(argv, options);
    const kills = ++seen.started <= times;
    const running = localExec(argv, options);
    if (kills) {
      for (let look = 0; look < 500 && !browsersOf(tmp.dir).some((b) => b.type === type); look++) {
        await new Promise((r) => setTimeout(r, 20));
      }
      // It is ready long before this, and draws long after it.
      await new Promise((r) => setTimeout(r, 1_000));
      for (const { pid } of browsersOf(tmp.dir).filter((b) => b.type === type)) {
        process.kill(pid, "SIGKILL");
      }
    }
    return running;
  };
  return { exec, seen };
}

/** Long enough in its picture to be found there. */
const slow = {
  "index.html": page(
    "window.draw = (t) => { a.textContent = t; if (t) return new Promise((r) => setTimeout(r, 2500)); };",
  ),
};

describe("a browser that ends", () => {
  test("by itself is started once more", real, (t) =>
    onGpu(t, async () => {
      const { exec, seen } = killing(1, "browser");
      const [drawn] = await draw(tmp.dir, slow, { exec });
      assert.equal(words(drawn), "1");
      assert.equal(seen.started, 3);
      nothingLeft();
    }),
  );

  test("by itself twice is told, with the second", real, (t) =>
    onGpu(t, async () => {
      const { exec, seen } = killing(9, "browser");
      assert.match(
        await stopped(draw(tmp.dir, slow, { exec })),
        /^the browser closed by itself at second 1, twice: close other programs/,
      );
      assert.equal(seen.started, 2);
    }),
  );

  test("in the part that draws the page is told, and not tried again", real, (t) =>
    onGpu(t, async () => {
      const { exec, seen } = killing(9, "renderer");
      assert.match(
        await stopped(draw(tmp.dir, slow, { exec })),
        /^the page crashed the browser at second 1: it may need too much memory/,
      );
      assert.equal(seen.started, 1);
    }),
  );

  test("with a cancelled command is no fault of the page", real, (t) =>
    onGpu(t, async () => {
      const cancel = new AbortController();
      const html = page("window.draw = () => new Promise(() => {});");
      setTimeout(() => cancel.abort(new Error("the person stopped it")), 1_500);
      await assert.rejects(
        withSignal(cancel.signal, () => draw(tmp.dir, { "index.html": html })),
        (e: Error) => !(e instanceof PageStopped) && /the person stopped it/.test(e.message),
      );
      nothingLeft();
    }),
  );

  test("only because it is asked to, where programs know no stop", real, (t) =>
    onGpu(t, async () => {
      const exec: Exec = (argv, options) => withoutSignal(() => localExec(argv, options));
      const html = page("window.draw = (t) => { while (t); };");
      const given = { exec, limits: { noPictureMs: 2_000 } };
      assert.match(
        await stopped(draw(tmp.dir, { "index.html": html }, given)),
        /^the page stood still for 2 s at second 1:/,
      );
    }),
  );
});

/**
 * `localExec`, with a go-between to each browser that cuts the connection a while after it is made;
 * the browser itself runs on.
 */
function cutting() {
  const seen = { started: 0 };
  const exec: Exec = async (argv, options) => {
    if (argv[0] !== CHROME) return localExec(argv, options);
    seen.started++;
    const flag = "--user-data-dir=";
    const asked = argv.find((a) => a.startsWith(flag))?.slice(flag.length) ?? "";
    const own = join(asked, "own");
    const running = localExec(
      argv.map((a) => (a.startsWith(flag) ? flag + own : a)),
      options,
    );
    let where: string[] = [];
    while (where.length < 2) {
      await new Promise((r) => setTimeout(r, 20));
      try {
        where = readFileSync(join(own, "DevToolsActivePort"), "utf8").split("\n");
      } catch {}
    }
    const between = listener((from: Socket) => {
      const to = connect(Number(where[0]), "127.0.0.1");
      for (const end of [from, to]) end.on("error", () => {});
      from.pipe(to).pipe(from);
      setTimeout(() => from.destroy(), 1_500);
    });
    await new Promise<void>((done) => between.listen(0, "127.0.0.1", done));
    const { port } = between.address() as AddressInfo;
    writeFileSync(join(asked, "DevToolsActivePort"), `${port}\n${where[1]}`);
    return running.finally(() => between.close());
  };
  return { exec, seen };
}

test("a connection to the browser that breaks off is told at once", real, (t) =>
  onGpu(t, async () => {
    const { exec, seen } = cutting();
    const began = performance.now();
    assert.match(
      await stopped(draw(tmp.dir, slow, { exec })),
      /^the connection to the browser broke off at second 1, twice: /,
    );
    assert.equal(seen.started, 2);
    // Two browsers, and none waited for until the limit of 20 s.
    assert.ok(performance.now() - began < 15_000);
  }),
);

describe("a stranger's page", () => {
  const heard: string[] = [];
  const web = createServer((request, response) => {
    heard.push(request.url ?? "");
    response.end("ok");
  }).on("upgrade", (request, socket) => {
    heard.push(request.url ?? "");
    socket.destroy();
  });
  const udp = createSocket("udp4");
  // With two @types/node versions installed, a socket loses its events.
  (udp as unknown as { on(name: string, heard: () => void): void }).on("message", () =>
    heard.push("udp"),
  );
  let port = 0;
  before(async () => {
    await new Promise<void>((done) => web.listen(0, "127.0.0.1", done));
    port = (web.address() as AddressInfo).port;
    await new Promise<void>((done) => udp.bind(port, "127.0.0.1", done));
  });
  after(() => {
    web.close();
    udp.close();
  });

  const WAYS: [name: string, script: (at: string) => string][] = [
    ["a request", (at) => `fetch("http://${at}/fetch", { mode: "no-cors" })`],
    ["localhost", (at) => `fetch("http://${at.replace("127.0.0.1", "localhost")}/name")`],
    ["a socket", (at) => `new WebSocket("ws://${at}/socket")`],
    [
      "a worker",
      (at) =>
        `new Worker(URL.createObjectURL(new Blob(['fetch("http://${at}/worker", { mode: "no-cors" })'])))`,
    ],
    ["a window", (at) => `open("http://${at}/window")`],
    ["a beacon", (at) => `navigator.sendBeacon("http://${at}/beacon", "x")`],
  ];
  for (const [name, script] of WAYS) {
    test(`reaches no address by ${name}`, real, (t) =>
      onGpu(t, async () => {
        const html = page(
          `window.draw = () => { ${script(`127.0.0.1:${port}`)}; return new Promise((r) => setTimeout(r, 3000)); };`,
        );
        assert.match(
          await stopped(draw(tmp.dir, { "index.html": html })),
          new RegExp(
            `^the page asks for something at (127\\.0\\.0\\.1|localhost):${port} at second 1,`,
          ),
        );
        assert.deepEqual(heard.splice(0), []);
      }),
    );
  }

  test("reaches no address by a call to another browser", real, (t) =>
    onGpu(t, async () => {
      const html = page(`window.draw = async () => {
  const call = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${port}" }] });
  call.createDataChannel("x");
  const over = new Promise((r) => { call.onicegatheringstatechange = () => call.iceGatheringState === "complete" && r(); });
  await call.setLocalDescription(await call.createOffer());
  await Promise.race([over, new Promise((r) => setTimeout(r, 2000))]);
};`);
      assert.equal(words((await draw(tmp.dir, { "index.html": html }))[0]), "start");
      assert.deepEqual(heard.splice(0), []);
    }),
  );

  test("has no name looked up, the browser's own included", real, (t) =>
    onGpu(t, async () => {
      const logs: string[] = [];
      // Not killed but asked to close, which writes the browser's own record to its end.
      const exec: Exec = (argv, options) => {
        if (argv[0] !== CHROME) return localExec(argv, options);
        const log = join(tmp.dir, `net-${logs.length}.json`);
        logs.push(log);
        return withoutSignal(() => localExec([...argv, `--log-net-log=${log}`], options));
      };
      const html = page('window.draw = () => fetch("http://looked-up.invalid/").catch(() => {});', {
        body: '<link rel="dns-prefetch" href="//looked-up.invalid">',
      });
      assert.match(
        await stopped(draw(tmp.dir, { "index.html": html }, { exec })),
        /^the page asks for something at looked-up\.invalid at second 1,/,
      );
      assert.equal(logs.length, 1);
      const { constants, events } = JSON.parse(readFileSync(logs[0] as string, "utf8"));
      const request = constants.logEventTypes.HOST_RESOLVER_MANAGER_REQUEST;
      const hosts = (events as { type: number; params?: { host?: string } }[]).flatMap((e) =>
        e.type === request && e.params?.host ? [e.params.host] : [],
      );
      // Each name is turned into one that is never looked up.
      assert.ok(hosts.length > 0, "the browser's record holds no name");
      assert.deepEqual(new Set(hosts), new Set(["http://~notfound"]));
    }),
  );

  test("saves no file", real, (t) =>
    onGpu(t, async () => {
      const name = `saved-by-a-page-${process.pid}.txt`;
      const html = page(`window.draw = async () => {
  for (const href of [URL.createObjectURL(new Blob(["mine"])), "notes.txt"]) {
    const link = document.body.appendChild(document.createElement("a"));
    link.href = href;
    link.download = "${name}";
    link.click();
  }
  await new Promise((r) => setTimeout(r, 1000));
};`);
      const [drawn] = await draw(tmp.dir, { "index.html": html, "notes.txt": "the film's" });
      assert.equal(words(drawn), "start");
      const places = [tmp.dir, process.cwd(), homedir(), join(homedir(), "Downloads")];
      const saved = places.flatMap((dir) =>
        readdirSync(dir, { recursive: dir === tmp.dir }).filter((f) => String(f).includes(name)),
      );
      assert.deepEqual(saved, []);
    }),
  );

  test("reads the film's files, but none that a link or a path leads to outside", real, (t) =>
    onGpu(t, async () => {
      writeFileSync(join(tmp.dir, "secret.txt"), "not the film's");
      const read = (path: string) =>
        page(
          `window.draw = async () => { a.textContent = await (await fetch(${JSON.stringify(path)})).text(); };`,
        );
      const own = await draw(tmp.dir, { "index.html": read("a%20note.txt"), "a note.txt": "mine" });
      assert.equal(words(own[0]), "mine");
      const root = project(tmp.dir, { "index.html": read("linked.txt") });
      symlinkSync(join(tmp.dir, "secret.txt"), join(root, "linked.txt"));
      assert.match(
        await stopped(draw(tmp.dir, {}, { root })),
        /^the page asks for linked\.txt at second 1, which is not in the film/,
      );
      assert.match(
        await stopped(draw(tmp.dir, { "index.html": read("/..%2fsecret.txt") })),
        /^the page asks for \.\.\/secret\.txt at second 1, which is not in the film/,
      );
      assert.match(
        await stopped(draw(tmp.dir, { "index.html": read(`file://${tmp.dir}/secret.txt`) })),
        /^the page's script failed at second 1/,
      );
    }),
  );
});

test("one picture of a flat page takes at most 2 s, both drawings included", real, (t) =>
  onGpu(t, async () => {
    const root = project(tmp.dir, { "index.html": page(SECONDS) });
    const took: number[] = [];
    for (let i = 0; i < 5; i++) {
      const began = performance.now();
      await drawPage(
        {
          ...{ root, page: "index.html", version: VERSION, w: 1080, h: 1350, seconds: [1] },
          ...{ unpaint: "none", scratch: join(tmp.dir, "work") },
        },
        localExec,
      );
      took.push(performance.now() - began);
    }
    const median = took.sort((a, b) => a - b)[2] ?? Number.POSITIVE_INFINITY;
    t.diagnostic(`the middle of five: ${Math.round(median)} ms`);
    assert.ok(median < 2_000, `${took.map(Math.round)}`);
  }),
);
