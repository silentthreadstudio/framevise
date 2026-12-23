import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { buildCues } from "../../src/cues/index.ts";
import { assemble, assembleFormat, beatSpans } from "../../src/media/assemble.ts";
import { localExec, run } from "../../src/media/exec.ts";
import { joins, probe, spanPeak } from "../../src/media/measure.ts";
import { beat } from "../cues/film.ts";
import { test } from "../helpers/deadline.ts";
import { beatFilm, ffmpeg, scratch, smallFormat, tone, video } from "./fixtures.ts";

const tmp = scratch();
after(tmp.cleanup);
const at = (name: string) => join(tmp.dir, name);
const SMALL = { w: 64, h: 36, fps: 30 };

/** Two beats, 1 s and 0.5 s, with one trigger each: 30 + 15 frames. */
const film = beatFilm({ open: 1, turn: 0.5 });
const { table } = buildCues({
  film,
  beats: {
    open: beat("open", { triggers: { hello: { t: 0.5 } } }),
    turn: beat("turn", { triggers: { there: { t: 0.2 } } }),
  },
});

/** The numbers of the frames a video holds whole, as ffprobe reads them back from the file. */
async function keyframes(file: string): Promise<number[]> {
  const { lines } = await run(localExec, [
    ...["ffprobe", "-v", "error", "-select_streams", "v:0"],
    ...["-show_entries", "frame=key_frame", "-of", "csv=p=0", file],
  ]);
  return lines.flatMap((line, i) => (line.startsWith("1") ? [i] : []));
}

