import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import { type Exec, localExec } from "../../src/media/exec.ts";
import * as media from "../../src/media/index.ts";
import {
  blanks,
  blockLevels,
  changedPct,
  frames,
  joins,
  levelAround,
  loudestBlock,
  loudness,
  motion,
  nearStills,
  peakOffset,
  probe,
  quietest,
  regionFrames,
  ShortReadError,
  ssim,
  stills,
  wholePicture,
  wholeSound,
} from "../../src/media/measure.ts";
import { wav } from "../../src/media/synth.ts";
import { test } from "../helpers/deadline.ts";
import {
  colourCuts,
  ffmpeg,
  pan,
  panelBox,
  scratch,
  speech,
  tone,
  video,
  withStill,
} from "./fixtures.ts";

const tmp = scratch();
after(tmp.cleanup);
const at = (name: string) => join(tmp.dir, name);
const SMALL = { w: 64, h: 36, fps: 30 };

describe("probe", () => {
  test("counts a video's frames and reads its size and rate", async () => {
    const file = await video(at("p.mp4"), { ...SMALL, frames: 17 });
    const p = await probe(file);
    assert.deepEqual(p.video, { frames: 17, w: 64, h: 36, fps: 30 });
    assert.equal(p.audio, undefined);
  });

  test("reads a sound file's length and rate, with no video", async () => {
    const p = await probe(await tone(at("p.wav"), 0.5));
    assert.equal(p.video, undefined);
    assert.deepEqual(p.audio, { sampleRate: 48000, channels: 1 });
    assert.ok(Math.abs(p.duration - 0.5) < 0.01, String(p.duration));
  });

  test("does not read an mp3's cover art as a picture", { timeout: 60_000 }, async () => {
    const cover = at("cover.png");
    await ffmpeg(["-f", "lavfi", "-i", "color=c=red:s=64x64", "-frames:v", "1", cover]);
    const file = at("art.mp3");
    await ffmpeg([
      ...["-i", await tone(at("art.wav"), 0.5), "-i", cover, "-map", "0:a", "-map", "1:v"],
      ...["-c:a", "libmp3lame", "-c:v", "copy", "-disposition:v", "attached_pic", file],
    ]);
    const p = await probe(file);
    assert.equal(p.video, undefined);
    assert.deepEqual(p.audio, { sampleRate: 48000, channels: 1 });
    assert.ok(Math.abs(p.duration - 0.5) < 0.1, String(p.duration));
  });

  test("fails with ffprobe's reason on a file that is not media", async () => {
    writeFileSync(at("junk.mp4"), "not a video");
    await assert.rejects(probe(at("junk.mp4")), /ffprobe failed/);
  });
});

test("loudness: a 1 kHz sine at 1/8 of full scale measures -21.1 LUFS and -18.1 dBTP", async () => {
  const l = await loudness(await tone(at("l.wav"), 3, 1000));
  assert.ok(Math.abs(l.lufs - -21.1) < 0.2, `lufs ${l.lufs}`);
  assert.ok(Math.abs(l.dbtp - -18.1) < 0.3, `dbtp ${l.dbtp}`);
});

describe("stills", () => {
  test("finds a 2 s still in the middle of moving picture", async () => {
    const file = await withStill(at("s.mp4"), { ...SMALL, seconds: 1, stillSeconds: 2 });
    const found = await stills(file);
    assert.equal(found.length, 1);
    assert.ok(Math.abs((found[0]?.start ?? 0) - 1) < 0.05, JSON.stringify(found));
    assert.ok(Math.abs((found[0]?.end ?? 0) - 3) < 0.05, JSON.stringify(found));
  });

  test("a still that runs to the end ends with the file", async () => {
    const found = await stills(await video(at("flat.mp4"), { ...SMALL, frames: 90, color: "red" }));
    assert.deepEqual(found, [{ start: 0, end: 3 }]);
  });

  test("moving picture has none", async () => {
    assert.deepEqual(await stills(await video(at("m.mp4"), { ...SMALL, frames: 90 })), []);
  });
});

