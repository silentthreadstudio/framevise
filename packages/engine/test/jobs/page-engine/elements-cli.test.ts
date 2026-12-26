/**
 * What framevise's own drawing of a page tells, held against HyperFrames at the pinned version, on
 * pages that both can draw: the list of elements against `snapshot --elements`, and the page copies
 * of two films that differ only by their pin. Skipped where the browser is absent or
 * bunx cannot reach the CLI, so look that it ran. Run at each HyperFrames upgrade.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import { promisify } from "node:util";
import { DEFAULT_HYPERFRAMES_VERSION } from "@framevise/spec";
import { type PageCopy, pageCopiesOf, type Unpaint } from "../../../src/jobs/page-copies.ts";
import { filmBorder } from "../../../src/jobs/page-copy.ts";
import type { DrawnPage } from "../../../src/jobs/page-engine/draw.ts";
import type { PageElement } from "../../../src/jobs/page-engine/elements.ts";
import { test } from "../../helpers/deadline.ts";
import { beatFilm, scratch, smallFormat } from "../../media/fixtures.ts";
import { draw, onGpu, project, real, VERSION } from "./helpers.ts";

const run = promisify(execFile);
const CLI = `hyperframes@${DEFAULT_HYPERFRAMES_VERSION}`;
const reachable = await run("bunx", [CLI, "--version"], { timeout: 120_000 }).then(
  ({ stdout }) => stdout.trim() === DEFAULT_HYPERFRAMES_VERSION,
  () => false,
);
const both = {
  ...{ timeout: 600_000 },
  skip: real.skip || (reachable ? false : "bunx cannot reach the pinned hyperframes (offline?)"),
};

const tmp = scratch("fv-page-elements-");
after(tmp.cleanup);

const SIZE = { w: 1000, h: 1000 };
const LONG =
  "A very long sentence that goes on and on, so that its label has to be cut, which comes after one hundred and twenty characters.";

/** Each case stands at a place of its own, `left,top`, with what else its style needs. */
const CASES: [at: string, style: string, html: string][] = [
  ["20,20", "", "plain <b>bold</b> tail"],
  ["20,70", "opacity: 0.03", "faint"],
  ["20,70", "opacity: 0.3", "pale"],
  ["20,110", "visibility: hidden", "hidden <i style='visibility: visible'>but this</i>"],
  [
    "20,150",
    "width: 120px; height: 30px; overflow: hidden; white-space: nowrap",
    "cut off by its box",
  ],
  ["20,190", "clip-path: inset(0 50% 0 0)", "half of me shows"],
  ["20,190", "clip-path: inset(0 100% 0 0)", "none of me shows"],
  ["20,230", "clip-path: polygon(0 0, 40% 0, 40% 100%, 0 100%)", "a part of me shows"],
  ["20,270", "clip-path: circle(30px at 40px 50%)", "seen through a hole"],
  ["20,320", "transform: rotate(8deg) scale(1.3)", "turned words"],
  ["20,390", "", "one<br>two <span>three</span><div>four</div>five"],
  ["20,560", "width: 900px", LONG],
  [
    "20,660",
    "",
    "<span>word</span> <span>by</span> <span style='display: inline-block'>word</span>",
  ],
  [
    "500,20",
    "",
    "<svg width='200' height='60'><text x='10' y='40'>svg words</text><rect width='20' height='20'/></svg>",
  ],
  ["500,110", "", "<canvas width='200' height='60'></canvas>"],
  [
    "500,190",
    "width: 60px; height: 50px; overflow: hidden",
    `<img width="90" height="90" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='9' height='9'/%3E">`,
  ],
  ["500,260", "", "<button>Press</button>"],
  ["950,600", "white-space: nowrap", "off the edge"],
  ["1200,640", "", "outside"],
  ["20,720", "", "<details><summary>more</summary><i>closed</i></details>"],
  [
    "20,770",
    "width: 100px; height: 30px; overflow: hidden; position: static",
    "<em style='position: fixed; left: 200px; top: 770px'>it gets away</em>",
  ],
  [
    "20,820",
    "width: 100px; height: 30px; overflow: hidden",
    "<em style='position: absolute; left: 50px; white-space: nowrap'>it does not</em>",
  ],
];

