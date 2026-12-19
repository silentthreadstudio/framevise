import assert from "node:assert/strict";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import {
  checkFreeze,
  checkJoins,
  checkLength,
  checkLoudness,
  checkPicture,
} from "../../src/checks/renders.ts";
import {
  beatFilm,
  colourCuts,
  scratch,
  smallFormat,
  tone,
  video,
  withStill,
} from "../media/fixtures.ts";

const tmp = scratch("fv-checks-");
after(tmp.cleanup);
const at = (name: string) => join(tmp.dir, name);
const SMALL = { w: 64, h: 36, fps: 30 };

describe("checkLength", () => {
  test("passes each format holding the film's frames at its size, and fails one that does not", async () => {
    const film = beatFilm(
      { a: 1, b: 1 },
      { "16x9": smallFormat(64, 36), "9x16": smallFormat(36, 64) },
    );
    const r = await checkLength({
      film,
      files: {
        "16x9": await video(at("ok.mp4"), { ...SMALL, frames: 60 }),
        "9x16": await video(at("short.mp4"), { w: 36, h: 64, fps: 30, frames: 59 }),
      },
    });
    assert.deepEqual(
      r.findings.map((f) => [f.format, f.ok, f.message]),
      [
        ["16x9", true, "60 frames at 64x36; the film is 60 frames at 64x36"],
        ["9x16", false, "59 frames at 36x64; the film is 60 frames at 36x64"],
      ],
    );
    assert.equal(r.ok, false);
  });
});

describe("checkLoudness", () => {
  test("holds integrated loudness to the target ± tolerance and true peak to the ceiling", async () => {
    const file = await tone(at("t.wav"), 3, 1000); // -21.1 LUFS, -18.1 dBTP
    const pass = await checkLoudness({ files: [file], limits: { target: -21, maxDbtp: -18 } });
    assert.ok(pass.ok, pass.findings[0]?.message);
    const quiet = await checkLoudness({ files: [file], limits: { target: -16, maxDbtp: -2 } });
    assert.equal(quiet.ok, false);
    assert.match(quiet.findings[0]?.message ?? "", /-21\.1 LUFS \(-16 ± 0.5\)/);
    const hot = await checkLoudness({ files: [file], limits: { target: -21, maxDbtp: -19 } });
    assert.equal(hot.ok, false);
  });
});

describe("checkJoins", () => {
  test("holds each measured cut to its published value within 0.5 points", async () => {
    const file = await colourCuts(
      at("cuts.mp4"),
      [
        ["red", 10],
        ["blue", 10],
        ["blue", 10],
      ],
      SMALL,
    );
    const r = await checkJoins({
      files: { "16x9": file },
      published: {
        "16x9": [
          { frame: 10, pct: 99.8 },
          { frame: 20, pct: 1 },
        ],
      },
    });
    assert.deepEqual(
      r.findings.map((f) => [f.subject, f.ok]),
      [
        ["cut at frame 10", true],
        ["cut at frame 20", false],
      ],
    );
  });

  test("fails a format with no published table", async () => {
    const file = await colourCuts(
      at("c2.mp4"),
      [
        ["red", 5],
        ["blue", 5],
      ],
      SMALL,
    );
    const r = await checkJoins({ files: { "16x9": file }, published: {} });
    assert.equal(r.ok, false);
  });
});

describe("checkPicture", () => {
  test("passes a render identical to its reference, and fails a different one", async () => {
    const ref = await video(at("ref.mp4"), { ...SMALL, frames: 60 });
    const same = await checkPicture({ pairs: { "16x9": { candidate: ref, reference: ref } } });
    assert.ok(same.ok);
    assert.match(same.findings[0]?.message ?? "", /^2 sampled frames, lowest SSIM 1\.0000/);
    const flat = await video(at("flat.mp4"), { ...SMALL, frames: 60, color: "gray" });
    const diff = await checkPicture({
      pairs: { "16x9": { candidate: flat, reference: ref } },
      every: 20,
    });
    assert.equal(diff.ok, false);
    assert.match(diff.findings[0]?.message ?? "", /3 sampled frames.*under it: 0, 20, 40/);
  });
});

describe("checkFreeze", () => {
  test("fails a seeded frozen second", async () => {
    const file = await withStill(at("frozen.mp4"), { ...SMALL, seconds: 1, stillSeconds: 2 });
    const r = await checkFreeze({ files: { "16x9": file } });
    assert.equal(r.ok, false);
    assert.match(r.findings[0]?.message ?? "", /holds still from 1\.0\d\d s to 3\.0\d\d s/);
  });

  test("passes a still of exactly a second and fails one a frame longer", async () => {
    const fps = SMALL.fps;
    const exact = await withStill(at("one.mp4"), { ...SMALL, seconds: 1, stillSeconds: 1 });
    const longer = await withStill(at("one-more.mp4"), {
      ...SMALL,
      seconds: 1,
      stillSeconds: (fps + 1) / fps,
    });
    const r = await checkFreeze({ files: { "16x9": exact, "9x16": longer } });
    assert.deepEqual(
      r.findings.map((f) => [f.format, f.ok]),
      [
        ["16x9", true],
        ["9x16", false],
      ],
    );
  });

  test("passes picture that never holds a second", async () => {
    const short = await withStill(at("brief.mp4"), { ...SMALL, seconds: 1, stillSeconds: 0.5 });
    const r = await checkFreeze({ files: { "16x9": short } });
    assert.ok(r.ok, JSON.stringify(r.findings));
  });
});