describe("motion", () => {
  // The ffmpeg-heavy tests take a few seconds alone and over 5 s under heavy machine load, past
  // bun's 5 s default: each carries its own 60 s timeout.
  // testsrc2 barely moves at 64x36; at 160x90 every frame changes.
  const MOVING = { w: 160, h: 90, fps: 30 };
  const median = (xs: number[]) => [...xs].sort((p, q) => p - q)[xs.length >> 1] ?? 0;

  test("gives one change per frame after the first, timed: none on a flat colour", {
    timeout: 60_000,
  }, async () => {
    const flat = await video(at("flat-m.mp4"), { ...MOVING, frames: 30, color: "red" });
    const m = await motion(flat, { over: 4 });
    assert.equal(m.fps, 30);
    assert.deepEqual(m.changes, Array(29).fill(0));
    assert.deepEqual(m.shares, Array(29).fill(0));
    assert.deepEqual(
      m.at.map((t) => Math.round(t * 30)),
      Array.from({ length: 29 }, (_, i) => i + 1),
    );
  });

  test("every frame of moving pattern changes by over 100 somewhere, on over 4 % of the frame", {
    timeout: 60_000,
  }, async () => {
    const m = await motion(await video(at("moving-m.mp4"), { ...MOVING, frames: 30 }), { over: 4 });
    assert.equal(m.changes.length, 29);
    assert.ok(Math.min(...m.changes) > 100, JSON.stringify(m.changes));
    assert.ok(Math.min(...m.shares) > 0.04, JSON.stringify(m.shares));
  });

  // Verifier round 2, F1: a change per frame halves at 60 fps. Stated per 1/30 s, the same pan
  // (120 px a second across a 1920 px window) measures the same at 24, 30 and 60 fps.
  test("states change per 1/30 s: one pan measures the same at 24, 30 and 60 fps", {
    timeout: 60_000,
  }, async () => {
    const at24 = await pan(at("pan-24.mp4"), {
      ...MOVING,
      fps: 24,
      window: 1920,
      seconds: 2,
      step: 5,
    });
    const at30 = await pan(at("pan-30.mp4"), {
      ...MOVING,
      fps: 30,
      window: 1920,
      seconds: 2,
      step: 4,
    });
    const at60 = await pan(at("pan-60.mp4"), {
      ...MOVING,
      fps: 60,
      window: 1920,
      seconds: 2,
      step: 2,
    });
    const [m24, m30, m60] = [
      median((await motion(at24, { over: 4 })).changes),
      median((await motion(at30, { over: 4 })).changes),
      median((await motion(at60, { over: 4 })).changes),
    ];
    for (const m of [m24, m60]) assert.ok(Math.abs(m / m30 - 1) < 0.15, `${m24}, ${m30}, ${m60}`);
  });

  // Verifier recheck round 4, N1: a change is compared with `over` before it is rounded to a
  // whole level. Each 10 px block of a 720 px gray frame flips one column by `step` and back, so
  // its 72 px average changes by step / 10 a frame. 2.2 per 1/30 s is over 2 at 30, 60 and 24 fps;
  // rounded to whole levels a frame it read 2 and 1 at 30 and 60 fps, which were not over.
  test("compares a change with `over` before rounding it, at 30, 60 and 24 fps", {
    timeout: 60_000,
  }, async () => {
    const flips = async (fps: number, step: number) => {
      const file = at(`flips-${fps}-${step}.mkv`);
      await ffmpeg([
        ...["-f", "lavfi", "-i", `color=c=black:s=720x720:r=${fps}:d=0.5`],
        ...["-vf", `format=gray,geq=lum='100+${step}*mod(N\\,2)*not(mod(X\\,10))'`],
        ...["-c:v", "ffv1", "-pix_fmt", "gray", file],
      ]);
      return motion(file, { over: 2 });
    };
    for (const [fps, step, per30, share] of [
      [30, 22, 2.2, 1],
      [60, 11, 2.2, 1],
      [24, 28, 2.24, 1],
      [30, 18, 1.8, 0],
      [60, 9, 1.8, 0],
      [24, 22, 1.76, 0],
    ] as const) {
      const m = await flips(fps, step);
      const seen = `${fps} fps, ${step}: ${m.changes} / ${m.shares}`;
      assert.ok(
        m.changes.every((c) => Math.abs(c - per30) < 0.03),
        seen,
      );
      assert.ok(
        m.shares.every((s) => s === share),
        seen,
      );
    }
  });

  test("nearStills: a frame is quiet under the floor or under the share; a run spans one frame more", () => {
    const m = {
      fps: 10,
      at: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6],
      changes: [50, 5, 50, 50, 50, 0],
      shares: [0.5, 0.5, 0.001, 0.5, 0.5, 0.5],
    };
    assert.deepEqual(nearStills(m, { floor: 20, share: 0.01 }), [
      { start: 0.1, end: 0.4 },
      { start: 0.5, end: 0.7 },
    ]);
  });
});

