/**
 * Lab mode (D13): later stages run before a gate is decided, each gate run past is journaled as
 * `skipped: lab` (never as passed), and promotion to film mode reopens the skipped gates one at a
 * time, in stage order.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { openProcess } from "../../src/process/index.ts";
import { assertRefused, FILM, type Rig, toy, withFilm } from "./toy.ts";

const RESEARCH = `${FILM}.research`;
const CONCEPT = `${FILM}.concept`;

describe("process in lab mode", () => {
  test("runs ahead of an unopened gate and journals it as skipped: lab", () =>
    withFilm((rig) => {
      const p = rig.process("lab");
      p.submit("research");
      assert.equal(p.next()?.step, "concept");
      p.submit("concept");
      assert.deepEqual(rig.journal.gates(FILM), [
        { gate_id: RESEARCH, stage: "research", status: "skipped", reason: "lab" },
      ]);
      assert.deepEqual(rig.journal.decisions(FILM), []);
    }));

  test("runs ahead of a pending gate, which becomes skipped: lab and refuses a decision", () =>
    withFilm((rig) => {
      const p = rig.process("lab");
      p.submit("research");
      p.openGate("research");
      p.submit("concept");
      assert.deepEqual(rig.journal.gates(FILM), [
        { gate_id: RESEARCH, stage: "research", status: "skipped", reason: "lab" },
      ]);
      assertRefused(rig, () => p.decide(RESEARCH, "approve"), {
        expected: { gate: "research", status: "skipped" },
      });
    }));

  test("still takes stages in order", () =>
    withFilm((rig) => {
      const p = rig.process("lab");
      assertRefused(rig, () => p.submit("concept"), {
        error: "out_of_order",
        expected: { gate: "research", status: "unsubmitted" },
      });
    }));

  test("film mode refuses a lab film until it is promoted", () =>
    withFilm((rig) => {
      const lab = rig.process("lab");
      lab.submit("research");
      lab.submit("concept");
      assertRefused(rig, () => lab.promote(), { error: "bad_request" });
      const film = rig.process("film");
      assertRefused(rig, () => film.next(), {
        error: "out_of_order",
        expected: { gate: "research", status: "skipped" },
      });
    }));

  test("promotion reopens the first skipped gate as pending, once", () =>
    withFilm((rig) => {
      const lab = rig.process("lab");
      lab.submit("research");
      lab.submit("concept");

      const film = rig.process("film");
      assert.deepEqual(film.promote(), [
        { gate_id: RESEARCH, stage: "research", status: "pending" },
      ]);
      assert.deepEqual(rig.journal.gates(FILM), [
        { gate_id: RESEARCH, stage: "research", status: "pending" },
      ]);
      assertRefused(rig, () => film.next(), { expected: { gate: "research", status: "pending" } });
      assert.deepEqual(film.promote(), []);

      film.decide(RESEARCH, "approve");
      assertRefused(rig, () => film.next(), { expected: { gate: "concept", status: "unopened" } });
      film.openGate("concept");
      film.decide(CONCEPT, "approve");
      assert.equal(film.next(), null);
    }));

  test("after promotion, a later pending gate cannot be decided before the first", () =>
    withFilm((rig) => {
      const lab = rig.process("lab");
      lab.submit("research");
      lab.openGate("research");
      lab.submit("concept");
      lab.openGate("concept");
      const film = rig.process("film");
      film.promote();
      assertRefused(rig, () => film.decide(CONCEPT, "approve"), {
        error: "out_of_order",
        expected: { gate: "research", status: "pending" },
        hint: `decide gate ${RESEARCH} first`,
      });
    }));

  describe("with three stages and two skipped gates", () => {
    /** The toy graph plus a third stage, `look`, run in lab mode past research and concept. */
    function threeStages(rig: Rig) {
      const graph = toy("lab") as { stages: { id: string }[] };
      const look = { ...graph.stages[1], id: "look", skill: "look", gate: "look" };
      const stages = [...graph.stages, look];
      const open = (mode: "film" | "lab") =>
        openProcess({
          journal: rig.journal,
          film: FILM,
          dir: rig.dir,
          definition: { mode, stages },
        });
      const lab = open("lab");
      lab.submit("research");
      lab.submit("concept");
      lab.openGate("concept");
      lab.submit("look");
      return open("film");
    }
    const states = (rig: Rig) => rig.journal.gates(FILM).map((g) => [g.gate_id, g.status]);

    test("promotion opens only the first; deciding the later one first is refused", () =>
      withFilm((rig) => {
        const film = threeStages(rig);
        assert.deepEqual(
          film.promote().map((g) => g.gate_id),
          [RESEARCH],
        );
        assert.deepEqual(states(rig), [
          [RESEARCH, "pending"],
          [CONCEPT, "skipped"],
        ]);
        assert.deepEqual(film.promote(), []);
        assertRefused(rig, () => film.decide(CONCEPT, "approve"), { error: "out_of_order" });
      }));

    test("changes holds the later skipped gates back; the approval opens the next one", () =>
      withFilm((rig) => {
        const film = threeStages(rig);
        film.promote();
        film.decide(RESEARCH, "changes", "cite the 2019 figure");
        assert.equal(film.next()?.step, "research");
        assert.deepEqual(states(rig), [
          [RESEARCH, "decided"],
          [CONCEPT, "skipped"],
        ]);

        film.submit("research");
        film.openGate("research");
        film.decide(RESEARCH, "approve");
        assert.deepEqual(states(rig), [
          [RESEARCH, "decided"],
          [CONCEPT, "pending"],
        ]);
        assertRefused(rig, () => film.next(), { expected: { gate: "concept", status: "pending" } });

        film.decide(CONCEPT, "approve");
        assertRefused(rig, () => film.next(), { expected: { gate: "look", status: "unopened" } });
        film.openGate("look");
        film.decide(`${FILM}.look`, "approve");
        assert.equal(film.next(), null);
      }));
  });
});
