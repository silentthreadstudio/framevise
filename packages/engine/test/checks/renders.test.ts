import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import {
  checkBlank,
  checkFreeze,
  checkJoins,
  checkLength,
  checkLoudness,
  checkMotion,
  checkPicture,
} from "../../src/checks/renders.ts";
import {
  beatFilm,
  colourCuts,
  ffmpeg,
  scratch,
  slowPan,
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

  // Lab round 6 § 4.3: an encode that stopped short of the film (ffmpeg reading a numbered
  // sequence ends at its first gap) must fail on its frame count, not pass as a shorter film.
  test("fails an encode that stopped at a gap in its frame sequence, short of the film", async () => {
    const film = beatFilm({ a: 1, b: 1 });
    const folder = at("gapped.noindex");
    mkdirSync(folder, { recursive: true });
    await ffmpeg([
      ...["-f", "lavfi", "-i", "testsrc2=s=64x36:r=30", "-frames:v", "60"],
      ...["-start_number", "0", join(folder, "frame_%06d.png")],
    ]);
    rmSync(join(folder, "frame_000040.png"));
    const short = at("stopped.mp4");
    await ffmpeg([
      ...["-framerate", "30", "-start_number", "0", "-i", join(folder, "frame_%06d.png")],
      ...["-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p", short],
    ]);
    const r = await checkLength({ film, files: { "16x9": short } });
    assert.deepEqual(
      r.findings.map((f) => [f.ok, f.message]),
      [[false, "40 frames at 64x36; the film is 60 frames at 64x36"]],
    );
  });
});

describe("checkBlank", () => {
  const film = { fps: 30 as const };

  test("passes picture with no white or black frame", async () => {
    const file = await video(at("pattern.mp4"), { ...SMALL, frames: 30 });
    const r = await checkBlank({ film, files: { "16x9": file } });
    assert.deepEqual(
      r.findings.map((f) => [f.ok, f.message]),
      [[true, "30 frames: 0 white, 0 black (0 inside intended black; within 4 of 255 or 0)"]],
    );
  });

  test("fails a single white frame, even inside intended black", async () => {
    const file = await colourCuts(
      at("white.mp4"),
      [
        ["red", 5],
        ["white", 1],
        ["red", 4],
      ],
      SMALL,
    );
    const r = await checkBlank({
      film: { ...film, intendedBlack: [{ from: 0, to: 1 }] },
      files: { "16x9": file },
    });
    assert.equal(r.kind, "blank");
    assert.equal(r.ok, false);
    assert.match(r.findings[0]?.message ?? "", /^10 frames: 1 white, 0 black .*; white at 5$/);
  });

  test("fails black frames outside the film's intended black, and passes them inside it", async () => {
    const file = await colourCuts(
      at("black.mp4"),
      [
        ["black", 3],
        ["red", 4],
        ["black", 3],
      ],
      SMALL,
    );
    const files = { "16x9": file };
    const open = await checkBlank({
      film: { ...film, intendedBlack: [{ from: 0, to: 0.1 }] },
      files,
    });
    assert.equal(open.ok, false);
    assert.match(
      open.findings[0]?.message ?? "",
      /: 0 white, 6 black \(3 inside intended black;.*\); black outside intended black at 7-9$/,
    );
    const unmarked = await checkBlank({ film, files });
    assert.match(unmarked.findings[0]?.message ?? "", /black outside intended black at 0-2, 7-9$/);
    const both = await checkBlank({
      film: {
        ...film,
        intendedBlack: [
          { from: 0, to: 0.1 },
          { from: 7 / 30, to: 1 },
        ],
      },
      files,
    });
    assert.ok(both.ok, both.findings[0]?.message);
  });

  test("counts a frame within a few levels of white or black as blank, and no further", async () => {
    const file = await colourCuts(
      at("near.mp4"),
      [
        ["0xFCFCFC", 2],
        ["0xF6F6F6", 2],
        ["0x020202", 2],
        ["0x0A0A0A", 2],
      ],
      SMALL,
    );
    const r = await checkBlank({ film, files: { "16x9": file } });
    assert.match(
      r.findings[0]?.message ?? "",
      /^8 frames: .*; white at 0-1; black outside .* at 4-5$/,
    );
  });

  test("judges each format on its own", async () => {
    const clean = await video(at("clean.mp4"), { ...SMALL, frames: 5 });
    const white = await video(at("all-white.mp4"), { ...SMALL, frames: 5, color: "white" });
    const r = await checkBlank({ film, files: { "16x9": clean, "9x16": white } });
    assert.deepEqual(
      r.findings.map((f) => [f.format, f.ok]),
      [
        ["16x9", true],
        ["9x16", false],
      ],
    );
    assert.match(r.findings[1]?.message ?? "", /white at 0-4$/);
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

describe("checkMotion", () => {
  // testsrc2 barely moves at 64x36; at 160x90 every frame changes.
  const MOVING = { w: 160, h: 90, fps: 30 };

  test("fails a slow pan that freeze passes, naming the span and its limits", async () => {
    const pan = await slowPan(at("pan.mp4"), { w: 160, h: 90, seconds: 3 });
    assert.ok((await checkFreeze({ files: { "16x9": pan } })).ok);
    const r = await checkMotion({ files: { "16x9": pan } });
    assert.equal(r.ok, false);
    assert.deepEqual(
      r.findings.map((f) => [f.format, f.ok, f.message]),
      [
        [
          "16x9",
          false,
          "nearly still from 0.000 s to 3.000 s (3.00 s; every area changing under 20 of 255 a frame at a 72 px short side; at most 1 s)",
        ],
      ],
    );
  });

  test("passes a still of exactly a second and fails one a frame longer", async () => {
    const fps = MOVING.fps;
    const exact = await withStill(at("m-one.mp4"), { ...MOVING, seconds: 1, stillSeconds: 1 });
    const longer = await withStill(at("m-one-more.mp4"), {
      ...MOVING,
      seconds: 1,
      stillSeconds: (fps + 1) / fps,
    });
    const r = await checkMotion({ files: { "16x9": exact, "9x16": longer } });
    assert.deepEqual(
      r.findings.map((f) => [f.format, f.ok]),
      [
        ["16x9", true],
        ["9x16", false],
      ],
    );
    assert.match(r.findings[0]?.message ?? "", /the longest is 1\.00 s from 1\.000 s$/);
    assert.match(
      r.findings[1]?.message ?? "",
      /^nearly still from 1\.000 s to 2\.033 s \(1\.03 s;/,
    );
  });

  test("passes moving picture", async () => {
    const moving = await video(at("m-moving.mp4"), { ...MOVING, frames: 90 });
    const r = await checkMotion({ files: { "16x9": moving } });
    assert.ok(r.ok, JSON.stringify(r.findings));
  });
});
