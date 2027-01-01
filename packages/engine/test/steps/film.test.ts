import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe } from "node:test";
import { type Job, RoomExport, type RoomFinished } from "@framevise/spec";
import {
  type CopySizes,
  copyRunner,
  PUBLISH_KIND,
  SIZES_KIND,
  sizesRunner,
} from "../../src/jobs/film-copy.ts";
import { createScheduler } from "../../src/jobs/scheduler.ts";
import { openJournal } from "../../src/journal/index.ts";
import { openMaking } from "../../src/steps/making.ts";
import { test } from "../helpers/spawning.ts";
import { refusal, rig } from "./rig.ts";

describe("the whole film while it is made", () => {
  const job = (progress: number, status: Job["status"] = "running"): Job => ({
    ...{ id: "j-1", kind: "page-film", status, progress },
  });

  test("tells its seconds, and the time left only once the speed is steady", () => {
    const making = openMaking();
    assert.equal(making.of("lio"), undefined);
    making.begins("lio", "j-1", 42);
    assert.deepEqual(making.of("lio"), { seconds: 0, of: 42 });
    // Every second 1 in 700 of the work, of which drawing is 0.7: 490 s for all the pictures.
    for (let s = 1; s <= 30; s++) making.saw("lio", job(s / 700), s * 1_000);
    assert.deepEqual(making.of("lio"), { seconds: 2, of: 42 });
    for (let s = 31; s <= 245; s++) making.saw("lio", job(s / 700), s * 1_000);
    assert.deepEqual(making.of("lio"), { seconds: 21, of: 42, left: 455 });
    // Three times as slow from here on: for a while nobody knows.
    for (let s = 1; s <= 60; s++) making.saw("lio", job((245 + s / 3) / 700), (245 + s) * 1_000);
    assert.equal(making.of("lio")?.left, undefined);
    making.saw("lio", job(1, "done"));
    assert.equal(making.of("lio"), undefined);
  });
});

test("the film judged round by round, and its files once it has its yes", async () => {
  const r = await rig();
  try {
    await r.begin();
    for (const step of ["intent", "explore", "plan", "looks", "moment"] as const) {
      await r.through(step);
    }
    await r.show("cut");
    await r.decide("cut", { verdict: "changes", note: "Less to read." });
    assert.match(await refusal(r.show("cut")), /does not answer[\s\S]*Less to read\./);
    const came = await r.came();
    const asked = [{ time: 0.5, what: "Less to read", done: false }];
    assert.match(await refusal(r.show("cut", { asked, came })), /"why" is missing/);
    const why = [{ ...asked[0], why: "It is the joke." }];
    await r.show("cut", { asked: why, came, credit: "A song" });
    const film = async () => (await r.app("films/lio")).body as { finished?: RoomFinished };
    assert.equal((await film()).finished, undefined);
    assert.match(await refusal(r.client.finished({ film: r.dir })), /lio is not done yet/);

    await r.decide("cut", { verdict: "approve" });
    const files = await made(async () => (await film()).finished);
    assert.equal(files.original.path, "finished/Lío.mp4");
    assert.deepEqual(await r.client.finished({ film: r.dir }), files);
    const send = await stream(join(r.dir, files.send.path));
    assert.deepEqual([send.codec_name, send.profile, send.pix_fmt], ["h264", "Main", "yuv420p"]);
    // The index stands before the pictures.
    const bytes = readFileSync(join(r.dir, files.send.path)).toString("latin1");
    assert.ok(bytes.indexOf("moov") < bytes.indexOf("mdat"));
    // One plain colour is as small as it gets, so the file to publish is the film once more.
    assert.equal(files.publish.bytes, files.original.bytes);
    assert.deepEqual(
      readFileSync(join(r.dir, files.publish.path)),
      readFileSync(join(r.dir, files.original.path)),
    );
    // Nothing is put on a film until somebody asks for it, and then it is another file.
    const nothing = await r.client.finished({ film: r.dir, adds: {}, make: "publish" });
    assert.deepEqual(nothing.publish, files.publish);
    assert.deepEqual(nothing.adds, { watermark: "none", corner: "auto", outro: false });
    const ending = await r.client.finished({ film: r.dir, adds: { outro: true } });
    assert.deepEqual(ending.publish, { state: "unmade", about: files.publish.bytes });
    const page = await r.app("films/lio/export");
    assert.equal(page.status, 200, JSON.stringify(page.body));
    const offered = RoomExport.parse(page.body);
    assert.deepEqual(offered.chosen, { watermark: "moving", corner: "auto", outro: true });
    assert.equal(offered.first, true);
    assert.equal("state" in offered.publish && offered.publish.state, "unmade");
    const choose = { watermark: "none", outro: false };
    const chosen = RoomExport.parse((await r.app("films/lio/export", { choose })).body);
    assert.deepEqual([chosen.publish, chosen.first], [files.publish, undefined]);
    // One that is under way is asked for by what it carries, whatever is chosen since.
    const of = { watermark: "none", corner: "auto", outro: true };
    const other = RoomExport.parse((await r.app("films/lio/export", { of })).body);
    assert.deepEqual(other.publish, { state: "unmade", about: files.publish.bytes });
    assert.equal(other.chosen.outro, false);
    assert.equal((await r.app("films/lio/export", { choose: { watermark: "big" } })).status, 422);
    assert.equal((await r.app("films/none/export")).status, 404);

    // One that he threw away is made anew.
    rmSync(join(r.dir, files.send.path));
    await film();
    assert.ok((await made(async () => (await film()).finished)).send.bytes > 0);

    // A change opens it again, and the files are of the film no more.
    await r.decide("cut", { verdict: "changes", note: "One more thing." });
    assert.equal((await film()).finished, undefined);
  } finally {
    await r.close();
  }
});

