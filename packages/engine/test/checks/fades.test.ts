import assert from "node:assert/strict";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { checkFadeBoxes, type Transition } from "../../src/checks/fades.ts";
import { panelBox, scratch, tone } from "../media/fixtures.ts";

const tmp = scratch("fv-fade-boxes-");
after(tmp.cleanup);
const at = (name: string) => join(tmp.dir, name);

/** 0.5-1.5 s: frames 15 and 45 are its ends, 16-44 inside it. */
const FADE: Transition = { from: 0.5, to: 1.5 };
const film = { fps: 30 as const };

const verdicts = (r: Awaited<ReturnType<typeof checkFadeBoxes>>) =>
  r.findings.map((f) => [f.subject, f.ok]);
const frames = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

// Each test runs ffmpeg a few times: well under bun's 5 s default alone, but not under heavy
// machine load, so each carries its own 60 s timeout.
describe("checkFadeBoxes", () => {
  test("passes a panel that shows content through the transition, naming its largest flat region", {
    timeout: 60_000,
  }, async () => {
    const file = await panelBox(at("clean.mp4"));
    const r = await checkFadeBoxes({ film, files: { "16x9": file }, transitions: [FADE] });
    assert.deepEqual(verdicts(r), [["transition from 0.500 s to 1.500 s", true]]);
    assert.match(r.findings[0]?.message ?? "", /frames 16-44, no box .*a box under 4\.0 % of/);
    assert.equal(r.findings[0]?.format, "16x9");
    assert.equal(r.ok, true);
  });

  test("fails each frame where the panel turns into a black rectangle mid-fade, naming the box", {
    timeout: 60_000,
  }, async () => {
    const file = await panelBox(at("black.mp4"), { color: "black", from: 25, to: 35 });
    const r = await checkFadeBoxes({ film, files: { "16x9": file }, transitions: [FADE] });
    assert.deepEqual(
      verdicts(r),
      frames(25, 35).map((f) => [`frame ${f} at ${(f / 30).toFixed(3)} s`, false]),
    );
    assert.match(
      r.findings[0]?.message ?? "",
      /: a dark box at x 64-192, y 40-104 px \(\d+\.\d % of the frame\), which neither end of the transition from 0\.500 s to 1\.500 s \(frames 15 and 45\) has;/,
    );
    assert.equal(r.ok, false);
  });

  test("fails a panel that turns into a white rectangle", { timeout: 60_000 }, async () => {
    const file = await panelBox(at("white.mp4"), { color: "white", from: 30, to: 30 });
    const r = await checkFadeBoxes({ film, files: { "16x9": file }, transitions: [FADE] });
    assert.deepEqual(verdicts(r), [["frame 30 at 1.000 s", false]]);
    assert.match(r.findings[0]?.message ?? "", /a light box at x 64-192, y 40-104 px/);
  });

  test("passes a box that an end of the transition shows: a fade out of it, not into it", {
    timeout: 60_000,
  }, async () => {
    const file = await panelBox(at("from-black.mp4"), { color: "black", from: 0, to: 30 });
    const r = await checkFadeBoxes({ film, files: { "16x9": file }, transitions: [FADE] });
    assert.deepEqual(verdicts(r), [["transition from 0.500 s to 1.500 s", true]]);
    // The panel is black at frame 15, so no part of it counts toward a box.
    assert.doesNotMatch(r.findings[0]?.message ?? "", /dark box/);
  });

  test("a dip through black fails outside the film's intended black and is not judged inside it", {
    timeout: 60_000,
  }, async () => {
    const file = await panelBox(at("dip.mp4"), { color: "black", from: 28, to: 32, whole: true });
    const files = { "16x9": file };
    const stray = await checkFadeBoxes({ film, files, transitions: [FADE] });
    assert.deepEqual(
      verdicts(stray),
      frames(28, 32).map((f) => [`frame ${f} at ${(f / 30).toFixed(3)} s`, false]),
    );
    assert.match(stray.findings[0]?.message ?? "", /a dark box at x 0-256, y 0-144 px/);
    const intended = await checkFadeBoxes({
      film: { ...film, intendedBlack: [{ from: 28 / 30, to: 33 / 30 }] },
      files,
      transitions: [FADE],
    });
    assert.deepEqual(verdicts(intended), [["transition from 0.500 s to 1.500 s", true]]);
    assert.match(intended.findings[0]?.message ?? "", /; 5 inside intended black not judged$/);
  });

  test("does not judge a transition with no frame inside, one past the file's end, or none", {
    timeout: 60_000,
  }, async () => {
    const file = await panelBox(at("edges.mp4"));
    const r = await checkFadeBoxes({
      film,
      files: { "16x9": file },
      transitions: [
        { from: 1, to: 31 / 30 },
        { from: 1.5, to: 2 },
      ],
    });
    assert.deepEqual(
      r.findings.map((f) => [f.subject, f.ok, f.message.slice(file.length)]),
      [
        [
          "transition from 1.000 s to 1.033 s",
          null,
          ": no frame between its ends (frames 30 and 31)",
        ],
        [
          "transition from 1.500 s to 2.000 s",
          null,
          ": ends at frame 60, past the file's last (59)",
        ],
      ],
    );
    assert.equal(r.ok, true);
    const none = await checkFadeBoxes({ film, files: { "16x9": file }, transitions: [] });
    assert.deepEqual(verdicts(none), [[file, null]]);
    assert.equal(none.findings[0]?.message, "no transition to judge");
  });

  test("does not judge a file with no picture", { timeout: 60_000 }, async () => {
    const file = await tone(at("sound.wav"), 0.5);
    const r = await checkFadeBoxes({ film, files: { "16x9": file }, transitions: [FADE] });
    assert.deepEqual(
      r.findings.map((f) => [f.subject, f.ok, f.message]),
      [[file, null, "no picture"]],
    );
  });
});
