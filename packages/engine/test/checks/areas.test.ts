/**
 * The areas a beat names as seen and not read (`glanceAreas`, D119): what they leave out of the
 * text floor, what they never do, and what the report says of each.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, describe } from "node:test";
import type { Beat, BeatFilm, GlanceArea } from "@framevise/spec";
import { checkFloors } from "../../src/checks/floors.ts";
import { type PlacedArea, placedAreas } from "../../src/checks/reading.ts";
import { runChecks } from "../../src/checks/run.ts";
import { readFilm } from "../../src/film/index.ts";
import type { PageCopies, PageCopy } from "../../src/jobs/page-copies.ts";
import { beat, beatRef, film } from "../cues/film.ts";
import { test } from "../helpers/deadline.ts";
import { ffmpeg, scratch, smallFormat } from "../media/fixtures.ts";

const tmp = scratch("fv-areas-");
after(tmp.cleanup);

const W = 480;
const H = 270;
const FPS = 30;

/** A light frame with a row of 20 px capital E's (under the 40 px floor) at each of `at`. */
function picture(top = 40, letters = 5, lefts = [40], tops = [top]): Uint8Array {
  const rgb = new Uint8Array(W * H * 3).fill(225);
  const rect = (x: number, y: number, w: number, h: number) => {
    for (let yy = y; yy < y + h; yy++) rgb.fill(30, (yy * W + x) * 3, (yy * W + x + w) * 3);
  };
  for (const left of lefts) {
    for (const y of tops) {
      for (let k = 0; k < letters; k++) {
        const x = left + k * 17;
        rect(x, y, 3, 20);
        for (const at of [0, 10, 17]) rect(x, y + at, 12, 3);
      }
    }
  }
  return rgb;
}

/**
 * "HEHE" in block capitals as wide as tall, 36 px: under the floor only if it is all capitals.
 */
function doubtful(): Uint8Array {
  const rgb = new Uint8Array(W * H * 3).fill(230);
  const unit = 36 / 8;
  const rect = (at: number, [x, y, w, h]: number[]) => {
    const [x0, x1] = [
      at + Math.round((x ?? 0) * unit),
      at + Math.round(((x ?? 0) + (w ?? 0)) * unit),
    ];
    const [y0, y1] = [
      40 + Math.round((y ?? 0) * unit),
      40 + Math.round(((y ?? 0) + (h ?? 0)) * unit),
    ];
    for (let yy = y0; yy < y1; yy++) rgb.fill(30, (yy * W + x0) * 3, (yy * W + x1) * 3);
  };
  const H_ = [
    [0, 0, 1.2, 8],
    [5.2, 0, 1.2, 8],
    [0, 3.5, 6.4, 1],
  ];
  const E = [
    [0, 0, 1.2, 8],
    [0, 0, 6, 1.2],
    [0, 3.4, 5, 1.2],
    [0, 6.8, 6, 1.2],
  ];
  for (const [k, letter] of [H_, E, H_, E].entries()) for (const r of letter) rect(40 + k * 38, r);
  return rgb;
}

async function video(path: string, seconds: number, ...shown: Uint8Array[]): Promise<string> {
  mkdirSync(dirname(path), { recursive: true });
  const raw = `${path}.rgb`;
  // Each picture shown for a second; the one of E's when none is given.
  const stills = shown.length > 0 ? shown : [picture()];
  writeFileSync(raw, Buffer.concat(stills.flatMap((s) => Array.from({ length: FPS }, () => s))));
  await ffmpeg([
    ...["-stream_loop", String(seconds / stills.length - 1), "-f", "rawvideo", "-pix_fmt", "rgb24"],
    ...["-s", `${W}x${H}`, "-r", String(FPS), "-i", raw],
    ...["-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p", path],
  ]);
  return path;
}

const spec = { formats: { "16x9": smallFormat(W, H) } };
/** The line stands at 40,40 and is 80 by 20. */
const AROUND = { x: 30, y: 30, w: 100, h: 40 };

const area = (change: Partial<PlacedArea> = {}): PlacedArea => ({
  beat: "b1",
  index: 0,
  from: 0,
  to: FPS,
  box: AROUND,
  reason: "a drawn editor",
  ...change,
});

