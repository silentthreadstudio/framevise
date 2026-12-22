/** Submit's checks on a new film's own graph, as the engine wires them for a registered film. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import type { GateOption, Miss, ProcessMode, Stage } from "@framevise/spec";
import { openFilms } from "../../src/api/films.ts";
import { writeRegistry } from "../../src/client/index.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { openJournal } from "../../src/journal/index.ts";
import { appendAssets } from "../../src/manifest/index.ts";
import type { Process } from "../../src/process/index.ts";
import { checkOutputs } from "../../src/process/outputs.ts";

const option = {
  id: "cold-open",
  sentence: "One request, followed to the edge and back.",
  tension: "it feels instant, it travels far",
  carrier: "one packet",
  grammar: "each beat starts where the packet lands",
  music: "none: the ticks carry the pace",
  material: [{ what: "the trace", path: "research/measurements/README.md" }],
  technique: "a match cut: the route is the subject",
  medium: "2D: a route is a line",
  bar: "a plain, exact explainer",
  limits: "no host names",
  drivenBy: "the measured trace",
  critic: { by: "critic", failed: [] },
};
const FILM = {
  $schema: "film.v0.json",
  specVersion: 0,
  id: "demo",
  title: "demo",
  fps: 30,
  runners: { hyperframes: "0.10.52" },
  formats: {},
  world: { seed: 0, tokens: {}, text: {} },
  composition: { roots: {}, windows: [{ id: "film", from: 0, to: 1 }] },
  sound: { mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false } },
};

interface Rig {
  process: Process;
  put(path: string, text: string): void;
  remove(path: string): void;
  /** Submits `step`; the misses, or none when it was taken. */
  misses(step: string, options?: GateOption[]): Miss[];
  /** Submits `step`, which must pass, and approves its gate. */
  pass(step: string): void;
  /** Passes `step` without its checks: its outputs are renders these tests do not make. */
  journalled(step: string): void;
}

function withFilm(mode: ProcessMode, fn: (rig: Rig) => void): void {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fv-outputs-")));
  const dir = join(root, "demo");
  const home = join(root, "home");
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  put("film.json", JSON.stringify(FILM));
  put("idea.md", "Show where a request goes.");
  writeRegistry([{ dir, definition: { ...stageGraph(), mode } }], home);
  const journal = openJournal(join(home, "journal.sqlite"));
  try {
    const films = openFilms({
      journal,
      registry: join(home, "films.json"),
      onProjectionError: (error) => assert.fail(String(error)),
      log: (message) => assert.fail(message),
    });
    const { process } = films.byDir(dir);
    const misses = (step: string, options?: GateOption[]) => {
      const answer = process.submit(step, options);
      return answer.ok ? [] : answer.misses;
    };
    const approve = (step: string) => {
      const gate = process.openGate(step).gate_id;
      process.decide(gate, "approve");
    };
    fn({
      process,
      put,
      remove: (path) => rmSync(join(dir, path), { recursive: true }),
      misses,
      pass: (step) => {
        assert.deepEqual(misses(step), [], step);
        approve(step);
      },
      journalled: (step) => {
        const stage = stageGraph().stages.find((s) => s.id === step) as Stage;
        journal.appendStage("demo", stage);
        approve(step);
      },
    });
  } finally {
    journal.close();
    rmSync(root, { recursive: true, force: true });
  }
}

const research = ({ put }: Rig) => {
  for (const name of ["inspiration", "subject", "audience"]) put(`research/${name}.md`, "x");
  put("research/measurements/README.md", "none yet");
};

/** Takes the film to its concept step. */
const toConcept = (rig: Rig) => {
  research(rig);
  rig.pass("research");
  rig.put("concepts.md", "One option.");
};
const concept = (rig: Rig, ...options: object[]) =>
  rig.put("concept.json", JSON.stringify({ options }));

