/** The `assemble` job: a video is written beside its place and counts only once its job is done. */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import { fileDigest } from "../../src/film/fingerprint.ts";
import { type AssembleJob, assembleRunner } from "../../src/jobs/assemble.ts";
import { createScheduler } from "../../src/jobs/scheduler.ts";
import { openJournal } from "../../src/journal/index.ts";
import { test } from "../helpers/deadline.ts";
import { beatFilm, ffmpeg, scratch, smallFormat } from "../media/fixtures.ts";

const tmp = scratch("fv-assemble-job-");
after(tmp.cleanup);

const PATH = "film/renders/cue-test-16x9.mp4";
const spec = beatFilm({ open: 0.5 }, { "16x9": smallFormat(64, 36) });

/** A film folder with the beat's frames, and a job over them run to its end. */
async function job(id: string, extra: Partial<AssembleJob> = {}) {
  const dir = join(tmp.dir, id);
  const frames = join(dir, "frames");
  mkdirSync(join(dir, "film/renders"), { recursive: true });
  mkdirSync(frames);
  await ffmpeg([
    ...["-f", "lavfi", "-i", "testsrc2=s=64x36:r=30", "-frames:v", "15"],
    ...["-start_number", "0", join(frames, "frame_%06d.png")],
  ]);
  writeFileSync(join(dir, PATH), "the video before");
  writeFileSync(join(dir, "film/renders/.cue-test-16x9.old.tmp.mp4"), "left behind");
  const journal = openJournal(join(dir, "journal.db"));
  const scheduler = createScheduler({
    journal,
    runners: [assembleRunner()],
    machine: { memBudgetGb: 4 },
  });
  const input: AssembleJob = {
    dir,
    spec,
    format: "16x9",
    renders: { open: { frames, start: 0 } },
    path: PATH,
    from: { picture: "p" },
    unchanged: async () => {},
    ...extra,
  };
  const { job: end } = await scheduler.submit({ film: id, kind: "assemble", input }).done;
  await scheduler.close();
  const rows = journal.jobs(id);
  journal.close();
  return { dir, end, rows };
}

describe("the assemble job", () => {
  test("replaces the video and keeps its path, hash and origin in the journal", async () => {
    const { dir, end, rows } = await job("done");
    assert.equal(end.status, "done", end.reason);
    const made = [
      { path: PATH, sha256: await fileDigest(join(dir, PATH)), from: { picture: "p" } },
    ];
    assert.deepEqual(rows[0]?.made, made);
    assert.deepEqual(readdirSync(join(dir, "film/renders")), ["cue-test-16x9.mp4"]);
  });

  test("leaves the old video and no record when what it read changed", async () => {
    const { dir, end, rows } = await job("changed", {
      unchanged: async () => {
        throw new Error("the film changed");
      },
    });
    assert.equal(end.status, "failed");
    assert.equal(rows[0]?.made, undefined);
    assert.equal(readFileSync(join(dir, PATH), "utf8"), "the video before");
    assert.deepEqual(readdirSync(join(dir, "film/renders")), ["cue-test-16x9.mp4"]);
  });
});