test("the file to publish is as large, as smooth and as it sounded, and much smaller", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fv-copies-")));
  const journal = openJournal(join(dir, "journal.sqlite"));
  const scheduler = createScheduler({
    ...{ journal, log: () => {}, machine: { memBudgetGb: 4, gpuSlots: 1 } },
    runners: [sizesRunner(), copyRunner(PUBLISH_KIND)],
  });
  try {
    const noise = "testsrc2=s=320x568:r=60:d=3,noise=alls=12:allf=t";
    const sound = ["-f", "lavfi", "-i", "sine=d=3"];
    const encode = ["-c:v", "libx264", "-crf", "8", "-pix_fmt", "yuv420p", "-c:a", "aac"];
    const from = join(dir, "film.mp4");
    const argv = ["-v", "error", "-f", "lavfi", "-i", noise, ...sound, ...encode, from];
    execFileSync("ffmpeg", argv);
    const input = { dir, from: "film.mp4", path: "finished/Film, to publish.mp4", at: 1_000 };
    const about = await scheduler.submit({ film: "lio", kind: SIZES_KIND, input }).done;
    const { job } = await scheduler.submit({ film: "lio", kind: PUBLISH_KIND, input }).done;
    assert.equal(job.status, "done", job.reason);
    const made = statSync(join(dir, input.path));
    assert.equal(made.mtimeMs, 1_000_000);
    assert.ok(made.size < statSync(from).size * 0.85);
    // A few pieces tell the whole within a quarter, also of so short a film.
    const { publish } = about.output as CopySizes;
    assert.ok(Math.abs(publish / made.size - 1) < 0.25, `${publish} of ${made.size}`);
    const [before, after] = [await stream(from), await stream(join(dir, input.path))];
    assert.deepEqual(
      [after.width, after.height, after.r_frame_rate, after.nb_frames],
      [before.width, before.height, before.r_frame_rate, before.nb_frames],
    );
    assert.deepEqual([after.profile, after.pix_fmt], ["High", "yuv420p"]);
    assert.equal(heard(join(dir, input.path)), heard(from));
    assert.deepEqual(readdirSync(join(dir, "finished")), ["Film, to publish.mp4"]);
  } finally {
    await scheduler.close();
    journal.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

type There = Extract<RoomFinished["publish"], { path: string }>;

/** The files once both copies are there. */
async function made(files: () => Promise<RoomFinished | undefined>) {
  // Encoding takes as long as the machine needs: just under the runner's own limit.
  for (let i = 0; i < 1_100; i++) {
    const now = await files();
    if (now && "path" in now.publish && "path" in now.send) {
      return { ...now, publish: now.publish as There, send: now.send as There };
    }
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error("the copies were not made");
}

async function stream(file: string): Promise<Record<string, unknown>> {
  const argv = ["-v", "error", "-select_streams", "v", "-show_streams", "-of", "json", file];
  const { streams } = JSON.parse(execFileSync("ffprobe", argv).toString());
  return streams[0];
}

/** What its sound decodes to. */
const heard = (file: string) =>
  execFileSync("ffmpeg", ["-v", "error", "-i", file, "-map", "0:a", "-f", "md5", "-"]).toString();