describe("blanks", () => {
  /** A numbered sequence from 100: frames 100-102 a pattern, 103 white, 104 black. */
  async function sequence(name: string): Promise<string> {
    const folder = at(name);
    mkdirSync(folder, { recursive: true });
    const write = (source: string, frames: number, start: number) =>
      ffmpeg([
        ...["-f", "lavfi", "-i", `${source}:s=16x16:r=30`, "-frames:v", String(frames)],
        ...["-start_number", String(start), join(folder, "frame_%06d.png")],
      ]);
    await write("testsrc2=r=30", 3, 100);
    await write("color=c=white:r=30", 1, 103);
    await write("color=c=black:r=30", 1, 104);
    return join(folder, "frame_%06d.png");
  }

  test("judges exactly the frames asked for, never the one after them", async () => {
    const seq = await sequence("seq-bound");
    assert.deepEqual(await blanks(seq, { start: 103, frames: 1 }), {
      white: [0],
      black: [],
      frames: 1,
    });
    assert.deepEqual(await blanks(seq, { start: 100, frames: 3 }), {
      white: [],
      black: [],
      frames: 3,
    });
    assert.deepEqual(await blanks(seq, { start: 100 }), { white: [3], black: [4], frames: 5 });
  });

  test("fails when the first frame of a sequence is missing, instead of starting later", async () => {
    const seq = await sequence("seq-missing");
    await assert.rejects(blanks(seq, { start: 99, frames: 3 }), /ffmpeg failed/);
  });

  // A render that died mid-write: ffmpeg exits 0 on a PNG it cannot decode, and a 0-byte one ends
  // the read there, so the white frame 103 after it was once reported clean.
  test("rejects a sequence that ends early at a 0-byte frame, before a white one", async () => {
    const seq = await sequence("seq-empty");
    writeFileSync(seq.replace("%06d", "000101"), "");
    const read = blanks(seq, { start: 100, frames: 5 });
    await assert.rejects(read, { name: "ShortReadError", read: 1, expected: 5 });
    await assert.rejects(read, (e) => e instanceof ShortReadError);
  });

  test("rejects a sequence with a truncated frame, which ffmpeg skips", async () => {
    const seq = await sequence("seq-truncated");
    const file = seq.replace("%06d", "000101");
    const bytes = readFileSync(file);
    writeFileSync(file, bytes.subarray(0, bytes.length / 2));
    await assert.rejects(blanks(seq, { start: 100, frames: 5 }), { read: 4, expected: 5 });
  });

  // A chunk re-rendered while the next chunk's frames are on disk: the skip once let the read run
  // on into the next file, so the count matched and a frame outside the chunk was judged as its.
  for (const next of ["testsrc2=r=30", "color=c=white:r=30"]) {
    test(`rejects a truncated frame even with a file after the frames asked for (${next})`, async () => {
      const folder = at(`seq-next-${next.replace(/\W+/g, "-")}`);
      mkdirSync(folder, { recursive: true });
      const seq = join(folder, "frame_%06d.png");
      const write = (source: string, frames: number, start: number) =>
        ffmpeg([
          ...["-f", "lavfi", "-i", `${source}:s=16x16`, "-frames:v", String(frames)],
          ...["-start_number", String(start), seq],
        ]);
      await write("testsrc2=r=30", 5, 100);
      await write(next, 1, 105);
      const file = seq.replace("%06d", "000102");
      const bytes = readFileSync(file);
      writeFileSync(file, bytes.subarray(0, bytes.length / 2));
      await assert.rejects(blanks(seq, { start: 100, frames: 5 }), { read: 4, expected: 5 });
    });
  }

  test("rejects asking for more frames than the sequence holds", async () => {
    const seq = await sequence("seq-short");
    await assert.rejects(blanks(seq, { start: 100, frames: 6 }), { read: 5, expected: 6 });
  });
});

