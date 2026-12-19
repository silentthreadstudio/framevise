/**
 * Gate waits: a long poll with a cap that answers from the journal, so a decision made before a
 * restart comes back after it (AC4 at unit level), once in the journal and the same on every ask.
 */
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { MAX_WAIT_MS, splitGateId } from "../../src/gates/index.ts";
import { openProcess, RefusalError } from "../../src/process/index.ts";
import { FILM, toy, withFilm } from "../process/toy.ts";

const RESEARCH = `${FILM}.research`;

describe("gates", () => {
  test("a decision written before a restart comes back from the next wait, exactly once", () =>
    withFilm(async (rig) => {
      const before = rig.process();
      before.submit("research");
      before.openGate("research");
      const { decision } = before.decide(RESEARCH, "approve", "keep the second source");

      rig.restart();
      const after = rig.process();
      assert.deepEqual(await after.wait(RESEARCH, 1000), {
        status: "decided",
        decision,
        notes: [],
      });
      assert.deepEqual(
        rig.journal.decisions(FILM).map((d) => [d.gate_id, d.decision]),
        [[RESEARCH, decision]],
      );
      assert.deepEqual(await after.wait(RESEARCH, 1000), {
        status: "decided",
        decision,
        notes: [],
      });
      assert.throws(() => after.decide(RESEARCH, "approve"), RefusalError);
      assert.equal(rig.journal.decisions(FILM).length, 1);
      assert.equal(after.next()?.step, "concept");
    }));

  test("a wait in progress returns the decision as soon as it is made", () =>
    withFilm(async (rig) => {
      const p = rig.process();
      p.submit("research");
      p.openGate("research");
      const waiting = p.wait(RESEARCH, 5000);
      const { decision } = p.decide(RESEARCH, "changes", "too long");
      assert.deepEqual(await waiting, { status: "decided", decision, notes: [] });
    }));

  test("an undecided gate answers pending once maxMs runs out", () =>
    withFilm(async (rig) => {
      const p = rig.process();
      p.submit("research");
      p.openGate("research");
      const started = Date.now();
      const answer = await p.wait(RESEARCH, 50);
      assert.equal(answer.status, "pending");
      assert.ok(Date.now() - started < MAX_WAIT_MS);
      assert.ok(answer.status === "pending" && !Number.isNaN(Date.parse(answer.polled_at)));
    }));

  test("returns the film's notes that are not closed with the decision", () =>
    withFilm(async (rig) => {
      const p = rig.process();
      const note = (id: string, state: "open" | "ready" | "closed") => ({
        id,
        kind: "text" as const,
        where: {},
        text: `note ${id}`,
        state,
      });
      p.putNote(note("n1", "open"));
      p.putNote(note("n2", "closed"));
      p.putNote(note("n3", "ready"));
      p.submit("research");
      p.openGate("research");
      p.decide(RESEARCH, "approve");
      const answer = await p.wait(RESEARCH, 1000);
      assert.ok(answer.status === "decided");
      assert.deepEqual(answer.notes, [note("n1", "open"), note("n3", "ready")]);
    }));

  test("refuses a wait on an unknown gate or with a bad maxMs", () =>
    withFilm(async (rig) => {
      const p = rig.process();
      await assert.rejects(p.wait(`${FILM}.nope`, 10), RefusalError);
      p.submit("research");
      p.openGate("research");
      await assert.rejects(p.wait(RESEARCH, 0), RefusalError);
    }));

  test("a wait on a gate lab mode then runs past is refused as skipped, at once", () =>
    withFilm(async (rig) => {
      const p = rig.process("lab");
      p.submit("research");
      p.openGate("research");
      const started = Date.now();
      const waiting = p.wait(RESEARCH, 5000);
      p.submit("concept");
      await assert.rejects(waiting, (e) => {
        assert.ok(e instanceof RefusalError);
        assert.deepEqual(e.body.expected, { gate: "research", status: "skipped" });
        return true;
      });
      assert.ok(Date.now() - started < 1000, "the skip woke the wait");
      await assert.rejects(p.wait(RESEARCH, 10), RefusalError);
    }));

  test("a projection that fails after a decision is reported, and the decision stands", () =>
    withFilm(async (rig) => {
      const errors: unknown[] = [];
      const p = openProcess({
        journal: rig.journal,
        film: FILM,
        dir: rig.dir,
        definition: toy(),
        onProjectionError: (e) => errors.push(e),
      });
      p.submit("research");
      p.openGate("research");
      const waiting = p.wait(RESEARCH, 5000);
      rmSync(join(rig.dir, "decisions"), { recursive: true });
      writeFileSync(join(rig.dir, "decisions"), "not a folder\n");

      const { decision } = p.decide(RESEARCH, "approve");
      assert.equal(errors.length, 1);
      assert.deepEqual(await waiting, { status: "decided", decision, notes: [] });
      assert.deepEqual(
        rig.journal.decisions(FILM).map((d) => d.decision),
        [decision],
      );
    }));

  test("a gate id splits into its film and gate on the first dot", () => {
    assert.deepEqual(splitGateId("hash-map.research"), { film: "hash-map", gate: "research" });
    assert.equal(splitGateId("research"), undefined);
    assert.equal(splitGateId("a.b.c"), undefined);
    assert.equal(splitGateId("../x.y"), undefined);
  });
});
