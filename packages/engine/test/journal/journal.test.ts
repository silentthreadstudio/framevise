import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Decision, Gate, Job, Note, Stage } from "@framevise/spec";
import {
  JournalBusyError,
  JournalClosedError,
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
        j.appendDecision("hashmap", "g1", changes);
        j.appendDecision("hashmap", "g1", approve);
        assert.deepEqual(j.decisions("hashmap"), [
          { gate_id: "g1", decision: changes },
          { gate_id: "g1", decision: approve },
        ]);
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
  });
}