/** Zeroes the picture packets from the `from`th on; the file keeps its length and its header. */
function breakFrames(file: string, from: number): void {
  const packets = execFileSync("ffprobe", [
    ...["-v", "error", "-select_streams", "v", "-show_entries", "packet=pos,size"],
    ...["-of", "csv=p=0", file],
  ])
    .toString()
    .trim()
    .split("\n")
    .map((l) => l.split(",").map(Number) as [number, number]);
  const bytes = readFileSync(file);
  for (const [size, pos] of packets.slice(from)) bytes.fill(0, pos, pos + size);
  writeFileSync(file, bytes);
}

/** Flips bytes in the middle of the picture packets from `from` to `to`. */
function flipBytes(file: string, from: number, to: number): void {
  const packets = execFileSync("ffprobe", [
    ...["-v", "error", "-select_streams", "v", "-show_entries", "packet=pos,size"],
    ...["-of", "csv=p=0", file],
  ])
    .toString()
    .trim()
    .split("\n")
    .map((l) => l.split(",").map(Number) as [number, number]);
  const bytes = readFileSync(file);
  for (const [size, pos] of packets.slice(from, to)) {
    for (let i = pos + Math.floor(size / 4); i < pos + Math.floor(size * 0.6); i++) {
      bytes[i] = (bytes[i] as number) ^ 0x5a;
    }
  }
  writeFileSync(file, bytes);
}

describe("wholePicture", () => {
  const made = async (name: string, frames: number) => {
    const file = at(name);
    await ffmpeg([
      ...["-f", "lavfi", "-i", `testsrc2=s=64x36:r=30`, "-frames:v", String(frames)],
      ...["-c:v", "libx264", "-bf", "0", file],
    ]);
    return file;
  };

  test("rejects every read of a picture that does not decode whole", {
    timeout: 60_000,
  }, async () => {
    const file = await made("broken-tail.mp4", 60);
    breakFrames(file, 45);
    const short = { name: "ShortReadError", read: 45, expected: 60 };
    for (const read of [
      () => wholePicture(file),
      () => blanks(file),
      () => stills(file),
      () => motion(file, { over: 2 }),
      () => frames(file, [0]),
      () => regionFrames(file, [0]),
      () => ssim(file, file, [0]),
    ]) {
      await assert.rejects(read(), short);
    }
    await assert.rejects(blanks(file), /frame 45 is the first that cannot be read/);
  });

  test("rejects a picture ffmpeg patches over, naming the first thing it prints", {
    timeout: 60_000,
  }, async () => {
    const file = at("patched.mp4");
    await ffmpeg([
      ...["-f", "lavfi", "-i", "testsrc2=s=160x90:r=30:d=4", "-vf", "noise=alls=20:allf=t"],
      ...["-c:v", "libx264", "-pix_fmt", "yuv420p", file],
    ]);
    flipBytes(file, 60, 100);
    await assert.rejects(wholePicture(file), {
      name: "ShortReadError",
      message: /patched\.mp4 does not decode cleanly.*ffmpeg: \S/s,
    });
  });

  test("says a render cut without re-encoding was cut, not damaged", {
    timeout: 60_000,
  }, async () => {
    const whole = at("five.mp4");
    const cut = at("cut.mp4");
    await ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=160x90:r=30:d=5", "-g", "30", whole]);
    await ffmpeg(["-ss", "0.5", "-i", whole, "-t", "4", "-c", "copy", cut]);
    await assert.rejects(wholePicture(cut), {
      name: "ShortReadError",
      message: /cut without re-encoding/,
    });
  });

  test("decodes any number of frames picked one by one", { timeout: 60_000 }, async () => {
    const file = await made("many.mp4", 500);
    const every2nd = Array.from({ length: 250 }, (_, i) => i * 2);
    const decoded = await frames(file, every2nd);
    try {
      assert.equal(decoded.read(498).length, 64 * 36 * 3);
    } finally {
      decoded.close();
    }
    assert.equal((await regionFrames(file, every2nd)).frames.size, 250);
    assert.equal((await ssim(file, file, every2nd)).length, 250);
  });
});

