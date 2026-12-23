import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import type { Film } from "@framevise/spec";
import {
  checkBlank,
  checkFreeze,
  checkJoins,
  checkLength,
  checkLoudness,
  checkMotion,
  checkPicture,
} from "../../src/checks/renders.ts";
import { test } from "../helpers/deadline.ts";
import {
  beatFilm,
  captionHighlight,
  colourCuts,
  ffmpeg,
  heldStill,
  openingHold,
  pan,
  scratch,
  smallFormat,
  tone,
  typing,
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

  test("passes clicks alone that stand at the ceiling, and no other quiet file", async () => {
    const file = await tone(at("c.wav"), 3, 1000); // -21.1 LUFS, -18.1 dBTP
    const judge = async (maxDbtp: number, clicksOnly: boolean) => {
      const limits = { target: -16, maxDbtp };
      return (await checkLoudness({ files: [file], limits, clicksOnly })).findings[0];
    };
    const clicks = await judge(-18, true);
    assert.equal(clicks?.ok, true, clicks?.message);
    assert.match(clicks?.message ?? "", /as loud as its clicks allow/);
    assert.equal((await judge(-18, false))?.ok, false, "a film with voice or music");
    assert.equal((await judge(-2, true))?.ok, false, "peaks far under the ceiling");
    assert.equal((await judge(-19, true))?.ok, false, "peaks over the ceiling");
    assert.equal((await judge(-17.7, true))?.ok, true, "as far under as still stands at it");
    assert.equal((await judge(-17.6, true))?.ok, false, "further under than that");
    assert.equal((await judge(-18.2, true))?.ok, false, "over by the meter's next step");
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
  test("fails seeded frozen seconds", async () => {
    const file = await withStill(at("frozen.mp4"), { ...SMALL, seconds: 1, stillSeconds: 3 });
    const r = await checkFreeze({ files: { "16x9": file } });
    assert.equal(r.ok, false);
    assert.match(r.findings[0]?.message ?? "", /holds still from 1\.0\d\d s to 4\.0\d\d s/);
  });

  // D119: over 1 s is a warning, over 2.5 s fails.
  test("says nothing at 1 s, warns from a frame over it, fails a frame over 2.5 s", {
    timeout: 60_000,
  }, async () => {
    const still = async (frames: number) => {
      const stillSeconds = frames / SMALL.fps;
      const file = at(`rest-${frames}.mp4`);
      await withStill(file, { ...SMALL, seconds: 1, stillSeconds });
      return (await checkFreeze({ files: { "16x9": file } })).findings.map((f) => [f.ok, !!f.note]);
    };
    const { fps } = SMALL;
    assert.deepEqual(await still(fps), [[true, false]]);
    const warned = [
      [true, true],
      [true, false],
    ];
    assert.deepEqual(await still(fps + 1), warned);
    assert.deepEqual(await still(2.5 * fps), warned);
    assert.deepEqual(await still(Math.floor(2.5 * fps) + 1), [[false, false]]);
  });

  test("passes picture that never holds a second", async () => {
    const short = await withStill(at("brief.mp4"), { ...SMALL, seconds: 1, stillSeconds: 0.5 });
    const r = await checkFreeze({ files: { "16x9": short } });
    assert.ok(r.ok, JSON.stringify(r.findings));
  });

  test("judges no freeze on one frame", async () => {
    const file = at("single.mp4");
    await ffmpeg(["-f", "lavfi", "-i", "color=s=64x36:r=30", "-frames:v", "1", file]);
    const r = await checkFreeze({ files: { "16x9": file } });
    assert.deepEqual(
      r.findings.map((f) => f.ok),
      [null],
    );
  });

  // The ffmpeg-heavy tests below, and checkMotion's, take a few seconds alone and over 5 s under
  // heavy machine load, past bun's 5 s default: each carries its own 60 s timeout.
  /** Each finding as `[ok, message]`, the film declaring `spans` (from, to) as intended still. */
  const frozen = async (file: string, ...spans: [number, number][]) =>
    (
      await checkFreeze({
        files: { "16x9": file },
        film: { intendedStill: spans.map(([from, to]) => ({ from, to, reason: "held" })) },
      })
    ).findings.map((f) => [f.ok, f.message]);

  // Owner, D77: a declared span exempts freeze as it does motion.
  test("passes a still the film declares, and fails it undeclared", {
    timeout: 60_000,
  }, async () => {
    const hold = await openingHold(at("f-hold.mp4"), {
      w: 160,
      h: 90,
      fps: 30,
      holdSeconds: 3,
      seconds: 2,
    });
    assert.deepEqual(await frozen(hold), [
      [false, "holds still from 0.000 s to 3.000 s (3.00 s; at most 2.5 s)"],
    ]);
    assert.deepEqual(await frozen(hold, [0, 3]), [
      [
        true,
        "holds still from 0.000 s to 3.000 s, inside the intended still from 0 s to 3 s: held",
      ],
      [true, "no still over 2.5 s"],
    ]);
  });

  // Verifier recheck round 4, B2, as for motion: a still the declared spans cover only in part,
  // beyond a frame of rounding, is judged whole.
  test("fails whole a still that declared spans cover only in part", {
    timeout: 60_000,
  }, async () => {
    const still = await heldStill(at("f-still-4.mp4"), { w: 320, h: 180, seconds: 4 });
    const whole = "holds still from 0.000 s to 4.000 s (4.00 s; at most 2.5 s)";
    assert.deepEqual(await frozen(still, [1, 3]), [
      [false, `${whole}; the intended still from 1 s to 3 s covers only part of it`],
    ]);
    assert.deepEqual(await frozen(still, [0, 3.9]), [
      [false, `${whole}; the intended still from 0 s to 3.9 s covers only part of it`],
    ]);
    assert.deepEqual(await frozen(still, [0, 3.967]), [
      [
        true,
        "holds still from 0.000 s to 4.000 s, inside the intended still from 0 s to 3.967 s: held",
      ],
      [true, "no still over 2.5 s"],
    ]);
  });
});

describe("checkMotion", () => {
  // testsrc2 barely moves at 64x36; at 160x90 every frame changes.
  const MOVING = { w: 160, h: 90, fps: 30 };
  const LIMITS =
    "quiet when no area changes by 20 of 255, or under 0.29 % of the frame by over 2, per 1/30 s at a 72 px short side; at most 2.5 s";
  // The suite under this judges the rule on one stretch, so it asks for no still-share finding.
  const stretches = (input: Parameters<typeof checkMotion>[0]) =>
    checkMotion({ ...input, share: false });
  /** Each finding as `[ok, message]`. */
  const told = async (file: string, film?: Pick<Film, "intendedStill">) =>
    (await stretches({ files: { "16x9": file }, ...(film ? { film } : {}) })).findings.map((f) => [
      f.ok,
      f.message,
    ]);

  test("fails a slow pan that freeze passes, naming the span and its limits", {
    timeout: 60_000,
  }, async () => {
    const slow = await pan(at("pan.mp4"), { ...MOVING, window: 1920, seconds: 3 });
    assert.ok((await checkFreeze({ files: { "16x9": slow } })).ok);
    assert.deepEqual(await told(slow), [
      [false, `nearly still from 0.000 s to 3.000 s (3.00 s; ${LIMITS})`],
    ]);
  });

  test("says nothing at 1 s, warns from a frame over it, fails a frame over 2.5 s", {
    timeout: 60_000,
  }, async () => {
    const { fps } = MOVING;
    const still = async (frames: number) => {
      const file = at(`m-rest-${frames}.mp4`);
      await withStill(file, { ...MOVING, seconds: 1, stillSeconds: frames / fps });
      return (await stretches({ files: { "16x9": file } })).findings;
    };
    const short = await still(fps);
    assert.deepEqual(
      short.map((f) => [f.ok, f.note]),
      [[true, undefined]],
    );
    assert.match(short[0]?.message ?? "", /the longest is 1\.00 s from 1\.000 s$/);
    for (const frames of [fps + 1, 2.5 * fps]) {
      const [rest, summary] = await still(frames);
      assert.equal(rest?.ok, true);
      assert.match(rest?.note ?? "", /^a rest of \d\.\d\d s$/);
      assert.match(rest?.message ?? "", /^nearly still from 1\.000 s to .*a warning/);
      assert.equal(summary?.ok, true);
    }
    const [long] = await still(Math.floor(2.5 * fps) + 1);
    assert.equal(long?.ok, false);
    assert.match(long?.message ?? "", /^nearly still from 1\.000 s to 3\.533 s \(2\.53 s;/);
  });

  // A short rest is a warning with or without a declaration, and says one that covers only part.
  test("says of a warned rest that a declared span covers only part of it", {
    timeout: 60_000,
  }, async () => {
    const hold = await openingHold(at("warn-part.mp4"), { ...MOVING, holdSeconds: 2, seconds: 2 });
    const film = { intendedStill: [{ from: 0, to: 1, reason: "title" }] };
    const files = { "16x9": hold };
    for (const r of [await stretches({ files, film }), await checkFreeze({ files, film })]) {
      assert.equal(r.findings[0]?.ok, true);
      assert.match(
        r.findings[0]?.message ?? "",
        /a warning.*; the intended still from 0 s to 1 s covers only part of it$/,
      );
    }
  });

  test("passes moving picture", { timeout: 60_000 }, async () => {
    const moving = await video(at("m-moving.mp4"), { ...MOVING, frames: 90 });
    const r = await stretches({ files: { "16x9": moving } });
    assert.ok(r.ok, JSON.stringify(r.findings));
  });

  // Verifier round 2, F1: at 60 fps a frame changes half as much. A pan of 1 px a frame across a
  // 1400 px window at 60 fps is 2 px a frame at 30 fps, which passes; per frame it changes by
  // under 20 throughout, so a per-frame floor failed it.
  test("passes at 60 fps the pan it passes at 30 fps", { timeout: 60_000 }, async () => {
    const at60 = await pan(at("pan-60.mp4"), { ...MOVING, fps: 60, window: 1400, seconds: 3 });
    const at30 = await pan(at("pan-30.mp4"), { ...MOVING, window: 1400, seconds: 3, step: 2 });
    const r = await stretches({ files: { "16x9": at60, "9x16": at30 } });
    assert.ok(r.ok, JSON.stringify(r.findings));
  });

  test("fails at 24 fps a pan of 1.25 % of the width a second", { timeout: 60_000 }, async () => {
    const slow = await pan(at("pan-24.mp4"), { ...MOVING, fps: 24, window: 1920, seconds: 3 });
    assert.deepEqual(await told(slow), [
      [false, `nearly still from 0.000 s to 3.000 s (3.00 s; ${LIMITS})`],
    ]);
  });

  // Owner, D77: a still slide where only a cursor blinks or a small dot
  // crosses stays nearly still: each changes under 0.1 % of the frame, under the 0.29 % share.
  test("fails a still slide where only a cursor blinks or a small dot crosses", {
    timeout: 60_000,
  }, async () => {
    const SLIDE = { w: 320, h: 180, seconds: 4 };
    const blink = await heldStill(at("blink.mp4"), {
      ...SLIDE,
      after: ",drawbox=x=150:y=80:w=3:h=8:color=white:t=fill:enable='lt(mod(t\\,1)\\,0.5)'",
    });
    const dot = await heldStill(at("dot.mp4"), {
      ...SLIDE,
      after: "[s];color=c=red:s=4x4:r=30[d];[s][d]overlay=x='20+20*t':y=40:shortest=1",
    });
    for (const file of [blink, dot]) {
      assert.deepEqual(await told(file), [
        [false, `nearly still from 0.000 s to 4.000 s (4.00 s; ${LIMITS})`],
      ]);
    }
  });

  // Owner, D77: typing alone on a still screen is nearly still, like a
  // lone cursor. The verifier's clip (recheck round 4): 28 px code at 1080p, 12 characters a
  // second, changes at most 0.09 % of the frame per 1/30 s, under the 0.29 % share.
  test("fails code typed on a still editor, which freeze fails too", {
    timeout: 60_000,
  }, async () => {
    const typed = await typing(at("typing.mp4"));
    assert.equal((await checkFreeze({ files: { "16x9": typed } })).ok, false);
    assert.deepEqual(await told(typed), [
      [false, `nearly still from 0.000 s to 4.000 s (4.00 s; ${LIMITS})`],
    ]);
  });

  // The share rule's edge, on hard-edged blocks rather than text: twenty blocks appear one every
  // 0.2 s on a still slide, in two rows of ten. 40 px ones (120 px at 1080p) change 0.69-0.88 % of
  // the frame, well over the 0.29 % share, and pass; 16 px ones change 0.17 %, under it, and fail.
  test("passes large blocks appearing one by one on a still slide, and fails 16 px ones", {
    timeout: 60_000,
  }, async () => {
    const typed = (size: number) =>
      heldStill(at(`typed-${size}.mp4`), {
        w: 640,
        h: 360,
        seconds: 4,
        after: Array.from(
          { length: 20 },
          (_, k) =>
            `,drawbox=x=${10 + (k % 10) * (size + 2)}:y=${60 + Math.floor(k / 10) * (size + 2)}:w=${size}:h=${size}:color=white:t=fill:enable='gte(t\\,${(0.2 * k).toFixed(1)})'`,
        ).join(""),
      });
    const r = await stretches({ files: { "16x9": await typed(40), "9x16": await typed(16) } });
    assert.deepEqual(
      r.findings.map((f) => [f.format, f.ok]),
      [
        ["16x9", true],
        ["9x16", false],
      ],
    );
  });

  // Owner, D77: a caption's word highlight on a still frame is motion.
  // Each highlight changes 0.39-0.41 % of the frame by over 2; by over 4, 0.26 %, which failed it.
  test("passes a still frame where only a caption's words light up in turn", {
    timeout: 60_000,
  }, async () => {
    const caption = await captionHighlight(at("caption.mp4"));
    const [ok, message] = (await told(caption))[0] ?? [];
    assert.equal(ok, true, String(message));
    assert.match(String(message), /^no nearly still stretch over 2\.5 s/);
  });

  // Verifier round 2, N4: what motion catches beyond freeze.
  test("fails a still under grain and a heavily compressed still, which freeze passes", {
    timeout: 60_000,
  }, async () => {
    const grain = await heldStill(at("grain.mp4"), {
      w: 640,
      h: 360,
      seconds: 3,
      after: ",noise=alls=12:allf=t",
    });
    const squeezed = await heldStill(at("crf35.mp4"), {
      w: 1280,
      h: 720,
      seconds: 3,
      encode: ["-c:v", "libx264", "-crf", "35", "-g", "15", "-pix_fmt", "yuv420p"],
    });
    for (const file of [grain, squeezed]) {
      assert.ok((await checkFreeze({ files: { "16x9": file } })).ok, file);
      assert.deepEqual(await told(file), [
        [false, `nearly still from 0.000 s to 3.000 s (3.00 s; ${LIMITS})`],
      ]);
    }
  });

  // Owner, D77: stillness is exempt only where the film declares it.
  test("passes an opening hold the film declares, and fails it undeclared", {
    timeout: 60_000,
  }, async () => {
    const hold = await openingHold(at("hold.mp4"), { ...MOVING, holdSeconds: 3, seconds: 2 });
    const declared = [{ from: 0, to: 3, reason: "title hold" }];
    assert.deepEqual(await told(hold), [
      [false, `nearly still from 0.000 s to 3.000 s (3.00 s; ${LIMITS})`],
    ]);
    assert.deepEqual(await told(hold, { intendedStill: declared }), [
      [
        true,
        "nearly still from 0.000 s to 3.000 s, inside the intended still from 0 s to 3 s: title hold",
      ],
      [true, `no nearly still stretch over 2.5 s (${LIMITS})`],
    ]);
  });

  test("passes a 3 s fade the film declares, and fails it undeclared", {
    timeout: 60_000,
  }, async () => {
    const fade = await heldStill(at("fade.mp4"), {
      w: 320,
      h: 180,
      seconds: 3,
      after: ",fade=t=out:st=0:d=3",
    });
    const declared = [{ from: 0, to: 3, reason: "fade to black" }];
    assert.equal((await stretches({ files: { "16x9": fade } })).ok, false);
    const r = await stretches({ files: { "16x9": fade }, film: { intendedStill: declared } });
    assert.ok(r.ok, JSON.stringify(r.findings));
    assert.match(
      r.findings[0]?.message ?? "",
      /inside the intended still from 0 s to 3 s: fade to black$/,
    );
  });

  // Verifier recheck round 4, B2: a declaration covers a stretch, all but a frame of rounding, or
  // the stretch is judged whole; it buys no allowance beside it or between two spans.
  test("passes a stretch only when declared spans cover all of it, else fails it whole", {
    timeout: 60_000,
  }, async () => {
    const still = await heldStill(at("m-still-4.mp4"), { w: 320, h: 180, seconds: 4 });
    const whole = `nearly still from 0.000 s to 4.000 s (4.00 s; ${LIMITS})`;
    const r = (...spans: [number, number][]) =>
      told(still, { intendedStill: spans.map(([from, to]) => ({ from, to, reason: "held" })) });
    assert.deepEqual(await r([1, 3]), [
      [false, `${whole}; the intended still from 1 s to 3 s covers only part of it`],
    ]);
    assert.deepEqual(await r([0.9, 1.9], [2.9, 3.9]), [
      [
        false,
        `${whole}; the intended stills from 0.9 s to 1.9 s and from 2.9 s to 3.9 s cover only part of it`,
      ],
    ]);
    assert.deepEqual(await r([0, 3.1]), [
      [false, `${whole}; the intended still from 0 s to 3.1 s covers only part of it`],
    ]);
    assert.deepEqual(await r([0, 3.9]), [
      [false, `${whole}; the intended still from 0 s to 3.9 s covers only part of it`],
    ]);
    // A frame left over (1/30 s) is rounding.
    assert.deepEqual(await r([0, 3.967]), [
      [
        true,
        "nearly still from 0.000 s to 4.000 s, inside the intended still from 0 s to 3.967 s: held",
      ],
      [true, `no nearly still stretch over 2.5 s (${LIMITS})`],
    ]);
    assert.deepEqual(await r([0, 2], [2, 4]), [
      [
        true,
        "nearly still from 0.000 s to 4.000 s, inside the intended still from 0 s to 2 s: held",
      ],
      [
        true,
        "nearly still from 0.000 s to 4.000 s, inside the intended still from 2 s to 4 s: held",
      ],
      [true, `no nearly still stretch over 2.5 s (${LIMITS})`],
    ]);
  });

  // Verifier round 2, N5: spans in stream time, as freeze reports them. One second of pattern at
  // 10 fps, then 2 s still at 30 fps: counted by frame at 30 fps, the still would start at 0.333 s.
  test("times a span by the stream's clock, as freeze does, at a varying frame rate", {
    timeout: 60_000,
  }, async () => {
    const varying = at("varying.mp4");
    await ffmpeg([
      "-filter_complex",
      [
        "testsrc2=s=160x90:r=10:d=1,settb=1/30[a]",
        "color=c=gray:s=160x90:r=30:d=2,settb=1/30[b]",
        "testsrc2=s=160x90:r=30:d=1,settb=1/30[c]",
        "[a][b][c]concat=n=3",
      ].join(";"),
      ...["-fps_mode", "passthrough", "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p"],
      varying,
    ]);
    const [still] = await told(varying);
    const [frozen] = (await checkFreeze({ files: { "16x9": varying } })).findings;
    assert.match(String(still?.[1]), /^nearly still from 1\.000 s to 3\.000 s/);
    assert.match(frozen?.message ?? "", /^holds still from 1\.000 s to 3\.000 s/);
  });
});

// D90: what is nearly still adds up, however it is cut up and whatever the film declares.
describe("checkMotion's still share", () => {
  const SIZE = { w: 128, h: 72, seconds: 4 };
  const shares = (r: Awaited<ReturnType<typeof checkMotion>>) =>
    r.findings.filter((f) => f.message.includes("% of the film"));
  /** The share printed for a clip, and whether it passed. */
  const share = async (file: string) =>
    shares(await checkMotion({ files: { "16x9": file } })).map((f) => [
      f.ok,
      /for ([\d.]+) %/.exec(f.message)?.[1],
    ]);
  /** A clip whose every pixel is `lum` of the frame number N and the position X, Y. */
  async function drawn(name: string, seconds: number, lum: string): Promise<string> {
    const file = at(name);
    await ffmpeg([
      ...["-f", "lavfi", "-i", `color=c=black:s=${SIZE.w}x${SIZE.h}:r=30:d=${seconds}`],
      ...["-vf", `format=gray,geq=lum='${lum}'`],
      ...["-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p", file],
    ]);
    return file;
  }

  test("fails a clip still for 0.9 s of every second, which passes the rest rule", {
    timeout: 60_000,
  }, async () => {
    const file = await drawn(
      "nine-tenths.mp4",
      4,
      "if(lt(mod(N\\,30)\\,27)\\,40\\,if(eq(mod(N\\,30)\\,28)\\,100\\,200))",
    );
    const r = await checkMotion({ files: { "16x9": file } });
    assert.deepEqual(
      r.findings.map((f) => [f.ok, f.message.replace(/ \(quiet when.*/, "")]),
      [
        [true, "no nearly still stretch over 2.5 s"],
        [
          false,
          "still for 45.7 % of the film (1.60 of 3.50 s: nothing changes by over 8 of 255 on 1 % of the picture within 0.5 s; declared holds included; at most 30 %)",
        ],
      ],
    );
  });

  test("counts one held frame, and a slide where only a cursor blinks, as still throughout", {
    timeout: 60_000,
  }, async () => {
    const held = await heldStill(at("share-still.mp4"), SIZE);
    const cursor = await drawn(
      "share-cursor.mp4",
      4,
      "if(between(X\\,20\\,21)*between(Y\\,30\\,31)*lt(mod(N\\,30)\\,15)\\,0\\,200)",
    );
    assert.deepEqual(await share(held), [[false, "100.0"]]);
    assert.deepEqual(await share(cursor), [[false, "100.0"]]);
  });

  test("fails slides cut every second or every two", { timeout: 60_000 }, async () => {
    const slides = (every: number) =>
      drawn(`slides-${every}.mp4`, 8, `40+50*mod(floor(N/${every * 30})\\,4)`);
    assert.deepEqual(await share(await slides(1)), [[false, "53.3"]]);
    assert.deepEqual(await share(await slides(2)), [[false, "80.0"]]);
  });

  test("passes a picture drawn on threes: a held drawing is not a stop", {
    timeout: 60_000,
  }, async () => {
    const file = at("on-threes.mp4");
    await ffmpeg([
      ...["-f", "lavfi", "-i", `testsrc2=s=${SIZE.w}x${SIZE.h}:r=10:d=4`],
      ...["-vf", "fps=30", "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p", file],
    ]);
    assert.deepEqual(await share(file), [[true, "0.0"]]);
  });

  test("fails a clip the film declares still from start to end", {
    timeout: 60_000,
  }, async () => {
    const still = await heldStill(at("share-declared.mp4"), SIZE);
    const film = { intendedStill: [{ from: 0, to: SIZE.seconds, reason: "held" }] };
    const r = await checkMotion({ files: { "16x9": still }, film });
    assert.deepEqual(
      r.findings.map((f) => f.ok),
      [true, true, false],
    );
    assert.match(shares(r)[0]?.message ?? "", /^still for 100\.0 % of the film/);
  });

  test("passes a declared opening hold under the cap, one share per format", {
    timeout: 60_000,
  }, async () => {
    const hold = await openingHold(at("share-hold.mp4"), {
      w: SIZE.w,
      h: SIZE.h,
      fps: 30,
      holdSeconds: 1.2,
      seconds: 2.8,
    });
    const film = { intendedStill: [{ from: 0, to: 1.2, reason: "title" }] };
    const r = await checkMotion({ files: { "16x9": hold, "9x16": hold }, film });
    assert.ok(r.ok, JSON.stringify(r.findings));
    assert.deepEqual(
      shares(r).map((f) => [f.format, f.ok, /for ([\d.]+) %/.exec(f.message)?.[1]]),
      [
        ["16x9", true, "20.0"],
        ["9x16", true, "20.0"],
      ],
    );
  });
});
