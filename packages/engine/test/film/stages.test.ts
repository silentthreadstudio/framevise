/** The stage graphs: a new film's one graph, in film mode, and the unchanged graph of an imported film. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DEFAULT_STAGES, ProcessDefinition } from "@framevise/spec";
import { briefFor } from "../../src/film/briefs/index.ts";
import { currentDefinition, NONE, stageGraph } from "../../src/film/stages.ts";
import { EARLIER_ORDERS, earlierGraph, importedDefinition } from "../process/earlier.ts";

const gates = (definition: ProcessDefinition) =>
  definition.stages.flatMap((s) => (s.gate ? [s.gate] : []));
const expects = (definition: ProcessDefinition) =>
  Object.fromEntries(definition.stages.map((s) => [s.id, s.expects]));

describe("stageGraph", () => {
  /** The steps of a new film up to and with the one whose approval finishes it. */
  const made = () => {
    const { stages } = stageGraph();
    return stages.slice(0, stages.findIndex((s) => s.gate === "film") + 1);
  };

  test("asks nothing after the film's approval, and says the film is finished", () => {
    const after = stageGraph().stages.slice(made().length);
    assert.deepEqual(
      after.map((s) => s.id),
      ["package", "publish"],
    );
    for (const { id, agent, skill, expects, allowedJobs, gate } of after) {
      assert.deepEqual([agent, skill, expects, allowedJobs, gate], [NONE, NONE, [], [], undefined]);
      assert.match(briefFor(id).join("\n"), /film is finished.*\n.*submit nothing/);
    }
  });

  test("leaves the finishing steps to the main session", () => {
    const own = made().filter((s) => s.skill === "fv-finish");
    assert.deepEqual(
      own.map((s) => [s.id, s.agent]),
      [
        ["assemble", NONE],
        ["critique", NONE],
        ["film", NONE],
      ],
    );
  });

  test("one author has the story and the whole grey film", () => {
    const by = stageGraph().stages.filter((s) => s.agent === "fv-storyteller");
    assert.deepEqual(
      by.map((s) => s.id),
      ["concept", "script"],
    );
  });

  test("has the look picked from stills, then written down, over the approved animatic", () => {
    const graph = ProcessDefinition.parse(stageGraph());
    assert.equal(graph.mode, "film");
    const order =
      "research concept script styleframes look beat build assemble critique film package publish";
    assert.deepEqual(
      graph.stages.map((s) => s.id),
      order.split(" "),
    );
    assert.deepEqual([...graph.stages.map((s) => s.id)].sort(), [...DEFAULT_STAGES].sort());
  });

  test("leaves the list an imported film runs on as it was", () => {
    assert.deepEqual(
      [...DEFAULT_STAGES],
      "research concept look styleframes script beat build assemble critique film package publish".split(
        " ",
      ),
    );
  });

  test("ends the script step with the grey film and the jobs that make it", () => {
    const script = stageGraph().stages.find((s) => s.id === "script");
    assert.equal(script?.gate, "animatic");
    assert.deepEqual(script?.expects, ["script.md", "film.json", "beats/", "film/animatic/"]);
    assert.deepEqual(script?.allowedJobs, ["hyperframes", "mix", "assemble", "voice-kokoro"]);
  });

  test("gives every gate of a new film something to show", () => {
    for (const { gate, expects } of stageGraph().stages) {
      if (gate) assert.ok(expects.length > 0, gate);
    }
    const film = stageGraph().stages.find((s) => s.id === "film");
    assert.deepEqual(film?.expects, ["film/renders/"]);
  });

  test("opens exactly five gates", () => {
    assert.deepEqual(gates(stageGraph()), ["concept", "animatic", "styleframes", "beat", "film"]);
  });

  test("expects the film folder's paths, and no source's files", () => {
    const paths = expects(stageGraph());
    assert.deepEqual(paths.concept, ["concepts.md", "concept.json", "sketches/"]);
    assert.ok(!paths.research?.includes("checks/"));
    assert.deepEqual(paths.look, ["stylesheet.md", "film.json"]);
    assert.deepEqual(paths.styleframes, ["styleframes/", "looks/"]);
  });

  test("allows assemble at the script, beat, assemble and film steps", () => {
    const allowed = Object.fromEntries(stageGraph().stages.map((s) => [s.id, s.allowedJobs]));
    const assembling = Object.keys(allowed).filter((id) => allowed[id]?.includes("assemble"));
    assert.deepEqual(assembling, ["script", "beat", "assemble", "film"]);
    assert.deepEqual(allowed.assemble, ["hyperframes", "mix", "assemble", "voice-kokoro"]);
    assert.deepEqual(allowed.film, ["hyperframes", "mix", "assemble", "voice-kokoro"]);
  });

  test("leaves an imported film's graph as it was", () => {
    const lab = importedDefinition();
    assert.equal(lab.mode, "lab");
    assert.deepEqual(expects(lab).research, ["research/checks/"]);
    assert.deepEqual(expects(lab).concept, ["research/concepts.md"]);
    assert.deepEqual(expects(lab).script, ["research/script.md", "timeline/words.json"]);
    assert.equal(gates(lab).length, 9);
  });
});

describe("the graph of a film made in an earlier order", () => {
  const SEVEN = ["animatic", "beat", "concept", "film", "look", "research", "styleframes"];

  for (const [name, order] of Object.entries(EARLIER_ORDERS)) {
    test(`${name}: keeps its order and its seven gates`, () => {
      const graph = earlierGraph(order);
      assert.deepEqual(
        graph.stages.map((s) => s.id),
        order,
      );
      assert.deepEqual(gates(graph).sort(), SEVEN);
      const skills = Object.fromEntries(graph.stages.map((s) => [s.id, s.skill]));
      assert.equal(skills.look, "fv-styleframes");
      assert.equal(skills.build, "fv-beat");
      assert.deepEqual(expects(graph).styleframes, ["styleframes/"]);
    });
  }

  test("a new film's graph is loaded as it is stored", () => {
    assert.deepEqual(currentDefinition(stageGraph(), ["concept", "styleframes"]), stageGraph());
  });
});
