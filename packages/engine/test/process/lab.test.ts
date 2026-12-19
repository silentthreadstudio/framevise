/**
 * Lab mode (D13): later stages run before a gate is decided, each gate run past is journaled as
 * `skipped: lab` (never as passed), and promotion to film mode reopens the skipped gates one at a
 * time, in stage order.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { openProcess, RefusalError } from "../../src/process/index.ts";
import { assertRefused, FILM, type Rig, toy, withFilm } from "./toy.ts";

const RESEARCH = `${FILM}.research`;
const CONCEPT = `${FILM}.concept`;

const LOOK = `${FILM}.look`;

const states = (rig: Rig) => rig.journal.gates(FILM).map((g) => [g.gate_id, g.status]);
/** Each gate's latest state, with a decided gate shown by its verdict. */
const verdicts = (rig: Rig) =>
  rig.journal
    .gates(FILM)
    .map((g) => [g.gate_id, g.status === "decided" ? g.decision.verdict : g.status]);

/** The toy graph plus a third stage, `look`, with its own gate: opens a process in either mode. */
function threeStageGraph(rig: Rig) {
  const graph = toy("lab") as { stages: { id: string }[] };
  const look = { ...graph.stages[1], id: "look", skill: "look", gate: "look" };
  const stages = [...graph.stages, look];
  return (mode: "film" | "lab") =>
    openProcess({ journal: rig.journal, film: FILM, dir: rig.dir, definition: { mode, stages } });
}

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
        hint: "promote the film to film mode: its skipped gates open in order",
      });
    }));

  test("runs ahead of a redo's undecided gate and journals it as skipped: lab", () =>
    withFilm((rig) => {
      const p = rig.process("lab");
      p.submit("research");
      p.openGate("research");
      p.decide(RESEARCH, "changes", "redo");
      p.submit("research");
      assert.equal(p.next()?.step, "concept");
      p.submit("concept");
      assert.deepEqual(states(rig), [[RESEARCH, "skipped"]]);
    }));

  test("a redo holds the run when every later stage is already done", () =>
    withFilm((rig) => {
      const first = rig.process("lab");
      first.submit("research");
      first.submit("concept");
      const film = rig.process("film");
      film.promote();
      film.decide(RESEARCH, "changes", "redo");

      const p = rig.process("lab");
      p.submit("research");
      assertRefused(rig, () => p.next(), { expected: { gate: "research", status: "unopened" } });
      p.openGate("research");
      assertRefused(rig, () => p.next(), { expected: { gate: "research", status: "pending" } });
      p.decide(RESEARCH, "approve");
      assert.equal(p.next(), null);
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

  describe("a later gate lab mode opened ahead", () => {
    /** Lab runs past research and opens concept's gate ahead; returns a film-mode process. */
    function labAhead(rig: Rig) {
      const lab = rig.process("lab");
      lab.submit("research");
      lab.submit("concept");
      lab.openGate("concept");
      assert.deepEqual(states(rig), [
        [RESEARCH, "skipped"],
        [CONCEPT, "pending"],
      ]);
      return rig.process("film");
    }

    test("cannot be decided in film mode before promotion", () =>
      withFilm((rig) => {
        const film = labAhead(rig);
        assertRefused(rig, () => film.decide(CONCEPT, "approve"), {
          error: "out_of_order",
          expected: { gate: "research", status: "skipped" },
        });
      }));

    test("is skipped again by promotion, so it opens after the gate before it", () =>
      withFilm((rig) => {
        const film = labAhead(rig);
        assert.deepEqual(film.promote(), [
          { gate_id: RESEARCH, stage: "research", status: "pending" },
          { gate_id: CONCEPT, stage: "concept", status: "skipped", reason: "lab" },
        ]);
        assertRefused(rig, () => film.decide(CONCEPT, "approve"), {
          expected: { gate: "concept", status: "skipped" },
        });
        film.decide(RESEARCH, "approve");
        assert.deepEqual(states(rig), [
          [RESEARCH, "decided"],
          [CONCEPT, "pending"],
        ]);
      }));

    test("cannot be decided while the gate before it is sent back with changes", () =>
      withFilm((rig) => {
        const film = labAhead(rig);
        film.promote();
        film.decide(RESEARCH, "changes", "redo");
        assertRefused(rig, () => film.decide(CONCEPT, "approve"), {
          error: "out_of_order",
          expected: { gate: "concept", status: "skipped" },
          hint: "the owner asked for changes: redo research, then framevise submit research",
        });
      }));

    test("is reviewed after the redo: the film does not finish over it", () =>
      withFilm((rig) => {
        const film = labAhead(rig);
        film.promote();
        film.decide(RESEARCH, "changes", "redo");
        assert.throws(() => film.decide(CONCEPT, "approve"), RefusalError);
        film.submit("research");
        film.openGate("research");
        film.decide(RESEARCH, "approve");
        assertRefused(rig, () => film.next(), { expected: { gate: "concept", status: "pending" } });
        film.decide(CONCEPT, "approve");
        assert.equal(film.next(), null);
        assert.deepEqual(
          rig.journal.decisions(FILM).map((d) => [d.gate_id, d.decision.verdict]),
          [
            [RESEARCH, "changes"],
            [RESEARCH, "approve"],
            [CONCEPT, "approve"],
          ],
        );
      }));
  });

  describe("a later approved gate when an earlier stage's redo is approved (D32)", () => {
    /** Lab runs past research and concept's gate is approved; returns a promoted film-mode process. */
    function approvedAhead(rig: Rig) {
      const lab = rig.process("lab");
      lab.submit("research");
      lab.submit("concept");
      lab.openGate("concept");
      lab.decide(CONCEPT, "approve");
      const film = rig.process("film");
      film.promote();
      return film;
    }

    test("goes back to pending once the redo is approved, and is reviewed again", () =>
      withFilm((rig) => {
        const film = approvedAhead(rig);
        film.decide(RESEARCH, "changes", "redo");
        film.submit("research");
        film.openGate("research");
        film.decide(RESEARCH, "approve");
        assert.deepEqual(states(rig), [
          [RESEARCH, "decided"],
          [CONCEPT, "pending"],
        ]);
        assertRefused(rig, () => film.next(), { expected: { gate: "concept", status: "pending" } });
        film.decide(CONCEPT, "approve");
        assert.equal(film.next(), null);
      }));

    test("stands when the earlier gate is approved without a redo", () =>
      withFilm((rig) => {
        const film = approvedAhead(rig);
        film.decide(RESEARCH, "approve");
        assert.deepEqual(states(rig), [
          [RESEARCH, "decided"],
          [CONCEPT, "decided"],
        ]);
        assert.equal(film.next(), null);
      }));

    test("goes back to pending too when it was approved after the send-back", () =>
      withFilm((rig) => {
        const p = rig.process("lab");
        p.submit("research");
        p.openGate("research");
        p.decide(RESEARCH, "changes", "redo");
        p.submit("research");
        p.submit("concept");
        p.openGate("concept");
        p.decide(CONCEPT, "approve");
        const film = rig.process("film");
        film.promote();
        film.decide(RESEARCH, "approve");
        assert.deepEqual(states(rig), [
          [RESEARCH, "decided"],
          [CONCEPT, "pending"],
        ]);
        assertRefused(rig, () => film.next(), { expected: { gate: "concept", status: "pending" } });
      }));
  });

  describe("D32 on three stages, with concept and look reopened by research's redo", () => {
    /**
     * Lab runs past research, sends concept back, redoes and approves it, then approves look. Film
     * promotes, sends research back, redoes and approves it: D32 reopens concept and look.
     */
    function reopenedByResearch(rig: Rig) {
      const open = threeStageGraph(rig);
      const lab = open("lab");
      lab.submit("research");
      lab.submit("concept");
      lab.openGate("concept");
      lab.decide(CONCEPT, "changes", "tighter");
      lab.submit("concept");
      lab.openGate("concept");
      lab.decide(CONCEPT, "approve");
      lab.submit("look");
      lab.openGate("look");
      lab.decide(LOOK, "approve");
      const film = open("film");
      assert.deepEqual(
        film.promote().map((g) => g.gate_id),
        [RESEARCH],
      );
      film.decide(RESEARCH, "changes", "wrong year");
      film.submit("research");
      film.openGate("research");
      film.decide(RESEARCH, "approve");
      assert.deepEqual(verdicts(rig), [
        [RESEARCH, "approve"],
        [CONCEPT, "pending"],
        [LOOK, "pending"],
      ]);
      return open;
    }

    test("re-approving a reopened gate that was not redone leaves later approvals standing", () =>
      withFilm((rig) => {
        const lab = reopenedByResearch(rig)("lab");
        lab.decide(LOOK, "approve");
        lab.decide(CONCEPT, "approve");
        assert.deepEqual(verdicts(rig), [
          [RESEARCH, "approve"],
          [CONCEPT, "approve"],
          [LOOK, "approve"],
        ]);
      }));

    test("promotion leaves the reopened gates pending: lab never ran past them", () =>
      withFilm((rig) => {
        const film = reopenedByResearch(rig)("film");
        assert.deepEqual(film.promote(), []);
        film.decide(CONCEPT, "approve");
        assertRefused(rig, () => film.next(), { expected: { gate: "look", status: "pending" } });
        film.decide(LOOK, "approve");
        assert.equal(film.next(), null);
      }));

    test("lab holds on a reopened gate that was sent back before, until it is approved", () =>
      withFilm((rig) => {
        const lab = reopenedByResearch(rig)("lab");
        assertRefused(rig, () => lab.next(), {
          expected: { gate: "concept", status: "pending" },
          hint: `run framevise gate wait ${CONCEPT}`,
        });
        lab.decide(CONCEPT, "approve");
        assert.equal(lab.next(), null);
      }));
  });

  test("a redo of the last stage holds the run until its gate is approved", () =>
    withFilm((rig) => {
      const p = rig.process("lab");
      p.submit("research");
      p.submit("concept");
      p.openGate("concept");
      p.decide(CONCEPT, "changes", "shorter");
      p.submit("concept");
      assertRefused(rig, () => p.next(), { expected: { gate: "concept", status: "unopened" } });
      p.openGate("concept");
      assertRefused(rig, () => p.next(), { expected: { gate: "concept", status: "pending" } });
      p.decide(CONCEPT, "approve");
      assert.equal(p.next(), null);
    }));

  describe("with three stages and two skipped gates", () => {
    /** The toy graph plus a third stage, `look`, run in lab mode past research and concept. */
    function threeStages(rig: Rig) {
      const open = threeStageGraph(rig);
      const lab = open("lab");
      lab.submit("research");
      lab.submit("concept");
      lab.openGate("concept");
      lab.submit("look");
      return open("film");
    }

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
