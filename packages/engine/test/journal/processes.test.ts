/**
 * The single-writer guarantee across processes: a journal held by another process (the same
 * runtime, `children/holder.ts`) refuses this one, and a holder killed mid-transaction leaves the
 * lock released and only its committed appends behind.
 */
import assert from "node:assert/strict";
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { describe, test } from "node:test";
import { JournalBusyError, openJournal } from "../../src/journal/index.ts";
import { ADAPTERS, tempJournal } from "./adapters.ts";

const HOLDER = join(import.meta.dirname, "children", "holder.ts");

/** Starts a holder in a new process and resolves once it prints `line`. */
function startHolder(
  path: string,
  adapter: string,
  mode: "hold" | "crash",
  line: string,
): Promise<ChildProcessWithoutNullStreams> {
  const child = spawn(process.execPath, [HOLDER, path, adapter, mode]);
  return new Promise((resolve, reject) => {
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
      if (out.includes(line)) resolve(child);
    });
    child.stderr.on("data", (chunk) => {
      err += chunk;
    });
    child.on("exit", (code) => reject(new Error(`holder exited ${code} before "${line}": ${err}`)));
  });
}

for (const { name, openDb } of ADAPTERS) {
  describe(`journal across processes on ${name}`, () => {
    for (const journal of ["fresh", "migrated idle"] as const) {
      test(`refuses this process while another holds a ${journal} journal`, async () => {
        const { path, cleanup } = tempJournal();
        try {
          if (journal === "migrated idle") openJournal(path, openDb).close();
          const holder = await startHolder(path, name, "hold", "held");
          try {
            assert.throws(() => openJournal(path, openDb), JournalBusyError);
          } finally {
            holder.stdin.end();
            await once(holder, "exit");
          }
          openJournal(path, openDb).close();
        } finally {
          cleanup();
        }
      });
    }

    test("a holder killed mid-transaction drops the lock and its uncommitted appends", async () => {
      const { path, cleanup } = tempJournal();
      try {
        const holder = await startHolder(path, name, "crash", "mid");
        holder.kill("SIGKILL");
        await once(holder, "exit");
        const j = openJournal(path, openDb);
        assert.deepEqual(
          j.jobs("hashmap").map((job) => job.id),
          ["committed"],
        );
        j.close();
      } finally {
        cleanup();
      }
    });
  });
}
