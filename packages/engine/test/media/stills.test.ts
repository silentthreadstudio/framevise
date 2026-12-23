/** A styleframe still: its place in the film, its manifest row and its text floor. */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import type { PageCopies } from "../../src/jobs/hyperframes.ts";
import { readManifest } from "../../src/manifest/index.ts";
import { frames } from "../../src/media/measure.ts";
import { type StillInput, saveStill } from "../../src/media/stills.ts";
import { RefusalError } from "../../src/process/index.ts";
import { test } from "../helpers/deadline.ts";
import { ffmpeg, scratch, smallFormat } from "./fixtures.ts";

const tmp = scratch("fv-stills-");
after(tmp.cleanup);

/** A white 480x270 PNG with four solid-stemmed E's `cap` px tall. */
async function png(name: string, cap: number): Promise<string> {
  const stroke = Math.max(2, Math.round(cap / 7));
  const wide = Math.round(cap * 0.6);
  const boxes: string[] = [];
  for (let k = 0; k < 4; k++) {
    const x = 20 + k * (wide + Math.round(cap / 4));
    const bars = [0, Math.round(cap / 2) - 1, cap - stroke].map((y) => [x, 100 + y, wide, stroke]);
    for (const [bx, by, w, h] of [[x, 100, stroke, cap], ...bars]) {
      boxes.push(`drawbox=x=${bx}:y=${by}:w=${w}:h=${h}:color=black:t=fill`);
    }
  }
  const file = join(tmp.dir, name);
  await ffmpeg([
    ...["-f", "lavfi", "-i", "color=c=white:s=480x270", "-vf", `format=rgb24,${boxes.join(",")}`],
    ...["-frames:v", "1", file],
  ]);
  return file;
}

function still(name: string, frame: string): StillInput {
  const dir = join(tmp.dir, name);
  mkdirSync(dir, { recursive: true });
  return {
    dir,
    film: { formats: { "16x9": smallFormat(480, 270) } },
    moment: "hook",
    beat: "b1",
    t: 0.5,
    format: "16x9",
    frame,
    job: "job-1",
  };
}

describe("saveStill", () => {
  test("copies the frame and adds a row only when the picture changes", async () => {
    const first = await png("first.png", 48);
    const input = still("rows", first);
    const saved = await saveStill(input);
    assert.equal(saved.path, "styleframes/hook/16x9.png");
    assert.ok(saved.ok, saved.message);
    assert.deepEqual(readFileSync(join(input.dir, saved.path)), readFileSync(first));
    await saveStill(input);
    assert.equal(readManifest(input.dir).length, 1);
    await saveStill({ ...input, frame: await png("second.png", 44) });
    await saveStill(input);
    const rows = readManifest(input.dir);
    assert.deepEqual(
      rows.map((r) => r.id),
      ["styleframe-hook-16x9-1", "styleframe-hook-16x9-2", "styleframe-hook-16x9-3"],
    );
    assert.equal(rows[2]?.files[0]?.sha256, rows[0]?.files[0]?.sha256);
    assert.deepEqual(rows[0]?.made.job, "job-1");
  });

  test("fails a still whose text is under the floor", async () => {
    const saved = await saveStill(still("small", await png("small.png", 20)));
    assert.equal(saved.ok, false);
    assert.match(saved.message, /20 px cap .*the floor is 40 px cap/);
  });

  test("keeps a still whose only trouble is a doubt, and says the doubt", async () => {
    const frame = await png("doubt.png", 20);
    const decoded = await frames(frame, [0]);
    const rgb = decoded.read(0).slice();
    decoded.close();
    // Its page draws the line again whatever is unpainted.
    const page: PageCopies = async (_, asked) =>
      asked.map(() => ({ rgb, w: 480, h: 270, elements: [] }));
    const saved = await saveStill({ ...still("doubt", frame), page });
    assert.equal(saved.ok, true, saved.message);
    assert.match(saved.doubt ?? "", /^could not tell whether this is text: /);
  });

  test("does not pass a still whose page was not seen", async () => {
    const page: PageCopies = async (_, asked) => asked.map(() => ({ why: "no page" }));
    const saved = await saveStill({ ...still("unseen", await png("unseen.png", 20)), page });
    assert.equal(saved.ok, false, saved.message);
    assert.match(saved.doubt ?? "", /no page/);
  });

  test("writes nothing through a symlink that leaves the film", async () => {
    const frame = await png("linked.png", 48);
    const outside = join(tmp.dir, "outside");
    mkdirSync(outside);
    const folder = still("folder", frame);
    symlinkSync(outside, join(folder.dir, "styleframes"));
    await assert.rejects(saveStill(folder), RefusalError);

    const ledger = still("ledger", frame);
    writeFileSync(join(outside, "ledger"), "");
    symlinkSync(join(outside, "ledger"), join(ledger.dir, "manifest.jsonl"));
    await assert.rejects(saveStill(ledger), RefusalError);
    assert.equal(readFileSync(join(outside, "ledger"), "utf8"), "");
  });

  test("writes and deletes nothing through a link that stays inside the film", async () => {
    const input = still("inside", await png("inside.png", 48));
    const aside = join(input.dir, "aside");
    mkdirSync(join(aside, "hook"), { recursive: true });
    writeFileSync(join(aside, "hook", "16x9.png.tmp"), "mine");
    symlinkSync(aside, join(input.dir, "styleframes"));
    await assert.rejects(saveStill(input), /styleframes is a link; .*: remove the link/);
    assert.deepEqual(readdirSync(join(aside, "hook")), ["16x9.png.tmp"]);
    assert.equal(readFileSync(join(aside, "hook", "16x9.png.tmp"), "utf8"), "mine");
  });
});
