/**
 * Dim text on black is not black (lab rounds 8 and 9): a film that builds from darkness keeps its
 * first faint words, and `checkBlank` counts no frame of them as blank.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, describe } from "node:test";
import { checkBlank } from "../../src/checks/renders.ts";
import { test } from "../helpers/deadline.ts";
import { ffmpeg, scratch } from "../media/fixtures.ts";

const tmp = scratch("fv-blank-dim-");
after(tmp.cleanup);

/**
 * A word's worth of thin strokes of `grey` on black, encoded as a deliverable is (lossy, 4:2:0),
 * so what is judged is what a viewer's file holds.
 */
async function dimWord(name: string, grey: string): Promise<string> {
  const path = join(tmp.dir, name);
  const strokes = [40, 52, 64, 76, 88].map(
    (x) => `drawbox=x=${x}:y=80:w=3:h=24:color=${grey}:t=fill`,
  );
  await ffmpeg([
    ...["-f", "lavfi", "-i", "color=c=black:s=320x180:r=30"],
    ...["-vf", strokes.join(","), "-frames:v", "10"],
    ...["-c:v", "libx264", "-crf", "15", "-pix_fmt", "yuv420p", path],
  ]);
  return path;
}

describe("checkBlank on dim text on black", () => {
  const film = { fps: 30 as const };

  test("passes text as faint as 16 of 255, with no black declared", async () => {
    const r = await checkBlank({ film, files: { "16x9": await dimWord("dim.mp4", "0x101010") } });
    assert.deepEqual(
      r.findings.map((f) => [f.ok, f.message]),
      [[true, "10 frames: 0 white, 0 black (0 inside intended black; within 4 of 255 or 0)"]],
    );
  });

  // The control: with nothing above the tolerance the same frames are black, so the pass above is
  // the text's doing.
  test("fails the same frames when the text is within the tolerance of black", async () => {
    const r = await checkBlank({ film, files: { "16x9": await dimWord("gone.mp4", "0x030303") } });
    assert.equal(r.ok, false);
    assert.match(r.findings[0]?.message ?? "", /10 black .*outside intended black/);
  });
});
