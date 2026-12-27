/** The events themselves: what the wrapped journal publishes, and what a slow reader holds. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Job, RoomEvent } from "@framevise/spec";
import { STREAM_BUFFER } from "../../../src/api/room/events.ts";
import { createEvents, publishing } from "../../../src/api/room/index.ts";
import { openJournal } from "../../../src/journal/index.ts";
import { test } from "../../helpers/spawning.ts";

const job: Job = { id: "j1", kind: "render", status: "running", progress: 0.5 };
const gate = { gate_id: "toy.look", stage: "look", status: "pending" } as const;

test("publishes committed gate, note and job rows, and nothing of a rolled back one", () => {
  const dir = mkdtempSync(join(tmpdir(), "fv-events-"));
  const seen: RoomEvent[] = [];
  const journal = publishing(openJournal(join(dir, "journal.sqlite")), (e) => seen.push(e));
  try {
    const seq = journal.appendJob("toy", job);
    assert.deepEqual(seen, [{ type: "job", film: "toy", seq, job }]);
    assert.throws(() =>
      journal.transaction(() => {
        journal.appendGate("toy", gate);
        throw new Error("no");
      }),
    );
    assert.equal(seen.length, 1);
    journal.transaction(() => {
      journal.appendGate("toy", gate);
      assert.equal(seen.length, 1, "sent before the commit");
    });
    assert.equal(seen[1]?.type, "gate");
    for (const event of seen) RoomEvent.parse(event);
    // A rollback leaves nothing held: the next row goes out at once.
    journal.appendJob("toy", job);
    assert.equal(seen.length, 3);
  } finally {
    journal.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tells an open app that a film began, without a word from the host", () => {
  const dir = mkdtempSync(join(tmpdir(), "fv-events-"));
  const seen: RoomEvent[] = [];
  const journal = publishing(openJournal(join(dir, "journal.sqlite")), (e) => seen.push(e));
  try {
    const seq = journal.appendHost("toy", { session: "", what: "began" });
    assert.deepEqual(seen, [RoomEvent.parse({ type: "work", film: "toy", seq })]);
  } finally {
    journal.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ends a stream whose reader falls behind, holding no more than its buffer", async () => {
  const events = createEvents();
  const reader = events.stream().getReader();
  const event: RoomEvent = { type: "job", film: "toy", seq: 1, job };
  const size = JSON.stringify(event).length;
  for (let i = 0; i < (3 * STREAM_BUFFER) / size; i++) events.publish(event);
  let held = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    held += value.byteLength;
  }
  assert.ok(held > STREAM_BUFFER / 2 && held <= STREAM_BUFFER, `${held} bytes held`);
  events.close();
});

test("a closed hub ends its streams and every later one", async () => {
  const events = createEvents();
  const before = events.stream().getReader();
  events.close();
  for (const reader of [before, events.stream().getReader()]) {
    await reader.read();
    assert.equal((await reader.read()).done, true);
  }
});
