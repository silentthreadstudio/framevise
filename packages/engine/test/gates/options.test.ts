/**
 * Gate options: a submission may offer the owner options (an id and one line each), and the
 * decision keeps the options shown and the one picked, in the journal and in the projection.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { assertRefused, FILM, projection, type Rig, withFilm } from "../process/toy.ts";

const RESEARCH = `${FILM}.research`;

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
