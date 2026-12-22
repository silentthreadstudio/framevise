/**
 * The single-writer guarantee across processes: a journal held by another process (the same
 * runtime, `children/holder.ts`) refuses this one, and a holder killed mid-transaction leaves the
 * lock released and only its committed appends behind.
 */
import assert from "node:assert/strict";
import { type ChildProcess, execFile } from "node:child_process";
import { join } from "node:path";
import { describe, test } from "node:test";
import { JournalBusyError, openJournal } from "../../src/journal/index.ts";
import { ADAPTERS, tempJournal } from "./adapters.ts";

const HOLDER = join(import.meta.dirname, "children", "holder.ts");

/**
 * Each test starts a process that loads the journal, seconds on a busy machine against Bun's 5 s
 * default.
 */
const LIMIT = { timeout: 60_000 };

interface Holder {
  child: ChildProcess;
  /** Settles once the holder has exited and its pipes have closed, however it ended. */
  exited: Promise<void>;
}

/**
 * Starts a holder in a new process and resolves once it prints `line`. The exit is read from
 * execFile's callback rather than ChildProcess events: with two @types/node versions installed
 * (one nested under bun-types), ChildProcess loses its EventEmitter methods at type level.
 */
function startHolder(
  path: string,
  adapter: string,
  mode: "hold" | "crash",
  line: string,
): Promise<Holder> {
  return new Promise((resolve, reject) => {
    let out = "";
    let ready = false;
    const exited = new Promise<void>((done) => {
      const child = execFile(
        process.execPath,
        [HOLDER, path, adapter, mode],
        (error, _, stderr) => {
          done();
          if (!ready)
            reject(new Error(`holder exited before "${line}": ${error?.message} ${stderr}`));
        },
      );
      child.stdout?.on("data", (chunk) => {
        out += chunk;
        if (!ready && out.includes(line)) {
          ready = true;
          resolve({ child, exited });
        }
      });
    });
  });
}

for (const { name, openDb } of ADAPTERS) {
  describe(`journal across processes on ${name}`, () => {
    for (const journal of ["fresh", "migrated idle"] as const) {
      test(`refuses this process while another holds a ${journal} journal`, LIMIT, async () => {
        const { path, cleanup } = tempJournal();
        try {
          if (journal === "migrated idle") openJournal(path, openDb).close();
          const holder = await startHolder(path, name, "hold", "held");
          try {
            assert.throws(() => openJournal(path, openDb), JournalBusyError);
          } finally {
            holder.child.stdin?.end();
            await holder.exited;
          }
          openJournal(path, openDb).close();
        } finally {
          cleanup();
        }
      });
    }

    test(
      "a holder killed mid-transaction drops the lock and its uncommitted appends",
      LIMIT,
      async () => {
        const { path, cleanup } = tempJournal();
        try {
          const holder = await startHolder(path, name, "crash", "mid");
          holder.child.kill("SIGKILL");
          await holder.exited;
          const j = openJournal(path, openDb);
          assert.deepEqual(
            j.jobs("hashmap").map((job) => job.id),
            ["committed"],
          );
          j.close();
        } finally {
          cleanup();
        }
      },
    );
  });
}
