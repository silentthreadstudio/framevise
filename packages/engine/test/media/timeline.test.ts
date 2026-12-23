/** The timeline's lanes, made from test sounds ffmpeg writes here. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, test } from "node:test";
import { lanesOf, PEAKS_MAX, picturesOf, videoInfo } from "../../src/media/timeline.ts";
import { ffmpeg, scratch } from "./fixtures.ts";

const tone = (file: string, amplitude: number, seconds: number) =>
  ffmpeg(["-f", "lavfi", "-i", `aevalsrc=${amplitude}*sin(2*PI*440*t):d=${seconds}:s=48000`, file]);

const max = (values: readonly number[]) => Math.max(...values);

async function within<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const { dir, cleanup } = scratch();
  try {
    return await fn(dir);
  } finally {
    cleanup();
  }
}

describe("timeline lanes", () => {
  test("share one scale, so a quiet part looks quiet, and leave a silent part out", () =>
    within(async (dir) => {
      const voice = join(dir, "voice.wav");
      const music = join(dir, "music.wav");
      const effects = join(dir, "effects.wav");
      await tone(voice, 0.8, 2);
      await tone(music, 0.2, 2);
      await tone(effects, 0, 2);
      const lanes = await lanesOf(
        [
          { part: "voice", file: voice, format: "wav" },
          { part: "music", file: music, format: "wav" },
          { part: "effects", file: effects, format: "wav" },
        ],
        2,
        dir,
      );
      assert.deepEqual(
        lanes.map((l) => l.part),
        ["voice", "music"],
      );
      const [loud, quiet] = lanes;
      assert.equal(max(loud?.peaks ?? []), 1);
      assert.ok(Math.abs(max(quiet?.peaks ?? []) - 0.25) < 0.02);
      assert.equal(loud?.peaks.length, 60);
    }));

  test("put a sound where it is in time", () =>
    within(async (dir) => {
      const file = join(dir, "late.wav");
      await ffmpeg([
        ...["-f", "lavfi", "-i", "aevalsrc=0.5*sin(2*PI*440*t)*gte(t\\,3):d=4:s=48000"],
        file,
      ]);
      const [lane] = await lanesOf([{ part: "sound", file, format: "wav" }], 4, dir);
      const peaks = lane?.peaks ?? [];
      assert.equal(peaks.length, 120);
      assert.equal(max(peaks.slice(0, 88)), 0);
      assert.ok(Math.min(...peaks.slice(92, 118)) > 0.9);
    }));

  test("hold at most 4,000 peaks", () =>
    within(async (dir) => {
      const file = join(dir, "long.wav");
      await tone(file, 0.5, 200);
      const [lane] = await lanesOf([{ part: "sound", file, format: "wav" }], 200, dir);
      assert.equal(lane?.peaks.length, PEAKS_MAX);
    }));

  test("tell a video's length and whether it has sound", () =>
    within(async (dir) => {
      const mute = join(dir, "mute.mp4");
      await ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=64x80:r=30:d=2", mute]);
      assert.deepEqual(await videoInfo(mute), {
        seconds: 2,
        sound: false,
        picture: { w: 64, h: 80 },
      });
    }));
});

/** A moving picture with a full picture every `gop` frames, at 30 a second. */
const moving = (file: string, size: string, frames: number, gop: number) =>
  ffmpeg([
    ...["-f", "lavfi", "-i", `testsrc2=s=${size}:r=30`, "-frames:v", String(frames)],
    ...["-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", String(gop), "-sc_threshold", "0", file],
  ]);

describe("timeline small pictures", () => {
  const pictured = async (dir: string, size: string, frames: number, gop: number) => {
    const file = join(dir, "v.mp4");
    await moving(file, size, frames, gop);
    const info = await videoInfo(file);
    return picturesOf(file, info.picture ?? { w: 0, h: 0 }, join(dir, "sheet.jpg"));
  };

  test("are the full pictures, 160 px on the short side", () =>
    within(async (dir) => {
      assert.deepEqual(await pictured(dir, "64x80", 90, 15), {
        w: 160,
        h: 200,
        columns: 6,
        times: [0, 0.5, 1, 1.5, 2, 2.5],
      });
      assert.equal((await pictured(dir, "160x90", 30, 15))?.h, 160);
    }));

  test("are one for a video with no full picture but its first", () =>
    within(async (dir) => {
      assert.deepEqual((await pictured(dir, "64x80", 90, 1000))?.times, [0]);
    }));

  test("are at most 120, spread over the video", () =>
    within(async (dir) => {
      const found = await pictured(dir, "64x80", 300, 1);
      assert.equal(found?.times.length, 120);
      assert.equal(found?.times[0], 0);
      assert.ok((found?.times.at(-1) ?? 0) > 9.9);
      assert.equal(found?.columns, 11);
    }));
});
