/**
 * Gate options: a submission may offer the owner options (an id and one line each), and the
 * decision keeps the options shown and the one picked, in the journal and in the projection.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type Gate, GateDecisions, type Stage } from "@framevise/spec";
import { openProcess } from "../../src/process/index.ts";
import { assertRefused, FILM, projection, type Rig, toy, withFilm } from "../process/toy.ts";

const RESEARCH = `${FILM}.research`;
const CONCEPT = `${FILM}.concept`;

const CONCEPT_OPTIONS = [
  { id: "x", line: "the coat check" },
  { id: "y", line: "the collision" },
];

/** Every projected decisions file, parsed with the spec's schema for it. */
function decisionFiles(rig: Rig): Record<string, GateDecisions> {
  const files: Record<string, GateDecisions> = {};
  for (const [name, text] of Object.entries(projection(rig.dir))) {
    if (name.startsWith("decisions/")) files[name] = GateDecisions.parse(JSON.parse(text));
  }
  return files;
}

/** The toy graph's stages, as data. */
const toyStages = () => (toy() as { stages: Stage[] }).stages;

const OPTIONS = [
  { id: "a", line: "the census figure, cited" },
  { id: "b", line: "the survey figure, with its margin" },
];

/** The decisions in the research gate's projected file. */
const projected = (rig: Rig): unknown[] =>
  JSON.parse(projection(rig.dir)["decisions/research.json"] ?? "{}").decisions;

