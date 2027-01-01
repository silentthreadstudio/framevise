/** The GPU lock as a test takes it: one slot, stale ones cleared, live ones waited for. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { holdGpu } from "./gpu-lock.ts";

const dir = mkdtempSync(join(tmpdir(), "fv-gpu-lock-"));
after(() => rmSync(dir, { recursive: true, force: true }));

let n = 0;
/** A fresh lock base with its two slot paths. */
function lock() {
  const base = join(dir, `lock-${n++}`);
  return { base, slots: [`${base}.1`, `${base}.2`] as const };
}

/** Marks a slot held by `pid`, as another program leaves it. */
function holdAs(slot: string, pid: number) {
  mkdirSync(slot);
  writeFileSync(join(slot, "pid"), `${pid}\n`);
}

const pidIn = (slot: string) => readFileSync(join(slot, "pid"), "utf8").trim();

/** A pid that has exited. */
const deadPid = () => spawnSync("true").pid as number;

test("takes one free slot with this process's pid, and the release frees it", async () => {
  const { base, slots } = lock();
  const release = await holdGpu({ base, slots: 2, waitMs: 50_000, pollMs: 10 });
  assert.equal(pidIn(slots[0]), `${process.pid}`);
  assert.equal(existsSync(slots[1]), false, "the other slot stays free for another job");
  release();
  assert.equal(existsSync(slots[0]), false);
});

test("takes the free slot beside a live holder, without touching it", async () => {
  const { base, slots } = lock();
  holdAs(slots[0], process.ppid);
  const release = await holdGpu({ base, slots: 2, waitMs: 50_000, pollMs: 10 });
  assert.deepEqual([pidIn(slots[0]), pidIn(slots[1])], [`${process.ppid}`, `${process.pid}`]);
  release();
  assert.equal(pidIn(slots[0]), `${process.ppid}`);
});

test("clears a slot whose pid is dead", async () => {
  const { base, slots } = lock();
  holdAs(slots[0], process.ppid);
  holdAs(slots[1], deadPid());
  const release = await holdGpu({ base, slots: 2, waitMs: 50_000, pollMs: 10 });
  assert.equal(pidIn(slots[1]), `${process.pid}`);
  release();
});

test("waits while every slot is live, and gives up holding none", async () => {
  const { base, slots } = lock();
  for (const s of slots) holdAs(s, process.ppid);
  await assert.rejects(
    holdGpu({ base, slots: 2, waitMs: 50, pollMs: 10 }),
    new RegExp(`stayed busy .*lock-\\d+\\.2 \\(pid ${process.ppid}\\)`),
  );
  assert.deepEqual([pidIn(slots[0]), pidIn(slots[1])], [`${process.ppid}`, `${process.ppid}`]);
});

test("takes a slot once a live holder lets go", async () => {
  const { base, slots } = lock();
  for (const s of slots) holdAs(s, process.ppid);
  setTimeout(() => rmSync(slots[1], { recursive: true, force: true }), 100);
  const release = await holdGpu({ base, slots: 2, waitMs: 50_000, pollMs: 10 });
  assert.equal(pidIn(slots[1]), `${process.pid}`);
  release();
});

test("the release leaves a slot another process took over", async () => {
  const { base, slots } = lock();
  const release = await holdGpu({ base, slots: 2, waitMs: 50_000, pollMs: 10 });
  rmSync(slots[0], { recursive: true });
  holdAs(slots[0], process.ppid);
  release();
  assert.equal(pidIn(slots[0]), `${process.ppid}`);
});
