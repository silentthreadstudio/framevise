/**
 * Gate waits: a long poll with a cap that answers from the journal, so a decision made before a
 * restart comes back after it, once in the journal and the same on every ask.
 */
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, mock, test } from "node:test";
import { splitGateId } from "../../src/gates/index.ts";
import { openProcess, RefusalError } from "../../src/process/index.ts";
import { FILM, toy, withFilm } from "../process/toy.ts";

const RESEARCH = `${FILM}.research`;

/** Runs `fn` with a clock that only it moves: no wait ends by the time it takes. */
async function clockHeld(fn: () => Promise<void>): Promise<void> {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-03-01T20:00:00Z") });
  try {
    await fn();
  } finally {
    mock.timers.reset();
  }
}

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
      await clockHeld(async () => {
        let ended = false;
        const waiting = p.wait(RESEARCH, 50).finally(() => {
          ended = true;
        });
        mock.timers.tick(49);
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(ended, false, "it ended before its time");
        mock.timers.tick(1);
        const polled_at = new Date().toISOString();
        assert.deepEqual(await waiting, { status: "pending", polled_at });
      });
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
      // Its time never comes to an end, so only the skip can have woken it.
      await clockHeld(async () => {
        const waiting = p.wait(RESEARCH, 5000);
        p.submit("concept");
        await assert.rejects(waiting, (e) => {
          assert.ok(e instanceof RefusalError);
          assert.deepEqual(e.body.expected, { gate: "research", status: "skipped" });
          return true;
        });
      });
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
