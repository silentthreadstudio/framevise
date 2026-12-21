import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import { buildCues } from "../../src/cues/index.ts";
import { assemble } from "../../src/media/assemble.ts";
import { localExec } from "../../src/media/exec.ts";
import { joins, probe } from "../../src/media/measure.ts";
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
            open: { video: await video(at("short.mp4"), { ...SMALL, frames: 29 }) },
            turn: { video: await video(at("t3.mp4"), { ...SMALL, frames: 15 }) },
          },
        },
        cues: table,
        out: at("bad"),
      }),
      /16x9: beat open: the render has 29 frames, the beat 30/,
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

  test("refuses a missing render, an undeclared format and a transition device", async () => {
    const open = { video: await video(at("o4.mp4"), { ...SMALL, frames: 30 }) };
    await assert.rejects(
      assemble({ film, renders: { "16x9": { open } }, cues: table, out: at("bad4") }),
      /beat turn has no render/,
    );
    await assert.rejects(
      assemble({ film, renders: { "1x1": { open } }, cues: table, out: at("bad5") }),
      /declares no 1x1 format/,
    );
    const device = beatFilm({ open: 1, turn: 0.5 }, { "16x9": smallFormat(64, 36) });
    device.beats[1] = {
      ...(device.beats[1] as (typeof device.beats)[number]),
      transitionIn: { kind: "device", device: "wipe", dur: 0.2 },
    };
    await assert.rejects(
      assemble({
        film: device,
        renders: { "16x9": { open, turn: open } },
        cues: table,
        out: at("bad6"),
      }),
      /beat turn enters through a device/,
    );
  });
});
