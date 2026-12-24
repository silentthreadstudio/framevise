/**
 * The engine's film loader reads the registry the way the import's reader does: a registry that
 * is a symlink to nothing is refused by name, not read as an empty registry.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe } from "node:test";
import { DEFAULT_STAGES, type ProcessDefinition } from "@framevise/spec";
import { openFilms } from "../../src/api/films.ts";
import { enginePaths, writeRegistry } from "../../src/client/index.ts";
import { currentDefinition, importedDefinition, stageGraph } from "../../src/film/stages.ts";
import { type Journal, openJournal } from "../../src/journal/index.ts";
import { openProcess, type Process, RefusalError } from "../../src/process/index.ts";
import { gone } from "../helpers/child-exit.ts";
import { test, waitMs } from "../helpers/spawning.ts";
import { reach } from "./helpers.ts";
import { makePipe, neverWaits } from "./room/pipe.ts";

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

/** The paths, names and jobs `framevise new` stored before the grey film had its place. */
const BEFORE: Record<string, Partial<ProcessDefinition["stages"][number]>> = {
  research: { expects: ["research/checks/"] },
  styleframes: { allowedJobs: [] },
  script: { expects: ["script.md"], allowedJobs: [] },
  film: { expects: [] },
};

/** The graph `framevise new` stored before today's: the old order, names, paths and jobs. */
function storedBefore(): ProcessDefinition {
  const today = new Map(stageGraph().stages.map((s) => [s.id, s]));
  return {
    mode: "film",
    stages: DEFAULT_STAGES.map((id) => {
      const { gate, ...s } = today.get(id) as ProcessDefinition["stages"][number];
      return {
        ...s,
        ...(gate && id !== "script" ? { gate } : {}),
        agent: s.agent.replace(/^fv-/, ""),
        skill: s.skill.replace(/^fv-/, ""),
        ...BEFORE[id],
      };
    }),
  };
}

const ORDERS = { old: [...DEFAULT_STAGES] as string[], new: stageGraph().stages.map((s) => s.id) };

/** The graph with another gate on the script stage. */
function gatedScript(gate: string): ProcessDefinition {
  const graph = storedBefore();
  return { ...graph, stages: graph.stages.map((s) => (s.id === "script" ? { ...s, gate } : s)) };
}

/** The graph an old voice film stored: the three gates today's lacks, and the take's words. */
function storedVoice(): ProcessDefinition {
  const graph = storedBefore();
  const gates: Record<string, string> = { script: "voice", package: "package", publish: "publish" };
  return {
    ...graph,
    stages: graph.stages.map((s) => ({
      ...s,
      ...(gates[s.id] ? { gate: gates[s.id] } : {}),
      expects: s.id === "script" ? ["script.md", "timeline/words.json"] : s.expects,
    })),
  };
}

const STEPS: string[] = [...DEFAULT_STAGES];

/** Submits `step` and, when it has a gate, approves it. */
function pass(process: Process, step: string): void {
  const answer = process.submit(step);
  assert.ok(answer.ok, JSON.stringify(answer));
  if (!answer.gate) return;
  process.decide(process.openGate(step).gate_id, "approve");
}

/** Passes every step left; their ids. */
function walk(process: Process): string[] {
  const seen: string[] = [];
  for (let next = process.next(); next; next = process.next()) {
    assert.ok(seen.length < STEPS.length, `stuck at ${next.step}`);
    pass(process, next.step);
    seen.push(next.step);
  }
  return seen;
}

/** A process as the engine that stored `definition` ran it, output checks off. */
const processOf = (log: Journal, dir: string, definition: ProcessDefinition) =>
  openProcess({ journal: log, film: "promo", dir, definition });

