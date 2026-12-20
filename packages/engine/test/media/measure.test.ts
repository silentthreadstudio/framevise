import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import {
  blanks,
  changedPct,
  frames,
  joins,
  loudness,
  motion,
  nearStills,
  peakOffset,
  probe,
  ShortReadError,
  ssim,
  stills,
} from "../../src/media/measure.ts";
import { wav } from "../../src/media/synth.ts";
import { colourCuts, ffmpeg, scratch, tone, video, withStill } from "./fixtures.ts";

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
  // testsrc2 barely moves at 64x36; at 160x90 every frame changes.
  const MOVING = { w: 160, h: 90, fps: 30 };

  test("gives one change per frame after the first: none on a flat colour", async () => {
    const m = await motion(await video(at("flat-m.mp4"), { ...MOVING, frames: 30, color: "red" }));
    assert.equal(m.fps, 30);
    assert.deepEqual(m.changes, Array(29).fill(0));
  });

  test("every frame of moving pattern changes by over 100 somewhere", async () => {
    const m = await motion(await video(at("moving-m.mp4"), { ...MOVING, frames: 30 }));
    assert.equal(m.changes.length, 29);
    assert.ok(Math.min(...m.changes) > 100, JSON.stringify(m.changes));
  });

  test("nearStills: a run of quiet changes spans one frame more, to the last frame", () => {
    const spans = nearStills({ fps: 10, changes: [5, 0, 0.2, 5, 5, 0] }, 0.5);
    assert.deepEqual(spans, [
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
