/** The stage graphs: a new film's one graph, in film mode, and the unchanged lab import graph. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { DEFAULT_STAGES, ProcessDefinition } from "@framevise/spec";
import { briefFor } from "../../src/film/briefs/index.ts";
import { currentDefinition, importedDefinition, NONE, stageGraph } from "../../src/film/stages.ts";
import { ASSEMBLE_KIND } from "../../src/jobs/assemble.ts";
import { HYPERFRAMES_KIND } from "../../src/jobs/hyperframes.ts";
import { VOICE_KIND } from "../../src/jobs/local-voice.ts";
import { MIX_KIND } from "../../src/jobs/mix.ts";
import { EARLIER_ORDERS, earlierGraph } from "../process/earlier.ts";

const gates = (definition: ProcessDefinition) =>
  definition.stages.flatMap((s) => (s.gate ? [s.gate] : []));
const expects = (definition: ProcessDefinition) =>
  Object.fromEntries(definition.stages.map((s) => [s.id, s.expects]));

const REPO = join(import.meta.dirname, "../../../..");
const skillShips = (name: string) => existsSync(join(REPO, "skills", name, "SKILL.md"));

describe("stageGraph", () => {
  test("is what the command page says of the steps that render, speak, mix and assemble", () => {
    const page = readFileSync(join(REPO, "skills/fv-directing/references/commands.md"), "utf8");
    const said = [...page.replace(/\s+/g, " ").matchAll(/It is allowed on the ([^.]*) steps/g)];
    const steps = [HYPERFRAMES_KIND, VOICE_KIND, MIX_KIND, ASSEMBLE_KIND].map((kind) =>
      stageGraph()
        .stages.filter((s) => s.allowedJobs.includes(kind))
        .map((s) => s.id),
    );
    assert.deepEqual(
      said.map(([, list = ""]) => list.split(/, | and /)),
      steps,
    );
  });

  /** The steps of a new film up to and with the one whose approval finishes it. */
  const made = () => {
    const { stages } = stageGraph();
    return stages.slice(0, stages.findIndex((s) => s.gate === "film") + 1);
  };

  test("names a skill that ships, and such an agent or none, up to the film's approval", () => {
    assert.equal(made().at(-1)?.id, "film");
    for (const { id, agent, skill } of made()) {
      assert.ok(skillShips(skill), `${id}: no skills/${skill}`);
      if (agent === NONE) continue;
      assert.ok(existsSync(join(REPO, "agents", `${agent}.md`)), `${id}: no agents/${agent}.md`);
    }
  });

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

  test("the beat builder preloads the one skill of all its steps", () => {
    const agent = readFileSync(join(REPO, "agents", "fv-beat-builder.md"), "utf8");
    const steps = stageGraph().stages.filter((s) => s.agent === "fv-beat-builder");
    assert.equal(steps.length, 2);
    for (const { id, skill } of steps)
      assert.equal(/^skills: (.*)$/m.exec(agent)?.[1], `[${skill}]`, id);
  });

  test("one author has the story and the whole grey film", () => {
    const by = stageGraph().stages.filter((s) => s.agent === "fv-storyteller");
    assert.deepEqual(
      by.map((s) => s.id),
      ["concept", "script"],
    );
  });

  test("the art director preloads the one skill of all its steps", () => {
    const agent = readFileSync(join(REPO, "agents", "fv-art-director.md"), "utf8");
    const steps = stageGraph().stages.filter((s) => s.agent === "fv-art-director");
    assert.equal(steps.length, 2);
    for (const { id, skill } of steps)
      assert.equal(/^skills: (.*)$/m.exec(agent)?.[1], `[${skill}]`, id);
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

  test("leaves the lab import graph as it was", () => {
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
    test(`${name}: keeps its order and its seven gates, with skills that ship`, () => {
      const graph = earlierGraph(order);
      assert.deepEqual(
        graph.stages.map((s) => s.id),
        order,
      );
      assert.deepEqual(gates(graph).sort(), SEVEN);
      for (const { id, skill } of graph.stages) {
        assert.ok(skill === NONE || skillShips(skill), `${id}: no skills/${skill}`);
      }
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
