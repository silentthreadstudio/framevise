import assert from "node:assert/strict";
import { join } from "node:path";
import { after, describe } from "node:test";
import { checkFadeBoxes, type Transition } from "../../src/checks/fades.ts";
import { test } from "../helpers/deadline.ts";
import { panelBox, scratch, tone } from "../media/fixtures.ts";

const tmp = scratch("fv-fade-boxes-");
after(tmp.cleanup);
const at = (name: string) => join(tmp.dir, name);

/** 0.5-1.5 s: at 30 fps frames 15 and 45 are its ends, 16-44 inside it. */
const FADE: Transition = { from: 0.5, to: 1.5 };
const film = { fps: 30 as const };
const SUBJECT = "transition from 0.500 s to 1.500 s";
/** The panel turned into a black rectangle, as the check names it. */
const BLACK_PANEL = /the largest is a dark box at x 64-192, y 40-104 px \(\d+\.\d % of the frame\)/;

type Report = Awaited<ReturnType<typeof checkFadeBoxes>>;
const verdicts = (r: Report) => r.findings.map((f) => [f.subject, f.ok]);
/** The finding's message after its file. */
const said = (r: Report, i = 0) => r.findings[i]?.message.replace(/^.*?\.mp4: /, "") ?? "";

// Each test runs ffmpeg a few times: well under bun's 5 s default alone, but not under heavy
// machine load, so each carries its own 60 s timeout.
describe("checkFadeBoxes", () => {
  test("passes a panel that shows content through the transition, naming its largest flat region", {
    timeout: 60_000,
  }, async () => {
    const file = await panelBox(at("clean.mp4"));
    const r = await checkFadeBoxes({ film, files: { "16x9": file }, transitions: [FADE] });
    assert.deepEqual(verdicts(r), [[SUBJECT, true]]);
    assert.match(said(r), /^frames 16-44, no box \(.*a box under 4\.0 % of the frame passes\)/);
    assert.equal(r.findings[0]?.format, "16x9");
    assert.equal(r.ok, true);
  });

  test("fails a panel that turns into a black rectangle mid-fade, naming its frames and the box", {
    timeout: 60_000,
  }, async () => {
    const file = await panelBox(at("black.mp4"), { box: { color: "black", from: 25, to: 35 } });
    const r = await checkFadeBoxes({ film, files: { "16x9": file }, transitions: [FADE] });
    assert.deepEqual(verdicts(r), [[SUBJECT, false]]);
    assert.match(
      said(r),
      /^frames 25-35 hold a box that is no mix of the ends \(frames 15 and 45\);/,
    );
    assert.match(said(r), BLACK_PANEL);
    assert.match(said(r), /at frame 25 \(0\.833 s\)/);
    assert.equal(r.ok, false);
  });

  test("fails panel A turning into a black rectangle on its way to panel B; passes A to B", {
    timeout: 60_000,
  }, async () => {
    const through = await panelBox(at("a-black-b.mp4"), {
      swapAt: 30,
      box: { color: "black", from: 25, to: 35 },
    });
    const r = await checkFadeBoxes({ film, files: { "16x9": through }, transitions: [FADE] });
    assert.deepEqual(verdicts(r), [[SUBJECT, false]]);
    assert.match(said(r), /^frames 25-35 hold a box/);
    assert.match(said(r), /a dark box at x 64-192, y 40-104 px/);
    const swap = await panelBox(at("a-b.mp4"), { swapAt: 30 });
    const clean = await checkFadeBoxes({ film, files: { "16x9": swap }, transitions: [FADE] });
    assert.deepEqual(verdicts(clean), [[SUBJECT, true]]);
  });

  test("fails a deep blue card that turns black, as dark as black in luma; passes one that stays black", {
    timeout: 60_000,
  }, async () => {
    const card = { fill: "0x0000ff" };
    const mid = await panelBox(at("blue.mp4"), {
      ...card,
      box: { color: "black", from: 25, to: 35 },
    });
    const r = await checkFadeBoxes({ film, files: { "16x9": mid }, transitions: [FADE] });
    assert.deepEqual(verdicts(r), [[SUBJECT, false]]);
    assert.match(said(r), BLACK_PANEL);
    // Black from frame 25 to the end: the transition's end shows it, so it fades to it.
    const out = await panelBox(at("blue-out.mp4"), {
      ...card,
      box: { color: "black", from: 25, to: 59 },
    });
    const faded = await checkFadeBoxes({ film, files: { "16x9": out }, transitions: [FADE] });
    assert.deepEqual(verdicts(faded), [[SUBJECT, true]]);
  });

  test("fails a black rectangle at 24 and 60 fps, counting frames at the film's rate", {
    timeout: 60_000,
  }, async () => {
    for (const [fps, from, to, run] of [
      [24, 18, 24, "18-24"],
      [60, 50, 70, "50-70"],
    ] as const) {
      const file = await panelBox(at(`black-${fps}.mp4`), {
        fps,
        box: { color: "black", from, to },
      });
      const r = await checkFadeBoxes({
        film: { fps },
        files: { "16x9": file },
        transitions: [FADE],
      });
      assert.deepEqual(verdicts(r), [[SUBJECT, false]], `${fps} fps`);
      assert.match(said(r), new RegExp(`^frames ${run} hold a box`), `${fps} fps`);
      assert.match(said(r), BLACK_PANEL, `${fps} fps`);
    }
  });

  test("judges the frames inside a 3- and a 2-frame transition, and none in a 1-frame one", {
    timeout: 60_000,
  }, async () => {
    const file = await panelBox(at("short.mp4"), { box: { color: "black", from: 31, to: 31 } });
    const r = await checkFadeBoxes({
      film,
      files: { "16x9": file },
      transitions: [
        { from: 1, to: 33 / 30 },
        { from: 1, to: 32 / 30 },
        { from: 1, to: 31 / 30 },
      ],
    });
    assert.deepEqual(
      r.findings.map((f, i) => [f.ok, said(r, i).replace(/;.*/, "")]),
      [
        [false, "frames 31 hold a box that is no mix of the ends (frames 30 and 33)"],
        [false, "frames 31 hold a box that is no mix of the ends (frames 30 and 32)"],
        [null, "no frame between its ends (frames 30 and 31)"],
      ],
    );
  });

  test("fails a panel that turns into a white rectangle", { timeout: 60_000 }, async () => {
    const file = await panelBox(at("white.mp4"), { box: { color: "white", from: 30, to: 30 } });
    const r = await checkFadeBoxes({ film, files: { "16x9": file }, transitions: [FADE] });
    assert.deepEqual(verdicts(r), [[SUBJECT, false]]);
    assert.match(said(r), /^frames 30 hold a box.*a light box at x 64-192, y 40-104 px/);
  });

  test("passes a box that an end of the transition shows: a fade out of it, not into it", {
    timeout: 60_000,
  }, async () => {
    const file = await panelBox(at("from-black.mp4"), { box: { color: "black", from: 0, to: 30 } });
    const r = await checkFadeBoxes({ film, files: { "16x9": file }, transitions: [FADE] });
    assert.deepEqual(verdicts(r), [[SUBJECT, true]]);
    // The panel is black at frame 15, so no part of it counts toward a box.
    assert.doesNotMatch(said(r), /dark box/);
  });

  test("a dip through black fails outside the film's intended black and is not judged inside it", {
    timeout: 60_000,
  }, async () => {
    const file = await panelBox(at("dip.mp4"), {
      box: { color: "black", from: 28, to: 32, whole: true },
    });
    const files = { "16x9": file };
    const stray = await checkFadeBoxes({ film, files, transitions: [FADE] });
    assert.deepEqual(verdicts(stray), [[SUBJECT, false]]);
    assert.match(said(stray), /^frames 28-32 hold a box.*a dark box at x 0-256, y 0-144 px/);
    const intended = await checkFadeBoxes({
      film: { ...film, intendedBlack: [{ from: 28 / 30, to: 33 / 30 }] },
      files,
      transitions: [FADE],
    });
    assert.deepEqual(verdicts(intended), [[SUBJECT, true]]);
    assert.match(said(intended), /; 5 inside intended black not judged$/);
  });

  test("fails a span that is not one, judges the rest, and judges one ending at the file's end", {
    timeout: 60_000,
  }, async () => {
    const file = await panelBox(at("spans.mp4"), { box: { color: "black", from: 50, to: 55 } });
    const r = await checkFadeBoxes({
      film,
      files: { "16x9": file },
      transitions: [
        { from: -0.2, to: 1 },
        { from: Number.NaN, to: 1 },
        { from: 1, to: 0.5 },
        { from: 1, to: Number.POSITIVE_INFINITY },
        { from: 1.5, to: 2 },
        { from: 1.5, to: 3 },
        { from: 2.5, to: 3 },
        FADE,
      ],
    });
    const bad = "not a transition: from and to must be finite seconds, 0 ≤ from < to";
    assert.deepEqual(
      r.findings.map((f, i) => [f.subject, f.ok, said(r, i).replace(/;.*/, "")]),
      [
        ["transition from -0.200 s to 1.000 s", false, bad],
        ["transition from NaN s to 1.000 s", false, bad],
        ["transition from 1.000 s to 0.500 s", false, bad],
        ["transition from 1.000 s to Infinity s", false, bad],
        // Its end is the file's last frame, 59.
        [
          "transition from 1.500 s to 2.000 s",
          false,
          "frames 50-55 hold a box that is no mix of the ends (frames 45 and 59)",
        ],
        [
          "transition from 1.500 s to 3.000 s",
          false,
          "frames 50-55 hold a box that is no mix of the ends (frames 45 and 59)",
        ],
        [
          "transition from 2.500 s to 3.000 s",
          null,
          "starts at frame 75, past the file's last (59)",
        ],
        [
          SUBJECT,
          true,
          "frames 16-44, no box (cells of 8 px at a 144 px short side spanning at most 8 of 255, within 48 of black or white",
        ],
      ],
    );
    assert.equal(r.ok, false);
  });

  test("does not judge a film with no transition, nor a file with no picture", {
    timeout: 60_000,
  }, async () => {
    const file = await panelBox(at("none.mp4"));
    const none = await checkFadeBoxes({ film, files: { "16x9": file }, transitions: [] });
    assert.deepEqual(
      none.findings.map((f) => [f.subject, f.ok, f.message]),
      [[file, null, "no transition to judge"]],
    );
    const sound = await tone(at("sound.wav"), 0.5);
    const r = await checkFadeBoxes({ film, files: { "16x9": sound }, transitions: [FADE] });
    assert.deepEqual(
      r.findings.map((f) => [f.subject, f.ok, f.message]),
      [[sound, null, "no picture"]],
    );
  });
});
