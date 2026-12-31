/** A film with the watermark on it and the outro after it, drawn and encoded for real. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { MarkLook } from "@framevise/spec";
import { LOOKS_KIND, looksRunner, placeIn } from "../../src/jobs/film-adds.ts";
import { copyRunner, PUBLISH_KIND } from "../../src/jobs/film-copy.ts";
import { createScheduler } from "../../src/jobs/scheduler.ts";
import { openJournal } from "../../src/journal/index.ts";
import { onChip, onGpu } from "../jobs/page-engine/helpers.ts";

// Neither side divides by four, and its colours are written in another way than the layers'.
const [W, H] = [322, 566];
// So many that the place of the last picture in seconds is rounded down.
const [FPS, FRAMES] = [30, 122];

test("the film goes on into its outro, with the watermark on it, in its own size", onChip, (t) =>
  onGpu(t, async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "fv-mark-")));
    const journal = openJournal(join(dir, "journal.sqlite"));
    const scheduler = createScheduler({
      ...{ journal, log: () => {}, machine: { memBudgetGb: 9, gpuSlots: 1 } },
      runners: [copyRunner(PUBLISH_KIND), looksRunner()],
    });
    try {
      // A bar that jumps on with each picture, and is where it was after five.
      const bar = "color=0xe0e0e0:s=60x260:r=30:d=5[bar]";
      const moves = "[ground][bar]overlay=y=80:x='100+10*mod(n\\,5)'";
      const film =
        `color=0x3a6ea5:s=322x566:r=30:d=5[ground];${bar};${moves},` +
        "scale=out_color_matrix=bt601:out_range=pc,format=yuvj420p";
      execFileSync("ffmpeg", [
        ...["-v", "error", "-f", "lavfi", "-i", film],
        ...[
          "-f",
          "lavfi",
          "-i",
          `sine=d=${FRAMES / FPS}`,
          "-c:v",
          "libx264",
          "-crf",
          "8",
          "-frames:v",
          `${FRAMES}`,
          "-c:a",
          "aac",
        ],
        ...["-colorspace", "bt470bg", "-color_range", "pc", join(dir, "film.mp4")],
      ]);
      const yes = { dir, from: "film.mp4", at: 1_000 };
      const path = "finished/Film.mp4";
      const adds = { watermark: "moving", corner: "auto", outro: true } as const;
      const copy = { film: "lio", kind: PUBLISH_KIND, input: { ...yes, path, adds } };
      const { job } = await scheduler.submit(copy).done;
      assert.equal(job.status, "done", job.reason);
      assert.deepEqual(readdirSync(join(dir, "finished")), ["Film.mp4"]);

      const [video, sound] = streams(join(dir, path));
      assert.deepEqual([video?.width, video?.height, video?.nb_frames], [W, H, `${FRAMES + 75}`]);
      assert.ok(
        Math.abs(Number(sound?.duration) - FRAMES / FPS - 2.5) < 0.05,
        String(sound?.duration),
      );
      const corner = placeIn(yes, adds)?.corner;
      assert.ok(corner);

      const pictures = frames(join(dir, path));
      const last = FRAMES - 1;
      // No step in light or colour from the film's last picture to the first of the outro.
      const jump = difference(pictures[last] as Buffer, pictures[last + 1] as Buffer);
      assert.ok(jump.mean < 0.6, `the outro begins ${jump.mean} levels away`);
      // The watermark is in its corner only, open after a second and gone before the outro.
      const open = difference(pictures[0] as Buffer, pictures[FPS + 15] as Buffer);
      assert.ok(open.count > 400, `${open.count} pixels of the watermark`);
      assert.equal(open.left > W / 2, corner.endsWith("right"));
      assert.equal(open.top > H / 2, corner.startsWith("bottom"));
      const gone = difference(pictures[last - 115] as Buffer, pictures[last] as Buffer);
      assert.ok(gone.count < 20, `${gone.count} pixels of the watermark are left`);

      const shown = { film: "lio", kind: LOOKS_KIND, input: { ...yes, corner: "top-left" } };
      const looks = await scheduler.submit(shown).done;
      assert.equal(looks.job.status, "done", looks.job.reason);
      const { marks, outro } = looks.output as { marks: MarkLook[]; outro: string };
      assert.deepEqual(
        marks.map((one) => [one.design, one.corner]),
        ["moving", "name", "mark"].map((design) => [design, "top-left"]),
      );
      // The app draws it over the film as it plays: where it is, and from when on it is what.
      for (const { room, plan } of marks) {
        assert.ok(
          room && room.x > 0 && room.x + room.w < 0.5 && room.y > 0 && room.y + room.h < 0.5,
        );
        assert.equal(plan?.at(-1)?.[1], "none");
      }
      assert.equal(marks[0]?.plan?.[0]?.[1], "open");
      // One still without it, for all three.
      assert.equal(new Set(marks.map((one) => one.bare)).size, 1);
      for (const file of [...marks.flatMap((one) => [one.path ?? "", one.bare ?? ""]), outro]) {
        assert.ok(existsSync(join(dir, file)), file);
      }
    } finally {
      await scheduler.close();
      journal.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }),
);

function streams(file: string): Record<string, string | number | undefined>[] {
  const argv = ["-v", "error", "-show_streams", "-of", "json", file];
  return JSON.parse(execFileSync("ffprobe", argv).toString()).streams;
}

/** Its pictures, as light only. */
function frames(file: string): Buffer[] {
  const argv = ["-v", "error", "-i", file, "-vf", "extractplanes=y", "-f", "rawvideo", "-"];
  const all = execFileSync("ffmpeg", argv, { maxBuffer: 1e9 });
  return Array.from({ length: all.length / (W * H) }, (_, i) =>
    all.subarray(i * W * H).subarray(0, W * H),
  );
}

/** How far two pictures are apart, and where they are so by more than a trace of the encoding. */
function difference(one: Buffer, other: Buffer) {
  let [sum, count, left, top] = [0, 0, W, H];
  for (let i = 0; i < one.length; i++) {
    const by = Math.abs((one[i] as number) - (other[i] as number));
    sum += by;
    if (by <= 12) continue;
    count++;
    left = Math.min(left, i % W);
    top = Math.min(top, Math.floor(i / W));
  }
  return { mean: sum / one.length, count, left, top };
}
