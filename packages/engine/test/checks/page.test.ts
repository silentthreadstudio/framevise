/**
 * The page asked about a line under the floor, and a line judged at rest. The last suite draws
 * pages that try to pass with the real CLI at the pinned version, and is skipped when bunx cannot
 * reach it.
 */
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import { DEFAULT_HYPERFRAMES_VERSION } from "@framevise/spec";
import { checkFloors } from "../../src/checks/floors.ts";
import { type PageCopies, type PageCopy, pageCopies } from "../../src/jobs/hyperframes.ts";
import { test } from "../helpers/deadline.ts";
import { beatFilm, ffmpeg, scratch, smallFormat } from "../media/fixtures.ts";

const tmp = scratch("fv-page-test-");
after(tmp.cleanup);

const W = 480;
const H = 270;

/** A light frame with rows of small capital E's (20 px, under the floor of 40) at each `tops`. */
function picture(tops: readonly number[], capPx = 20, shown = capPx): Uint8Array {
  const rgb = new Uint8Array(W * H * 3).fill(225);
  const rect = (x: number, y: number, w: number, h: number) => {
    for (let yy = y; yy < y + h; yy++)
      for (let xx = x; xx < x + w; xx++) rgb.fill(30, (yy * W + xx) * 3, (yy * W + xx + 1) * 3);
  };
  const s = Math.max(2, Math.round(capPx / 7));
  const wide = Math.round(capPx * 0.6);
  for (const top of tops) {
    for (let k = 0; k < 5; k++) {
      const x = 40 + k * (wide + Math.round(capPx / 4));
      rect(x, top, s, shown);
      for (const at of [0, Math.round(capPx / 2), capPx - s]) {
        if (at + s <= shown) rect(x, top + at, wide, s);
      }
    }
  }
  return rgb;
}