/** A font file of the page's own: for a font of the Mac the CLI may draw another. */
const FONT = "/System/Library/Fonts/Supplemental/Courier New.ttf";

/** A page of all of them with one line that is wiped in, for both ways to draw it. */
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: Own; src: url(own.ttf) }
body { margin: 0 }
#root { position: relative; width: 1000px; height: 1000px; overflow: hidden; font: 30px Own; background: #fff; color: #000 }
#root > * { position: absolute; margin: 0 }
button { font: inherit }
</style></head><body>
<div id="root" data-composition-id="main" data-start="0" data-duration="2" data-width="1000" data-height="1000">
${CASES.map(([at, style, html]) => {
  const [left, top] = at.split(",");
  return `<div style="left: ${left}px; top: ${top}px; ${style}">${html}</div>`;
}).join("\n")}
<div id="wiped" style="left: 500px; top: 900px">wiped into view</div>
</div>
<script>
window.ready = Promise.resolve();
window.draw = (t) => {
  document.getElementById("wiped").style.clipPath = "inset(0 " + (100 - t * 50) + "% 0 0)";
};
draw(0);
addEventListener("hf-seek", (e) => draw(e.detail.time));
window.__timelines = window.__timelines || {};
</script></body></html>`;

/** One line for each element, its box in whole pixels: both ways round a hair otherwise. */
const lines = (elements: readonly PageElement[]) =>
  elements
    .map(
      ({ kind, tag, label, box }) =>
        `${kind} ${tag} ${label} ${box.map((v) => Math.round(v * 1000))}`,
    )
    .sort();

describe("the list of a new page's elements", () => {
  test("is the one HyperFrames gives of the same page", both, (t) =>
    onGpu(t, async () => {
      const root = project(tmp.dir, { "index.html": PAGE, "own.ttf": readFileSync(FONT) });
      const out = join(tmp.dir, "cli");
      mkdirSync(out);
      await run(
        "bunx",
        [
          ...[CLI, "snapshot", root, "--at", "0.5,1.5", "--no-end", "--no-browser-gpu"],
          ...["--output", join(out, "shots"), "--elements", join(out, "elements.json")],
        ],
        {
          env: {
            ...process.env,
            HYPERFRAMES_NO_TELEMETRY: "1",
            HYPERFRAMES_HISTORY_ROOT: join(out, "history"),
          },
        },
      );
      const theirs = JSON.parse(readFileSync(join(out, "elements.json"), "utf8")) as {
        frames: { elements: PageElement[] }[];
      };
      const ours = (await draw(tmp.dir, {}, { root, ...SIZE, seconds: [0.5, 1.5] })) as DrawnPage[];
      assert.equal(theirs.frames.length, 2);
      for (const [i, { elements }] of theirs.frames.entries()) {
        // The page holds what the two could tell otherwise, and a label that is cut.
        assert.ok(elements.length > 30, `${elements.length}`);
        assert.ok(elements.some((e) => e.label?.length === 120 && e.label.endsWith("…")));
        assert.deepEqual(lines(ours[i]?.elements ?? []), lines(elements));
      }
      const wiped = ours.map((p) => p.elements.find((e) => e.label === "wiped into view")?.box[2]);
      assert.ok((wiped[0] ?? 1) < (wiped[1] ?? 0), `${wiped}`);
    }),
  );
});

describe("the copies of a page", () => {
  const SIDE = 400;
  /** One mark of each kind, each in a row of its own, 100 px high. */
  const MARKS = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: Own; src: url(own.ttf) }
body { margin: 0; background: #101010; color: #fff }
#root { position: relative; width: ${SIDE}px; height: ${SIDE}px; font: 40px Own }
#root > * { position: absolute; left: 20px; margin: 0 }
</style></head><body>
<div id="root" data-composition-id="main" data-start="0" data-duration="2" data-width="${SIDE}" data-height="${SIDE}">
<p id="words" style="top: 20px"></p>
<div style="top: 120px; width: 80px; height: 50px; background: #fff"></div>
<canvas style="top: 220px" width="80" height="50"></canvas>
<svg style="top: 320px" width="80" height="50"><path d="M0 0h80v50z" fill="#fff"/></svg>
</div>
<script>
const g = document.querySelector("canvas").getContext("2d");
g.fillStyle = "#fff";
g.fillRect(10, 10, 60, 30);
window.ready = Promise.resolve();
window.draw = (t) => { words.textContent = "at " + t.toFixed(1); };
draw(0);
addEventListener("hf-seek", (e) => draw(e.detail.time));
window.__timelines = window.__timelines || {};
</script></body></html>`;
  /** The rows, from the top, that keep their mark. */
  const KEEPS: Record<Unpaint, string[]> = {
    none: ["words", "box", "canvas", "path"],
    text: ["box", "canvas", "path"],
    shapes: ["words", "canvas", "path"],
    pictures: ["words", "box", "path"],
  };

  /** The one copy of an answer, or a failure that says why there is none. */
  const only = ([copy]: (PageCopy | { why: string })[]): PageCopy => {
    if (!copy || "why" in copy) throw new Error(`no copy: ${copy?.why}`);
    return copy;
  };

  /** The pale pixels of each row that has any. */
  const pale = ({ rgb, w, h }: PageCopy) => {
    const rows = new Map<string, number>();
    for (let i = 0; i < w * h; i++) {
      const row = KEEPS.none[Math.floor(i / w / 100)] as string;
      if ((rgb[3 * i] ?? 0) > 128) rows.set(row, (rows.get(row) ?? 0) + 1);
    }
    return rows;
  };

  test("tell the same whichever of the two draws it", both, (t) =>
    onGpu(t, async () => {
      const root = project(tmp.dir, { "index.html": MARKS, "own.ttf": readFileSync(FONT) });
      writeFileSync(join(tmp.dir, "outside.txt"), "not the film's");
      symlinkSync(join(tmp.dir, "outside.txt"), join(root, "linked.txt"));
      const border = filmBorder(root);
      const film = beatFilm({ a: 2 }, { "1x1": smallFormat(SIDE, SIDE) });
      const page = { film: border, project: root, composition: "index.html" };
      const [ours, theirs] = [{ page: VERSION }, { hyperframes: DEFAULT_HYPERFRAMES_VERSION }].map(
        (runners) => pageCopiesOf({ ...film, runners }, "1x1", (frame) => ({ ...page, frame })),
      );
      assert.ok(ours && theirs);
      let whole = new Map<string, number>();
      for (const unpaint of ["none", "text", "shapes", "pictures"] as const) {
        const own = only(await ours(unpaint, [45]));
        const other = only(await theirs(unpaint, [45]));
        assert.deepEqual([own.w, own.h, other.w, other.h], [SIDE, SIDE, SIDE, SIDE]);
        const left = pale(own);
        if (unpaint === "none") whole = left;
        // Its own mark is gone to the last pixel, and no other lost one.
        assert.deepEqual(
          left,
          new Map(KEEPS[unpaint].map((row) => [row, whole.get(row)])),
          `${unpaint}: ${JSON.stringify([...left])}`,
        );
        assert.deepEqual([...pale(other).keys()], KEEPS[unpaint], unpaint);
        assert.deepEqual(lines(own.elements), lines(other.elements), unpaint);
        assert.ok(own.elements.some((e) => e.label === "at 1.5"));
        assert.match(own.leftOut ?? "", /^linked\.txt is a link that leads outside the film/);
        assert.equal(own.leftOut, other.leftOut);
      }
    }),
  );
});
