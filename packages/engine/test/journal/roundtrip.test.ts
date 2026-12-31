/**
 * The 10k-row append and read round-trip, measured on every adapter this runtime loads. The numbers
 * are printed, not asserted.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Job } from "@framevise/spec";
import { openJournal } from "../../src/journal/index.ts";
import { ADAPTERS, RUNTIME, tempJournal } from "./adapters.ts";

const ROWS = 10_000;

for (const { name, openDb } of ADAPTERS) {
  describe(`journal round-trip on ${name}`, () => {
    test(`appends and reads back ${ROWS} rows`, () => {
      const { path, cleanup } = tempJournal();
      try {
        const j = openJournal(path, openDb);
        const jobs: Job[] = Array.from({ length: ROWS }, (_, i) => ({
          id: `j${i}`,
          kind: "render",
          status: "done",
          progress: 1,
        }));

        const t0 = performance.now();
        j.transaction(() => {
          for (const job of jobs) j.appendJob("demo", job);
        });
        const t1 = performance.now();
        const read = j.jobs("demo");
        const t2 = performance.now();
        j.close();

        assert.deepEqual(read, jobs);
        console.log(
          `journal round-trip · ${name} on ${RUNTIME}: ${ROWS} rows, append ${(t1 - t0).toFixed(1)} ms, read ${(t2 - t1).toFixed(1)} ms`,
        );
      } finally {
        cleanup();
      }
    });
  });
}