describe("the graph a registered film is loaded with", () => {
  const registered = (definition: ProcessDefinition) => {
    const home = join(tmp, "home");
    const dir = join(tmp, "promo");
    mkdirSync(dir);
    writeFileSync(join(dir, "film.json"), JSON.stringify({ id: "promo" }));
    writeRegistry([{ dir, definition }], home);
    /** The film as an engine started now loads it. */
    const load = () => films(join(home, "films.json")).byDir(dir);
    return { dir, load, old: processOf(journal, dir, definition) };
  };
  const pending = () => journal.gates("promo").filter((g) => g.status === "pending");

  /** Today's fields in the order an old film was stored with. */
  const inOldOrder = () => {
    const today = new Map(stageGraph().stages.map((s) => [s.id, s]));
    return { mode: "film", stages: DEFAULT_STAGES.map((id) => today.get(id)) };
  };

  test("keeps the order of a film made before, and takes today's fields", () => {
    const film = registered(storedBefore()).load();
    assert.deepEqual(film.definition, inOldOrder());
    assert.deepEqual(film.process.next()?.expects, stageGraph().stages[0]?.expects);
    assert.equal(film.process.next()?.skill, "fv-research");
  });

  for (const gate of ["voice", "animatic"]) {
    test(`is the one graph for a film registered with a ${gate} gate on its script step`, () => {
      assert.deepEqual(registered(gatedScript(gate)).load().definition, inOldOrder());
    });
  }

  for (const [name, definition] of [
    ["authored", storedBefore],
    ["voice", storedVoice],
  ] as const) {
    for (let stop = 0; stop <= STEPS.length; stop++) {
      const at = STEPS[stop] ?? "the end";
      test(`walks an old ${name} film stopped before ${at} to its end`, () => {
        const { dir, load, old } = registered(definition());
        for (const step of STEPS.slice(0, stop)) pass(old, step);
        const { definition: loaded } = load();
        assert.deepEqual(walk(processOf(journal, dir, loaded)), STEPS.slice(stop));
        assert.deepEqual(pending(), []);
      });
    }
  }

  test("is the one graph when the script was submitted and the voice gate never opened", () => {
    const { load, old } = registered(storedVoice());
    for (const step of STEPS.slice(0, STEPS.indexOf("script"))) pass(old, step);
    old.submit("script");
    assert.deepEqual(load().definition, inOldOrder());
  });

  for (const [gate, step] of [
    ["voice", "script"],
    ["package", "package"],
    ["publish", "publish"],
  ] as const) {
    for (const state of ["waiting", "sent back", "reopened", "approved"] as const) {
      test(`is the stored one for a film whose ${gate} gate is ${state}`, () => {
        const { load, old } = registered(storedVoice());
        for (const id of STEPS.slice(0, STEPS.indexOf(step))) pass(old, id);
        old.submit(step);
        old.openGate(step);
        if (state === "approved") old.decide(`promo.${gate}`, "approve");
        if (state === "sent back" || state === "reopened") {
          old.decide(`promo.${gate}`, "changes", "again");
        }
        if (state === "reopened") {
          old.submit(step);
          old.openGate(step);
        }
        assert.deepEqual(load().definition, storedVoice());
      });
    }
  }

  for (const [name, definition] of [
    ["old", storedBefore],
    ["new", stageGraph],
  ] as const) {
    test(`keeps the ${name} order over an engine restarted at every step`, () => {
      const { dir, load } = registered(definition());
      for (const [i, step] of ORDERS[name].entries()) {
        const { definition: loaded } = load();
        assert.deepEqual(
          loaded.stages.map((s) => s.id),
          ORDERS[name],
          `before ${step}`,
        );
        const process = processOf(journal, dir, loaded);
        assert.equal(process.next()?.step, step, `${i}`);
        pass(process, step);
      }
      assert.equal(processOf(journal, dir, load().definition).next(), null);
      assert.deepEqual(pending(), []);
    });
  }

  test("leaves a script that was submitted with no gate passed, with its own paths", () => {
    const { load, old } = registered(storedBefore());
    for (const id of STEPS.slice(0, STEPS.indexOf("beat"))) pass(old, id);
    const script = load().definition.stages.find((s) => s.id === "script");
    assert.equal(script?.gate, undefined);
    assert.deepEqual(script?.expects, ["script.md"]);
    assert.equal(load().process.next()?.step, "beat");
  });

  test("is the stored one for an imported film, in lab mode or promoted", () => {
    for (const mode of ["lab", "film"] as const) {
      const stored = { ...importedDefinition(), mode };
      assert.equal(currentDefinition(stored, []), stored);
    }
    assert.deepEqual(registered(importedDefinition()).load().definition, importedDefinition());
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

describe("submit at the styleframes step", () => {
  /** A film registered with `definition`, every stage before styleframes passed. */
  function atStyleframes(definition: ProcessDefinition, folder: string) {
    const home = join(tmp, "home");
    const dir = join(tmp, "promo");
    mkdirSync(join(dir, folder), { recursive: true });
    writeFileSync(join(dir, "film.json"), JSON.stringify({ id: "promo" }));
    writeFileSync(join(dir, folder, "still.png"), "x");
    writeRegistry([{ dir, definition }], home);
    const old = processOf(journal, dir, definition);
    const order = definition.stages.map((s) => s.id);
    for (const id of order.slice(0, order.indexOf("styleframes"))) pass(old, id);
    return films(join(home, "films.json")).byDir(dir);
  }

  test("refuses a new film's stills that no render made", async () => {
    const { process } = atStyleframes(stageGraph(), "styleframes");
    const answer = await process.submit("styleframes");
    assert.equal(answer.ok, false, JSON.stringify(answer));
  });

  test("takes an imported film's own stills, its graph as stored", async () => {
    const stored: ProcessDefinition = { ...importedDefinition(), mode: "film" };
    const film = atStyleframes(stored, "research/styleframes");
    assert.deepEqual(film.definition, stored);
    assert.equal((await film.process.submit("styleframes")).ok, true);
  });
});

const MAIN = join(import.meta.dirname, "..", "..", "..", "cli", "src", "main.ts");

/** Runs the real `framevise` in the film folder, on the engine of `home`, which it starts. */
function cli(dir: string, home: string, args: string[], input = "") {
  const env: NodeJS.ProcessEnv = { ...globalThis.process.env, FRAMEVISE_HOME: home };
  delete env.FRAMEVISE_ENGINE;
  return new Promise<{ code: number; out: string }>((done) => {
    const run = [MAIN, ...args];
    const child = execFile(globalThis.process.execPath, run, { cwd: dir, env }, (error, out) =>
      done({ code: error ? Number(error.code ?? 1) : 0, out }),
    );
    child.stdin?.end(input);
  });
}

/** Stops the engine of `home` and waits for its process to be gone. */
async function stopEngine(home: string): Promise<void> {
  const { lock } = enginePaths(home);
  if (!existsSync(lock)) return;
  const { pid } = JSON.parse(readFileSync(lock, "utf8")) as { pid: number };
  globalThis.process.kill(pid, "SIGTERM");
  assert.ok(await gone(pid, waitMs()), `the engine ${pid} did not stop`);
  assert.ok(!existsSync(lock), `the engine ${pid} left its lock`);
}

describe("an old film's waiting gate, through the CLI on a restarted engine", () => {
  for (const [title, gate, step, retake] of [
    ["first voice take", "voice", "script", false],
    ["voice retake", "voice", "script", true],
    ["package", "package", "package", false],
    ["publish", "publish", "publish", false],
  ] as const) {
    test(`${title}: the owner answers, and only then does the film move on`, async () => {
      const home = join(tmp, "home");
      const dir = join(tmp, "promo");
      mkdirSync(dir);
      writeFileSync(join(dir, "film.json"), JSON.stringify({ id: "promo" }));
      writeRegistry([{ dir, definition: storedVoice() }], home);
      const log = openJournal(enginePaths(home).journal);
      const old = processOf(log, dir, storedVoice());
      for (const id of STEPS.slice(0, STEPS.indexOf(step))) pass(old, id);
      old.submit(step);
      old.openGate(step);
      if (retake) {
        old.decide(`promo.${gate}`, "changes", "warmer");
        old.submit(step);
        old.openGate(step);
      }
      log.close();
      const run = (...args: string[]) => cli(dir, home, args);
      const wait = () => run("gate", "wait", `promo.${gate}`, "--max", "1", "--json");
      try {
        // Started here: the command gives an engine it starts 10 s to answer.
        await reach({ home });
        const waiting = await run("next", "--json");
        assert.equal(waiting.code, 3, waiting.out);
        assert.deepEqual(JSON.parse(waiting.out).expected, { gate, status: "pending" });
        assert.equal(JSON.parse((await wait()).out).status, "pending");
        assert.equal((await cli(dir, home, ["hook", "stop"], "{}")).code, 2);
        await stopEngine(home);
        await reach({ home });
        const decided = await run("gate", "decide", `promo.${gate}`, "approve", "--json");
        assert.equal(decided.code, 0, decided.out);
        assert.equal(JSON.parse((await wait()).out).status, "decided");
        const after = await run("next", "--json");
        assert.equal(after.code, 0, after.out);
        assert.notEqual(JSON.parse(after.out)?.step, step, after.out);
      } finally {
        await stopEngine(home);
      }
    });
  }
});

describe("a registered film whose film.json is a named pipe", () => {
  test("is refused by name without waiting, as the engine loads it", async () => {
    const dir = join(tmp, "piped");
    mkdirSync(dir);
    makePipe(join(dir, "film.json"));
    writeRegistry([{ dir, definition: stageGraph() }], tmp);
    await neverWaits(join(dir, "film.json"), () =>
      assert.throws(
        () => films(join(tmp, "films.json")).byDir(dir),
        (e: unknown) =>
          e instanceof RefusalError && /film\.json is not a file but a named pipe/.test(e.message),
      ),
    );
  });
});

describe("the sentence a film that cannot be opened is refused with", () => {
  for (const [name, text, why] of [
    ["no film.json", undefined, "film.json is missing; put it back"],
    ["broken JSON", "{nope", "film.json is not JSON; fix its syntax"],
    ["no id", "{}", 'film.json has no id the engine takes; give it one, such as "my-film"'],
    [
      "a film.json over the limit",
      " ".repeat(1024 * 1024 + 1),
      "film.json is larger than 1 MiB, the most the engine reads; make it smaller",
    ],
  ] as const) {
    test(`names the file and no path for ${name}`, () => {
      const dir = join(tmp, "bad");
      mkdirSync(dir);
      if (text !== undefined) writeFileSync(join(dir, "film.json"), text);
      writeRegistry([{ dir, definition: stageGraph() }], tmp);
      assert.throws(
        () => films(join(tmp, "films.json")).byDir(dir),
        (e: unknown) => e instanceof RefusalError && e.message === why,
      );
    });
  }
});

describe("a film.json that cannot be reached", () => {
  const forbidden = "film.json may not be read; allow the engine to read the folder and the file";
  const nowhere = "film.json is a link that leads nowhere; replace it with the file";
  for (const [name, spoil, why] of [
    ["a link to nothing", (dir: string) => symlinkSync("gone", join(dir, "film.json")), nowhere],
    [
      "a link to itself",
      (dir: string) => symlinkSync("film.json", join(dir, "film.json")),
      nowhere,
    ],
    ["a folder nobody may look in", (dir: string) => chmodSync(dir, 0o000), forbidden],
    [
      "a file nobody may read",
      (dir: string) => writeFileSync(join(dir, "film.json"), "{}", { mode: 0o000 }),
      "film.json cannot be read (EACCES); allow the engine to read it",
    ],
    [
      "an id too long for its gates",
      (dir: string) =>
        writeFileSync(join(dir, "film.json"), JSON.stringify({ id: "a".repeat(1_000_000) })),
      "film.json's id is too long; give it one of 116 characters at most",
    ],
  ] as const) {
    test(`says what is true of ${name}`, () => {
      const dir = join(tmp, "bad");
      mkdirSync(dir);
      spoil(dir);
      writeRegistry([{ dir, definition: stageGraph() }], tmp);
      try {
        assert.throws(
          () => films(join(tmp, "films.json")).byDir(dir),
          (e: unknown) => e instanceof RefusalError && e.message === why,
        );
      } finally {
        chmodSync(dir, 0o700);
      }
    });
  }

  test("is logged once however often a gate's film is looked for", () => {
    const dir = join(tmp, "bad\u001b\u202E");
    mkdirSync(dir);
    writeFileSync(join(dir, "film.json"), "{");
    writeRegistry([{ dir, definition: stageGraph() }], tmp);
    const logged: string[] = [];
    const registry = join(tmp, "films.json");
    const log = (m: string) => logged.push(m);
    const served = openFilms({ journal, registry, onProjectionError: quiet, log });
    for (let i = 0; i < 3; i++) assert.throws(() => served.byGate("none.research"));
    assert.equal(logged.length, 1);
    assert.match(logged[0] ?? "", /bad\?\? did not load/);
  });
});

describe("a film.json that failed", () => {
  const registered = () => {
    const dir = join(tmp, "bad");
    mkdirSync(dir);
    writeFileSync(join(dir, "film.json"), "{");
    writeRegistry([{ dir, definition: stageGraph() }], tmp);
    return { dir, at: join(dir, "film.json"), served: films(join(tmp, "films.json")) };
  };

  test("is not read again while the file is the same", () => {
    const { dir, served } = registered();
    const refusal = (): unknown => {
      try {
        served.byDir(dir);
      } catch (e) {
        return e;
      }
    };
    const first = refusal();
    assert.ok(first instanceof RefusalError);
    // The very refusal of the first read: a new read would make a new one.
    assert.equal(refusal(), first);
  });

  for (const [name, spoil, repair] of [
    ["rewritten", () => {}, (at: string) => writeFileSync(at, '{"id":"mended"}')],
    [
      "rewritten at the same size and modification time",
      (at: string) => {
        writeFileSync(at, '{"id":"mendex"]');
        utimesSync(at, 1, 1);
      },
      (at: string) => {
        writeFileSync(at, '{"id":"mended"}');
        utimesSync(at, 1, 1);
      },
    ],
    [
      "allowed to be read again",
      (at: string) => {
        writeFileSync(at, '{"id":"mended"}');
        chmodSync(at, 0o000);
      },
      (at: string) => chmodSync(at, 0o600),
    ],
    [
      "no longer hard-linked",
      (at: string) => {
        writeFileSync(at, '{"id":"mended"}');
        linkSync(at, `${at}.other`);
      },
      (at: string) => unlinkSync(`${at}.other`),
    ],
    [
      "a link whose folder is brought into the film",
      (at: string) => {
        const out = join(tmp, "out");
        mkdirSync(out);
        writeFileSync(join(out, "film.json"), '{"id":"mended"}');
        rmSync(at);
        symlinkSync(out, join(at, "..", "sub"));
        symlinkSync("sub/film.json", at);
      },
      (at: string) => {
        rmSync(join(at, "..", "sub"));
        renameSync(join(tmp, "out"), join(at, "..", "sub"));
      },
    ],
  ] as const) {
    test(`opens at the next look once it is ${name}`, () => {
      const { dir, at, served } = registered();
      spoil(at);
      assert.throws(() => served.byDir(dir), RefusalError);
      repair(at);
      assert.equal(served.byDir(dir).slug, "mended");
    });
  }
});

describe("a submit of a step that draws scenes", () => {
  test("misses a scene whose times.js is not the film's", async () => {
    const home = join(tmp, "home");
    const dir = join(tmp, "promo");
    const box = { x: 0, y: 0, w: 64, h: 96 };
    const floors = { textPx: 24, labelCapPx: 24 };
    const file = (path: string, text: string) => writeFileSync(join(dir, path), text);
    mkdirSync(join(dir, "beats/b1"), { recursive: true });
    file(
      "film.json",
      JSON.stringify({
        $schema: "film.v0.json",
        specVersion: 0,
        id: "promo",
        title: "promo",
        fps: 25,
        runners: { hyperframes: "0.10.52" },
        formats: {
          "9x16": { w: 64, h: 96, safe: { title: box, action: box, captions: box }, floors },
        },
        world: { seed: 0, tokens: {}, text: {} },
        beats: [{ id: "b1", dur: 1, dir: "beats/b1" }],
        sound: {
          mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false },
        },
      }),
    );
    const roots = { "9x16": "beats/b1/9x16.html" };
    const beat = { id: "b1", triggers: {}, cues: { in: { t: 0.2 } }, sfx: [], roots };
    file("beats/b1/beat.json", JSON.stringify(beat));
    file("beats/b1/9x16.html", "<html></html>");
    writeRegistry([{ dir, definition: stageGraph() }], home);
    for (const stage of stageGraph().stages) {
      if (stage.id === "build") break;
      journal.appendStage("promo", stage);
      if (!stage.gate) continue;
      const decision = { verdict: "approve" as const, at: "2026-12-21T10:00:00Z" };
      const gate = { gate_id: `promo.${stage.gate}`, stage: stage.id };
      journal.appendGate("promo", { ...gate, status: "decided", decision });
    }
    const film = films(join(home, "films.json")).byDir(dir);
    const answer = await film.process.submit("build");
    assert.ok(!answer.ok);
    assert.deepEqual(
      // The scenes' renders are asked for too, in a miss of no one file.
      answer.misses.flatMap((m) => m.path ?? []),
      ["beats/b1/times.js"],
    );
    assert.match(answer.misses[0]?.message ?? "", /run framevise cues build/);
    file("beats/b1/times.js", "window.TIMES = {};\n");
    const stale = await film.process.submit("build");
    assert.ok(!stale.ok);
    assert.match(stale.misses[0]?.message ?? "", /does not hold the film's times/);
    // A link in its place is that scene's miss, and the stale scene beside it is still named.
    mkdirSync(join(dir, "beats/b2"));
    const second = { ...beat, id: "b2", roots: { "9x16": "beats/b2/9x16.html" } };
    file("beats/b2/beat.json", JSON.stringify(second));
    file("beats/b2/9x16.html", "<html></html>");
    file("beats/b2/times.js", "window.TIMES = {};\n");
    const listed = JSON.parse(readFileSync(join(dir, "film.json"), "utf8"));
    listed.beats.push({ id: "b2", dur: 1, dir: "beats/b2" });
    file("film.json", JSON.stringify(listed));
    file("old.js", "window.TIMES = {};\n");
    unlinkSync(join(dir, "beats/b1/times.js"));
    symlinkSync("../../old.js", join(dir, "beats/b1/times.js"));
    const linked = await film.process.submit("build");
    assert.ok(!linked.ok);
    assert.deepEqual(
      linked.misses.flatMap((m) => m.path ?? []),
      ["beats/b1/times.js", "beats/b2/times.js"],
    );
    assert.match(linked.misses[0]?.message ?? "", /is a link/);
    // With a scene's times stale, building them redraws scenes: every one is named to be rendered.
    assert.match(
      linked.misses.at(-1)?.message ?? "",
      /cues build, then framevise render all, then/,
    );
  });
});
