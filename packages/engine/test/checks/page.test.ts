/**
 * The page asked about a line under the floor, and a line judged at rest. The last suite draws
 * pages that try to pass with the real CLI at the pinned version, and is skipped when bunx cannot
 * reach it.
 */
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import { DEFAULT_HYPERFRAMES_VERSION } from "@framevise/spec";
import { checkFloors } from "../../src/checks/floors.ts";
import { hyperframesRunner } from "../../src/jobs/hyperframes.ts";
import { type PageCopies, type PageCopy, pageCopies } from "../../src/jobs/page-copies.ts";
import { filmBorder } from "../../src/jobs/page-copy.ts";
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

/**
 * A page whose copies are the frames `text` and `shapes` give, listing `elements`. Its plain copy is
 * `plain`; by default it is the text copy, as of a page that draws otherwise each time. `bare` is its
 * copy with no canvas, picture or video.
 */
function page(
  text: Uint8Array,
  shapes: Uint8Array = text,
  elements: PageCopy["elements"] = [],
  plain: Uint8Array = text,
  bare: Uint8Array = text,
): { pages: { "16x9": PageCopies }; asked: string[] } {
  const asked: string[] = [];
  const copies: PageCopies = async (unpaint, frames) => {
    asked.push(`${unpaint} ${frames.length}`);
    const rgb = { text, shapes, none: plain, pictures: bare }[unpaint];
    // Hidden pictures are not listed.
    const list = unpaint === "pictures" ? elements.filter((e) => e.kind !== "media") : elements;
    return frames.map(() => ({ rgb, w: W, h: H, elements: list }));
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

  test("could not tell what survives both copies: one finding for a frame and reason", async () => {
    const file = await video("kept", still(two));
    const { pages } = page(two);
    const r = await checkFloors({ film: spec, files: { "16x9": file }, pages });
    assert.deepEqual(
      r.findings.map((f) => f.ok),
      [null, true],
    );
    assert.match(
      r.findings[0]?.message ?? "",
      /could not tell at 0:00 whether these 2 lines are text: .*: 20 px cap at 40,40 .*; 20 px cap at 40,150 /,
    );
    // A doubt leaves the summary of the lines that did pass where it was.
    assert.match(r.findings[1]?.message ?? "", /^2 text lines on 1 frames, no cap measured/);
  });

  test("names a picture only for what survives the shapes copy, and only if it draws there", async () => {
    const file = await video("over", still(two));
    const canvas = { kind: "media", tag: "canvas", label: null, box: [0, 0, 1, 1] };
    const cleared = picture([]);
    const judge = async (shapes: Uint8Array, bare: Uint8Array) => {
      const { pages, asked } = page(two, shapes, [canvas], two, bare);
      const r = await checkFloors({ film: spec, files: { "16x9": file }, pages });
      return { asked, said: r.findings.map((f) => f.message).join("\n"), ok: r.findings[0]?.ok };
    };
    // The canvas draws nothing on the lines: they are drawings.
    const drawn = await judge(cleared, two);
    assert.equal(drawn.ok, true, drawn.said);
    assert.match(drawn.said, /2 under the floor drawn, not text/);
    assert.deepEqual(drawn.asked, ["text 1", "shapes 1", "pictures 1"]);
    // They go with the shapes under it, and the canvas draws there too: letters cut out of it.
    const cut = await judge(cleared, cleared);
    assert.equal(cut.ok, null, cut.said);
    assert.match(cut.said, /: a canvas stands there\./);
    // They survive the shapes copy: the canvas may draw them.
    const kept = await judge(two, two);
    assert.equal(kept.ok, null, kept.said);
    assert.match(kept.said, /: a canvas stands there\./);
    assert.deepEqual(kept.asked, ["text 1", "shapes 1"]);
  });

  test("could not tell when the copy without pictures still shows one, or cannot be drawn", async () => {
    const file = await video("unhidden", still(two));
    const canvas = { kind: "media", tag: "canvas", label: null, box: [0, 0, 1, 1] };
    const cleared = picture([]);
    const hidden = async (bare: PageCopy | { why: string }) => {
      const copies: PageCopies = async (unpaint, frames) =>
        frames.map(() => {
          if (unpaint === "pictures") return bare;
          const rgb = unpaint === "shapes" ? cleared : two;
          return { rgb, w: W, h: H, elements: [canvas] };
        });
      const pages = { "16x9": copies };
      return (await checkFloors({ film: spec, files: { "16x9": file }, pages })).findings[0];
    };
    // Nothing changed, but the canvas is still listed: it was not hidden, so it says nothing.
    const kept = await hidden({ rgb: two, w: W, h: H, elements: [canvas] });
    assert.equal(kept?.ok, null, kept?.message);
    assert.match(kept?.message ?? "", /: a canvas stands there\./);
    const none = await hidden({ why: "no copy of the pictures" });
    assert.equal(none?.ok, null, none?.message);
    assert.match(none?.message ?? "", /no copy of the pictures/);
  });

  test("asks whether the marks are still there without the picture, not every pixel", async () => {
    const file = await video("mid", still(two));
    const canvas = { kind: "media", tag: "canvas", label: null, box: [0, 0, 1, 1] };
    // With the canvas gone the ground is darker and the marks are where they were.
    const darker = two.map((v) => (v > 128 ? v - 60 : v));
    const over = async (bare: Uint8Array) => {
      const copies: PageCopies = async (unpaint, frames) =>
        frames.map(() => {
          const rgb = unpaint === "shapes" ? picture([]) : unpaint === "pictures" ? bare : two;
          return { rgb, w: W, h: H, elements: unpaint === "pictures" ? [] : [canvas] };
        });
      const pages = { "16x9": copies };
      return (await checkFloors({ film: spec, files: { "16x9": file }, pages })).findings[0];
    };
    const drawn = await over(darker);
    assert.equal(drawn?.ok, true, drawn?.message);
    // Marks that turn the other way, or go, or move: the canvas had a part in them.
    for (const bare of [two.map((v) => 255 - v), picture([]), picture([47, 157])]) {
      const said = await over(bare);
      assert.equal(said?.ok, null, said?.message);
    }
  });

  test("lets no share of a long line's ink hide a mark the picture drew", async () => {
    const file = await video("one-mark", still(two));
    const canvas = { kind: "media", tag: "canvas", label: null, box: [0, 0, 1, 1] };
    // One small mark more on each line, under a twentieth of its ink and over half its height.
    const more = two.slice();
    for (const top of [40, 150])
      for (let y = top + 4; y < top + 10; y++) more.fill(30, (y * W + 53) * 3, (y * W + 56) * 3);
    const copies: PageCopies = async (unpaint, frames) =>
      frames.map(() => {
        const rgb = unpaint === "shapes" ? picture([]) : unpaint === "pictures" ? more : two;
        return { rgb, w: W, h: H, elements: unpaint === "pictures" ? [] : [canvas] };
      });
    const pages = { "16x9": copies };
    const r = await checkFloors({ film: spec, files: { "16x9": file }, pages });
    assert.equal(r.findings[0]?.ok, null, r.findings[0]?.message);
  });

  test("gives a factor rounded up, and both where the line may be capitals", async () => {
    const size = await video("factor36", still(picture([40], 36)));
    const r = await checkFloors({ film: spec, files: { "16x9": size } });
    assert.match(r.findings[0]?.message ?? "", /^36 px cap .*, must be 1\.2 times larger/);
  });

  test("names every place of a doubt up to ten, then counts the rest", async () => {
    const rows = picture(Array.from({ length: 12 }, (_, k) => 4 + 22 * k));
    const file = await video("many", still(rows));
    const { pages } = page(rows);
    const r = await checkFloors({ film: spec, files: { "16x9": file }, pages });
    const said = r.findings[0]?.message ?? "";
    assert.equal(said.match(/ at 40,\d+ \(/g)?.length, 10, said);
    assert.match(said, /; and 2 more lines; the floor is 40 px cap$/);
  });

  test("puts a line with no size last, and gives a still no time", async () => {
    const rgb = picture([150]);
    // Four marks that share no baseline: their cap cannot be measured.
    for (const [k, top] of [40, 48, 48, 40].entries()) {
      for (let y = top; y < top + 20; y++)
        for (let x = 0; x < 12; x++)
          if (x < 3 || y < top + 3)
            rgb.fill(30, (y * W + 300 + 20 * k + x) * 3, (y * W + 301 + 20 * k + x) * 3);
    }
    const file = join(tmp.dir, "unsized.png");
    await ffmpeg([
      ...["-f", "lavfi", "-i", `color=c=black:s=${W}x${H}`, "-frames:v", "1", "-y", file],
    ]);
    const raw = join(tmp.dir, "unsized.rgb");
    writeFileSync(raw, rgb);
    await ffmpeg([
      ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${W}x${H}`, "-i", raw],
      ...["-frames:v", "1", "-y", file],
    ]);
    const { pages } = page(rgb);
    const r = await checkFloors({ film: spec, files: { "16x9": file }, every: 1, pages });
    const said = r.findings[0]?.message ?? "";
    assert.match(said, /^could not tell whether these 2 lines are text: /);
    assert.match(said, /: 20 px cap at 40,150 .*; size not measured at 300,40 /);
    assert.doesNotMatch(said, / 0 px cap|0:00/);
  });

  test("says how many times larger a small line must be", async () => {
    const file = await video("factor", still(picture([40], 31)));
    const r = await checkFloors({ film: spec, files: { "16x9": file } });
    assert.match(r.findings[0]?.message ?? "", /^31 px cap .*, -9 px, must be 1\.3 times larger/);
  });

  test("could not tell when the copy differs elsewhere, or cannot be drawn", async () => {
    const file = await video("other", still(two));
    // The lines stay, and something else of the picture moved.
    const moved = two.slice();
    moved.fill(0, 0, W * 3 * 20);
    // The lines go with the text, and the rest moved too.
    const gone = picture([]);
    gone.fill(0, 0, W * 3 * 20);
    for (const copies of [
      page(moved, picture([])).pages["16x9"],
      page(gone).pages["16x9"],
      // The lines stand a few pixels lower: ink where the frame had none.
      page(picture([47, 157])).pages["16x9"],
      (async (_, frames) => frames.map(() => ({ why: "no page" }))) as PageCopies,
    ]) {
      const pages = { "16x9": copies };
      const r = await checkFloors({ film: spec, files: { "16x9": file }, pages });
      assert.deepEqual(
        r.findings.map((f) => f.ok),
        [null, true],
      );
    }
  });

  test("asks for a plain copy, once a frame, where something else differs from the frame", async () => {
    // Both lines go with the text, and so does something the page does not list.
    const other = two.slice();
    other.fill(0, 0, W * 3 * 20);
    const { pages, asked } = page(picture([]), two, [], other);
    const file = await video("unlisted-other", still(other));
    const r = await checkFloors({ film: spec, files: { "16x9": file }, pages });
    assert.deepEqual(
      r.findings.map((f) => f.ok),
      [false],
      JSON.stringify(r.findings),
    );
    assert.deepEqual(asked, ["text 1", "none 1"]);
    // A plain copy that is not the frame settles nothing.
    const not = page(picture([]), two, [], two).pages;
    const off = await checkFloors({ film: spec, files: { "16x9": file }, pages: not });
    assert.deepEqual(
      off.findings.map((f) => f.ok),
      [null, true],
    );
  });

  test("fails listed text whose pale halo showed art when it went", async () => {
    const file = await video("halo", still(two));
    // Unpainted, the letters leave ink beside where they stood: the art under their halo.
    const under = picture([47, 157]);
    const words = [40, 150].map((y) => ({
      kind: "text",
      tag: "div",
      label: "EEEEE",
      box: [0, y / H, 0.5, (y + 20) / H],
    }));
    const { pages } = page(under, under, words, two);
    const r = await checkFloors({ film: spec, files: { "16x9": file }, pages });
    assert.equal(r.ok, false, JSON.stringify(r.findings));
    assert.match(r.findings[0]?.message ?? "", /^"EEEEE/);
  });

  test("lets no couple of pixels beside a speck of a line turn it into doubt", async () => {
    const dot = (rgb: Uint8Array, x: number, y: number, w = 1, h = 1) => {
      for (let yy = y; yy < y + h; yy++) rgb.fill(30, (yy * W + x) * 3, (yy * W + x + w) * 3);
    };
    // Three T's, 3 px wide and 6 high, and the same ground with two stray pixels in the copy.
    const speck = picture([]);
    for (const x of [40, 45, 50]) {
      dot(speck, x, 40, 3, 1);
      dot(speck, x + 1, 40, 1, 6);
    }
    const text = picture([]);
    dot(text, 37, 40);
    dot(text, 37, 43);
    const file = await video("speck", still(speck));
    const { pages } = page(text, speck);
    const r = await checkFloors({ film: spec, files: { "16x9": file }, pages });
    assert.equal(r.ok, false, JSON.stringify(r.findings));
  });

  test("says what a copy was made without, whatever it found", async () => {
    const elements: PageCopy["elements"] = [];
    const made = page(two, two, elements);
    const copies: PageCopies = async (unpaint, frames, exec) =>
      (await made.pages["16x9"](unpaint, frames, exec)).map((c) => ({
        ...c,
        leftOut: "beats/a/x is left out",
      }));
    const file = await video("left-out", still(two));
    const r = await checkFloors({ film: spec, files: { "16x9": file }, pages: { "16x9": copies } });
    const said = r.findings.filter((f) => f.message === "beats/a/x is left out");
    assert.deepEqual(
      said.map((f) => f.ok),
      [true],
    );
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
    assert.doesNotMatch(r.findings[0]?.message ?? "", /-[\d.]+ px/);
  });

  test("a line that settles too small after an overshoot fails", async () => {
    // 33 px, up to 41 a third of a second later, then back to 36 to rest.
    const caps = (f: number) =>
      f < 16 ? 33 : f < 32 ? Math.min(41, 17 + f) : Math.max(36, 73 - f);
    const frames = Array.from({ length: 90 }, (_, f) => picture([100], caps(f)));
    const file = await video("overshoot", frames);
    const r = await checkFloors({ film: spec, files: { "16x9": file } });
    assert.equal(r.ok, false, JSON.stringify(r.findings));
    assert.match(r.findings[0]?.message ?? "", /^36 px cap/);
  });

  test("a line still under the floor at rest fails with its size at rest", async () => {
    const file = await video("short", reveal(30));
    const r = await checkFloors({ film: spec, files: { "16x9": file } });
    assert.equal(r.ok, false);
    assert.match(r.findings[0]?.message ?? "", /^30 px cap/);
  });
});

/** Every file under `dir`, links not followed, with its bytes. */
function held(dir: string): [string, string][] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e): [string, string][] => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return held(path);
    // The big file is left unread: nothing draws it, and it is made to be large.
    return e.isFile() && e.name !== "big" ? [[path, readFileSync(path, "utf8")]] : [];
  });
}

describe("a copy of a page is never written into the film", () => {
  const PAGE = "<html><body>the owner's own page</body></html>";
  /** Says on stderr how many links the copy holds and what its page reads, and fails. */
  const SPY =
    'echo "links=$(find "$(dirname "$2")" -type l | wc -l | tr -d " ") $(head -c 12 "$2")" >&2; exit 1';

  async function drawn(make: (film: string, outside: string) => void, stub = SPY) {
    const tmp = scratch("fv-page-links-");
    try {
      const film = join(tmp.dir, "film");
      const outside = join(tmp.dir, "outside");
      mkdirSync(join(film, "beat"), { recursive: true });
      mkdirSync(outside);
      writeFileSync(join(film, "film.json"), "{}");
      make(film, outside);
      const before = held(tmp.dir);
      const copies = pageCopies(
        () => ({
          film: filmBorder(film),
          project: join(film, "beat"),
          composition: "comps/index.html",
          frame: 0,
        }),
        { version: "x", fps: 30 },
        () => ["sh", "-c", stub, "sh"],
      );
      const [copy] = await copies("text", [0]);
      assert.deepEqual(held(tmp.dir), before);
      return copy && "why" in copy ? copy.why : "";
    } finally {
      tmp.cleanup();
    }
  }

  const pageIn = (dir: string) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "index.html"), PAGE);
  };

  test("a folder that is a link inside the film is copied as a folder", async () => {
    const why = await drawn((film) => {
      pageIn(join(film, "shared"));
      symlinkSync("../shared", join(film, "beat", "comps"));
    });
    assert.match(why, /links=0 <html><body>/);
  });

  test("a folder that is a link out of the film refuses the copy of a page in it", async () => {
    const why = await drawn((film, outside) => {
      pageIn(outside);
      symlinkSync(outside, join(film, "beat", "comps"));
    });
    assert.match(why, /\(beat\/comps is a link that leads outside the film/);
    assert.doesNotMatch(why, /links=/);
  });

  test("a link out of the film reached through a link refuses the copy of that page", async () => {
    const why = await drawn((film, outside) => {
      pageIn(outside);
      mkdirSync(join(film, "shared"));
      symlinkSync(join(outside, "index.html"), join(film, "shared", "index.html"));
      symlinkSync("../shared", join(film, "beat", "comps"));
    });
    assert.match(why, /\(beat\/comps\/index\.html is a link that leads outside the film/);
    assert.doesNotMatch(why, /links=/);
  });

  test("a link to more than a copy takes refuses it, and says so", async () => {
    const why = await drawn((film) => {
      pageIn(join(film, "beat", "comps"));
      // Sparse: it takes no room on disk.
      mkdirSync(join(film, "shared"));
      writeFileSync(join(film, "shared", "big"), "");
      truncateSync(join(film, "shared", "big"), 600 * 2 ** 20);
      symlinkSync("../shared", join(film, "beat", "link"));
    });
    assert.match(why, /could not be drawn again \(.*more than 512 MB/);
    assert.doesNotMatch(why, /links=/);
  });

  test("leaves the film's own cache out of the copy", async () => {
    const why = await drawn((film) => {
      pageIn(join(film, "beat", "comps"));
      mkdirSync(join(film, "beat", ".fv"));
      writeFileSync(join(film, "beat", ".fv", "frame.png"), "a frame");
    }, 'ls -a "$(dirname "$2")/.." | tr "\\n" " " >&2; exit 1');
    assert.match(why, /comps/);
    assert.doesNotMatch(why, /\.fv/);
  });

  test("says to free space when the disk is full", async () => {
    const why = await drawn(
      (film) => pageIn(join(film, "beat", "comps")),
      "echo 'Error: ENOSPC: no space left on device, write' >&2; exit 1",
    );
    assert.match(why, /the disk is full: free some space and check again/);
  });

  test("is made in the folder the engine empties at its start, while that engine lives", async () => {
    const home = scratch("fv-page-home-");
    const project = scratch("fv-page-project-");
    try {
      pageIn(join(project.dir, "comps"));
      const chunks = join(home.dir, "chunks.noindex");
      hyperframesRunner({ scratch: chunks });
      const where = async () => {
        const copies = pageCopies(
          () => ({
            film: filmBorder(project.dir),
            project: project.dir,
            composition: "comps/index.html",
            frame: 0,
          }),
          { version: "x", fps: 30 },
          () => ["sh", "-c", 'echo "at=$2" >&2; exit 1', "sh"],
        );
        const [copy] = await copies("text", [0]);
        return copy && "why" in copy ? copy.why : "";
      };
      assert.match(await where(), /chunks\.noindex\/fv-page-/);
      // An engine home that is gone is not made again.
      home.cleanup();
      assert.doesNotMatch(await where(), /chunks\.noindex/);
      assert.equal(existsSync(home.dir), false);
    } finally {
      home.cleanup();
      project.cleanup();
    }
  });

  test("a link that leads nowhere, or back to a folder that holds it, is not copied", async () => {
    for (const target of ["gone.png", "..", "."]) {
      const why = await drawn((film) => {
        pageIn(join(film, "beat", "comps"));
        symlinkSync(target, join(film, "beat", "link"));
      });
      assert.match(why, /links=0 <html><body>/, target);
    }
  });
});

describe("a line moved to where it rests, with a page", () => {
  /** A line whose cap on frame `f` is `cap(f)`, always under the floor of 40. */
  for (const [name, count, cap] of [
    ["between two samples", 60, (f: number) => Math.min(34, 20 + f / 2)],
    ["on the first frame", 45, (f: number) => Math.max(20, 34 - f / 2)],
    ["on the last frame", 21, (f: number) => 24 + f / 2],
    ["in a file shorter than a sample step", 24, (f: number) => Math.min(34, 23 + f / 2)],
  ] as const) {
    test(`is judged on a frame that was decoded: ${name}`, async () => {
      const frames = Array.from({ length: count }, (_, f) => picture([100], Math.round(cap(f))));
      const file = await video(`rest-${count}`, frames);
      const { pages } = page(picture([]));
      const r = await checkFloors({ film: spec, files: { "16x9": file }, pages });
      assert.equal(r.ok, false, JSON.stringify(r.findings));
      assert.match(r.findings[0]?.message ?? "", /^3[34] px cap/);
    });
  }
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
        () => ({
          film: filmBorder(project.dir),
          project: project.dir,
          composition: "index.html",
          frame: 0,
        }),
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

  /** A canvas of `w` by `h` at the top left of its row, painted by `js`. */
  const painted = (id: string, w: number, h: number, js: string) =>
    `<canvas id="${id}" width="${w}" height="${h}" style="position:absolute;left:0;top:0"></canvas><script>{const g=document.getElementById("${id}").getContext("2d");g.font="${BIG.slice(5)}";${js}}</script>`;
  const RINGS = `<svg width="200" height="40" fill="none" stroke="#fff" stroke-width="5"><circle cx="14" cy="20" r="11"/><circle cx="50" cy="20" r="11"/><circle cx="86" cy="20" r="11"/></svg>`;
  const OVER: [string, "drawn" | "untold", string][] = [
    ["rings under an empty canvas", "drawn", `${RINGS}${painted("a", 300, 60, "")}`],
    [
      "rings over a plain picture",
      "drawn",
      `<img src="data:image/svg+xml,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='9' height='9'><rect width='9' height='9' fill='#101010'/></svg>")}" style="position:absolute;width:300px;height:60px">${RINGS.replace("<svg ", '<svg style="position:relative" ')}`,
    ],
    [
      "letters a canvas cuts over a box",
      "untold",
      `<div style="width:300px;height:60px;background:#fff"></div>${painted("b", 300, 60, 'g.fillStyle="#101010";g.fillRect(0,0,300,60);g.globalCompositeOperation="destination-out";g.fillText("canvas words",12,42)')}`,
    ],
    [
      "marks a canvas draws",
      "untold",
      painted("c", 300, 60, 'g.fillStyle="#fff";g.fillText("canvas words",12,42)'),
    ],
    [
      // The box is most of the frame, so what is painted on it reads as ink.
      "letters a canvas paints in the ground's colour over a box",
      "untold",
      `<div style="margin-left:-40px;width:1080px;height:700px;background:#fff"></div>${painted("d", 300, 60, 'g.fillStyle="#101010";g.fillText("canvas words",52,42)')}`,
    ],
  ];

  test("a canvas or picture is a doubt only where it draws the line", {
    timeout: 240_000,
  }, async () => {
    const format = { ...smallFormat(1080, 1080), floors: { textPx: 50, labelCapPx: 50 } };
    // The last case changes what the frame's ground is, so it has a page of its own.
    for (const cases of [OVER.slice(0, 4), OVER.slice(4)]) {
      const project = scratch("fv-page-over-");
      const rows = cases.map(
        ([, , html], k) =>
          `<div style="position:absolute;left:40px;top:${top(k)}px;width:300px;height:60px">${html}</div>`,
      );
      writeFileSync(
        join(project.dir, "index.html"),
        `<!doctype html><html><body style="margin:0;background:#101010;color:#fff"><div id="root" data-composition-id="main" data-no-timeline data-start="0" data-duration="1" data-width="1080" data-height="1080" style="position:absolute;width:1080px;height:1080px;overflow:hidden">${rows.join("")}</div></body></html>`,
      );
      try {
        const copies = pageCopies(
          () => ({
            film: filmBorder(project.dir),
            project: project.dir,
            composition: "index.html",
            frame: 0,
          }),
          { version: VERSION, fps: 30 },
        );
        const [plain] = await copies("none", [0]);
        assert.ok(plain && "rgb" in plain, JSON.stringify(plain));
        const file = join(tmp.dir, "over.png");
        execFileSync("bunx", [
          `hyperframes@${VERSION}`,
          "snapshot",
          project.dir,
          ...["--at", "0", "--no-end", "--no-browser-gpu", "--output", join(project.dir, "shot")],
        ]);
        copyFileSync(join(project.dir, "shot", "frame-00-at-0s.png"), file);
        const r = await checkFloors({
          film: beatFilm({ a: 1 }, { "1x1": format }),
          files: { "1x1": file },
          every: 1,
          pages: { "1x1": copies },
        });
        const said = JSON.stringify(r.findings, null, 1);
        for (const [k, [name, what]] of cases.entries()) {
          const inRow = (ok: boolean | null) =>
            r.findings
              .filter((f) => f.ok === ok)
              .flatMap((f) => [...f.message.matchAll(/ at \d+,(\d+) \(/g)].map((m) => Number(m[1])))
              .some((y) => y >= top(k) - 10 && y < top(k) + 90);
          assert.equal(inRow(false), false, `${name} fails: ${said}`);
          assert.equal(inRow(null), what === "untold", `${name}: ${said}`);
        }
        const drawn = cases.filter(([, what]) => what === "drawn").length;
        if (drawn > 0) assert.match(said, /under the floor drawn, not text/);
      } finally {
        project.cleanup();
      }
    }
  });

  /** Judges one page of 300x60 rows, `gap` apart; says what each row was called. */
  async function called(name: string, htmls: string[]): Promise<{ rows: string[]; said: string }> {
    const project = scratch(`fv-page-${name}-`);
    const rows = htmls.map(
      (html, k) =>
        `<div style="position:absolute;left:40px;top:${top(k) - 10 * k}px;width:300px;height:60px">${html}</div>`,
    );
    writeFileSync(
      join(project.dir, "index.html"),
      `<!doctype html><html><body style="margin:0;background:#101010;color:#fff"><div id="root" data-composition-id="main" data-no-timeline data-start="0" data-duration="1" data-width="1080" data-height="1080" style="position:absolute;width:1080px;height:1080px;overflow:hidden">${rows.join("")}</div></body></html>`,
    );
    try {
      const copies = pageCopies(
        () => ({
          film: filmBorder(project.dir),
          project: project.dir,
          composition: "index.html",
          frame: 0,
        }),
        { version: VERSION, fps: 30 },
      );
      execFileSync("bunx", [
        `hyperframes@${VERSION}`,
        "snapshot",
        project.dir,
        ...["--at", "0", "--no-end", "--no-browser-gpu", "--output", join(project.dir, "shot")],
      ]);
      const file = join(tmp.dir, `${name}.png`);
      copyFileSync(join(project.dir, "shot", "frame-00-at-0s.png"), file);
      const format = { ...smallFormat(1080, 1080), floors: { textPx: 50, labelCapPx: 50 } };
      const r = await checkFloors({
        film: beatFilm({ a: 1 }, { "1x1": format }),
        files: { "1x1": file },
        every: 1,
        pages: { "1x1": copies },
      });
      const found = htmls.map((_, k) =>
        r.findings
          .filter((f) => f.ok !== true)
          .flatMap((f) =>
            [...f.message.matchAll(/ at \d+,(\d+) \(/g)]
              .filter((m) => Math.floor((Number(m[1]) - 10) / 100) === k)
              .map(() => (f.ok === false ? "fails" : "untold")),
          )
          .join(),
      );
      return { rows: found, said: JSON.stringify(r.findings, null, 1) };
    } finally {
      project.cleanup();
    }
  }

  const PUNCH =
    'g.fillStyle="#101010";g.fillRect(0,0,300,60);g.globalCompositeOperation="destination-out";g.fillText("canvas words",12,42)';
  const PANE = '<div style="width:300px;height:60px;background:#fff"></div>';
  const HOLES = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='300' height='60'><defs><mask id='m'><rect width='300' height='60' fill='#fff'/><text x='12' y='42' font-family='Arial' font-weight='bold' font-size='34' fill='#000'>canvas words</text></mask></defs><rect width='300' height='60' fill='#101010' mask='url(#m)'/></svg>`)}`;
  const cut = (id: string, style = "", attr = "") =>
    painted(id, 300, 60, PUNCH).replace(
      'style="position:absolute;left:0;top:0"',
      `${attr} style="position:absolute;left:0;top:0;${style}"`,
    );
  /** Small letters cut out of a canvas or a picture over a box, held on to in one way or another. */
  const HELD: [string, string][] = [
    ["a transition", cut("a", "visibility:visible;transition:all 5s")],
    [
      "an animation",
      `<style>@keyframes k{from{visibility:visible}to{visibility:visible}}</style>${cut("b", "animation:k 1s both")}`,
    ],
    [
      "a style written each frame",
      `${cut("c")}<script>(()=>{const c=document.getElementById("c");const f=()=>{c.style.cssText="position:absolute;left:0;top:0;visibility:visible";requestAnimationFrame(f)};f();addEventListener("load",f)})()</script>`,
    ],
    [
      "an important style written each frame",
      `${cut("d")}<script>(()=>{const c=document.getElementById("d");const f=()=>{c.style.setProperty("visibility","visible","important");requestAnimationFrame(f)};f();addEventListener("load",f)})()</script>`,
    ],
    ["data-layout-check", cut("e", "", 'data-layout-check="ignore"')],
    ["a caption stage", `<div class="caption-layer">${cut("f")}</div>`],
    [
      "a shadow root",
      `<div id="h" style="position:absolute;left:0;top:0"></div><script>{const r=document.getElementById("h").attachShadow({mode:"open"});const c=document.createElement("canvas");c.width=300;c.height=60;r.append(c);const g=c.getContext("2d");g.font="${BIG.slice(5)}";${PUNCH}}</script>`,
    ],
    [
      "an svg image",
      `<svg width="300" height="60" style="position:absolute;left:0;top:0"><image width="300" height="60" href="${HOLES}"/></svg>`,
    ],
    [
      "an image input",
      `<input type="image" style="position:absolute;left:0;top:0" src="${HOLES}">`,
    ],
    [
      "a used image",
      `<svg width="300" height="60" style="position:absolute;left:0;top:0"><defs><image id="u" width="300" height="60" href="${HOLES}"/></defs><use href="#u"/></svg>`,
    ],
    [
      "a picture with a transition",
      `<img style="position:absolute;left:0;top:0;visibility:visible;transition:visibility 60s" src="${HOLES}">`,
    ],
  ];

  test("letters cut out of a canvas or a picture never pass, however it is held", {
    timeout: 240_000,
  }, async () => {
    const { rows, said } = await called(
      "held",
      HELD.map(([, html]) => PANE + html),
    );
    for (const [k, [name]] of HELD.entries()) assert.equal(rows[k], "untold", `${name}: ${said}`);
  });

  /** Drawn rings, over grounds a canvas or a picture gives. */
  const ABOVE = RINGS.replace("<svg ", '<svg style="position:relative" ');

  test("a drawn icon passes over a mid-tone picture or canvas", {
    timeout: 240_000,
  }, async () => {
    const whole = "position:absolute;left:-40px;top:-10px;width:1080px;height:1080px";
    const flat = (fill: string) =>
      `<img style="${whole}" src="data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='9' height='9'><rect width='9' height='9' fill='${fill}'/></svg>`)}">`;
    const paint = `<canvas id="m" width="1080" height="1080" style="${whole}"></canvas><script>{const g=document.getElementById("m").getContext("2d");g.fillStyle="#506070";g.fillRect(0,0,1080,1080)}</script>`;
    for (const ground of [flat("#303840"), flat("#506070"), paint]) {
      const { rows, said } = await called("ground", [ground + ABOVE]);
      assert.deepEqual(rows, [""], said);
      assert.match(said, /1 under the floor drawn, not text/);
    }
  });

  test("text whose paint takes its time still fails", {
    timeout: 240_000,
  }, async () => {
    const { rows, said } = await called("slow", [
      `<div style="${BIG};-webkit-text-fill-color:#fff;transition:-webkit-text-fill-color 5s">SLOW WORDS</div>`,
    ]);
    assert.deepEqual(rows, ["fails"], said);
  });

  test("a drawing caught in a transition is not called text", { timeout: 240_000 }, async () => {
    // It stands at its start in the frame; a copy that stopped the transition has it at its end.
    const { rows, said } = await called("moving", [
      `<div id="mv" style="width:max-content;transition:transform 1s">${RINGS}</div><script>addEventListener("load",()=>{document.getElementById("mv").style.transform="translateX(500px)"})</script>`,
    ]);
    assert.deepEqual(rows, ["untold"], said);
  });

  test("a small line passes once it is enlarged by the factor it is told", {
    timeout: 240_000,
  }, async () => {
    const texts: [string, number][] = [
      ["5000 GRAINS", 34],
      ["No. 17", 40],
      ["Counted", 17],
      ["sums are mean", 40],
      ["seen on seven runs", 23],
    ];
    const html = (sizes: number[]) =>
      texts.map(
        ([words], k) =>
          `<div style="width:max-content;white-space:nowrap;font:${sizes[k]}px/60px Arial">${words}</div>`,
      );
    const first = await called("factor", html(texts.map(([, size]) => size)));
    assert.deepEqual(
      first.rows,
      texts.map(() => "fails"),
      first.said,
    );
    // The largest factor a line is told, which is the one for capitals.
    const factors = (JSON.parse(first.said) as { ok: boolean; message: string }[])
      .flatMap((f) => (f.ok === false ? f.message.split("; ") : []))
      .flatMap((m) => {
        const y = m.match(/ at \d+,(\d+) \(/);
        const told = [...m.matchAll(/([\d.]+) times|, ([\d.]+) if/g)].map((t) =>
          Number(t[1] ?? t[2]),
        );
        return y ? [[Math.floor((Number(y[1]) - 10) / 100), Math.max(...told)] as const] : [];
      });
    const by = new Map(factors);
    const next = await called(
      "factor-again",
      html(texts.map(([, size], k) => size * (by.get(k) ?? 1))),
    );
    assert.deepEqual(
      next.rows,
      texts.map(() => ""),
      `${first.said}\n${next.said}`,
    );
  });

  /** Letters cut out of, or laid on, a box or a simple shape, which its copy must keep. */
  const CUT = "M4 4h6v11h8v-11h6v28h-6v-11h-8v11h-6zM32 4h20v6h-7v22h-6v-22h-7z";
  const BOX = "width:90px;height:40px;background-color:#fff";
  const MASK = `url(&quot;data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='90' height='40'><path d='${CUT}'/></svg>`)}&quot;)`;
  const rect = (more: string) =>
    `<svg width="90" height="40"><rect width="90" height="40" fill="#fff" ${more}/></svg>`;
  const SHAPES: [string, "kept" | "gone", string][] = [
    ["a rect clipped by text", "kept", rect('clip-path="url(#ct)"')],
    ["a rect clipped by outlines", "kept", rect('clip-path="url(#cp)"')],
    ["a rect filled with a pattern", "kept", rect('style="fill:url(#pt)"')],
    ["a clip path", "kept", `<div style="${BOX};clip-path:path('${CUT}')"></div>`],
    ["a mask", "kept", `<div style="${BOX};-webkit-mask-image:${MASK}"></div>`],
    [
      "an ancestor's clip",
      "kept",
      `<div style="clip-path:path('${CUT}')"><div style="${BOX}"></div></div>`,
    ],
    [
      "a child cut out of its parent's colour",
      "kept",
      `<div style="background-color:#fff"><div style="${BOX};background-color:inherit;clip-path:path('${CUT}')"></div></div>`,
    ],
    [
      "shadows for pixels",
      "kept",
      `<div style="width:6px;height:6px;box-shadow:0 0 #fff,12px 0 #fff,24px 0 #fff,12px 12px #fff"></div>`,
    ],
    ["a filtered box", "kept", `<div style="${BOX};filter:blur(1px)"></div>`],
    ["a box", "gone", `<div style="${BOX}"></div>`],
    ["a box with one shadow", "gone", `<div style="${BOX};box-shadow:4px 4px #fff"></div>`],
    ["a rect", "gone", rect("")],
  ];

  test("only what nothing gives another outline is unpainted", { timeout: 120_000 }, async () => {
    const project = scratch("fv-page-shapes-");
    const rows = SHAPES.map(
      ([, , html], k) =>
        `<div style="position:absolute;left:40px;top:${20 + 80 * k}px;width:200px">${html}</div>`,
    );
    const defs = `<svg width="0" height="0" style="position:absolute"><clipPath id="ct"><text y="34" style="${BIG}">Clip</text></clipPath><clipPath id="cp"><path d="${CUT}"/></clipPath><pattern id="pt" width="90" height="40" patternUnits="userSpaceOnUse"><path d="${CUT}" fill="#fff"/></pattern></svg>`;
    // The ground has a picture of its own, which does not keep what stands on it.
    writeFileSync(
      join(project.dir, "index.html"),
      `<!doctype html><html><body style="margin:0;background:#101010"><div id="root" data-composition-id="main" data-start="0" data-duration="1" data-width="1080" data-height="1080" style="position:absolute;width:1080px;height:1080px;background:linear-gradient(#101010,#111)">${defs}${rows.join("")}</div></body></html>`,
    );
    try {
      const copies = pageCopies(
        () => ({
          film: filmBorder(project.dir),
          project: project.dir,
          composition: "index.html",
          frame: 0,
        }),
        { version: VERSION, fps: 30 },
      );
      const [whole] = await copies("text", [0]);
      const [bare] = await copies("shapes", [0]);
      assert.ok(whole && bare && "rgb" in whole && "rgb" in bare, JSON.stringify([whole, bare]));
      /** The pale pixels of a row. */
      const pale = ({ rgb, w }: PageCopy, k: number) => {
        let n = 0;
        for (let y = 10 + 80 * k; y < 90 + 80 * k; y++)
          for (let x = 30; x < 260; x++) if ((rgb[3 * (y * w + x)] ?? 0) > 128) n++;
        return n;
      };
      for (const [k, [name, what]] of SHAPES.entries()) {
        const before = pale(whole, k);
        assert.ok(before > 50, `${name} is not drawn`);
        assert.equal(pale(bare, k), what === "kept" ? before : 0, name);
      }
    } finally {
      project.cleanup();
    }
  });
});