describe("submit on a new film", () => {
  test("answers the missing paths and records nothing", () =>
    withFilm("film", (rig) => {
      assert.deepEqual(
        rig.misses("research").map((m) => m.path),
        [
          "research/inspiration.md",
          "research/subject.md",
          "research/audience.md",
          "research/measurements/",
        ],
      );
      assert.equal(rig.process.next()?.step, "research");
    }));

  test("refuses research on an idea.md with no visible text", () =>
    withFilm("film", (rig) => {
      research(rig);
      rig.put("idea.md", " \n\u200b\n");
      assert.deepEqual(
        rig.misses("research").map((m) => m.path),
        ["idea.md"],
      );
      rig.remove("idea.md");
      assert.match(rig.misses("research")[0]?.message ?? "", /no file idea\.md/);
    }));

  test("names the option and field of a concept.json that falls short", () =>
    withFilm("film", (rig) => {
      toConcept(rig);
      const { bar: _, ...noBar } = option;
      concept(rig, { ...noBar, limits: " " });
      assert.deepEqual(
        rig.misses("concept").map((m) => m.message.replace(/: must.*$/, "")),
        [
          "concept.json option cold-open, field bar: is missing",
          "concept.json option cold-open, field limits",
        ],
      );
    }));

  test("names a blank-id option by position, an unknown key by name, a field once", () =>
    withFilm("film", (rig) => {
      toConcept(rig);
      const material = [{ what: "a still", url: "https://example.org", note: "x" }];
      rig.put(
        "concept.json",
        JSON.stringify({ options: [{ ...option, id: "", bar: "", mood: "x", material }], v: 1 }),
      );
      assert.deepEqual(
        rig.misses("concept").map((m) => m.message.replace(/: must.*|: Invalid.*/, "")),
        [
          "concept.json option #1, field id",
          "concept.json option #1, field material/0/note: is not a field",
          "concept.json option #1, field bar",
          "concept.json option #1, field mood: is not a field",
          "concept.json field v: is not a field",
        ],
      );
    }));

  test("refuses two options with one id", () =>
    withFilm("film", (rig) => {
      toConcept(rig);
      concept(rig, option, { ...option, sentence: "Another." });
      assert.deepEqual(
        rig.misses("concept").map((m) => m.message),
        ["concept.json option cold-open, field id: another option has this id"],
      );
    }));

  test("refuses each option with no critic, saying what to add", () =>
    withFilm("film", (rig) => {
      toConcept(rig);
      const { critic: _, ...unjudged } = option;
      concept(rig, unjudged, { ...unjudged, id: "warm-open" });
      const messages = rig.misses("concept").map((m) => m.message);
      assert.equal(messages.length, 2);
      for (const [i, id] of ["cold-open", "warm-open"].entries()) {
        const start = `concept.json option ${id}, field critic: is missing: add {"by": "critic"`;
        assert.ok(messages[i]?.startsWith(start), messages[i]);
        assert.match(messages[i] ?? "", /"failed".*"question", "why".*only this subject/);
      }
      const failed = [{ question: "bar", why: "nothing makes the light" }];
      concept(rig, { ...option, critic: { by: "author", failed } });
      assert.deepEqual(rig.misses("concept"), []);
    }));

  const flagged = { by: "critic", failed: [{ question: "tension", why: "both can be had" }] };
  const paper = { ...option, id: "cut-paper", sentence: "The harbour's paper.", critic: flagged };
  const offer = (...options: { id: string; sentence: string }[]) =>
    options.map(({ id, sentence }) => ({ id, line: sentence }));

  test("refuses an offered id that concept.json lacks, giving the right values", () =>
    withFilm("film", (rig) => {
      toConcept(rig);
      concept(rig, option, paper);
      const wrong = [{ id: "paper", line: paper.sentence }, ...offer(option)];
      assert.deepEqual(
        rig.misses("concept", wrong).map((m) => m.message),
        [
          "--option paper: concept.json has no option with this id; offer its own: " +
            `--option 'cold-open=${option.sentence}' ` +
            "--option 'cut-paper=The harbour'\\''s paper.'",
        ],
      );
      assert.deepEqual(rig.misses("concept", offer(option, paper)), []);
    }));

  test("refuses ids swapped between two options", () =>
    withFilm("film", (rig) => {
      toConcept(rig);
      concept(rig, option, paper);
      const swapped = [
        { id: option.id, line: paper.sentence },
        { id: paper.id, line: option.sentence },
      ];
      const messages = rig.misses("concept", swapped).map((m) => m.message);
      assert.equal(messages.length, 2);
      assert.match(messages[0] ?? "", /^--option cold-open: .*another sentence.*'cold-open=One /);
      assert.match(messages[1] ?? "", /^--option cut-paper: .*another sentence.*'cut-paper=The /);
    }));

  test("refuses a flagged option offered with other words", () =>
    withFilm("film", (rig) => {
      toConcept(rig);
      concept(rig, option, paper);
      const reworded = [...offer(option), { id: paper.id, line: "A calmer harbour." }];
      assert.deepEqual(
        rig.misses("concept", reworded).map((m) => m.message),
        [
          "--option cut-paper: concept.json has another sentence for this id; " +
            "offer --option 'cut-paper=The harbour'\\''s paper.'",
        ],
      );
    }));

  test("names every option's faults at once, each with the shape to write", () =>
    withFilm("film", (rig) => {
      toConcept(rig);
      const { critic: _, ...unjudged } = option;
      const long = { by: "critic", failed: [{ question: "real", why: "w".repeat(301) }] };
      concept(
        rig,
        unjudged,
        { ...option, id: "b", critic: "passed" },
        { ...option, id: "c", critic: long, material: [{ what: "x", path: "no.png" }] },
      );
      const messages = rig.misses("concept", [{ id: "ghost", line: "G" }]).map((m) => m.message);
      const starts = [
        "concept.json option b, field critic: ",
        "concept.json option c, field critic/failed/0/why: must be at most 300 characters",
        "concept.json option cold-open, field critic: is missing: add {",
        "concept.json option c, field material/0/path: no.png is missing",
        "--option ghost: ",
      ];
      assert.equal(messages.length, starts.length, messages.join("\n"));
      for (const [i, start] of starts.entries()) {
        assert.ok(messages[i]?.startsWith(start), messages[i]);
      }
      for (const message of messages.slice(0, 3)) {
        assert.match(message, /"by".*"failed".*"question", "why".*at most 300/);
      }
    }));

  test("takes an empty material list, not a missing one", () =>
    withFilm("film", (rig) => {
      toConcept(rig);
      const { material: _, ...without } = option;
      concept(rig, without);
      assert.deepEqual(
        rig.misses("concept").map((m) => m.message),
        ["concept.json option cold-open, field material: is missing"],
      );
      concept(rig, { ...option, material: [] });
      assert.deepEqual(rig.misses("concept"), []);
    }));

  test("refuses the film's own working files as material", () =>
    withFilm("film", (rig) => {
      toConcept(rig);
      rig.put("concept.json", "{}");
      for (const path of ["idea.md", "concepts.md", "concept.json", "film.json"]) {
        concept(rig, { ...option, material: [{ what: "a note", path }] });
        assert.match(
          rig.misses("concept")[0]?.message ?? "",
          /is the film's own working file/,
          path,
        );
      }
      concept(rig, { ...option, material: [{ what: "a note", path: "research/subject.md" }] });
      assert.deepEqual(
        rig.misses("concept").map((m) => m.message),
        [
          "concept.json option cold-open, field material/0/path: research/subject.md is the film's " +
            "own working file, not material it will show",
        ],
      );
    }));

  test("refuses a material path that is not a file of the film folder", () =>
    withFilm("film", (rig) => {
      toConcept(rig);
      for (const path of ["no/such.png", "research"]) {
        concept(rig, { ...option, material: [{ what: "a still", path }] });
        const [miss] = rig.misses("concept");
        assert.match(miss?.message ?? "", /option cold-open, field material\/0\/path/, path);
      }
      rig.put("concept.json", "{");
      assert.match(rig.misses("concept")[0]?.message ?? "", /is not JSON/);
    }));

  test("parses film.json at look, then fact-checks the script", () =>
    withFilm("film", (rig) => {
      toConcept(rig);
      concept(rig, option);
      rig.pass("concept");
      rig.put("stylesheet.md", "x");
      rig.put("film.json", JSON.stringify({ ...FILM, fps: 29 }));
      assert.match(rig.misses("look")[0]?.message ?? "", /^film\.json \/fps:/);
      rig.put("film.json", JSON.stringify(FILM));
      rig.pass("look");
      rig.journalled("styleframes");
      rig.put("script.md", "It is 41% faster.");
      assert.deepEqual(rig.misses("script"), [
        { path: "script.md", message: 'script.md:1: "41" has no source or valid measurement' },
      ]);
      const source = { url: "https://example.org", title: "A page", retrieved: "2026-12-20" };
      const fact = { claim: "41% faster", where: "script.md", source };
      rig.put("research/facts.json", JSON.stringify([fact]));
      assert.deepEqual(rig.misses("script"), []);
    }));

  test("next carries the current stage's brief and no other", () =>
    withFilm("film", (rig) => {
      toConcept(rig);
      const { brief } = rig.process.next() ?? {};
      assert.match(brief?.join("\n") ?? "", /concept\.json/);
      assert.doesNotMatch(brief?.join("\n") ?? "", /measurement\.json|stylesheet|facts\.json/);
    }));

  test("lab mode checks no output and sends no brief", () =>
    withFilm("lab", (rig) => {
      assert.equal(Object.hasOwn(rig.process.next() ?? {}, "brief"), false);
      assert.deepEqual(rig.misses("research"), []);
    }));
});

describe("the script step's source files", () => {
  const script = stageGraph().stages.find((s) => s.id === "script") as Stage;
  const voice = {
    id: "voice",
    kind: "voice",
    take: "take-1",
    words: "timeline/words.json",
    aligner: { model: "m", stepMs: 80 },
  };
  const recording = { id: "demo", kind: "recording", tape: "tapes/demo.json" };

  /** A film folder with a script and these sources; `fn` sees the paths the step misses. */
  function listing(sources: object[], fn: (dir: string, missed: () => unknown[]) => void) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "fv-sources-")));
    try {
      writeFileSync(join(dir, "film.json"), JSON.stringify({ ...FILM, sources }));
      writeFileSync(join(dir, "script.md"), "One line.\n");
      fn(dir, () => checkOutputs(dir, script).map((m) => m.path));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  test("asks for none when the film lists no source", () =>
    listing([], (_, missed) => assert.deepEqual(missed(), [])));

  test("asks for a recording's tape, and no words", () =>
    listing([recording], (_, missed) => assert.deepEqual(missed(), ["tapes/demo.json"])));

  test("asks for a voice's words and its take's manifest row and file", () =>
    listing([voice], (dir, missed) => {
      assert.deepEqual(missed(), ["timeline/words.json", "manifest.jsonl"]);
      mkdirSync(join(dir, "timeline"));
      writeFileSync(join(dir, "timeline/words.json"), "[]");
      const row = {
        id: "take-1",
        kind: "audio",
        files: [{ path: "timeline/take.mp3", sha256: "0".repeat(64) }],
        tool: "tts",
        capability: "voice",
        provider: "user",
        cost: { credits: 0 },
        licence: { id: "own", commercial: "yes" },
        made: { at: "2026-12-21T10:00:00Z" },
      };
      appendAssets(dir, [row]);
      assert.deepEqual(missed(), ["timeline/take.mp3"]);
      writeFileSync(join(dir, "timeline/take.mp3"), "x");
      assert.deepEqual(missed(), []);
    }));

  test("refuses a list the film may not hold", () =>
    listing([recording, recording], (_, missed) => assert.deepEqual(missed(), ["film.json"])));
});