describe("assemble", () => {
  test("joins the beat renders on a straight cut, muxes the mix and writes cues.json", async () => {
    const out = at("out");
    const result = await assemble({
      film,
      renders: {
        "16x9": {
          open: { video: await video(at("open.mp4"), { ...SMALL, frames: 30, color: "red" }) },
          turn: { video: await video(at("turn.mp4"), { ...SMALL, frames: 15, color: "blue" }) },
        },
      },
      mix: await tone(at("mix.wav"), 1.5),
      cues: table,
      out,
    });
    const file = join(out, "cue-test-16x9.mp4");
    assert.deepEqual(result.files, [{ format: "16x9", file, frames: 45 }]);
    assert.equal(result.cues, join(out, "cues.json"));
    assert.deepEqual(JSON.parse(readFileSync(result.cues, "utf8")), table);
    const p = await probe(file);
    assert.deepEqual(p.video, { frames: 45, w: 64, h: 36, fps: 30 });
    assert.equal(p.audio?.sampleRate, 48000);
    const [cut] = await joins(file, [30]);
    assert.ok((cut?.pct ?? 0) > 99 && cut?.before === 0 && cut.after === 0, JSON.stringify(cut));
  });

  test("assembles from the HyperFrames runner's frame folders, picture only without a mix", async () => {
    const folder = at("open.noindex");
    mkdirSync(folder, { recursive: true });
    await ffmpeg([
      ...["-f", "lavfi", "-i", "testsrc2=s=64x36:r=30", "-frames:v", "30"],
      ...["-start_number", "0", join(folder, "frame_%06d.png")],
    ]);
    const result = await assemble({
      film,
      renders: {
        "16x9": {
          open: { frames: folder, start: 0 },
          turn: { video: await video(at("turn2.mp4"), { ...SMALL, frames: 15 }) },
        },
      },
      cues: table,
      out: at("frames-out"),
    });
    const p = await probe(result.files[0]?.file ?? "");
    assert.equal(p.video?.frames, 45);
    assert.equal(p.audio, undefined);
  });

  test("refuses a render that does not hold its beat's frames", async () => {
    await assert.rejects(
      assemble({
        film,
        renders: {
          "16x9": {
            open: { video: await video(at("short.mp4"), { ...SMALL, frames: 28 }) },
            turn: { video: await video(at("t3.mp4"), { ...SMALL, frames: 15 }) },
          },
        },
        cues: table,
        out: at("bad"),
      }),
      /16x9: beat open: the render has 28 frames, its share of the film is 30/,
    );
  });

  test("refuses a render at another size, and a frame folder with a frame missing", async () => {
    const folder = at("gap.noindex");
    mkdirSync(folder, { recursive: true });
    await ffmpeg([
      ...["-f", "lavfi", "-i", "testsrc2=s=64x36:r=30", "-frames:v", "15"],
      ...["-start_number", "0", join(folder, "frame_%06d.png")],
    ]);
    rmSync(join(folder, "frame_000007.png"));
    const wide = await video(at("wide.mp4"), { w: 96, h: 36, fps: 30, frames: 30 });
    const renders = (open: string) => ({
      "16x9": { open: { video: open }, turn: { frames: folder, start: 0 } },
    });
    await assert.rejects(
      assemble({ film, renders: renders(wide), cues: table, out: at("bad2") }),
      /beat open: the render is 96x36, the format 64x36/,
    );
    const open = await video(at("ok.mp4"), { ...SMALL, frames: 30 });
    await assert.rejects(
      assemble({ film, renders: renders(open), cues: table, out: at("bad3") }),
      /beat turn: frame 7 is missing/,
    );
  });

  // Lab round 6 § 4.2: ffmpeg reads a numbered sequence only up to its first gap, so a frame
  // folder with one missing would encode short. Assembly refuses it before any encode starts.
  test("refuses a numbered frame sequence with a gap before encoding anything", async () => {
    const folder = at("lab-gap.noindex");
    mkdirSync(folder, { recursive: true });
    await ffmpeg([
      ...["-f", "lavfi", "-i", "testsrc2=s=64x36:r=30", "-frames:v", "30"],
      ...["-start_number", "100", join(folder, "frame_%06d.png")],
    ]);
    rmSync(join(folder, "frame_000120.png"));
    const out = at("lab-gap-out");
    const calls: string[] = [];
    await assert.rejects(
      assemble(
        {
          film,
          renders: {
            "16x9": {
              open: { frames: folder, start: 100 },
              turn: { video: await video(at("t5.mp4"), { ...SMALL, frames: 15 }) },
            },
          },
          cues: table,
          out,
        },
        async (argv, options) => {
          calls.push(argv[0] ?? "");
          return localExec(argv, options);
        },
      ),
      /16x9: beat open: frame 120 is missing from /,
    );
    assert.equal(calls.includes("ffmpeg"), false, "an encode started");
    assert.equal(existsSync(join(out, "cue-test-16x9.mp4")), false);
  });

  test("joins a beat that enters through a transition on a straight cut", async () => {
    const device = beatFilm({ open: 1, turn: 0.5 }, { "16x9": smallFormat(64, 36) });
    device.beats[1] = {
      ...(device.beats[1] as (typeof device.beats)[number]),
      transitionIn: { kind: "device", device: "wipe", dur: 0.2 },
    };
    const made = await assembleFormat(
      device,
      "16x9",
      {
        open: {
          video: await video(at("d1.mp4"), { ...SMALL, frames: 30, color: "red" }),
        },
        turn: {
          video: await video(at("d2.mp4"), { ...SMALL, frames: 15, color: "blue" }),
        },
      },
      { file: at("device.mp4") },
    );
    assert.equal(made.frames, 45);
    const [cut] = await joins(made.file, [30]);
    assert.ok((cut?.pct ?? 0) > 99 && cut?.before === 0, JSON.stringify(cut));
  });

  test("keeps a full picture at least every half second, and a silent track when asked", async () => {
    const long = beatFilm({ open: 2, turn: 1 }, { "16x9": smallFormat(64, 36) });
    const file = at("seek.mp4");
    await assembleFormat(
      long,
      "16x9",
      {
        open: { video: await video(at("s1.mp4"), { ...SMALL, frames: 60 }) },
        turn: { video: await video(at("s2.mp4"), { ...SMALL, frames: 30 }) },
      },
      { file, silent: true },
    );
    const full = (await keyframes(file)).map(Number);
    const gaps = full.slice(1).map((f, i) => f - (full[i] as number));
    assert.ok(full.length >= 6 && Math.max(...gaps, 90 - (full.at(-1) as number)) <= 15, `${full}`);
    const p = await probe(file);
    assert.equal(p.audio?.sampleRate, 48000);
    assert.ok((await spanPeak(file, {})) < -90);
  });

  test("refuses a missing render and an undeclared format", async () => {
    const open = { video: await video(at("o4.mp4"), { ...SMALL, frames: 30 }) };
    await assert.rejects(
      assemble({ film, renders: { "16x9": { open } }, cues: table, out: at("bad4") }),
      /beat turn has no render/,
    );
    await assert.rejects(
      assemble({ film, renders: { "1x1": { open } }, cues: table, out: at("bad5") }),
      /declares no 1x1 format/,
    );
  });
});

