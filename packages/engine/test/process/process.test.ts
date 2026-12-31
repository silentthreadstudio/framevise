/**
 * The stage machine in film mode over the toy graph: the loop end to end, and its refusals, each an
 * `out_of_order` (the CLI's exit 3) naming the expected step, with nothing written.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { gateId } from "../../src/gates/index.ts";
import { openProcess, RefusalError } from "../../src/process/index.ts";
import { assertRefused, FILM, toy, withFilm } from "./toy.ts";

const RESEARCH = `${FILM}.research`;
const CONCEPT = `${FILM}.concept`;

/** The app's deep-link gate-id rule (packages/desktop/src/main/native/deep-link.ts), copied, not imported. */
const DEEP_LINK_GATE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

describe("process in film mode", () => {
  test("walks the toy graph: next, submit, gate open, decide, then the next stage", () =>
    withFilm((rig) => {
      const p = rig.process();
      assert.equal(p.mode, "film");
      assert.deepEqual(p.next(), {
        step: "research",
        stage: "research",
        agent: "researcher",
        skill: "research",
        refs: [],
        inputs: [],
        expects: ["research/subject.md"],
        allowedJobs: ["fetch"],
      });
      assert.deepEqual(p.submit("research"), { ok: true, gate: "research" });
      assert.deepEqual(p.openGate("research"), { gate_id: RESEARCH, status: "pending" });
      p.decide(RESEARCH, "approve");
      assert.deepEqual(p.next()?.inputs, ["research/subject.md"]);
      p.submit("concept");
      p.openGate("concept");
      p.decide(CONCEPT, "approve");
      assert.equal(p.next(), null);
      assert.deepEqual(
        rig.journal.gates(FILM).map((g) => [g.gate_id, g.status]),
        [
          [RESEARCH, "decided"],
          [CONCEPT, "decided"],
        ],
      );
    }));

  test("refuses a submit of a step that is not current, naming the expected step", () =>
    withFilm((rig) => {
      const p = rig.process();
      const body = assertRefused(rig, () => p.submit("concept"), {
        error: "out_of_order",
        expected: { gate: "research", status: "unsubmitted" },
      });
      assert.match(body.hint ?? "", /framevise submit research/);
    }));

  test("refuses the next stage's submit while the gate before it is pending", () =>
    withFilm((rig) => {
      const p = rig.process();
      p.submit("research");
      p.openGate("research");
      const body = assertRefused(rig, () => p.submit("concept"), {
        error: "out_of_order",
        expected: { gate: "research", status: "pending" },
      });
      assert.equal(body.hint, `run framevise gate wait ${RESEARCH}`);
      assertRefused(rig, () => p.next(), { expected: { gate: "research", status: "pending" } });
    }));

  test("next at a waiting gate says the owner is awaited and how to wait, not that it failed", () =>
    withFilm((rig) => {
      const p = rig.process();
      p.submit("research");
      p.openGate("research");
      const body = assertRefused(rig, () => p.next(), {
        error: "out_of_order",
        expected: { gate: "research", status: "pending" },
      });
      assert.equal(
        body.message,
        `the owner's approval of research is awaited, which is not an error: run framevise ` +
          `gate wait ${RESEARCH} again while its status is pending`,
      );
      assert.equal(body.hint, `run framevise gate wait ${RESEARCH}`);
    }));

  test("refuses to open a gate before its stage is submitted", () =>
    withFilm((rig) => {
      const p = rig.process();
      assertRefused(rig, () => p.openGate("research"), {
        error: "out_of_order",
        expected: { gate: "research", status: "unsubmitted" },
      });
    }));

  test("refuses to open a later gate while the current gate is unopened", () =>
    withFilm((rig) => {
      const p = rig.process();
      p.submit("research");
      const body = assertRefused(rig, () => p.openGate("concept"), {
        error: "out_of_order",
        expected: { gate: "research", status: "unopened" },
      });
      assert.equal(body.hint, "run framevise gate open research");
    }));

  test("refuses a job kind the current step does not allow", () =>
    withFilm((rig) => {
      const p = rig.process();
      p.checkJob("fetch");
      assertRefused(rig, () => p.checkJob("render"), {
        error: "out_of_order",
        expected: { gate: "research", status: "unsubmitted" },
      });
    }));

  test("refuses a second decision on a decided gate, so none is applied twice", () =>
    withFilm((rig) => {
      const p = rig.process();
      p.submit("research");
      p.openGate("research");
      p.decide(RESEARCH, "approve");
      assertRefused(rig, () => p.decide(RESEARCH, "changes"), {
        error: "out_of_order",
        expected: { gate: "research", status: "decided" },
        hint: "run framevise next: do step concept, then framevise submit concept",
      });
      assert.equal(rig.journal.decisions(FILM).length, 1);
    }));

  test("refuses an unknown step and an unknown gate", () =>
    withFilm((rig) => {
      const p = rig.process();
      assertRefused(rig, () => p.submit("publish"), { error: "not_found" });
      assertRefused(rig, () => p.decide(`${FILM}.publish`, "approve"), { error: "not_found" });
    }));

  test("sends a stage back on changes: resubmit, then the same gate reopens", () =>
    withFilm((rig) => {
      const p = rig.process();
      p.submit("research");
      p.openGate("research");
      p.decide(RESEARCH, "changes", "cite the 2019 figure");
      assert.equal(p.next()?.step, "research");
      assertRefused(rig, () => p.submit("concept"), {
        expected: { gate: "research", status: "changes" },
      });
      p.submit("research");
      assert.deepEqual(p.openGate("research"), { gate_id: RESEARCH, status: "pending" });
      p.decide(RESEARCH, "approve");
      assert.equal(p.next()?.step, "concept");
      assert.deepEqual(
        rig.journal.decisions(FILM).map((d) => [d.gate_id, d.decision.verdict]),
        [
          [RESEARCH, "changes"],
          [RESEARCH, "approve"],
        ],
      );
    }));

  for (const mode of ["film", "lab"] as const) {
    test(`${mode} mode: a gate sent back with changes does not reopen before a resubmit`, () =>
      withFilm((rig) => {
        const p = rig.process(mode);
        p.submit("research");
        p.openGate("research");
        p.decide(RESEARCH, "changes", "redo it");
        const body = assertRefused(rig, () => p.openGate("research"), {
          error: "out_of_order",
          expected: { gate: "research", status: "changes" },
        });
        assert.match(body.hint ?? "", /redo research, then framevise submit research/);
      }));
  }

  test("after changes and a resubmit, next and checkJob point at gate open, not the step", () =>
    withFilm((rig) => {
      const p = rig.process();
      p.submit("research");
      p.openGate("research");
      p.decide(RESEARCH, "changes");
      p.checkJob("fetch");
      p.submit("research");
      const want = {
        error: "out_of_order" as const,
        expected: { gate: "research", status: "unopened" },
        hint: "run framevise gate open research",
      };
      assertRefused(rig, () => p.next(), want);
      assertRefused(rig, () => p.checkJob("fetch"), want);
    }));

  test("the round survives a restart: a sent-back stage stays unsubmitted until resubmitted", () =>
    withFilm((rig) => {
      const before = rig.process();
      before.submit("research");
      before.openGate("research");
      before.decide(RESEARCH, "changes");
      rig.restart();
      const after = rig.process();
      assert.equal(after.next()?.step, "research");
      assertRefused(rig, () => after.openGate("research"), {
        expected: { gate: "research", status: "changes" },
      });
    }));

  test("opening a pending gate again returns it and writes nothing", () =>
    withFilm((rig) => {
      const p = rig.process();
      p.submit("research");
      p.openGate("research");
      const gates = rig.journal.gates(FILM);
      assert.deepEqual(p.openGate("research"), { gate_id: RESEARCH, status: "pending" });
      assert.deepEqual(rig.journal.gates(FILM), gates);
    }));

  test("refuses a note holding NaN before the journal sees it", () =>
    withFilm((rig) => {
      const p = rig.process();
      const note = {
        id: "n1",
        kind: "frame",
        where: { time: Number.NaN },
        text: "late",
        state: "open",
      };
      assertRefused(rig, () => p.putNote(note), { error: "validation" });
      assert.deepEqual(rig.journal.notes(FILM), []);
    }));

  test("refuses a definition the spec's schema refuses, or with a gate used twice", () =>
    withFilm((rig) => {
      const open = (definition: unknown) => () =>
        openProcess({ journal: rig.journal, film: FILM, dir: rig.dir, definition });
      const graph = toy() as { stages: { gate?: string }[] };
      assert.throws(open({ ...graph, mode: "draft" }), RefusalError);
      const twice = { ...graph, stages: graph.stages.map((s) => ({ ...s, gate: "research" })) };
      assert.throws(open(twice), /gate research appears twice/);
    }));

  test("makes every gate id <film>.<gate>, within the app's deep-link gate-id rule", () =>
    withFilm((rig) => {
      const p = rig.process();
      p.submit("research");
      const made = [p.openGate("research").gate_id];
      p.decide(RESEARCH, "approve");
      p.submit("concept");
      made.push(p.openGate("concept").gate_id);
      assert.deepEqual(made, [RESEARCH, CONCEPT]);
      for (const id of made) assert.match(id, DEEP_LINK_GATE_ID);

      const longest = gateId("f".repeat(120), "concept");
      assert.equal(longest.length, 128);
      assert.match(longest, DEEP_LINK_GATE_ID);
      assert.throws(() => gateId("f".repeat(121), "concept"), RefusalError);
      assert.throws(
        () =>
          openProcess({
            journal: rig.journal,
            film: "f".repeat(121),
            dir: rig.dir,
            definition: toy(),
          }),
        RefusalError,
      );
    }));
});