describe("gate options", () => {
  test("a submission with no options gives a decision with neither options nor a pick", () =>
    withFilm((rig) => {
      const p = rig.process();
      p.submit("research");
      p.openGate("research");
      const { decision } = p.decide(RESEARCH, "approve", "fine");

      assert.equal("options" in decision, false);
      assert.equal("pick" in decision, false);
      assert.equal("options" in (rig.journal.submissions(FILM)[0]?.stage ?? {}), false);
      assert.deepEqual(projected(rig), [decision]);
    }));

  test("the decision keeps the options offered and the pick, in the journal and the projection", () =>
    withFilm((rig) => {
      const p = rig.process();
      p.submit("research", OPTIONS);
      p.openGate("research");
      const { decision } = p.decide(RESEARCH, "approve", "go with the survey", "b");

      assert.deepEqual(decision.options, OPTIONS);
      assert.equal(decision.pick, "b");
      assert.deepEqual(rig.journal.submissions(FILM)[0]?.stage.options, OPTIONS);
      assert.deepEqual(
        rig.journal.decisions(FILM).map((d) => d.decision),
        [decision],
      );
      assert.deepEqual(projected(rig), [decision]);
    }));

  test("options with no pick are recorded as shown, with no pick", () =>
    withFilm((rig) => {
      const p = rig.process();
      p.submit("research", OPTIONS);
      p.openGate("research");
      const { decision } = p.decide(RESEARCH, "changes", "neither works");

      assert.deepEqual(decision.options, OPTIONS);
      assert.equal("pick" in decision, false);
    }));

  test("a pick the submission did not offer is refused and writes nothing", () =>
    withFilm((rig) => {
      const p = rig.process();
      p.submit("research", OPTIONS);
      p.openGate("research");
      const refusal = assertRefused(rig, () => p.decide(RESEARCH, "approve", undefined, "c"), {
        error: "validation",
      });
      assert.match(refusal.message ?? "", /no option c; it offers a, b/);
      assert.equal(rig.journal.gates(FILM)[0]?.status, "pending");
    }));

  test("a pick on a submission that offered no options is refused", () =>
    withFilm((rig) => {
      const p = rig.process();
      p.submit("research");
      p.openGate("research");
      assertRefused(rig, () => p.decide(RESEARCH, "approve", undefined, "a"), {
        error: "validation",
        message: `gate ${RESEARCH} offers no options to pick from`,
      });
    }));

  test("a resubmission's options replace the last round's", () =>
    withFilm((rig) => {
      const p = rig.process();
      p.submit("research", OPTIONS);
      p.openGate("research");
      p.decide(RESEARCH, "changes", "try again");
      p.submit("research");
      p.openGate("research");
      assertRefused(rig, () => p.decide(RESEARCH, "approve", undefined, "a"), {
        error: "validation",
      });
      const { decision } = p.decide(RESEARCH, "approve");
      assert.equal("options" in decision, false);
    }));

  test("options on a stage with no gate are refused and write nothing", () =>
    withFilm((rig) => {
      const [research, concept] = toyStages();
      const { gate: _, ...gateless } = research as Stage;
      const p = openProcess({
        journal: rig.journal,
        film: FILM,
        dir: rig.dir,
        definition: { mode: "film", stages: [gateless, concept] },
      });
      assertRefused(rig, () => p.submit("research", OPTIONS), {
        error: "validation",
        message: "stage research has no gate to offer options at",
      });
      assert.deepEqual(p.submit("research"), { ok: true });
    }));

  test("options survive an engine restart and the pick is checked against them", () =>
    withFilm((rig) => {
      rig.process().submit("research", OPTIONS);
      rig.restart();
      const p = rig.process();
      p.openGate("research");
      assertRefused(rig, () => p.decide(RESEARCH, "approve", undefined, "z"), {
        error: "validation",
      });
      const { decision } = p.decide(RESEARCH, "approve", undefined, "a");
      assert.deepEqual(decision.options, OPTIONS);
      assert.equal(decision.pick, "a");
    }));

  test("each round's decision keeps its own options and pick in the projected history", () =>
    withFilm((rig) => {
      const p = rig.process();
      const redone = [{ id: "c", line: "the census figure, rounded" }];
      p.submit("research", OPTIONS);
      p.openGate("research");
      p.decide(RESEARCH, "changes", "closer to b", "b");
      p.submit("research", redone);
      p.openGate("research");
      assertRefused(rig, () => p.decide(RESEARCH, "approve", undefined, "b"), {
        error: "validation",
      });
      p.decide(RESEARCH, "approve", undefined, "c");

      const history = decisionFiles(rig)["decisions/research.json"]?.decisions ?? [];
      assert.deepEqual(
        history.map((d) => [d.verdict, d.options, d.pick]),
        [
          ["changes", OPTIONS, "b"],
          ["approve", redone, "c"],
        ],
      );
    }));

  test("one stage's options never answer a pick on another stage's gate", () =>
    withFilm((rig) => {
      const p = rig.process();
      p.submit("research", OPTIONS);
      p.openGate("research");
      p.decide(RESEARCH, "approve", undefined, "a");
      p.submit("concept");
      p.openGate("concept");
      assertRefused(rig, () => p.decide(CONCEPT, "approve", undefined, "a"), {
        error: "validation",
      });
      assert.equal("options" in p.decide(CONCEPT, "approve").decision, false);
    }));

  test("a gate reopened after a redo before it keeps its own stage's options", () =>
    withFilm((rig) => {
      const lab = rig.process("lab");
      lab.submit("research", OPTIONS);
      lab.submit("concept", CONCEPT_OPTIONS);
      lab.openGate("concept");
      lab.decide(CONCEPT, "approve", undefined, "x");

      const film = rig.process("film");
      film.promote();
      film.decide(RESEARCH, "changes", "redo", "a");
      film.submit("research");
      film.openGate("research");
      film.decide(RESEARCH, "approve");
      const { decision } = film.decide(CONCEPT, "approve", undefined, "y");
      assert.deepEqual(decision.options, CONCEPT_OPTIONS);
      assert.equal(decision.pick, "y");
      assert.equal(Object.keys(decisionFiles(rig)).length, 2);
    }));

  test("a gate skipped in lab mode projects a file the spec's schema reads", () =>
    withFilm((rig) => {
      const lab = rig.process("lab");
      lab.submit("research", OPTIONS);
      lab.submit("concept", CONCEPT_OPTIONS);
      const research = decisionFiles(rig)["decisions/research.json"];
      assert.equal(research?.status, "skipped");
      assert.deepEqual(research?.decisions, []);
    }));

  test("a submission refused for its options leaves the stage open to a good one", () =>
    withFilm((rig) => {
      const p = rig.process();
      for (const bad of [
        [...OPTIONS, { id: "a", line: "again" }],
        [{ id: "a", line: "two\nlines" }],
        [{ id: "a", line: "\u202eevil" }],
        [{ id: "A", line: "not a slug" }],
        [{ id: "a", line: "" }],
        [{ id: "a", line: "x", extra: 1 }],
        [],
      ]) {
        assertRefused(rig, () => p.submit("research", bad as never), { error: "validation" });
      }
      p.submit("research", OPTIONS);
      p.openGate("research");
      assert.equal(p.decide(RESEARCH, "approve", undefined, "b").decision.pick, "b");
    }));

  test("a journal written before options decides with no options and keeps its old rows", () =>
    withFilm((rig) => {
      const [research] = toyStages();
      const pending: Gate = { gate_id: RESEARCH, stage: "research", status: "pending" };
      const old = {
        verdict: "changes",
        note: "old decision",
        at: "2026-12-01T10:00:00.000Z",
      } as const;
      const j = rig.journal;
      j.appendStage(FILM, research as Stage);
      j.appendGate(FILM, pending);
      j.appendDecision(FILM, RESEARCH, old);
      j.appendGate(FILM, {
        gate_id: RESEARCH,
        stage: "research",
        status: "decided",
        decision: old,
      });
      j.appendStage(FILM, research as Stage);
      j.appendGate(FILM, pending);

      const p = rig.process();
      assertRefused(rig, () => p.decide(RESEARCH, "approve", undefined, "a"), {
        error: "validation",
      });
      const { decision } = p.decide(RESEARCH, "approve");
      assert.equal("options" in decision, false);
      const history = decisionFiles(rig)["decisions/research.json"]?.decisions;
      assert.deepEqual(history, [old, decision]);
    }));

  test("options with a repeated id are refused before anything is written", () =>
    withFilm((rig) => {
      const p = rig.process();
      const repeated = [...OPTIONS, { id: "a", line: "the census figure, again" }];
      assertRefused(rig, () => p.submit("research", repeated), {
        error: "validation",
        message: "option id a appears twice",
      });
    }));
});
