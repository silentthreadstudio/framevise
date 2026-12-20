/** The lab GPU lock as proof 3 takes it: every slot, stale ones cleared, live ones waited for. */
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
  return { base, slots: [`${base}.1`, `${base}.2`] };
}

/** Marks a slot held by `pid`, as the lab's script leaves it. */
function holdAs(slot: string, pid: number) {
  mkdirSync(slot);
  writeFileSync(join(slot, "pid"), `${pid}\n`);
}

/** A pid that has exited. */
const deadPid = () => spawnSync("true").pid as number;

test("takes every slot with this process's pid, and the release frees them", async () => {
  const { base, slots } = lock();
  const release = await holdGpu({ base, slots: 2, waitMs: 1000, pollMs: 10 });
  for (const s of slots)
    assert.equal(readFileSync(join(s, "pid"), "utf8").trim(), `${process.pid}`);
  release();
  assert.deepEqual(slots.map(existsSync), [false, false]);
});

test("clears a slot whose pid is dead", async () => {
  const { base, slots } = lock();
  holdAs(slots[1] as string, deadPid());
  const release = await holdGpu({ base, slots: 2, waitMs: 1000, pollMs: 10 });
  assert.equal(readFileSync(join(slots[1] as string, "pid"), "utf8").trim(), `${process.pid}`);
  release();
});

test("never takes a live holder's slot, and holds none when the wait runs out", async () => {
  const { base, slots } = lock();
  holdAs(slots[0] as string, process.ppid);
  await assert.rejects(
    holdGpu({ base, slots: 2, waitMs: 50, pollMs: 10 }),
    new RegExp(`stayed busy .*lock-\\d+\\.1 \\(pid ${process.ppid}\\)`),
  );
  assert.equal(readFileSync(join(slots[0] as string, "pid"), "utf8").trim(), `${process.ppid}`);
  assert.equal(existsSync(slots[1] as string), false, "the free slot it took is given back");
});

test("keeps the slot it has and takes the other once its holder lets go", async () => {
  const { base, slots } = lock();
  holdAs(slots[0] as string, process.ppid);
  setTimeout(() => rmSync(slots[0] as string, { recursive: true, force: true }), 100);
  const release = await holdGpu({ base, slots: 2, waitMs: 5000, pollMs: 10 });
  for (const s of slots)
    assert.equal(readFileSync(join(s, "pid"), "utf8").trim(), `${process.pid}`);
  release();
});

test("the release leaves a slot another process holds", async () => {
  const { base, slots } = lock();
  const release = await holdGpu({ base, slots: 2, waitMs: 1000, pollMs: 10 });
  rmSync(slots[0] as string, { recursive: true });
  holdAs(slots[0] as string, process.ppid);
  release();
  assert.equal(readFileSync(join(slots[0] as string, "pid"), "utf8").trim(), `${process.ppid}`);
  assert.equal(existsSync(slots[1] as string), false);
});