describe("checkFloors with glanceAreas", () => {
  const judge = async (areas: PlacedArea[], pages?: PageCopies, shown?: string) => {
    const file = shown ?? (await video(join(tmp.dir, "line.mp4"), 1));
    return checkFloors({
      film: spec,
      files: { "16x9": file },
      areas: { "16x9": areas },
      ...(pages ? { pages: { "16x9": pages } } : {}),
    });
  };

  test("leaves out a line wholly inside, and lists the area with its reason", async () => {
    const r = await judge([area()]);
    assert.equal(r.ok, true, JSON.stringify(r.findings));
    const listed = r.findings.find((f) => f.note?.startsWith("seen, not read"));
    assert.match(
      listed?.message ?? "",
      /^glanceAreas 0 of beat b1, "a drawn editor": 30,30 \(100x40\) from 0\.00 s to 1\.00 s left 1 different text under the floor out; words not read: its page/,
    );
  });

  test("counts texts, not the places they were seen in", async () => {
    const file = await video(
      join(tmp.dir, "moving.mp4"),
      3,
      picture(40),
      picture(80),
      picture(120),
    );
    const box = { x: 30, y: 30, w: 100, h: 120 };
    const said = async (pages?: PageCopies) => {
      const r = await checkFloors({
        film: spec,
        files: { "16x9": file },
        areas: { "16x9": [area({ box, to: 3 * FPS })] },
        ...(pages ? { pages: { "16x9": pages } } : {}),
      });
      return r.findings.find((f) => f.note)?.message ?? "";
    };
    // By its ink, one text in three places.
    assert.match(await said(), /left 1 different text under/);
    // By the page's words, two texts in three places.
    const pages: PageCopies = async (_unpaint, frames) =>
      frames.map((frame) => {
        const label = frame === 45 ? "two" : "one";
        const elements = [{ kind: "text", tag: "div", label, box: [0, 0, 1, 1] }];
        return { rgb: picture(), w: W, h: H, elements };
      });
    assert.match(await said(pages), /left 2 different texts under .* with the words "one", "two"$/);
  });

  test("gives no warning of capitals inside an area", async () => {
    const file = await video(join(tmp.dir, "capitals.mp4"), 1, doubtful());
    const judged = async (areas: PlacedArea[]) =>
      (
        await checkFloors({ film: spec, files: { "16x9": file }, areas: { "16x9": areas } })
      ).findings.filter((f) => f.note === "not certain").length;
    assert.equal(await judged([]), 1);
    assert.equal(await judged([area({ box: { x: 30, y: 30, w: 200, h: 60 } })]), 0);
  });

  test("fails a line the area only touches", async () => {
    const r = await judge([area({ box: { ...AROUND, w: 60 } })]);
    assert.equal(r.ok, false);
    assert.match(r.findings[0]?.message ?? "", /20 px cap at 40,40/);
    assert.match(r.findings.at(-1)?.message ?? "", /left 0 different texts/);
  });

  test("fails a line seen when its area is not up", async () => {
    const r = await judge([area({ from: 20 })]);
    assert.equal(r.ok, false);
  });

  test("names the words its page lists there", async () => {
    const words = { kind: "text", tag: "div", label: "npm run dev", box: [0, 0.1, 0.4, 0.25] };
    const pages: PageCopies = async (_unpaint, frames) =>
      frames.map(() => ({ rgb: picture(), w: W, h: H, elements: [words] }));
    const r = await judge([area()], pages);
    assert.match(r.findings.find((f) => f.note)?.message ?? "", /with the words "npm run dev"$/);
  });

  test("counts two texts that differ only after their 60th character, and names them apart", async () => {
    const file = await video(join(tmp.dir, "long.mp4"), 3, picture(40), picture(80), picture(120));
    const start = "the same opening words ".repeat(3);
    const alone = "another long text of this screen, seen once and cut: ".repeat(2);
    const labels: Record<number, string> = {
      15: `${start}one`,
      45: `${start}two`,
      75: alone,
    };
    const pages: PageCopies = async (_unpaint, frames) =>
      frames.map((frame) => {
        const elements = [{ kind: "text", tag: "div", label: labels[frame], box: [0, 0, 1, 1] }];
        return { rgb: picture(), w: W, h: H, elements } as PageCopy;
      });
    const box = { x: 30, y: 30, w: 100, h: 120 };
    const r = await checkFloors({
      film: spec,
      files: { "16x9": file },
      areas: { "16x9": [area({ box, to: 3 * FPS })] },
      pages: { "16x9": pages },
    });
    const said = r.findings.find((f) => f.note)?.message ?? "";
    // The two that a cut would make one show where they differ; the other stays cut.
    const apart = (end: string) => `${start.slice(0, 19)}…${start.slice(-20)}${end}`;
    const names = [apart("one"), apart("two"), `${alone.slice(0, 59)}…`];
    const listed = names.map((n) => JSON.stringify(n)).join(", ");
    assert.ok(
      said.endsWith(`left 3 different texts under the floor out, with the words ${listed}`),
      said,
    );
  });

  /** The area's line for stills of a second each, the page listing `copies[i]` on the i-th. */
  const listedOver = async (
    name: string,
    stills: Uint8Array[],
    copies: (PageCopy["elements"] | { why: string })[],
  ) => {
    const seconds = stills.length;
    const file = await video(join(tmp.dir, `${name}.mp4`), seconds, ...stills);
    const pages: PageCopies = async (_unpaint, frames) =>
      frames.map((frame) => {
        const listed = copies[Math.floor(frame / FPS)] ?? [];
        return "why" in listed ? listed : { rgb: picture(), w: W, h: H, elements: listed };
      });
    const box = { x: 5, y: 5, w: 470, h: 260 };
    const r = await checkFloors({
      film: spec,
      files: { "16x9": file },
      areas: { "16x9": [area({ box, to: seconds * FPS })] },
      pages: { "16x9": pages },
    });
    return r.findings.find((f) => f.note)?.message ?? "";
  };
  const text = (label: string, box = [0, 0, 1, 1]) => ({ kind: "text", tag: "div", label, box });
  const moving = [picture(40), picture(80), picture(120)];

  test("shows where two long texts differ, far into them", async () => {
    const head = "a sentence of the screen that goes on ".repeat(6);
    const tail = " and then goes on for a while after it".repeat(4);
    const said = await listedOver("middle", moving.slice(0, 2), [
      [text(`${head}alpha${tail}`)],
      [text(`${head}omega${tail}`)],
    ]);
    const apart = (word: string) =>
      JSON.stringify(`${head.slice(0, 19)}…${head.slice(-20)}${word}${tail.slice(0, 14)}…`);
    assert.ok(said.endsWith(`with the words ${apart("alpha")}, ${apart("omega")}`), said);
  });

  test("stays short with 5000 labels on a line", async () => {
    const label = "x".repeat(110);
    const line = (end: string) =>
      Array.from({ length: 5000 }, (_, i) => text(i === 4999 ? `${label}${end}` : label));
    const said = await listedOver("stacked", moving.slice(0, 2), [line("W"), line("M")]);
    assert.ok(said.length < 400, `${said.length} characters`);
    assert.match(said, /left 2 different texts .*x{20}W", ".*x{20}M"$/);
  });

  test("numbers two look-alikes whose shown parts are the same", async () => {
    const said = await listedOver(
      "runs",
      moving,
      [200, 250, 300].map((n) => [text(`${"a".repeat(n)}b`)]),
    );
    const shown = JSON.stringify(`${"a".repeat(19)}…${"a".repeat(20)}b`);
    assert.ok(said.includes(`${shown}, ${shown} (2), `), said);
  });

  test("keeps a text that could not be read apart from one with no words", async () => {
    const stills = [picture(40), picture(80, 3), picture(120, 7)];
    const full = { why: "disk full" };
    assert.match(
      await listedOver("unread", stills, [[text("one")], full, []]),
      /left 3 different texts under the floor out, with the words "one" and 1 the page has no words for and 1 whose words were not read: disk full$/,
    );
    assert.match(
      await listedOver("unnamed", stills.slice(1), [full, []]),
      /left 2 different texts under the floor out; no words there for 1, and words not read for 1: disk full$/,
    );
  });

  test("counts past twenty names and the texts with no words together", async () => {
    const lefts = [20, 180, 340];
    const tops = Array.from({ length: 8 }, (_, i) => 12 + i * 32);
    const cells = lefts.flatMap((x) => tops.map((y) => [x, y] as const));
    // Every place but the last has its own words.
    const elements = cells
      .slice(0, -1)
      .map(([x, y], i) => text(`word ${i}`, [x / W, y / H, (x + 80) / W, (y + 20) / H]));
    const said = await listedOver("many", [picture(12, 5, lefts, tops)], [elements]);
    assert.match(
      said,
      /left 24 different texts .*, "word \d+" and 3 more and 1 the page has no words for$/,
    );
    assert.equal(said.match(/"word \d+"/g)?.length, 20);
  });

  /** What the list says, at its end, of a name the page's tool cut. */
  const MORE_THAN_ONE = "; a text over 120 characters may stand for more than one";
  /** A label of over 120 characters as the page's tool gives it. */
  const toolCut = (start: string) => `${start.repeat(119).slice(0, 119)}…`;

  test("says once that a name the page's tool cut may stand for more than one text", async () => {
    const said = await listedOver("toolcut", moving.slice(0, 2), [
      [text(toolCut("a"))],
      [text(toolCut("b"))],
    ]);
    assert.match(said, /left 2 different texts /);
    assert.ok(said.endsWith(MORE_THAN_ONE), said);
    assert.equal(said.split(MORE_THAN_ONE).length, 2, said);
  });

  test("says it also when the cut name is among the ones only counted", async () => {
    const lefts = [20, 180, 340];
    const tops = Array.from({ length: 7 }, (_, i) => 12 + i * 32);
    const cells = lefts.flatMap((x) => tops.map((y) => [x, y] as const));
    // 21 places; the one read last is the cut one, past the twenty named.
    const elements = cells.map(([x, y]) => {
      const last = x === lefts.at(-1) && y === tops.at(-1);
      const label = last ? toolCut("z") : `word ${x} ${y}`;
      return text(label, [x / W, y / H, (x + 80) / W, (y + 20) / H]);
    });
    const said = await listedOver("toolcut-more", [picture(12, 5, lefts, tops)], [elements]);
    assert.ok(!said.includes("zzz"), said);
    assert.ok(said.endsWith(` and 1 more${MORE_THAN_ONE}`), said);
  });

  test("says nothing of it for a label of exactly 120 characters the tool did not cut", async () => {
    const said = await listedOver("whole", moving.slice(0, 1), [[text("a".repeat(120))]]);
    assert.ok(said.endsWith(`with the words "${"a".repeat(59)}…"`), said);
  });

  test("says how many texts the page has no words for, after the names", async () => {
    const two = picture(40);
    two.set(picture(150).subarray(150 * W * 3, 170 * W * 3), 150 * W * 3);
    const file = await video(join(tmp.dir, "canvas.mp4"), 1, two);
    const elements = [
      { kind: "text", tag: "div", label: "npm run dev", box: [0, 0.1, 0.4, 0.25] },
      { kind: "media", tag: "canvas", label: null, box: [0, 0.5, 0.4, 0.7] },
    ];
    const pages: PageCopies = async (_unpaint, frames) =>
      frames.map(() => ({ rgb: two, w: W, h: H, elements }));
    const r = await judge([area({ box: { x: 30, y: 30, w: 100, h: 150 } })], pages, file);
    assert.match(
      r.findings.find((f) => f.note)?.message ?? "",
      /left 2 different texts under the floor out, with the words "npm run dev" and 1 the page has no words for$/,
    );
  });
});

let made = 0;

/** A film of two 1 s beats; `areas` go to each beat's `glanceAreas`. */
function folder(areas: Record<string, GlanceArea[]>): string {
  const dir = join(tmp.dir, `film${made++}`);
  const f: BeatFilm = film([beatRef("b1", 1), beatRef("b2", 1)], { formats: ["16x9"] });
  f.formats = spec.formats;
  const put = (path: string, value: unknown) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), JSON.stringify(value));
  };
  put("film.json", f);
  put("timeline/words.json", [{ id: "w1", text: "go", start: 0.2, end: 0.4 }]);
  for (const id of ["b1", "b2"]) {
    const own: Beat = {
      ...beat(id, { cues: { ticks: [{ t: 0.1 }] } }),
      ...(areas[id] ? { glanceAreas: areas[id] } : {}),
    };
    put(`beats/${id}/beat.json`, { ...own, roots: { "16x9": `beats/${id}/16x9.html` } });
  }
  return dir;
}

