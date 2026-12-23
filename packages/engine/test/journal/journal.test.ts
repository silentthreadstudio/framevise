import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Decision, Gate, Job, Note, Stage } from "@framevise/spec";
import {
  JournalBusyError,
  JournalClosedError,
  JournalStuckError,
  type OpenDb,
  openJournal,
  SCHEMA_VERSION,
} from "../../src/journal/index.ts";
import { ADAPTERS, tempJournal } from "./adapters.ts";

const stage = (id: string, gate?: string): Stage => ({
  id,
  agent: "director",
  skill: id,
  refs: [],
  expects: [`${id}.md`],
  allowedJobs: [],
  ...(gate ? { gate } : {}),
});
const decision = (verdict: Decision["verdict"], at: string): Decision => ({ verdict, at });
const job = (id: string, status: Job["status"]): Job => ({ id, kind: "render", status });
const note = (id: string, state: Note["state"]): Note => ({
  id,
  kind: "frame",
  where: { time: 1.5 },
  text: "the stamp lands late",
  state,
});

/**
 * The adapter with a switch per statement: while `fail.COMMIT` or `fail.ROLLBACK` is `true`, that
 * statement throws instead of running, as SQLite does when it really fails (a ROLLBACK that fails
 * leaves the connection inside its transaction). `"after"` runs the statement, then throws.
 * `thrown` keeps the last error the real COMMIT or ROLLBACK threw, so a test can match it. While
 * `state.unreadable` is set, `inTransaction()` throws while the connection stays open.
 */
function faulty(openDb: OpenDb) {
  const fail: Record<"COMMIT" | "ROLLBACK", boolean | "after"> = { COMMIT: false, ROLLBACK: false };
  const thrown: Partial<Record<"COMMIT" | "ROLLBACK", unknown>> = {};
  const state = { unreadable: false };
  const open: OpenDb = (path) => {
    const db = openDb(path);
    return {
      exec(sql) {
        const end = sql === "COMMIT" || sql === "ROLLBACK" ? sql : undefined;
        const mode = end ? fail[end] : false;
        if (mode === true) throw new Error(`${sql} failed`);
        try {
          db.exec(sql);
        } catch (e) {
          if (end) thrown[end] = e;
          throw e;
        }
        if (mode === "after") throw new Error(`${sql} failed`);
      },
      prepare: (sql) => db.prepare(sql),
      inTransaction: () => {
        if (state.unreadable) throw new Error("transaction state unreadable");
        return db.inTransaction();
      },
      close: () => db.close(),
    };
  };
  return { open, fail, thrown, state };
}

/** Runs `fn` with a journal path in a fresh folder, then removes the folder. */
function withJournal(fn: (path: string) => void): void {
  const { path, cleanup } = tempJournal();
  try {
    fn(path);
  } finally {
    cleanup();
  }
}