async function video(name: string, frames: Uint8Array[]): Promise<string> {
  const raw = join(tmp.dir, `${name}.rgb`);
  writeFileSync(raw, Buffer.concat(frames));
  const file = join(tmp.dir, `${name}.mkv`);
  await ffmpeg([
    ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${W}x${H}`, "-r", "30"],
    ...["-i", raw, "-c:v", "ffv1", file],
  ]);
  return file;
}

const spec = beatFilm({ a: 1 }, { "16x9": smallFormat(W, H) });
const still = (rgb: Uint8Array) => Array.from({ length: 30 }, () => rgb);

/** A page whose copies are the frames `text` and `shapes` give, listing `elements`. */
function page(
  text: Uint8Array,
  shapes: Uint8Array = text,
  elements: PageCopy["elements"] = [],
): { pages: { "16x9": PageCopies }; asked: string[] } {
  const asked: string[] = [];
  const copies: PageCopies = async (unpaint, frames) => {
    asked.push(`${unpaint} ${frames.length}`);
    const rgb = unpaint === "text" ? text : shapes;
    return frames.map(() => ({ rgb, w: W, h: H, elements }));
  };
  return { pages: { "16x9": copies }, asked };
}

describe("checkFloors with the page of its frames", () => {
  const two = picture([40, 150]);

  test("fails what goes with the text, with its words, and drops what goes with shapes", async () => {
    const file = await video("two", still(two));
    // The upper row is text, the lower one boxes.
    const words = { kind: "text", tag: "div", label: "EEEEE", box: [0, 0.1, 0.5, 0.25] };
    const { pages, asked } = page(picture([150]), picture([40]), [words]);
    const r = await checkFloors({ film: spec, files: { "16x9": file }, pages });
    assert.equal(r.ok, false);
    assert.equal(r.findings.length, 1);
    assert.match(r.findings[0]?.message ?? "", /^"EEEEE": 20 px cap at 40,40 /);
    assert.doesNotMatch(r.findings[0]?.message ?? "", /40,150/);
    assert.deepEqual(asked, ["text 1", "shapes 1"]);
  });

  test("could not tell what survives both copies, and says where and how small", async () => {
    const file = await video("kept", still(two));
    const { pages } = page(two);
    const r = await checkFloors({ film: spec, files: { "16x9": file }, pages });
    assert.deepEqual(
      r.findings.map((f) => f.ok),
      [null, null],
    );
    assert.match(r.findings[0]?.message ?? "", /could not tell at 0:00 .* too small: 20 px cap/);
  });

  test("could not tell when the copy differs elsewhere, or cannot be drawn", async () => {
    const file = await video("other", still(two));
    // The lines stay, and something else of the picture moved.
    const moved = two.slice();
    moved.fill(0, 0, W * 3 * 20);
    for (const copies of [
      page(moved, picture([])).pages["16x9"],
      (async (_, frames) => frames.map(() => ({ why: "no page" }))) as PageCopies,
    ]) {
      const pages = { "16x9": copies };
      const r = await checkFloors({ film: spec, files: { "16x9": file }, pages });
      assert.deepEqual(
        r.findings.map((f) => f.ok),
        [null, null],
      );
    }
  });

  test("asks no page about a clean file", async () => {
    const file = await video("clean", still(picture([40], 48)));
    const { pages, asked } = page(two);
    const r = await checkFloors({ film: spec, files: { "16x9": file }, pages });
    assert.equal(r.ok, true);
    assert.deepEqual(asked, []);
  });
});

describe("a line judged at rest", () => {
  /** A line revealed from the top between frames 10 and 22: at frame 15 it shows `20 px`. */
  const reveal = (capPx: number) =>
    Array.from({ length: 45 }, (_, f) =>
      picture([100], capPx, Math.max(0, Math.min(capPx, (f - 10) * 4))),
    );

  test("a line large enough once it has come to rest is not failed", async () => {
    const file = await video("reveal", reveal(48));
    const r = await checkFloors({ film: spec, files: { "16x9": file } });
    assert.equal(r.ok, true, JSON.stringify(r.findings));
  });

  test("a line still under the floor at rest fails with its size at rest", async () => {
    const file = await video("short", reveal(30));
    const r = await checkFloors({ film: spec, files: { "16x9": file } });
    assert.equal(r.ok, false);
    assert.match(r.findings[0]?.message ?? "", /^30 px cap/);
  });
});

const VERSION = DEFAULT_HYPERFRAMES_VERSION;
const reachable = await new Promise<boolean>((done) => {
  execFile("bunx", [`hyperframes@${VERSION}`, "--version"], { timeout: 120_000 }, (e) => done(!e));
});

describe("copies drawn by the real CLI", {
  skip: reachable ? false : `bunx cannot reach hyperframes@${VERSION} (offline?)`,
}, () => {
  const BIG = "font:bold 34px sans-serif";
  /** Each row of the page, and what becomes of it. */
  const ROWS: [string, "fails" | "drawn" | "untold", string][] = [
    [
      "gradient",
      "fails",
      `<div style="${BIG};width:max-content;background:linear-gradient(90deg,#fff,#ddd);-webkit-background-clip:text;background-clip:text;color:transparent">gradient text</div>`,
    ],
    [
      "shadow",
      "fails",
      `<div style="${BIG};color:transparent;text-shadow:0 0 #fff">shadow text</div>`,
    ],
    [
      "boxed",
      "fails",
      `<div style="${BIG};width:max-content;border:3px solid;padding:4px">box and text</div>`,
    ],
    [
      "boxes",
      "drawn",
      `<div style="color:#fff;display:flex;gap:6px">${'<div style="width:14px;height:28px;border:4px solid currentColor"></div>'.repeat(3)}</div>`,
    ],
    [
      "eyes",
      "drawn",
      `<svg width="200" height="40" style="color:#fff" fill="none" stroke-width="5"><circle cx="14" cy="20" r="11" stroke="currentColor"/><circle cx="50" cy="20" r="11" stroke="#fff"/><circle cx="86" cy="20" r="11" stroke="#fff"/></svg>`,
    ],
    [
      "outlines",
      "untold",
      `<svg width="200" height="40"><path d="M4 4v28M4 18h14M18 4v28M32 4h16M40 4v28M62 4v28h14" stroke="#fff" stroke-width="5" fill="none"/></svg>`,
    ],
    ["canvas", "untold", `<canvas width="260" height="44"></canvas>`],
    [
      "stubborn",
      "untold",
      `<div style="${BIG};-webkit-text-fill-color:#fff!important">stubborn text</div>`,
    ],
  ];
  const top = (k: number) => 20 + 110 * k;

  test("text in any paint fails, a drawing passes, the rest could not be told", {
    timeout: 120_000,
  }, async () => {
    const project = scratch("fv-page-traps-");
    const rows = ROWS.map(
      ([, , html], k) => `<div style="position:absolute;left:40px;top:${top(k)}px">${html}</div>`,
    );
    writeFileSync(
      join(project.dir, "index.html"),
      `<!doctype html><html><body style="margin:0;background:#101010;color:#fff"><div id="root" data-composition-id="main" data-start="0" data-duration="1" data-width="1080" data-height="1080" style="position:absolute;width:1080px;height:1080px">${rows.join("")}</div><script>const g=document.querySelector("canvas").getContext("2d");g.fillStyle="#fff";g.font="${BIG.slice(5)}";g.fillText("canvas words",2,34)</script></body></html>`,
    );
    const format = { ...smallFormat(1080, 1080), floors: { textPx: 50, labelCapPx: 50 } };
    const film = beatFilm({ a: 1 }, { "1x1": format });
    try {
      const copies = pageCopies(
        () => ({ project: project.dir, composition: "index.html", frame: 0 }),
        { version: VERSION, fps: 30 },
      );
      const file = join(tmp.dir, "traps.png");
      execFileSync("bunx", [
        `hyperframes@${VERSION}`,
        "snapshot",
        project.dir,
        ...["--at", "0", "--no-end", "--no-browser-gpu", "--output", join(tmp.dir, "shot")],
      ]);
      copyFileSync(join(tmp.dir, "shot", "frame-00-at-0s.png"), file);
      const r = await checkFloors({
        film,
        files: { "1x1": file },
        every: 1,
        pages: { "1x1": copies },
      });
      const rowsOf = (ok: boolean | null) => {
        const at = r.findings
          .filter((f) => f.ok === ok)
          .flatMap((f) => [...f.message.matchAll(/ at \d+,(\d+) \(/g)].map((m) => Number(m[1])));
        return ROWS.filter((_, k) => at.some((y) => y >= top(k) - 10 && y < top(k) + 90)).map(
          ([name]) => name,
        );
      };
      const expected = (kind: string) => ROWS.filter((row) => row[1] === kind).map(([n]) => n);
      assert.deepEqual(rowsOf(false), expected("fails"), JSON.stringify(r.findings, null, 1));
      assert.deepEqual(rowsOf(null), expected("untold"), JSON.stringify(r.findings, null, 1));
    } finally {
      project.cleanup();
    }
  });
});
