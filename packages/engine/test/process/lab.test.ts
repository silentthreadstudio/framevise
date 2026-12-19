/**
 * Lab mode (D13): later stages run before a gate is decided, each gate run past is journaled as
 * `skipped: lab` (never as passed), and promotion to film mode reopens the skipped gates in order.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { openProcess } from "../../src/process/index.ts";
import { assertRefused, FILM, toy, withFilm } from "./toy.ts";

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

  test("promotion reopens the skipped gates in stage order, as pending", () =>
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

  test("promotion reopens several skipped gates, in stage order", () =>
    withFilm((rig) => {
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
      assert.deepEqual(
        rig.journal.gates(FILM).map((g) => [g.gate_id, g.status]),
        [
          [RESEARCH, "skipped"],
          [CONCEPT, "skipped"],
        ],
      );
      assert.deepEqual(
        open("film")
          .promote()
          .map((g) => g.gate_id),
        [RESEARCH, CONCEPT],
      );
    }));
});
