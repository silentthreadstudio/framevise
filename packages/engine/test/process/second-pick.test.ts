/**
 * A second pick at the style frames: the look step and the build, which have no gate, are asked
 * again, or the look written down and the other scenes would be the first pick's.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { stageGraph } from "../../src/film/stages.ts";
import { openProcess, type Process } from "../../src/process/index.ts";
import { rig } from "../film/two-scenes.ts";
import { earlierGraph } from "./earlier.ts";
import { FILM, type Rig, withFilm } from "./toy.ts";

/** The film of `graph` with every step up to `last` submitted and approved. */
function through(rig: Rig, graph: ReturnType<typeof stageGraph>, last: string): Process {
  const p = openProcess({ journal: rig.journal, film: FILM, dir: rig.dir, definition: graph });
  for (const { id } of graph.stages) {
    if (p.next()?.step !== id) assert.fail(`${id} is not the current step`);
    approve(p, id);
    if (id === last) return p;
  }
  return assert.fail(`no step ${last}`);
}
function approve(p: Process, step: string) {
  const answer = p.submit(step);
  assert.ok(answer.ok);
  if (!answer.gate) return;
  p.openGate(step);
  p.decide(`${FILM}.${answer.gate}`, "approve");
}
/** The style frames asked again, as a changed frame does, and picked from a second time. */
function pickAgain(rig: Rig, p: Process) {
  const gate_id = `${FILM}.styleframes`;
  const reason = "a frame changed";
  rig.journal.appendApproval(FILM, { gate_id, what: "reopened", reason, resend: true });
  rig.journal.appendGate(FILM, { gate_id, stage: "styleframes", status: "pending" });
  p.submit("styleframes");
  p.decide(gate_id, "approve");
}

describe("a second pick at the style frames", () => {
  for (const last of ["look", "beat"]) {
    test(`asks the look step again, made after ${last}, and says why`, () =>
      withFilm((rig) => {
        const p = through(rig, stageGraph(), last);
        assert.equal(p.askedAgain(), undefined);
        pickAgain(rig, p);
        const next = p.next();
        assert.equal(next?.step, "look");
        assert.match(next?.brief?.[0] ?? "", /^look is asked again, because the owner has picked/);
        assert.equal(p.askedAgain(), next?.brief?.[0]);
        assert.throws(() => p.submit("beat"), /the current step is look/);
        approve(p, "look");
        // Done once: the motion test is next, to be made or to be answered.
        assert.throws(() => p.submit("look"), /beat/);
        assert.equal(p.askedAgain(), undefined);
      }));
  }

  test("before the look was ever written is the first pick to it", () =>
    withFilm((rig) => {
      const p = through(rig, stageGraph(), "styleframes");
      assert.doesNotMatch(p.next()?.brief?.[0] ?? "", /asked again/);
      pickAgain(rig, p);
      assert.doesNotMatch(p.next()?.brief?.[0] ?? "", /asked again/);
    }));

  test("asks for nothing in a film whose look was written first", () =>
    withFilm((rig) => {
      const p = through(rig, earlierGraph() as ReturnType<typeof stageGraph>, "styleframes");
      pickAgain(rig, p);
      assert.equal(p.next()?.step, "beat");
    }));
});

test("the motion test made in the first look is not taken after another was picked", async () => {
  const r = await rig();
  await r.greyFilm();
  r.through("styleframes");
  const picked = (pick: string) => {
    const stage = r.film.definition.stages.find((s) => s.id === "styleframes");
    assert.ok(stage);
    const options = ["rose", "amber"].map((id) => ({ id, line: `the ${id} one` }));
    r.journal.appendStage("demo", { ...stage, options });
    r.answered("styleframes", "approve", pick);
  };
  picked("rose");
  r.write("stylesheet.md", "rose");
  assert.equal(await r.submit("look"), "");
  await r.made("beats");
  picked("amber");
  await assert.rejects(r.submit("beat"), /the current step is look/);
  assert.equal(r.kept("beat"), undefined);
  assert.equal(r.film.process.next()?.step, "look");

  r.write("stylesheet.md", "amber");
  assert.equal(await r.submit("look"), "");
  await r.made("beats");
  assert.equal(await r.submit("beat"), "");
});

test("the build is asked again after another pick, and says what still wears the old look", () =>
  withFilm((rig) => {
    const p = through(rig, stageGraph(), "critique");
    pickAgain(rig, p);
    approve(p, "look");
    assert.throws(() => p.submit("build"), /beat/);
    p.decide(`${FILM}.beat`, "approve");
    const next = p.next();
    assert.equal(next?.step, "build");
    assert.match(
      next?.brief?.[0] ?? "",
      /^build is asked again, because the owner has picked another look.*still wear the old look/,
    );
    assert.throws(() => p.submit("film"), /the current step is build/);
    approve(p, "build");
    assert.equal(p.next()?.step, "film");
  }));
