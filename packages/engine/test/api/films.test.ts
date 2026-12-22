/**
 * The engine's film loader reads the registry the way the import's reader does: a registry that
 * is a symlink to nothing is refused by name, not read as an empty registry.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { Gate, ProcessDefinition } from "@framevise/spec";
import { openFilms } from "../../src/api/films.ts";
import { writeRegistry } from "../../src/client/index.ts";
import { currentDefinition, importedDefinition, stageGraph } from "../../src/film/stages.ts";
import { type Journal, openJournal } from "../../src/journal/index.ts";
import { RefusalError } from "../../src/process/index.ts";

const quiet = () => {};

let tmp: string;
let journal: Journal;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "fv-films-"));
  journal = openJournal(join(tmp, "journal.db"));
});
afterEach(() => {
  journal.close();
  rmSync(tmp, { recursive: true, force: true });
});

const films = (registry: string) =>
  openFilms({ journal, registry, onProjectionError: quiet, log: quiet });

const dangling = (e: unknown) =>
  e instanceof RefusalError &&
  e.body.error === "validation" &&
  /the film registry .*films\.json is a symlink that leads nowhere/.test(e.message);

describe("openFilms on a registry that is a symlink to nothing", () => {
  test("refuses a film folder by the registry's fault, not as unregistered", () => {
    const registry = join(tmp, "films.json");
    symlinkSync(join(tmp, "moved", "films.json"), registry);
    const film = join(tmp, "film");
    mkdirSync(film);
    assert.throws(() => films(registry).byDir(film), dangling);
  });

  test("refuses a gate id by the registry's fault", () => {
    const registry = join(tmp, "films.json");
    symlinkSync(join(tmp, "moved", "films.json"), registry);
    assert.throws(() => films(registry).byGate("hashmap.picture"), dangling);
  });

  test("still reads a registry that is missing as one with no films", () => {
    const film = join(tmp, "film");
    mkdirSync(film);
    assert.throws(
      () => films(join(tmp, "films.json")).byDir(film),
      (e: unknown) => e instanceof RefusalError && /is not registered/.test(e.message),
    );
  });
});

/** The graph `framevise new` stored before today's: the old names, paths and jobs. */
function storedBefore(): ProcessDefinition {
  const graph = stageGraph();
  return {
    ...graph,
    stages: graph.stages.map((s) => ({
      ...s,
      agent: s.agent.replace(/^fv-/, ""),
      skill: s.skill.replace(/^fv-/, ""),
      expects: s.id === "research" ? ["research/checks/"] : s.expects,
      allowedJobs: s.id === "styleframes" ? [] : s.allowedJobs,
    })),
  };
}

/** The old voice film's graph, or one with another gate on the script stage. */
function gatedScript(gate: string): ProcessDefinition {
  const graph = storedBefore();
  return {
    ...graph,
    stages: graph.stages.map((s) =>
      s.id === "script" ? { ...s, gate, expects: ["script.md", "timeline/words.json"] } : s,
    ),
  };
}

describe("the graph a registered film is loaded with", () => {
  const load = (definition: ProcessDefinition, gate?: Gate) => {
    const home = join(tmp, "home");
    const dir = join(tmp, "promo");
    mkdirSync(dir);
    writeFileSync(join(dir, "film.json"), JSON.stringify({ id: "promo" }));
    writeRegistry([{ dir, definition }], home);
    if (gate) journal.appendGate("promo", gate);
    return films(join(home, "films.json")).byDir(dir);
  };

  test("is today's for a film new made before it", () => {
    const film = load(storedBefore());
    assert.deepEqual(film.definition, stageGraph());
    assert.deepEqual(film.process.next()?.expects, stageGraph().stages[0]?.expects);
    assert.equal(film.process.next()?.skill, "fv-research");
  });

  for (const gate of ["voice", "animatic"]) {
    test(`is the one graph for a film registered with a ${gate} gate on its script step`, () => {
      assert.deepEqual(load(gatedScript(gate)).definition, stageGraph());
    });
  }

  test("is the one graph while the voice gate is still pending", () => {
    const gate: Gate = { gate_id: "promo.voice", stage: "script", status: "pending" };
    assert.deepEqual(load(gatedScript("voice"), gate).definition, stageGraph());
  });

  test("is the stored one once the voice gate was decided", () => {
    const decision = { verdict: "approve" as const, at: "2026-12-21T10:00:00Z" };
    const gate: Gate = { gate_id: "promo.voice", stage: "script", status: "decided", decision };
    assert.deepEqual(load(gatedScript("voice"), gate).definition, gatedScript("voice"));
  });

  test("is the stored one for an imported film, in lab mode or promoted", () => {
    for (const mode of ["lab", "film"] as const) {
      const stored = { ...importedDefinition(), mode };
      assert.equal(currentDefinition(stored, false), stored);
    }
    assert.deepEqual(load(importedDefinition()).definition, importedDefinition());
  });

  test("names each shipped agent and skill by its file's name", () => {
    const repo = join(import.meta.dirname, "..", "..", "..", "..");
    const agents = readdirSync(join(repo, "agents")).map((f) => f.split(".")[0]);
    const skills = readdirSync(join(repo, "skills"));
    for (const stage of stageGraph().stages) {
      for (const [name, shipped] of [
        [stage.agent, agents],
        [stage.skill, skills],
      ] as const) {
        const plain = name.replace(/^fv-/, "");
        assert.equal(name, shipped.includes(`fv-${plain}`) ? `fv-${plain}` : plain, stage.id);
      }
    }
  });
});
