/** What is chosen for the export, which file it is, and that no choice is made twice. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ExportAdds, Job } from "@framevise/spec";
import type { JobHandle } from "../../src/jobs/scheduler.ts";
import { copyPath, openExports } from "../../src/mark/exports.ts";

const PLAIN = { path: "finished/Lio, to publish.mp4", bytes: 30 };
const MOVING: ExportAdds = { watermark: "moving", corner: "auto", outro: true };

function rig() {
  const root = mkdtempSync(join(tmpdir(), "fv-exports-"));
  mkdirSync(join(root, "finished"));
  const jobs: Job[] = [];
  const ends: ((job: Partial<Job>) => void)[] = [];
  const submit = ({ kind }: { kind: string }): JobHandle => {
    const job: Job = { id: `j-${jobs.length}`, kind, status: "running", progress: 0.4 };
    jobs.push(job);
    const done = new Promise<{ job: Job }>((over) => {
      ends.push((how) => over({ job: Object.assign(job, how) }));
    });
    return { id: job.id, done, cancel: () => ends.at(-1)?.({ status: "cancelled" }) } as JobHandle;
  };
  const open = () =>
    openExports({
      ...{ home: root, journal: { jobs: () => jobs }, scheduler: () => ({ submit }) as never },
      log: () => {},
    });
  const film = { dir: root, from: "film.mp4", at: 1_000, slug: "lio", name: "finished/Lio" };
  return { root, jobs, ends, open, film, close: () => rmSync(root, { recursive: true }) };
}

test("each choice is a file of its own, whose name says what it carries", () => {
  const name = "finished/Lio";
  assert.equal(copyPath(name, "publish"), "finished/Lio, to publish.mp4");
  assert.equal(
    copyPath(name, "publish", MOVING),
    "finished/Lio, to publish with moving watermark and outro.mp4",
  );
  const low = { watermark: "name", corner: "bottom-left", outro: false } as const;
  assert.equal(
    copyPath(name, "send", low),
    "finished/Lio, small with name watermark bottom left.mp4",
  );
});

test("the command puts nothing on a film until it was chosen once; the app offers it", () => {
  const r = rig();
  try {
    const exports = r.open();
    const nothing = { watermark: "none", corner: "auto", outro: false };
    assert.deepEqual(exports.asked({}), { adds: nothing, kept: false });
    assert.deepEqual(exports.page(r.film).chosen, MOVING);
    assert.equal(exports.page(r.film).first, true);
    exports.choose({ corner: "top-left" });
    // Another engine, and the command: the same choice.
    const later = r.open();
    const chosen = { ...MOVING, corner: "top-left" };
    assert.deepEqual(later.asked({}), { adds: chosen, kept: true });
    assert.deepEqual(later.asked({ outro: false }), {
      ...{ adds: { ...chosen, outro: false }, kept: false },
    });
    assert.equal(later.page(r.film).first, undefined);
  } finally {
    r.close();
  }
});

test("a copy is made once, can be stopped, and is made anew only for another yes", async () => {
  const r = rig();
  try {
    const exports = r.open();
    const now = () => exports.copyOf(r.film, "publish", MOVING, PLAIN);
    assert.deepEqual(now(), { state: "unmade", about: 30 });
    exports.make(r.film, "publish", MOVING);
    exports.make(r.film, "publish", MOVING);
    assert.equal(r.jobs.length, 1);
    assert.deepEqual(now(), { state: "making", done: 0.4, about: 30 });
    await exports.stop(r.film, "publish", MOVING);
    assert.deepEqual(now(), { state: "failed", why: "It was stopped.", about: 30 });
    exports.make(r.film, "publish", MOVING);
    assert.equal(r.jobs.length, 2);
    const path = copyPath(r.film.name, "publish", MOVING);
    writeFileSync(join(r.root, path), "film");
    utimesSync(join(r.root, path), 1_000, 1_000);
    r.ends.at(-1)?.({ status: "done" });
    // What follows the end of a job runs before the next turn.
    await new Promise((next) => setImmediate(next));
    assert.deepEqual(now(), { path, bytes: 4 });
    exports.make(r.film, "publish", MOVING);
    assert.equal(r.jobs.length, 2);
    // Without any, it is the copy that is there anyway.
    const none = { ...MOVING, watermark: "none", outro: false } as const;
    assert.equal(exports.copyOf(r.film, "publish", none, PLAIN), PLAIN);
    exports.clear(r.film);
    assert.deepEqual(now(), { path, bytes: 4 });
    exports.clear({ ...r.film, at: 2_000 });
    assert.deepEqual(now(), { state: "unmade", about: 30 });
  } finally {
    r.close();
  }
});