const named = (change: Partial<GlanceArea> = {}): GlanceArea => ({
  box: { "16x9": AROUND },
  glance: "a drawn editor",
  ...change,
});
const placed = (areas: Record<string, GlanceArea[]>) =>
  placedAreas(readFilm(folder(areas)), "16x9");

describe("placedAreas", () => {
  test("takes the whole beat when no time is named, else the beat's own seconds", () => {
    const { areas, said } = placed({
      b2: [named(), named({ from: { t: 0.2 }, to: { t: 0.5 } })],
    });
    assert.deepEqual(
      areas.map((a) => [a.from, a.to]),
      [
        [30, 60],
        [36, 45],
      ],
    );
    // Half the film's time, and a small box: nothing to warn of.
    assert.deepEqual(said, []);
  });

  test("holds an area to its beat's end", () => {
    const { areas } = placed({ b1: [named({ to: { t: 5 } })] });
    assert.deepEqual(
      areas.map((a) => [a.from, a.to]),
      [[0, 30]],
    );
  });

  test("says of an area with no box for the format what to add", () => {
    const { areas, said } = placed({ b1: [named({ box: {} })] });
    assert.deepEqual(areas, []);
    assert.deepEqual(
      said.map((f) => [f.ok, f.subject, f.note]),
      [[true, "b1 glanceAreas 0", "no box for this format"]],
    );
    assert.match(
      said[0]?.message ?? "",
      /has no box for 16x9.*add `box\."16x9"` with x, y, w and h/,
    );
  });

  test("says of an area that is never up, or whose time cannot be told", () => {
    const { areas, said } = placed({
      b1: [
        named({ from: { t: 0.5 }, to: { t: 0.5 } }),
        named({ to: { mark: "beat:b1.cue:ticks" } }),
      ],
    });
    assert.deepEqual(areas, []);
    assert.deepEqual(
      said.map((f) => f.ok),
      [false, null],
    );
    assert.match(
      said[1]?.message ?? "",
      /glanceAreas 1 leaves nothing out: its `to` cannot be told/,
    );
  });

  test("warns of boxes that together cover over half of the frame", () => {
    const half = (x: number) => named({ box: { "16x9": { x, y: 0, w: 140, h: H } } });
    const { said } = placed({ b1: [half(0), half(300)] });
    assert.equal(said.length, 1);
    assert.equal(said[0]?.ok, true);
    assert.match(
      said[0]?.message ?? "",
      /^WARNING: glanceAreas leave 58 % of the frame at 0\.00 s out/,
    );
  });

  test("warns of areas on for over half of the film's time", () => {
    const { said } = placed({ b1: [named()], b2: [named({ to: { t: 0.2 } })] });
    assert.match(said[0]?.message ?? "", /60 % of the film's time \(2 of 2 scenes\)/);
  });
});

describe("runChecks floors with glanceAreas", () => {
  // The beat's render starts at its own 0: the area of b2 must be shifted with it.
  test("applies a beat's area to its own render and to the finished film", {
    timeout: 60_000,
  }, async () => {
    const areas = { b2: [named({ from: { t: 0.2 } })] };
    for (const [path, seconds] of [
      ["beats/b2/renders/b2-16x9.mp4", 1],
      ["film/renders/cue-test-16x9.mp4", 2],
    ] as const) {
      const dir = folder(areas);
      await video(join(dir, path), seconds);
      const [r] = await runChecks(readFilm(dir), ["floors"]);
      const listed = r?.findings.find((f) => f.subject === "b2 glanceAreas 0");
      assert.match(listed?.message ?? "", /left 1 different text under the floor out/, path);
      // The film's first second has no area: the same line fails there.
      const failed = r?.findings.filter((f) => f.ok === false) ?? [];
      assert.deepEqual(
        failed.map((f) => f.subject),
        seconds === 2 ? ["frame 15"] : [],
        path,
      );
    }
  });
});
