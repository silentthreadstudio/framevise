/** The stage graphs: a new film's one graph, in film mode, and the unchanged lab import graph. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DEFAULT_STAGES, ProcessDefinition } from "@framevise/spec";
import { importedDefinition, stageGraph } from "../../src/film/stages.ts";

const gates = (definition: ProcessDefinition) =>
  definition.stages.flatMap((s) => (s.gate ? [s.gate] : []));
const expects = (definition: ProcessDefinition) =>
  Object.fromEntries(definition.stages.map((s) => [s.id, s.expects]));

describe("stageGraph", () => {
  test("is a valid film-mode graph of the default stages", () => {
    const graph = ProcessDefinition.parse(stageGraph());
    assert.equal(graph.mode, "film");
    assert.deepEqual(
      graph.stages.map((s) => s.id),
      [...DEFAULT_STAGES],
    );
  });

  test("opens exactly the gates of D81", () => {
    assert.deepEqual(gates(stageGraph()), [
      "research",
      "concept",
      "look",
      "styleframes",
      "beat",
      "film",
    ]);
  });

  test("expects the film folder's paths, and no source's files", () => {
    const paths = expects(stageGraph());
    assert.deepEqual(paths.concept, ["concepts.md", "concept.json"]);
    assert.ok(!paths.research?.includes("checks/"));
    assert.deepEqual(paths.look, ["stylesheet.md", "film.json"]);
    assert.deepEqual(paths.styleframes, ["styleframes/"]);
    assert.deepEqual(paths.script, ["script.md"]);
  });

  test("leaves the lab import graph as it was", () => {
    const lab = importedDefinition();
    assert.equal(lab.mode, "lab");
    assert.deepEqual(expects(lab).research, ["research/checks/"]);
    assert.deepEqual(expects(lab).concept, ["research/concepts.md"]);
    assert.deepEqual(expects(lab).script, ["research/script.md", "timeline/words.json"]);
    assert.equal(gates(lab).length, 9);
  });
});
