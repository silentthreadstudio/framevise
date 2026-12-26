/**
 * The list of a new page's elements held against the real one: HyperFrames' `snapshot --elements`,
 * at the pinned version, of a page that both ways can draw. Skipped where the browser is absent or
 * bunx cannot reach the CLI, so look that it ran. Run at each HyperFrames upgrade.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import { promisify } from "node:util";
import { DEFAULT_HYPERFRAMES_VERSION } from "@framevise/spec";
import type { DrawnPage } from "../../../src/jobs/page-engine/draw.ts";
import type { PageElement } from "../../../src/jobs/page-engine/elements.ts";
import { test } from "../../helpers/deadline.ts";
import { scratch } from "../../media/fixtures.ts";
import { draw, onGpu, project, real } from "./helpers.ts";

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