/** A grey PNG, its left half `left` and its right half `right`. */
function png(left: number, right: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const [w, h] = [64, 36];
  const row = Buffer.alloc(1 + w, left);
  row[0] = 0;
  row.fill(right, 1 + w / 2);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** The nearest whole number of frames of `ms` milliseconds, ties going up, in whole numbers. */
const nearest = (ms: number, fps: number) => Math.floor((ms * fps + 500) / 1000);

/**
 * Assembles beats of `ms` milliseconds from frames that say their beat and number, in `folder`,
 * and returns what every frame of the video says beside what the film's clock asks of it.
 */
async function numbered(folder: string, ms: readonly number[], fps: number) {
  const ids = ms.map((_, i) => `b${i}`);
  const film = beatFilm(Object.fromEntries(ms.map((d, i) => [`b${i}`, d / 1000])), {
    "16x9": smallFormat(64, 36),
  });
  film.fps = fps as typeof film.fps;
  const renders: Record<string, { frames: string; start: number }> = {};
  ms.forEach((d, i) => {
    const frames = join(folder, `${ids[i]}.noindex`);
    mkdirSync(frames, { recursive: true });
    for (let k = 0; k < nearest(d, fps); k++) {
      const name = `frame_${String(k).padStart(6, "0")}.png`;
      writeFileSync(join(frames, name), png(i * 6, (k % 64) * 4));
    }
    renders[ids[i] as string] = { frames, start: 0 };
  });
  const file = join(folder, "film.mp4");
  const made = await assembleFormat(film, "16x9", renders, { file, silent: true });
  const raw = join(folder, "film.gray");
  await ffmpeg(["-i", file, "-f", "rawvideo", "-pix_fmt", "gray", raw]);
  const pixels = readFileSync(raw);
  const got = Array.from({ length: pixels.length / (64 * 36) }, (_, n) => {
    const at = n * 64 * 36 + 18 * 64;
    return `${Math.round((pixels[at + 16] ?? 0) / 6)}:${Math.round((pixels[at + 48] ?? 0) / 4)}`;
  });
  // Each beat from the frame nearest its start to the one before the next, its last frame held
  // when its own render is one short.
  const want: string[] = [];
  let start = 0;
  ms.forEach((d, i) => {
    const count = nearest(start + d, fps) - nearest(start, fps);
    for (let k = 0; k < count; k++) want.push(`${i}:${Math.min(k, nearest(d, fps) - 1) % 64}`);
    start += d;
  });
  return { file, frames: made.frames, got, want, total: nearest(start, fps) };
}

describe("beat lengths off the frame grid", () => {
  const odd: [number, number[]][] = [
    [30, [1250, 1250]],
    [25, [2500, 2500]],
    [25, [500, 500]],
    [25, [500]],
    [24, [900, 900, 900]],
    [30, [217, 350, 417]],
    [25, [1290, 1290, 1290]],
    [30, [1210, 1210, 1210]],
    [60, [1007, 1007, 1007]],
    ...[24, 25, 30, 60].map((fps): [number, number[]] => [fps, Array(40).fill(1210)]),
  ];
  for (const [fps, ms] of odd) {
    test(`${ms.length} beats of ${ms[0]} ms at ${fps} fps keep the film's clock`, async () => {
      const r = await numbered(at(`odd-${fps}-${ms.length}-${ms[0]}`), ms, fps);
      assert.equal(r.frames, r.total);
      assert.equal(r.want.length, r.total);
      assert.deepEqual(r.got, r.want);
      const p = await probe(r.file);
      const { lines } = await run(localExec, [
        ...["ffprobe", "-v", "error", "-select_streams", "a:0"],
        ...["-show_entries", "stream=duration", "-of", "csv=p=0", r.file],
      ]);
      assert.equal(p.video?.frames, r.total);
      const gap = Math.abs(Number(lines[0]) - r.total / fps);
      assert.ok(gap <= 1 / fps, `sound and picture end ${gap} s apart`);
    });
  }

  test("gives the same spans every time, a half frame going up", () => {
    const beats = [{ dur: 0.1 }, { dur: 0.2 }];
    const want = [
      { from: 0, count: 1 },
      { from: 1, count: 1 },
    ];
    assert.deepEqual(beatSpans(beats, 5), want);
    assert.deepEqual(beatSpans(beats, 5), want);
  });
});

describe("assembled files", () => {
  test("assembles from a folder whose name has %, quotes, spaces and accents", async () => {
    const r = await numbered(at(`100% "films" d'été %d`), [200, 200], 25);
    assert.deepEqual(r.got, r.want);
  });

  test("carries its colour tags", async () => {
    const r = await numbered(at("tags"), [200], 25);
    const { lines } = await run(localExec, [
      ...["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries"],
      ...["stream=color_primaries,color_transfer,color_space", "-of", "compact=p=0", r.file],
    ]);
    assert.equal(lines[0], "color_space=bt709|color_transfer=bt709|color_primaries=bt709");
  });
});