describe("frames and joins", () => {
  test("decodes the frames asked for as RGB", async () => {
    const file = await video(at("f.mp4"), { ...SMALL, frames: 30 });
    const decoded = await frames(file, [12, 3, 3]);
    try {
      assert.equal(decoded.read(3).length, 64 * 36 * 3);
      assert.equal(changedPct(decoded.read(3), decoded.read(3)), 0);
      assert.ok(changedPct(decoded.read(3), decoded.read(12)) > 0);
      assert.throws(() => decoded.read(4), /not decoded/);
    } finally {
      decoded.close();
    }
  });

  test("refuses a frame the file does not have", async () => {
    const file = await video(at("f2.mp4"), { ...SMALL, frames: 5 });
    await assert.rejects(frames(file, [5]), /no frame 5/);
  });

  test("a cut between two flat colours changes every pixel, and nothing either side", async () => {
    const file = await colourCuts(
      at("cut.mp4"),
      [
        ["red", 10],
        ["blue", 10],
      ],
      SMALL,
    );
    assert.deepEqual(await joins(file, [10]), [{ frame: 10, pct: 100, before: 0, after: 0 }]);
  });

  test("changedPct ignores moves of 10 or less", () => {
    assert.equal(changedPct(Uint8Array.of(100, 100, 100), Uint8Array.of(110, 90, 100)), 0);
    assert.equal(changedPct(Uint8Array.of(100, 100, 100), Uint8Array.of(100, 100, 111)), 100);
  });
});

describe("regionFrames", () => {
  test("decodes the frames asked for, runs and single ones, as full-range YUV at a 144 px short side", {
    timeout: 60_000,
  }, async () => {
    // 256x144: a blue card (x 64-192, y 40-104) on paper (0xf0e8d8), black over frames 25-35.
    const file = await panelBox(at("g.mp4"), {
      fill: "0x0000ff",
      box: { color: "black", from: 25, to: 35 },
    });
    const g = await regionFrames(file, [36, 10, 34, 35, 35]);
    assert.deepEqual([g.w, g.h, g.source], [256, 144, { w: 256, h: 144 }]);
    assert.deepEqual([...g.frames.keys()], [10, 34, 35, 36]);
    const yuv = (f: number, x: number, y: number) =>
      [0, 1, 2].map((p) => g.frames.get(f)?.[p * g.w * g.h + y * g.w + x] as number);
    const near = (got: number[], want: number[]) =>
      assert.ok(
        got.every((v, i) => Math.abs(v - (want[i] as number)) <= 2),
        `${got} for ${want}`,
      );
    near(yuv(34, 100, 70), [0, 128, 128]);
    near(yuv(35, 100, 70), [0, 128, 128]);
    near(yuv(36, 100, 70), [29, 255, 107]);
    near(yuv(10, 10, 10), [233, 118, 133]);
  });

  test("averages a tall picture down to 144 px wide, and refuses a frame it does not have", {
    timeout: 60_000,
  }, async () => {
    const file = await video(at("g-tall.mp4"), { w: 72, h: 128, fps: 30, frames: 5 });
    const g = await regionFrames(file, [4]);
    assert.deepEqual([g.w, g.h, g.frames.get(4)?.length], [144, 256, 3 * 144 * 256]);
    await assert.rejects(regionFrames(file, [5]), /no frame 5/);
  });
});

