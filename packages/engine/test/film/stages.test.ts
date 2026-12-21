/** The stage graphs: a new film's by driver, in film mode, and the unchanged lab import graph. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DEFAULT_STAGES, ProcessDefinition } from "@framevise/spec";
import { importedDefinition, stageGraph } from "../../src/film/stages.ts";

const gates = (definition: ProcessDefinition) =>
  definition.stages.flatMap((s) => (s.gate ? [s.gate] : []));
const expects = (definition: ProcessDefinition) =>
  Object.fromEntries(definition.stages.map((s) => [s.id, s.expects]));

describe("stageGraph", () => {
  test("is a valid film-mode graph of the default stages for both drivers", () => {
    for (const driver of ["authored", "voice"] as const) {
      const graph = ProcessDefinition.parse(stageGraph(driver));
      assert.equal(graph.mode, "film");
      assert.deepEqual(
        graph.stages.map((s) => s.id),
        [...DEFAULT_STAGES],
      );
    }
  });

  test("an authored film opens exactly the gates of D81", () => {
    assert.deepEqual(gates(stageGraph("authored")), [
      "research",
      "concept",
      "look",
      "styleframes",
      "beat",
      "film",
    ]);
  });

  test("a voice film keeps every default gate, voice on the script stage", () => {
    const graph = stageGraph("voice");
    assert.deepEqual(gates(graph), [
      "research",
      "concept",
      "look",
      "styleframes",
      "voice",
      "beat",
      "film",
      "package",
      "publish",
    ]);
    assert.equal(graph.stages.find((s) => s.id === "script")?.gate, "voice");
  });

  test("expects the film folder's paths", () => {
    const authored = expects(stageGraph("authored"));
    assert.deepEqual(authored.concept, ["concepts.md", "concept.json"]);
    assert.ok(!authored.research?.includes("checks/"));
    assert.deepEqual(authored.look, ["stylesheet.md", "film.json"]);
    assert.deepEqual(authored.styleframes, ["styleframes/"]);
    assert.deepEqual(authored.script, ["script.md"]);
    assert.deepEqual(expects(stageGraph("voice")).script, ["script.md", "timeline/words.json"]);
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