for (const { name, openDb } of ADAPTERS) {
  describe(`journal on ${name}`, () => {
    test("creates the file in WAL mode at the current schema version", () => {
      withJournal((path) => {
        openJournal(path, openDb).close();
        const raw = openDb(path);
        try {
          assert.equal(raw.prepare("PRAGMA journal_mode").get()?.journal_mode, "wal");
          assert.equal(raw.prepare("PRAGMA user_version").get()?.user_version, SCHEMA_VERSION);
        } finally {
          raw.close();
        }
      });
    });

    test("refuses a second writer while the first holds the journal", () => {
      withJournal((path) => {
        const first = openJournal(path, openDb);
        try {
          assert.throws(() => openJournal(path, openDb), JournalBusyError);
        } finally {
          first.close();
        }
        openJournal(path, openDb).close();
      });
    });

    test("refuses a journal written by a newer schema", () => {
      withJournal((path) => {
        openJournal(path, openDb).close();
        const raw = openDb(path);
        raw.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
        raw.close();
        assert.throws(() => openJournal(path, openDb), /newer than this engine/);
      });
    });

    test("keeps stages in the order they were appended", () => {
      withJournal((path) => {
        const j = openJournal(path, openDb);
        j.appendStage("hashmap", stage("research", "research"));
        j.appendStage("hashmap", stage("concept", "concept"));
        j.appendStage("hashmap", stage("look"));
        assert.deepEqual(
          j.stages("hashmap").map((s) => s.id),
          ["research", "concept", "look"],
        );
        assert.deepEqual(j.stages("hashmap")[0], stage("research", "research"));
        j.close();
      });
    });

    test("returns each gate's latest state, in the order the gates opened", () => {
      withJournal((path) => {
        const j = openJournal(path, openDb);
        const decided = decision("approve", "2026-12-19T10:00:00Z");
        j.appendGate("hashmap", { gate_id: "g1", stage: "research", status: "pending" });
        j.appendGate("hashmap", { gate_id: "g2", stage: "concept", status: "pending" });
        j.appendGate("hashmap", {
          gate_id: "g1",
          stage: "research",
          status: "decided",
          decision: decided,
        });
        const want: Gate[] = [
          { gate_id: "g1", stage: "research", status: "decided", decision: decided },
          { gate_id: "g2", stage: "concept", status: "pending" },
        ];
        assert.deepEqual(j.gates("hashmap"), want);
        j.close();
      });
    });

    test("keeps every decision as history, oldest first", () => {
      withJournal((path) => {
        const j = openJournal(path, openDb);
        const changes = decision("changes", "2026-12-19T10:00:00Z");
        const approve = decision("approve", "2026-12-19T11:00:00Z");
        const first = j.appendDecision("hashmap", "g1", changes);
        const second = j.appendDecision("hashmap", "g1", approve);
        assert.deepEqual(j.decisions("hashmap"), [
          { gate_id: "g1", decision: changes, seq: first },
          { gate_id: "g1", decision: approve, seq: second },
        ]);
        j.close();
      });
    });

    test("keeps every stage row as history with its seq, ordered against decisions", () => {
      withJournal((path) => {
        const j = openJournal(path, openDb);
        const submitted = j.appendStage("hashmap", stage("research", "research"));
        const sentBack = j.appendDecision(
          "hashmap",
          "g1",
          decision("changes", "2026-12-19T10:00:00Z"),
        );
        const resubmitted = j.appendStage("hashmap", stage("research", "research"));
        j.appendStage("other", stage("research"));
        assert.deepEqual(j.submissions("hashmap"), [
          { seq: submitted, stage: stage("research", "research") },
          { seq: resubmitted, stage: stage("research", "research") },
        ]);
        assert.ok(submitted < sentBack && sentBack < resubmitted);
        assert.equal(j.decisions("hashmap")[0]?.seq, sentBack);
        assert.equal(j.stages("hashmap").length, 1);
        j.close();
      });
    });

    test("returns each note's and job's latest state", () => {
      withJournal((path) => {
        const j = openJournal(path, openDb);
        j.appendNote("hashmap", note("n1", "open"));
        j.appendNote("hashmap", note("n2", "open"));
        j.appendNote("hashmap", note("n1", "ready"));
        j.appendJob("hashmap", job("j1", "queued"));
        j.appendJob("hashmap", job("j1", "running"));
        j.appendJob("hashmap", job("j1", "done"));
        assert.deepEqual(j.notes("hashmap"), [note("n1", "ready"), note("n2", "open")]);
        assert.deepEqual(j.jobs("hashmap"), [job("j1", "done")]);
        j.close();
      });
    });

    test("orders every append in one log across kinds", () => {
      withJournal((path) => {
        const j = openJournal(path, openDb);
        const seqs = [
          j.appendStage("hashmap", stage("research")),
          j.appendGate("hashmap", { gate_id: "g1", stage: "research", status: "pending" }),
          j.appendJob("hashmap", job("j1", "queued")),
        ];
        assert.deepEqual(seqs, [1, 2, 3]);
        j.close();
      });
    });

    test("keeps films apart in the one user journal", () => {
      withJournal((path) => {
        const j = openJournal(path, openDb);
        j.appendJob("hashmap", job("j1", "done"));
        j.appendJob("no", job("j1", "failed"));
        assert.deepEqual(j.jobs("hashmap"), [job("j1", "done")]);
        assert.deepEqual(j.jobs("no"), [job("j1", "failed")]);
        assert.deepEqual(j.jobs("unknown"), []);
        j.close();
      });
    });

    test("keeps what it wrote across a reopen", () => {
      withJournal((path) => {
        const first = openJournal(path, openDb);
        first.appendGate("hashmap", { gate_id: "g1", stage: "research", status: "pending" });
        first.close();
        const again = openJournal(path, openDb);
        assert.deepEqual(again.gates("hashmap"), [
          { gate_id: "g1", stage: "research", status: "pending" },
        ]);
        again.close();
      });
    });

    test("a second close does nothing, on the journal and on the adapter", () => {
      withJournal((path) => {
        const j = openJournal(path, openDb);
        j.close();
        assert.doesNotThrow(() => j.close());
        const raw = openDb(path);
        raw.close();
        assert.doesNotThrow(() => raw.close());
      });
    });

    test("refuses every use after close with JournalClosedError", () => {
      withJournal((path) => {
        const j = openJournal(path, openDb);
        j.close();
        assert.throws(() => j.appendJob("hashmap", job("j1", "queued")), JournalClosedError);
        assert.throws(() => j.jobs("hashmap"), JournalClosedError);
        assert.throws(() => j.decisions("hashmap"), JournalClosedError);
        assert.throws(() => j.submissions("hashmap"), JournalClosedError);
        assert.throws(() => j.transaction(() => 0), JournalClosedError);
      });
    });

    test("drops every append of a transaction that throws", () => {
      withJournal((path) => {
        const j = openJournal(path, openDb);
        assert.throws(
          () =>
            j.transaction(() => {
              j.appendJob("hashmap", job("j1", "queued"));
              throw new Error("refused");
            }),
          /refused/,
        );
        assert.deepEqual(j.jobs("hashmap"), []);
        j.transaction(() => j.appendJob("hashmap", job("j2", "queued")));
        assert.deepEqual(j.jobs("hashmap"), [job("j2", "queued")]);
        j.close();
      });
    });

    test("rethrows the original error when the rollback fails too, with the rollback as cause", () => {
      withJournal((path) => {
        const { open, fail } = faulty(openDb);
        const j = openJournal(path, open);
        fail.ROLLBACK = true;
        const original = new Error("refused");
        assert.throws(
          () =>
            j.transaction(() => {
              throw original;
            }),
          (e) => e === original && (e as Error).cause instanceof Error,
        );
        assert.match(String((original.cause as Error).message), /ROLLBACK failed/);
        j.close();
      });
    });

    const originals: [string, () => unknown][] = [
      ["a frozen Error", () => Object.freeze(new Error("refused"))],
      ["a sealed Error", () => Object.seal(new Error("refused"))],
      ["a non-extensible Error", () => Object.preventExtensions(new Error("refused"))],
      ["a frozen TypeError", () => Object.freeze(new TypeError("refused"))],
      ["a frozen AggregateError", () => Object.freeze(new AggregateError([], "refused"))],
      [
        "an Error with a read-only cause",
        () => {
          const e = new Error("refused");
          Object.defineProperty(e, "cause", { value: undefined, writable: false });
          return e;
        },
      ],
      [
        "an Error whose cause setter throws",
        () =>
          new (class extends Error {
            override get cause(): unknown {
              return undefined;
            }
            override set cause(_: unknown) {
              throw new Error("setter refused");
            }
          })("refused"),
      ],
      [
        "an Error whose cause getter throws",
        () =>
          new (class extends Error {
            override get cause(): unknown {
              throw new Error("getter refused");
            }
          })("refused"),
      ],
      [
        "a Proxy whose set trap throws",
        () =>
          new Proxy(new Error("refused"), {
            set() {
              throw new Error("trap refused");
            },
          }),
      ],
      ["a string", () => "refused"],
      ["undefined", () => undefined],
      ["null", () => null],
      ["a number", () => 7],
    ];
    for (const [label, make] of originals) {
      test(`rethrows ${label} unchanged when the rollback fails too`, () => {
        withJournal((path) => {
          const { open, fail } = faulty(openDb);
          const j = openJournal(path, open);
          fail.ROLLBACK = true;
          const original = make();
          let caught: unknown = Symbol("nothing thrown");
          try {
            j.transaction(() => {
              throw original;
            });
          } catch (e) {
            caught = e;
          }
          assert.ok(Object.is(caught, original));
          j.close();
        });
      });
    }

    test("marks the journal stuck and rethrows a value whose prototype cannot be read", () => {
      withJournal((path) => {
        const { open, fail } = faulty(openDb);
        const j = openJournal(path, open);
        fail.ROLLBACK = true;
        const original = new Proxy(new Error("refused"), {
          getPrototypeOf() {
            throw new Error("trap refused");
          },
        });
        let caught: unknown;
        try {
          j.transaction(() => {
            j.appendJob("hashmap", job("j1", "queued"));
            throw original;
          });
        } catch (e) {
          caught = e;
        }
        assert.ok(Object.is(caught, original));
        assert.throws(() => j.jobs("hashmap"), JournalStuckError);
        fail.ROLLBACK = false;
        assert.deepEqual(j.jobs("hashmap"), []);
        j.close();
      });
    });

    test("keeps an original error's own cause when the rollback fails too", () => {
      withJournal((path) => {
        const { open, fail } = faulty(openDb);
        const j = openJournal(path, open);
        fail.ROLLBACK = true;
        const original = new Error("refused", { cause: "first" });
        assert.throws(
          () =>
            j.transaction(() => {
              throw original;
            }),
          (e) => e === original && original.cause === "first",
        );
        j.close();
      });
    });

    test("refuses every use with JournalStuckError while a failed rollback keeps failing", () => {
      withJournal((path) => {
        const { open, fail } = faulty(openDb);
        const j = openJournal(path, open);
        fail.ROLLBACK = true;
        assert.throws(
          () =>
            j.transaction(() => {
              j.appendJob("hashmap", job("j1", "queued"));
              throw new Error("refused");
            }),
          /refused/,
        );
        assert.throws(() => j.transaction(() => 0), JournalStuckError);
        assert.throws(() => j.appendJob("hashmap", job("j2", "queued")), JournalStuckError);
        assert.throws(
          () => j.jobs("hashmap"),
          (e) => {
            assert.ok(e instanceof JournalStuckError);
            assert.match(String((e.cause as Error).message), /ROLLBACK failed/);
            return true;
          },
        );
        j.close();
        const again = openJournal(path, openDb);
        assert.deepEqual(again.jobs("hashmap"), []);
        again.close();
      });
    });

    test("marks the journal stuck when the rollback fails and the state cannot be read", () => {
      withJournal((path) => {
        const { open, fail, state } = faulty(openDb);
        const j = openJournal(path, open);
        fail.ROLLBACK = true;
        state.unreadable = true;
        const original = new Error("refused");
        assert.throws(
          () =>
            j.transaction(() => {
              j.appendJob("hashmap", job("j1", "queued"));
              throw original;
            }),
          (e) => e === original,
        );
        state.unreadable = false;
        assert.throws(() => j.jobs("hashmap"), JournalStuckError);
        fail.ROLLBACK = false;
        assert.deepEqual(j.jobs("hashmap"), []);
        j.close();
        const again = openJournal(path, openDb);
        assert.deepEqual(again.jobs("hashmap"), []);
        again.close();
      });
    });

    test("stays stuck when the retried rollback fails and the state cannot be read", () => {
      withJournal((path) => {
        const { open, fail, state } = faulty(openDb);
        const j = openJournal(path, open);
        fail.ROLLBACK = true;
        assert.throws(() =>
          j.transaction(() => {
            j.appendJob("hashmap", job("j1", "queued"));
            throw new Error("refused");
          }),
        );
        state.unreadable = true;
        assert.throws(
          () => j.jobs("hashmap"),
          (e) => {
            assert.ok(e instanceof JournalStuckError);
            assert.match(String((e.cause as Error).message), /ROLLBACK failed/);
            return true;
          },
        );
        state.unreadable = false;
        assert.throws(() => j.appendJob("hashmap", job("j2", "queued")), JournalStuckError);
        fail.ROLLBACK = false;
        assert.deepEqual(j.jobs("hashmap"), []);
        j.transaction(() => j.appendJob("hashmap", job("j3", "queued")));
        assert.deepEqual(j.jobs("hashmap"), [job("j3", "queued")]);
        j.close();
      });
    });

    test("recovers on the next transaction once the rollback succeeds", () => {
      withJournal((path) => {
        const { open, fail } = faulty(openDb);
        const j = openJournal(path, open);
        fail.ROLLBACK = true;
        assert.throws(() =>
          j.transaction(() => {
            j.appendJob("hashmap", job("j1", "queued"));
            throw new Error("refused");
          }),
        );
        fail.ROLLBACK = false;
        j.transaction(() => j.appendJob("hashmap", job("j2", "queued")));
        assert.deepEqual(j.jobs("hashmap"), [job("j2", "queued")]);
        j.close();
        const again = openJournal(path, openDb);
        assert.deepEqual(again.jobs("hashmap"), [job("j2", "queued")]);
        again.close();
      });
    });

    test("stays usable when the rollback fails after ending the transaction", () => {
      withJournal((path) => {
        const { open, fail } = faulty(openDb);
        const j = openJournal(path, open);
        fail.ROLLBACK = "after";
        assert.throws(() =>
          j.transaction(() => {
            j.appendJob("hashmap", job("j1", "queued"));
            throw new Error("refused");
          }),
        );
        j.transaction(() => j.appendJob("hashmap", job("j2", "queued")));
        assert.deepEqual(j.jobs("hashmap"), [job("j2", "queued")]);
        j.close();
      });
    });

    test("rethrows the original error when fn closes the journal and then throws", () => {
      withJournal((path) => {
        const j = openJournal(path, openDb);
        const original = new Error("refused");
        assert.throws(
          () =>
            j.transaction(() => {
              j.close();
              throw original;
            }),
          (e) => e === original,
        );
      });
    });

    test("refuses use with JournalClosedError after fn closes the journal and throws", () => {
      withJournal((path) => {
        const j = openJournal(path, openDb);
        assert.throws(() =>
          j.transaction(() => {
            j.close();
            throw new Error("refused");
          }),
        );
        assert.throws(() => j.jobs("hashmap"), JournalClosedError);
        assert.throws(() => j.transaction(() => 0), JournalClosedError);
        assert.doesNotThrow(() => j.close());
      });
    });

    test("rethrows the commit error, with the rollback error as cause, when fn closes the journal", () => {
      withJournal((path) => {
        const { open, thrown } = faulty(openDb);
        const j = openJournal(path, open);
        assert.throws(
          () =>
            j.transaction(() => {
              j.close();
              return 1;
            }),
          (e) => {
            assert.ok(thrown.COMMIT instanceof Error && thrown.ROLLBACK instanceof Error);
            assert.equal(e, thrown.COMMIT);
            assert.equal((e as Error).cause, thrown.ROLLBACK);
            return true;
          },
        );
      });
    });

    test("rolls back when the commit fails", () => {
      withJournal((path) => {
        const { open, fail } = faulty(openDb);
        const j = openJournal(path, open);
        fail.COMMIT = true;
        assert.throws(() => j.transaction(() => j.appendJob("hashmap", job("j1", "queued"))), {
          message: "COMMIT failed",
        });
        fail.COMMIT = false;
        assert.deepEqual(j.jobs("hashmap"), []);
        j.close();
      });
    });

    test("refuses a nested transaction and rolls the outer one back", () => {
      withJournal((path) => {
        const j = openJournal(path, openDb);
        assert.throws(() =>
          j.transaction(() => {
            j.appendJob("hashmap", job("j1", "queued"));
            j.transaction(() => j.appendJob("hashmap", job("j2", "queued")));
          }),
        );
        assert.deepEqual(j.jobs("hashmap"), []);
        j.appendJob("hashmap", job("j3", "queued"));
        assert.deepEqual(j.jobs("hashmap"), [job("j3", "queued")]);
        j.close();
      });
    });
  });
}

for (const { name, openDb } of ADAPTERS) {
  describe(`approval records on ${name}`, () => {
    test("are kept in order with their seq, per film, and survive a reopen", () => {
      withJournal((path) => {
        let journal = openJournal(path, openDb);
        const gate_id = "a.look";
        journal.appendApproval("a", {
          gate_id,
          what: "recorded",
          inputs: { "stylesheet.md": "1" },
        });
        journal.appendApproval("a", { gate_id, what: "kept", reason: "unchanged" });
        journal.appendApproval("a", { gate_id, what: "reopened", reason: "changed", resend: true });
        journal.close();
        journal = openJournal(path, openDb);
        const all = journal.approvals("a");
        assert.deepEqual(
          all.map((a) => a.record.what),
          ["recorded", "kept", "reopened"],
        );
        assert.deepEqual(all[0]?.record, {
          gate_id,
          what: "recorded",
          inputs: { "stylesheet.md": "1" },
        });
        assert.ok((all[0]?.seq ?? 0) < (all[1]?.seq ?? 0));
        assert.deepEqual(journal.approvals("b"), []);
        journal.close();
      });
    });
  });
}