describe("ssim", () => {
  test("a file against itself scores 1 on every sampled frame", async () => {
    const file = await video(at("a.mp4"), { ...SMALL, frames: 20 });
    const scores = await ssim(file, file, [15, 0, 5]);
    assert.deepEqual(
      scores.map((s) => s.frame),
      [0, 5, 15],
    );
    assert.ok(scores.every((s) => s.ssim === 1));
  });

  test("a different picture scores under 0.99", async () => {
    const a = await video(at("b.mp4"), { ...SMALL, frames: 10 });
    const b = await video(at("c.mp4"), { ...SMALL, frames: 10, color: "gray" });
    const scores = await ssim(a, b, [0, 9]);
    assert.ok(
      scores.every((s) => s.ssim < 0.99),
      JSON.stringify(scores),
    );
  });
});

describe("peakOffset", () => {
  const click = (path: string) => {
    const s = new Float64Array(48000);
    s[12000] = 0.9; // 0.25 s
    s[24000] = 0.5;
    writeFileSync(path, wav(s));
    return path;
  };

  test("finds the attack peak, in seconds from the start", async () => {
    assert.ok(Math.abs((await peakOffset(click(at("k.wav")))) - 0.25) < 1e-3);
  });

  test("takes where a run of hits starts, not its loudest hit", async () => {
    const s = new Float64Array(48000);
    for (let i = 0; i < 200; i++) s[4800 + i] = 0.6 * Math.exp(-i / 40); // 0.1 s
    s[4805] = 0.7;
    s[19200] = 1; // 0.4 s, louder
    writeFileSync(at("run.wav"), wav(s));
    assert.ok(Math.abs((await peakOffset(at("run.wav"))) - 4805 / 48000) < 1e-4);
  });

  test("counts from `start` and stops after `dur`", async () => {
    const file = click(at("k2.wav"));
    assert.ok(Math.abs((await peakOffset(file, { start: 0.1 })) - 0.15) < 1e-3);
    assert.ok(Math.abs((await peakOffset(file, { start: 0.3, dur: 0.5 })) - 0.2) < 1e-3);
  });
});

