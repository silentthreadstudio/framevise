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
import type { PageCopies } from "../../src/jobs/hyperframes.ts";
import { beat, beatRef, film } from "../cues/film.ts";
import { test } from "../helpers/deadline.ts";
import { ffmpeg, scratch, smallFormat } from "../media/fixtures.ts";

const tmp = scratch("fv-areas-");
after(tmp.cleanup);

const W = 480;
const H = 270;
const FPS = 30;

/** A light frame with a row of five 20 px capital E's (under the 40 px floor) at 40,`top`. */
function picture(top = 40): Uint8Array {
  const rgb = new Uint8Array(W * H * 3).fill(225);
  const rect = (x: number, y: number, w: number, h: number) => {
    for (let yy = y; yy < y + h; yy++) rgb.fill(30, (yy * W + x) * 3, (yy * W + x + w) * 3);
  };
  for (let k = 0; k < 5; k++) {
    const x = 40 + k * 17;
    rect(x, top, 3, 20);
    for (const at of [0, 10, 17]) rect(x, top + at, 12, 3);
  }
  return rgb;
}

async function video(path: string, seconds: number): Promise<string> {
  mkdirSync(dirname(path), { recursive: true });
  const raw = `${path}.rgb`;
  writeFileSync(raw, picture());
  await ffmpeg([
    ...["-stream_loop", String(seconds * FPS - 1), "-f", "rawvideo", "-pix_fmt", "rgb24"],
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
  const judge = async (areas: PlacedArea[], pages?: PageCopies) => {
    const file = await video(join(tmp.dir, "line.mp4"), 1);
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
      /^glanceAreas 0 of beat b1, "a drawn editor": 30,30 \(100x40\) from 0\.00 s to 1\.00 s left 1 line under the floor out; words not read: its page/,
    );
  });

  test("fails a line the area only touches", async () => {
    const r = await judge([area({ box: { ...AROUND, w: 60 } })]);
    assert.equal(r.ok, false);
    assert.match(r.findings[0]?.message ?? "", /20 px cap at 40,40/);
    assert.match(r.findings.at(-1)?.message ?? "", /left 0 lines/);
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
      assert.match(listed?.message ?? "", /left 1 line under the floor out/, path);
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
