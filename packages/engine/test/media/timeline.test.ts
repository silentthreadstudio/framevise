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
      const [lane] = await lanesOf([{ part: "sound", file, format: "wav" }], 4);
      const peaks = lane?.peaks ?? [];
      assert.equal(peaks.length, 120);
      assert.equal(max(peaks.slice(0, 88)), 0);
      assert.ok(Math.min(...peaks.slice(92, 118)) > 0.9);
    }));

  test("hold at most 4,000 peaks", () =>
    within(async (dir) => {
      const file = join(dir, "long.wav");
      await tone(file, 0.5, 200);
      const [lane] = await lanesOf([{ part: "sound", file, format: "wav" }], 200);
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
      const { times, ...sheet } = await pictured(dir, "64x80", 600, 15);
      assert.deepEqual(sheet, { w: 160, h: 200, columns: 11 });
      assert.deepEqual([times.length, times[0], times[1], times.at(-1)], [40, 0, 0.5, 19.5]);
      assert.equal((await pictured(dir, "160x90", 30, 15))?.h, 160);
    }));

  test("are of every kind where the full ones do not fill a line of time", () =>
    within(async (dir) => {
      for (const [size, count] of [
        ["36x64", 56],
        ["64x64", 32],
        ["160x90", 18],
      ] as const) {
        const { times } = await pictured(dir, size, 90, 1000);
        assert.equal(times.length, count, size);
        assert.equal(times[0], 0);
        assert.ok((times.at(-1) ?? 0) > 2.9);
        const steps = times.slice(1).map((at, i) => at - (times[i] as number));
        assert.ok(Math.max(...steps) - Math.min(...steps) < 0.04, size);
      }
    }));

  test("are the full ones alone in a video too long to decode whole", () =>
    within(async (dir) => {
      assert.deepEqual((await pictured(dir, "64x80", 3000, 3000))?.times, [0]);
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

/** A beep of half a second at each of the given times, in a video's own track. */
const beeps = (...at: number[]) =>
  at.map((t) => `0.8*sin(2*PI*440*t)*between(t\\,${t}\\,${t + 0.5})`).join("+");

const sine = (expression: string, seconds: number, layout = "") => [
  ...["-f", "lavfi", "-i", `aevalsrc=${expression}:d=${seconds}:s=48000${layout}`],
];

const picture = (seconds: number) => [
  ...["-f", "lavfi", "-i", `testsrc2=s=64x80:r=30:d=${seconds}`],
];

const H264 = ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "15"];

/** When each sound of the video's one lane starts, to a tenth of a second. */
async function heard(file: string): Promise<{ seconds: number; starts: number[] }> {
  const { seconds } = await videoInfo(file);
  const [lane] = await lanesOf([{ part: "sound", file, format: "mov" }], seconds);
  const peaks = lane?.peaks ?? [];
  const starts = peaks.flatMap((v, i) =>
    v > 0.3 && (peaks[i - 1] ?? 0) <= 0.3 ? [(i * seconds) / peaks.length] : [],
  );
  return { seconds, starts: starts.map((t) => Math.round(t * 10) / 10) };
}

describe("timeline sound in its place", () => {
  test("stays where it is when the track starts late", () =>
    within(async (dir) => {
      const file = join(dir, "v.mp4");
      await ffmpeg([...picture(6), "-itsoffset", "2", ...sine(beeps(1), 3), ...H264, file]);
      assert.deepEqual((await heard(file)).starts, [3]);
    }));

  test("stays where it is after each of two gaps", () =>
    within(async (dir) => {
      const file = join(dir, "v.mp4");
      await ffmpeg([
        ...picture(8),
        ...sine(beeps(0.2, 3.5, 6), 8),
        ...H264,
        ...["-af", "aselect='lt(t,1)+between(t,3,4.5)+gte(t,5.5)'", file],
      ]);
      assert.deepEqual((await heard(file)).starts, [0.2, 3.5, 6]);
    }));

  test("counts from the film's start when the sound starts before the picture", () =>
    within(async (dir) => {
      const file = join(dir, "v.mp4");
      await ffmpeg([
        ...["-itsoffset", "1", ...picture(4)],
        ...sine(beeps(0.5, 3), 5),
        ...["-map", "0:v", "-map", "1:a", ...H264, file],
      ]);
      const { seconds, starts } = await heard(file);
      assert.ok(Math.abs(seconds - 5) < 0.05, `${seconds} s`);
      assert.deepEqual(starts, [0.5, 3]);
      const info = await videoInfo(file);
      const found = await picturesOf(file, info.picture ?? { w: 0, h: 0 }, join(dir, "s.jpg"));
      assert.deepEqual(found.times.slice(0, 3), [1, 1.1, 1.2]);
    }));
});

describe("timeline sound at its height", () => {
  const tone = (at: number, amplitude: number, hertz = 440) =>
    `${amplitude}*sin(2*PI*${hertz}*t)*between(t\\,${at}\\,${at + 0.5})`;

  const lanes = async (dir: string, first: string, second: string, layout: string) => {
    const voice = join(dir, "voice.wav");
    const music = join(dir, "music.wav");
    await ffmpeg([...sine(first, 3), voice]);
    await ffmpeg([...sine(second, 3, layout), music]);
    const found = await lanesOf(
      [
        { part: "voice", file: voice, format: "wav" },
        { part: "music", file: music, format: "wav" },
      ],
      3,
    );
    return Object.fromEntries(found.map((l) => [l.part, max(l.peaks)]));
  };

  const layouts: [string, string, string][] = [
    ["in one ear", `${tone(2, 0.8)}|0`, ":c=stereo"],
    ["in opposite phase", `${tone(2, 0.8)}|-1*${tone(2, 0.8)}`, ":c=stereo"],
    ["in the last of six channels", `0|0|0|0|0|${tone(2, 0.8)}`, ":c=5.1"],
    ["above 8 kHz", tone(2, 0.8, 11_000), ""],
  ];
  for (const [what, expression, layout] of layouts) {
    test(`is measured whole ${what}`, () =>
      within(async (dir) => {
        const found = await lanes(dir, tone(1, 0.8), expression, layout);
        assert.ok(Math.abs((found.voice ?? 0) - 1) < 0.03, JSON.stringify(found));
        assert.ok(Math.abs((found.music ?? 0) - 1) < 0.03, JSON.stringify(found));
      }));
  }
});