// Each test runs ffmpeg a few times: its own 60 s timeout, for a machine under heavy load.
describe("levelAround and quietest", () => {
  // Words at 0.2-0.6 s and 1.0-1.4 s, digital silence between.
  const words = () =>
    speech(at("words.wav"), {
      seconds: 2,
      words: [
        [0.2, 0.6],
        [1.0, 1.4],
      ],
    });

  test("reads a word's 10 ms RMS (a sine at 0.3: -13.5 dBFS), and -inf in digital silence", {
    timeout: 60_000,
  }, async () => {
    const file = await words();
    assert.ok(Math.abs((await levelAround(file, { at: 0.4 })).dbfs - -13.5) < 0.1);
    assert.equal((await levelAround(file, { at: 0.8 })).dbfs, Number.NEGATIVE_INFINITY);
  });

  test("reads the loudest channel: mono, stereo, one side and antiphase alike", {
    timeout: 60_000,
  }, async () => {
    const file = await words();
    const layouts = {
      stereo: "pan=stereo|c0=c0|c1=c0",
      left: "pan=stereo|c0=c0|c1=0*c0",
      antiphase: "pan=stereo|c0=c0|c1=-1*c0",
    };
    const levels = [(await levelAround(file, { at: 0.4 })).dbfs];
    for (const [name, pan] of Object.entries(layouts)) {
      await ffmpeg(["-i", file, "-af", pan, "-c:a", "pcm_f32le", at(`${name}.wav`)]);
      levels.push((await levelAround(at(`${name}.wav`), { at: 0.4 })).dbfs);
    }
    for (const l of levels) assert.ok(Math.abs(l - -13.5) < 0.1, `${levels}`);
  });

  test("refuses a time that is not a number, and reads `within: 0` off a whole millisecond", {
    timeout: 60_000,
  }, async () => {
    const file = await words();
    await assert.rejects(levelAround(file, { at: Number.NaN }), RangeError);
    await assert.rejects(quietest(file, { at: Number.NaN, within: 0.1 }), RangeError);
    await assert.rejects(quietest(file, { at: 0.4, within: -1 }), RangeError);
    assert.deepEqual(await quietest(file, { at: 0.8005, within: 0 }), {
      at: 0.8005,
      dbfs: Number.NEGATIVE_INFINITY,
    });
    assert.ok((await quietest(file, { at: 0.4005, within: 0 })).dbfs > -20);
  });

  test("hears a word within the window either side, and not beyond it", {
    timeout: 60_000,
  }, async () => {
    const file = await words();
    // 40 ms after the word ends and 40 ms before the next starts: inside ± 50 ms.
    assert.ok((await levelAround(file, { at: 0.64 })).dbfs > -20);
    assert.ok((await levelAround(file, { at: 0.96 })).dbfs > -20);
    // 70 ms clear of both, the window is silent; a wider one hears them.
    assert.equal((await levelAround(file, { at: 0.67 })).dbfs, Number.NEGATIVE_INFINITY);
    assert.ok((await levelAround(file, { at: 0.67, window: 0.1 })).dbfs > -20);
  });

  test("quietest finds the silent point nearest a cut asked for inside a word", {
    timeout: 60_000,
  }, async () => {
    const file = await words();
    // From 0.55 s, inside the first word: the first point 50 ms clear of it, past 0.6 s.
    const q = await quietest(file, { at: 0.55, within: 0.3 });
    assert.equal(q.dbfs, Number.NEGATIVE_INFINITY);
    assert.ok(q.at > 0.65 && q.at <= 0.66, `snapped to ${q.at}`);
  });

  test("quietest keeps a cut already in silence where it is, and stays inside its search", {
    timeout: 60_000,
  }, async () => {
    const file = await words();
    assert.deepEqual(await quietest(file, { at: 0.8, within: 0.1 }), {
      at: 0.8,
      dbfs: Number.NEGATIVE_INFINITY,
    });
    // Inside the word, with no silence within reach: the quietest point it can reach, still loud.
    const q = await quietest(file, { at: 0.4, within: 0.05 });
    assert.ok(q.at >= 0.35 && q.at <= 0.45);
    assert.ok(q.dbfs > -20);
  });

  test("quietest takes the lowest level over a noise floor, not merely one under a limit", {
    timeout: 60_000,
  }, async () => {
    // A -50 dBFS floor of noise for 2 s, with 60 ms of digital silence at 1.17-1.23 s.
    let seed = 1;
    const s = Float64Array.from({ length: 96_000 }, (_, i) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return i >= 56_160 && i < 59_040 ? 0 : 0.00548 * (2 * (seed / 2 ** 31) - 1);
    });
    writeFileSync(at("gap.wav"), wav(s));
    assert.ok(Math.abs((await levelAround(at("gap.wav"), { at: 0.9 })).dbfs - -50) < 1);
    // Blocks of ± 5 ms within ± 20 ms: silent only from 1.195 to 1.205 s, the nearest first.
    assert.deepEqual(await quietest(at("gap.wav"), { at: 0.9, within: 0.4, window: 0.02 }), {
      at: 1.195,
      dbfs: Number.NEGATIVE_INFINITY,
    });
  });

  /** `localExec`, counting the ffprobe runs. */
  const counting = () => {
    const probes = { count: 0 };
    const exec: Exec = (argv, options) => {
      if (argv[0] === "ffprobe") probes.count++;
      return localExec(argv, options);
    };
    return { probes, exec };
  };

  test("levelAround probes only when the channel count is not given", {
    timeout: 60_000,
  }, async () => {
    const file = await words();
    const { probes, exec } = counting();
    const probed = await levelAround(file, { at: 0.4 }, exec);
    assert.equal(probes.count, 1);
    assert.deepEqual(await levelAround(file, { at: 0.4, channels: 1 }, exec), probed);
    assert.equal(probes.count, 1);
  });

  test("quietest never returns a point past the end of the sound", {
    timeout: 60_000,
  }, async () => {
    // 2 s whose last word runs to the end: past it, blocks would read as silence.
    const file = await speech(at("tail.wav"), { seconds: 2, words: [[1.5, 2.0]] });
    const near = await quietest(file, { at: 1.9, within: 0.3 });
    assert.ok(near.at >= 1.6 && near.at <= 2, `snapped to ${near.at}`);
    assert.ok(near.dbfs > -30, `${near.dbfs} dBFS`);
    // A search wholly past the end lands on the end, with or without a span to search.
    assert.equal((await quietest(file, { at: 5, within: 0.1 })).at, 2);
    assert.equal((await quietest(file, { at: 2.0005, within: 0 })).at, 2);
  });

  test("quietest refuses a file that states no duration", { timeout: 60_000 }, async () => {
    const source = await words();
    // Written through a pipe, the muxer cannot go back to put the length in the header.
    for (const format of ["flac", "webm"]) {
      const file = at(`piped.${format}`);
      const args = ["-v", "error", "-i", source, "-f", format, "pipe:1"];
      writeFileSync(file, execFileSync("ffmpeg", args, { timeout: 30_000 }));
      assert.equal((await probe(file)).duration, 0, format);
      await assert.rejects(quietest(file, { at: 1.2, within: 0.5 }), /states no duration/);
    }
  });

  test("quietest with `under` takes the nearest point at or under it, not the minimum", {
    timeout: 60_000,
  }, async () => {
    // Words over a -50 dBFS room tone.
    const file = await speech(at("room.wav"), {
      seconds: 2,
      words: [
        [0.2, 0.6],
        [1.0, 1.4],
      ],
      floorDbfs: -50,
    });
    // Already under the limit: the cut stays, though quieter room tone is in reach.
    assert.equal((await quietest(file, { at: 0.8, within: 0.1, under: -40 })).at, 0.8);
    // Inside a word: the first point 50 ms clear of it.
    const q = await quietest(file, { at: 0.55, within: 0.3, under: -40 });
    assert.ok(q.at > 0.65 && q.at <= 0.66, `snapped to ${q.at}`);
    assert.ok(q.dbfs <= -40);
  });

  test("quietest falls back to the minimum when no point is under the limit", {
    timeout: 60_000,
  }, async () => {
    const file = await words();
    const opts = { at: 0.4, within: 0.05 };
    assert.deepEqual(await quietest(file, { ...opts, under: -40 }), await quietest(file, opts));
    await assert.rejects(quietest(file, { ...opts, under: Number.NaN }), RangeError);
  });

  test("blockLevels reads a span once, and loudestBlock any window of it", {
    timeout: 60_000,
  }, async () => {
    const file = await words();
    const { audio } = await probe(file);
    const l = await blockLevels(file, 0, 2, audio?.channels ?? 0, localExec);
    for (const at of [0.4, 0.8, 1.2]) {
      const level = await levelAround(file, { at, window: 0.1 });
      const [from, to] = [at * 1000 - 100, at * 1000 + 100].map(Math.round) as [number, number];
      assert.equal(loudestBlock(l, from, to), level.dbfs, `${at} s`);
    }
  });

  test("media/index exports levelAround and quietest", () => {
    assert.equal(media.levelAround, levelAround);
    assert.equal(media.quietest, quietest);
  });
});

test("wholeSound refuses a sound ffmpeg patches over, naming the file", async () => {
  const file = at("sound.m4a");
  await ffmpeg(["-f", "lavfi", "-i", "sine=f=997:r=48000:d=2", "-c:a", "aac", file]);
  await wholeSound(file);
  const packets = execFileSync("ffprobe", [
    ...["-v", "error", "-show_entries", "packet=pos,size", "-of", "csv=p=0", file],
  ])
    .toString()
    .trim()
    .split("\n")
    .map((l) => l.split(",").map(Number) as [number, number]);
  const bytes = readFileSync(file);
  for (const [size, pos] of packets.slice(packets.length >> 1)) {
    const i = pos + (size >> 1);
    bytes[i] = (bytes[i] as number) ^ 0x5a;
  }
  writeFileSync(file, bytes);
  await assert.rejects(wholeSound(file), /sound\.m4a does not decode cleanly.*ffmpeg: \[/);
});
