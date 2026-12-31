/**
 * What each approval was made from and showed (`APPROVAL_INPUTS`), row by row: nothing changed
 * names nothing, and an input changed or missing is named. Then what comes back to the owner after
 * each kind of change. A new film on disk, its videos and sources stand-in bytes.
 */
import assert from "node:assert/strict";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { DEFAULT_HYPERFRAMES_VERSION } from "@framevise/spec";
import { pictureOf } from "../../src/film/made.ts";
import { readFilm } from "../../src/film/read.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { type Journal, openJournal } from "../../src/journal/index.ts";
import { appendAssets } from "../../src/manifest/index.ts";
import { approvalInputs, PICTURE_METHOD, SOUND_METHOD } from "../../src/process/hashes.ts";
import { openProcess, type Process, RefusalError } from "../../src/process/index.ts";
import { APPROVAL_INPUTS, changedInputs, recordedInputs } from "../../src/process/inputs.ts";
import { EARLIER_ORDERS, earlierGraph, importedDefinition } from "./earlier.ts";

const STAGES = stageGraph().stages;
/** The steps of a film whose look was approved before its stills. */
const EARLIER = earlierGraph().stages;

type Json = Record<string, unknown>;

interface Fixture {
  dir: string;
  journal: Journal;
  inputs(stage: string, stages?: typeof STAGES): Promise<Record<string, string>>;
  write(path: string, text: string): void;
  remove(path: string): void;
  film(change: (film: Json) => void): void;
}

async function withFixture(fn: (f: Fixture) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "fv-inputs-"));
  const dir = join(root, "demo");
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const box = { x: 0, y: 0, w: 64, h: 96 };
  const format = {
    w: 64,
    h: 96,
    safe: { title: box, action: box, captions: box },
    floors: { textPx: 24, labelCapPx: 24 },
  };
  write(
    "film.json",
    JSON.stringify({
      $schema: "film.v0.json",
      specVersion: 0,
      id: "demo",
      title: "demo",
      fps: 25,
      runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
      formats: { "9x16": format },
      world: { seed: 0, tokens: { ink: "#101010" }, text: {} },
      sources: [{ id: "screen", kind: "recording", tape: "assets/tape.json" }],
      beats: [{ id: "b1", dur: 0.4, dir: "beats/b1" }],
      sound: {
        music: { asset: "song" },
        mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false },
      },
    }),
  );
  const beat = { id: "b1", triggers: {}, cues: {}, sfx: [], roots: { "9x16": "beats/b1/a.html" } };
  write("beats/b1/beat.json", JSON.stringify(beat));
  write("beats/b1/a.html", "<html></html>");
  for (const path of [
    "idea.md",
    "research/inspiration.md",
    "research/subject.md",
    "research/audience.md",
    "research/measurements/one.md",
    "concepts.md",
    "concept.json",
    "stylesheet.md",
    "styleframes/plan.json",
    "styleframes/hook/9x16.png",
    "looks/amber/look/look.css",
    "assets/tape.json",
    "sound/song.wav",
    "beats/b1/renders/b1-9x16.mp4",
    "film/renders/demo-9x16.mp4",
  ]) {
    write(path, path);
  }
  appendAssets(dir, [
    {
      id: "song",
      kind: "audio",
      files: [{ path: "sound/song.wav", sha256: "0".repeat(64) }],
      tool: "synth",
      capability: "music",
      provider: "user",
      cost: { credits: 0 },
      licence: { id: "own", commercial: "yes" },
      made: { at: "2026-12-21T10:00:00Z" },
    },
  ]);
  const journal = openJournal(join(root, "journal.db"));
  const digests = new Map<string, Promise<string>>();
  try {
    await fn({
      dir,
      journal,
      inputs: (stage, stages = STAGES) =>
        approvalInputs(journal, { slug: "demo", dir }, stages, stage, digests),
      write,
      remove: (path) => rmSync(join(dir, path), { recursive: true }),
      film: (change) => {
        const film = JSON.parse(readFileSync(join(dir, "film.json"), "utf8")) as Json;
        change(film);
        write("film.json", JSON.stringify(film));
      },
    });
  } finally {
    journal.close();
    rmSync(root, { recursive: true, force: true });
  }
}

/** For each approval: a file of each of its inputs, and the name a change to it goes by. */
type Files = Record<string, [path: string, named: string][]>;
const FILES: Files = {
  concept: [
    ["research/audience.md", "research/audience.md"],
    ["concepts.md", "concepts.md"],
    ["concept.json", "concept.json"],
  ],
  script: [
    ["concept.json", "concept.json"],
    ["assets/tape.json", "assets/tape.json"],
    ["sound/song.wav", "sound/song.wav"],
  ],
  styleframes: [
    ["concept.json", "concept.json"],
    ["styleframes/hook/9x16.png", "styleframes/hook/9x16.png"],
    ["looks/amber/look/look.css", "looks/amber/look/look.css"],
  ],
  beat: [
    ["stylesheet.md", "stylesheet.md"],
    ["styleframes/hook/9x16.png", "styleframes/hook/9x16.png"],
    ["beats/b1/renders/b1-9x16.mp4", "beats/b1/renders/b1-9x16.mp4"],
  ],
  film: [
    ["stylesheet.md", "stylesheet.md"],
    ["film/renders/demo-9x16.mp4", "film/renders/demo-9x16.mp4"],
  ],
};

/** The approvals an earlier film has of its own, or that rest on something else in it. */
const EARLIER_FILES: Files = {
  research: [
    ["idea.md", "idea.md"],
    ["research/subject.md", "research/subject.md"],
    ["research/measurements/one.md", "research/measurements/one.md"],
  ],
  look: [
    ["concept.json", "concept.json"],
    ["stylesheet.md", "stylesheet.md"],
  ],
  styleframes: [
    ["stylesheet.md", "stylesheet.md"],
    ["styleframes/hook/9x16.png", "styleframes/hook/9x16.png"],
  ],
};

describe("the inputs of each approval", () => {
  test("the table has a row for every approval, and each row is tried", () => {
    const gated = (stages: typeof STAGES) => stages.filter((s) => s.gate).map((s) => s.id);
    assert.deepEqual(Object.keys(FILES), gated(STAGES));
    assert.deepEqual(Object.keys(APPROVAL_INPUTS), gated(EARLIER));
    const tried = Object.keys({ ...FILES, ...EARLIER_FILES });
    assert.deepEqual(tried.sort(), gated(EARLIER).sort());
  });

  for (const [of, stages, table] of [
    ["", STAGES, FILES],
    ["an earlier film's ", EARLIER, EARLIER_FILES],
  ] as const) {
    for (const [stage, files] of Object.entries(table)) {
      test(`${of}${stage}: nothing changed names nothing`, async () => {
        await withFixture(async (f) => {
          const recorded = await f.inputs(stage, stages);
          assert.ok(Object.keys(recorded).length > 0);
          assert.deepEqual(changedInputs(recorded, await f.inputs(stage, stages)), []);
        });
      });
      for (const [path, named] of files) {
        test(`${of}${stage}: ${path} changed, missing and put back`, async () => {
          await withFixture(async (f) => {
            const recorded = await f.inputs(stage, stages);
            const changed = async () => changedInputs(recorded, await f.inputs(stage, stages));
            const before = readFileSync(join(f.dir, path), "utf8");
            f.write(path, `${before} changed`);
            assert.ok((await changed()).includes(named), "changed");
            f.remove(path);
            assert.ok((await changed()).includes(named), "missing");
            f.write(path, before);
            assert.deepEqual(await changed(), [], "put back");
          });
        });
      }
    }
  }

  test("the look's part of film.json is its colours, type and floors", async () => {
    await withFixture(async (f) => {
      for (const stage of ["look", "styleframes", "beat", "film"]) {
        const recorded = await f.inputs(stage, EARLIER);
        const picked = await f.inputs(stage);
        f.film((film) => {
          (film.world as { tokens: Json }).tokens.ink = stage;
        });
        const changed = changedInputs(recorded, await f.inputs(stage, EARLIER));
        assert.ok(changed.includes("film.json world.tokens"), stage);
        // The look is written from the pick, so the pick does not rest on it.
        const since = changedInputs(picked, await f.inputs(stage));
        assert.deepEqual(since, stage === "styleframes" ? [] : changed, stage);
      }
      const recorded = await f.inputs("look");
      f.film((film) => {
        const formats = film.formats as { "9x16": { floors: Json } };
        formats["9x16"].floors.textPx = 30;
      });
      assert.deepEqual(changedInputs(recorded, await f.inputs("look")), [
        "film.json formats.9x16.floors",
      ]);
    });
  });

  test("the grey film's source list and music choice are inputs", async () => {
    await withFixture(async (f) => {
      const recorded = await f.inputs("script");
      f.film((film) => {
        (film.sources as Json[]).push({ id: "two", kind: "recording", tape: "assets/tape.json" });
        film.sound = { ...(film.sound as Json), music: undefined };
      });
      const changed = changedInputs(recorded, await f.inputs("script"));
      assert.ok(changed.includes("the source list"), changed.join());
      assert.ok(changed.includes("the music"), changed.join());
    });
  });

  test("moving a cue, trimming a beat and editing a page leave all but the film alone", async () => {
    await withFixture(async (f) => {
      const stages = ["research", "concept", "script", "look", "styleframes", "beat"];
      const recorded = await Promise.all(stages.map((s) => f.inputs(s)));
      const film = await f.inputs("film");
      f.film((spec) => {
        (spec.beats as Json[])[0] = { id: "b1", dur: 0.8, dir: "beats/b1" };
      });
      f.write("beats/b1/a.html", "<html>moved</html>");
      for (const [i, stage] of stages.entries()) {
        const now = await f.inputs(stage);
        assert.deepEqual(changedInputs(recorded[i] as Record<string, string>, now), [], stage);
      }
      const changed = changedInputs(film, await f.inputs("film"));
      assert.ok(changed.includes("beat b1 as drawn in 9x16"), changed.join());
    });
  });

  test("an imported film's concept is research/concepts.md", async () => {
    await withFixture(async (f) => {
      const { stages } = importedDefinition();
      f.write("research/concepts.md", "one");
      const rows = ["concept", "script", "look"];
      const recorded = await Promise.all(rows.map((s) => f.inputs(s, stages)));
      f.write("research/concepts.md", "two");
      for (const [i, stage] of rows.entries()) {
        const changed = changedInputs(
          recorded[i] as Record<string, string>,
          await f.inputs(stage, stages),
        );
        assert.deepEqual(changed, ["research/concepts.md"], stage);
      }
    });
  });

  test("a measurement added is no change", async () => {
    await withFixture(async (f) => {
      const recorded = await f.inputs("research");
      f.write("research/measurements/two.md", "new");
      assert.deepEqual(changedInputs(recorded, await f.inputs("research")), []);
    });
  });

  /**
   * A change to how a picture or a sound is hashed must raise its method, or every approval that
   * holds one is asked again. When this fails, raise the method and pin the new hashes.
   */
  test("the hashes of the picture and the sound are pinned to their methods", async () => {
    await withFixture(async (f) => {
      const film = await f.inputs("film");
      assert.equal(
        film["beat b1 as drawn in 9x16"],
        `${PICTURE_METHOD}:84a453f5c7e33d8c7fb10f77539ec6938ddc1a4450e751b71f24bc59d319b8a4`,
      );
      assert.equal(
        film["the film as drawn in 9x16"],
        `${PICTURE_METHOD}:84a453f5c7e33d8c7fb10f77539ec6938ddc1a4450e751b71f24bc59d319b8a4`,
      );
      assert.equal(
        film["the film's sound in 9x16"],
        `${SOUND_METHOD}:b04872798dbd3003a6cee0936346e22f7754a2d40ba3905e0f962cc0d9a4c8d6`,
      );
    });
  });

  test("a change of hashing method alone names nothing", async () => {
    await withFixture(async (f) => {
      const recorded = await f.inputs("film");
      const older = Object.fromEntries(
        Object.entries(recorded).map(([name, hash]) => [
          name,
          hash.replace(/^(picture|sound)-.*/, "$1-0:other"),
        ]),
      );
      assert.notDeepEqual(older, recorded);
      assert.deepEqual(changedInputs(older, recorded), []);
      // What can no longer be drawn or mixed is missing all the same.
      f.remove("beats/b1/a.html");
      assert.ok(changedInputs(older, await f.inputs("film")).includes("beat b1 as drawn in 9x16"));
    });
  });

  test("a new still and a file added to a folder are named", async () => {
    await withFixture(async (f) => {
      const recorded = await f.inputs("styleframes");
      f.write("styleframes/turn/9x16.png", "new");
      assert.deepEqual(changedInputs(recorded, await f.inputs("styleframes")), ["styleframes/"]);
    });
  });
});

/**
 * The film approved through, then each change, and only the engine's own words followed to the
 * package step again: which approvals the owner is asked for.
 */
const ALL_EARLIER = ["research", "concept", "animatic", "look", "styleframes", "beat", "film"];

const beatJson = (f: Fixture, cues: Json) => {
  const beat = JSON.parse(readFileSync(join(f.dir, "beats/b1/beat.json"), "utf8")) as Json;
  f.write("beats/b1/beat.json", JSON.stringify({ ...beat, cues }));
};
const append = (f: Fixture, path: string) => appendFileSync(join(f.dir, path), " more");

type Change = (f: Fixture) => void;
interface Ref {
  id: string;
  dur: number;
  dir: string;
}
const beats = (f: Fixture, change: (beats: Ref[]) => void) =>
  f.film((film) => change(film.beats as Ref[]));
/** A beat with a page of its own, last in the film and as long as the first. */
const addBeat = (f: Fixture, id: string) => {
  const roots = { "9x16": `beats/${id}/a.html` };
  f.write(`beats/${id}/beat.json`, JSON.stringify({ id, triggers: {}, cues: {}, sfx: [], roots }));
  f.write(`beats/${id}/a.html`, `<html>${id}</html>`);
  beats(f, (all) => all.push({ id, dur: 0.4, dir: `beats/${id}` }));
};
const twoBeats: Change = (f) => addBeat(f, "b2");
const silent: Change = (f) =>
  f.film((film) => {
    delete (film.sound as Json).music;
  });
const voiced: Change = (f) => {
  twoBeats(f);
  f.write("sound/take.wav", "take");
  appendAssets(f.dir, [
    {
      id: "take",
      kind: "audio",
      files: [{ path: "sound/take.wav", sha256: "0".repeat(64) }],
      tool: "synth",
      capability: "voice",
      provider: "user",
      cost: { credits: 0 },
      licence: { id: "own", commercial: "yes" },
      made: { at: "2026-12-21T10:00:00Z" },
    },
  ]);
  f.write("timeline/words.json", JSON.stringify([{ id: "w0", text: "a", start: 0.05, end: 0.2 }]));
  f.film((film) => {
    film.sources = [
      {
        id: "voice",
        kind: "voice",
        take: "take",
        words: "timeline/words.json",
        aligner: { model: "x", stepMs: 20 },
      },
    ];
    Object.assign((film.beats as Json[])[0] as Json, { voice: { slice: [0, 0.3], at: 0 } });
  });
};
/** Both formats drawn by the one page, so a format comes or goes in `film.json` alone. */
const rootsInBoth: Change = (f) => {
  const roots = { "9x16": "beats/b1/a.html", "1x1": "beats/b1/a.html" };
  const beat = JSON.parse(readFileSync(join(f.dir, "beats/b1/beat.json"), "utf8")) as Json;
  f.write("beats/b1/beat.json", JSON.stringify({ ...beat, roots }));
};
const addFormat: Change = (f) =>
  f.film((film) => {
    const formats = film.formats as Json;
    formats["1x1"] = formats["9x16"];
  });

const COMES_BACK: [change: string, asked: string[], make: Change, film?: Change][] = [
  ["nothing", [], () => {}],
  ["beats in another order", ["film"], (f) => beats(f, (all) => all.reverse()), twoBeats],
  [
    "beats in another order, a silent film",
    ["film"],
    (f) => beats(f, (all) => all.reverse()),
    (f) => {
      twoBeats(f);
      silent(f);
    },
  ],
  ["a beat added to a silent film", ["film"], (f) => addBeat(f, "b2"), silent],
  ["a beat added to a film with music", ["film"], (f) => addBeat(f, "b2")],
  [
    "a beat taken out of a film with music",
    ["film"],
    (f) => beats(f, (all) => all.pop()),
    twoBeats,
  ],
  // What only the checks read reopens no pick and no motion test.
  [
    "an area named",
    ["film"],
    (f) => {
      const box = { "9x16": { x: 0, y: 0, w: 9, h: 9 } };
      const beat = JSON.parse(readFileSync(join(f.dir, "beats/b2/beat.json"), "utf8")) as Json;
      const glanceAreas = [{ box, glance: "a drawn screen" }];
      f.write("beats/b2/beat.json", JSON.stringify({ ...beat, glanceAreas }));
    },
    twoBeats,
  ],
  [
    "a rest declared still",
    ["film"],
    (f) => {
      const spec = JSON.parse(readFileSync(join(f.dir, "film.json"), "utf8")) as Json;
      const intendedStill = [{ from: 0, to: 0.2, why: "the end card holds" }];
      f.write("film.json", JSON.stringify({ ...spec, intendedStill }));
    },
  ],
  [
    "a beat with a named area taken out",
    ["film"],
    (f) => beats(f, (all) => all.pop()),
    (f) => {
      twoBeats(f);
      const file = join(f.dir, "beats/b2/beat.json");
      const beat = JSON.parse(readFileSync(file, "utf8")) as Json;
      const box = { "9x16": { x: 0, y: 0, w: 9, h: 9 } };
      const glanceAreas = [{ box, glance: "a drawn screen" }];
      f.write("beats/b2/beat.json", JSON.stringify({ ...beat, glanceAreas }));
    },
  ],
  [
    "two beats of one length swapped, with a voice",
    ["film"],
    (f) => beats(f, (all) => all.reverse()),
    voiced,
  ],
  ["a format added", ["film"], addFormat, rootsInBoth],
  [
    "a transition declared, which no page draws from film.json",
    [],
    (f) =>
      beats(f, (all) =>
        Object.assign(all[1] as Ref, { transitionIn: { kind: "hard-cut", reason: "a cut" } }),
      ),
    twoBeats,
  ],
  [
    "film.json saved with its keys in another order",
    [],
    (f) =>
      f.film((film) => {
        for (const [key, value] of Object.entries(film).reverse()) {
          delete film[key];
          film[key] = value;
        }
      }),
  ],
  ["a new title", [], (f) => f.film((film) => Object.assign(film, { title: "new" }))],
  [
    "script.md alone, edited after the grey film's approval",
    [],
    (f) => f.write("script.md", "other words"),
    (f) => f.write("script.md", "words"),
  ],
  ["file times", [], (f) => utimesSync(join(f.dir, "assets/tape.json"), 0, 0)],
  [
    "the recording replaced and put back",
    [],
    (f) => {
      f.write("assets/tape.json", "another");
      f.write("assets/tape.json", "assets/tape.json");
    },
  ],
  ["a measurement added", [], (f) => f.write("research/measurements/two.md", "new")],
  ["a fact row", [], (f) => f.write("research/facts.json", "[]")],
  [
    "the film's video made again, the same bytes",
    [],
    (f) => f.write("film/renders/demo-9x16.mp4", "film/renders/demo-9x16.mp4"),
  ],
  ["a measurement altered", ["concept"], (f) => append(f, "research/measurements/one.md")],
  ["a measurement removed", ["concept"], (f) => f.remove("research/measurements/one.md")],
  ["a line added to the research", ["concept"], (f) => append(f, "research/subject.md")],
  [
    "a new concept",
    ["concept", "animatic", "styleframes", "beat"],
    (f) => append(f, "concept.json"),
  ],
  ["the concept's notes", ["concept"], (f) => append(f, "concepts.md")],
  [
    "one colour",
    ["beat", "film"],
    (f) => f.film((film) => Object.assign(film.world as Json, { tokens: { ink: "#202020" } })),
  ],
  ["one of the looks", ["styleframes", "beat"], (f) => append(f, "looks/amber/look/look.css")],
  ["the recording replaced", ["animatic"], (f) => append(f, "assets/tape.json")],
  ["the music changed", ["animatic", "film"], (f) => append(f, "sound/song.wav")],
  ["a cue moved", ["film"], (f) => beatJson(f, { hit: { t: 0.2 } })],
  [
    "a beat trimmed",
    ["film"],
    (f) => f.film((film) => Object.assign((film.beats as Json[])[0] as Json, { dur: 0.52 })),
  ],
  ["the hardest scene's page edited, not rendered", ["film"], (f) => append(f, "beats/b1/a.html")],
  ["a still redrawn", ["styleframes", "beat"], (f) => append(f, "styleframes/hook/9x16.png")],
  ["the film's video, other bytes", ["film"], (f) => append(f, "film/renders/demo-9x16.mp4")],
];

/**
 * The inputs of `stage` as an engine that asked nothing of fonts recorded them: each drawn hash by
 * its method, `picture-1`.
 */
async function unaskedInputs(f: Fixture, stage: string): Promise<Record<string, string>> {
  const inputs = { ...(await f.inputs(stage)) };
  const film = { slug: "demo", dir: f.dir };
  for (const name of Object.keys(inputs)) {
    const drawn = /^(?:beat (.+)|the film) as drawn in (.+)$/.exec(name);
    if (!drawn) continue;
    const [, beat, format] = drawn;
    const spec = readFilm(f.dir).film;
    const at = format as "9x16";
    const hash = await pictureOf(f.journal, film, spec, at, beat, new Map(), "unasked");
    inputs[name] = `picture-1:${hash}`;
  }
  return inputs;
}

/** The process over the fixture, its inputs hashed before each call as the engine's films do. */
function machine(
  f: Fixture,
  definition = stageGraph(),
  inputsOf = (id: string) => f.inputs(id, definition.stages),
) {
  let now = new Map<string, Record<string, string>>();
  const p = openProcess({
    journal: f.journal,
    film: "demo",
    dir: f.dir,
    definition,
    inputsNow: (id) => now.get(id),
  });
  return async <T>(call: (p: Process) => T): Promise<T> => {
    now = new Map();
    for (const { id, gate } of definition.stages) if (gate) now.set(id, await inputsOf(id));
    return call(p);
  };
}

/** Submits and approves every step up to the package step, which stays to be submitted. */
const approveAll = (call: ReturnType<typeof machine>) => approveUpTo(call, "package");

/** Submits and approves every step before `last`, which stays to be submitted. */
async function approveUpTo(call: ReturnType<typeof machine>, last: string): Promise<void> {
  for (;;) {
    const step = (await call((p) => p.next()))?.step as string;
    if (step === last) return;
    const sent = await call((p) => p.submit(step));
    if (!sent.ok || !sent.gate) continue;
    await call((p) => {
      p.openGate(step);
      p.decide(`demo.${sent.gate}`, "approve");
    });
  }
}

/** Sends the package step, and lists what is asked again before it goes through. */
async function askedAgain(call: ReturnType<typeof machine>): Promise<string[]> {
  try {
    await call((p) => p.submit("package"));
    return [];
  } catch (e) {
    assert.ok(e instanceof RefusalError, String(e));
  }
  return follow(call);
}

/** Does each step the engine asks for, up to the package step, and lists what was approved. */
async function follow(call: ReturnType<typeof machine>): Promise<string[]> {
  const approved: string[] = [];
  for (let i = 0; i < 40; i++) {
    const step = (await call((p) => p.next()))?.step as string;
    let sent: ReturnType<Process["submit"]>;
    try {
      sent = await call((p) => p.submit(step));
    } catch (e) {
      assert.ok(e instanceof RefusalError && / changed since /.test(e.body.message ?? ""), `${e}`);
      continue;
    }
    if (step === "package") return approved;
    assert.ok(sent.ok);
    if (!sent.gate) continue;
    await call((p) => {
      p.openGate(step);
      p.decide(`demo.${sent.gate}`, "approve");
    });
    approved.push(sent.gate);
  }
  assert.fail("no way to the package step");
}

describe("what comes back to the owner", () => {
  test("script.md rewritten while the grey film waits refuses the approval", async () => {
    await withFixture(async (f) => {
      f.write("script.md", "words");
      const call = machine(f);
      for (;;) {
        const step = (await call((p) => p.next()))?.step as string;
        const sent = await call((p) => p.submit(step));
        assert.ok(sent.ok);
        if (!sent.gate) continue;
        await call((p) => p.openGate(step));
        if (step === "script") break;
        await call((p) => p.decide(`demo.${sent.gate}`, "approve"));
      }
      f.write("script.md", "other words");
      await assert.rejects(
        call((p) => p.decide("demo.animatic", "approve")),
        (e) => e instanceof RefusalError && /script\.md changed since/.test(e.body.message ?? ""),
      );
    });
  });

  for (const [change, asked, make, setup] of COMES_BACK) {
    test(`${change}: ${asked.join(", ") || "nothing"}`, async () => {
      await withFixture(async (f) => {
        setup?.(f);
        const call = machine(f);
        await approveAll(call);
        make(f);
        assert.deepEqual(await askedAgain(call), asked);
      });
    });
  }

  test("the look written down after the pick opens nothing again", async () => {
    await withFixture(async (f) => {
      const call = machine(f);
      await approveUpTo(call, "look");
      f.write("stylesheet.md", "the picked look");
      f.film((film) => {
        Object.assign(film.world as Json, { tokens: { ink: "#ffb347" } });
        (film.formats as { "9x16": { floors: Json } })["9x16"].floors.textPx = 30;
      });
      f.write("beats/b1/look/look.css", "amber");
      assert.deepEqual(await call((p) => p.submit("look")), { ok: true });
      assert.equal((await call((p) => p.next()))?.step, "beat");
      assert.deepEqual(await call((p) => p.submit("beat")), { ok: true, gate: "beat" });
      const reopened = f.journal.approvals("demo").filter((a) => a.record.what === "reopened");
      assert.deepEqual(reopened, []);
    });
  });

  for (const opened of [true, false]) {
    test(`an animatic sent before a new storyboard is asked again, its gate ${opened ? "waiting" : "not opened"}`, async () => {
      await withFixture(async (f) => {
        const call = machine(f);
        await approveUpTo(call, "script");
        await call((p) => p.submit("script"));
        if (opened) await call((p) => p.openGate("script"));
        append(f, "concepts.md");
        assert.ok((await call((p) => p.submit("concept"))).ok);
        await call((p) => p.decide("demo.concept", "approve"));

        await assert.rejects(
          call((p) => p.decide("demo.animatic", "approve")),
          RefusalError,
        );
        assert.equal((await call((p) => p.next()))?.step, "script");
        assert.ok((await call((p) => p.submit("script"))).ok);
        await call((p) => p.openGate("script"));
        await call((p) => p.decide("demo.animatic", "approve"));
        assert.equal((await call((p) => p.next()))?.step, "styleframes");
      });
    });
  }

  test("a storyboard opened again by its notes alone says that concept.json must follow", async () => {
    for (const [changed, told] of [
      [["concepts.md"], true],
      [["concepts.md", "concept.json"], false],
    ] as const) {
      await withFixture(async (f) => {
        const call = machine(f);
        await approveUpTo(call, "styleframes");
        for (const path of changed) append(f, path);
        await assert.rejects(
          call((p) => p.submit("styleframes")),
          RefusalError,
        );
        const said = (await call((p) => p.next()))?.brief?.join("\n") ?? "";
        assert.match(said, /concept is asked again, because its inputs changed: /);
        assert.equal(/but not concept\.json, which must tell a new story too/.test(said), told);
      });
    }
  });

  test("an earlier film's grey film that waits stands through a new concept's approval", async () => {
    await withFixture(async (f) => {
      const call = machine(f, earlierGraph());
      await approveUpTo(call, "script");
      await call((p) => p.submit("script"));
      await call((p) => p.openGate("script"));
      append(f, "concepts.md");
      await call((p) => p.submit("concept"));
      await call((p) => p.decide("demo.concept", "approve"));
      assert.equal((await call((p) => p.decide("demo.animatic", "approve"))).status, "decided");
    });
  });

  for (const [name, order] of Object.entries(EARLIER_ORDERS)) {
    const graph = earlierGraph(order);
    const inOrder = (gates: string[]) =>
      graph.stages.flatMap(({ gate }) => (gate && gates.includes(gate) ? [gate] : []));
    for (const [change, asked, make] of [
      ["nothing", [], () => {}],
      ["a line added to the research", ALL_EARLIER, (f) => append(f, "research/subject.md")],
      ["a new concept", ALL_EARLIER.slice(1), (f) => append(f, "concept.json")],
      [
        "a line in the look",
        ["look", "styleframes", "beat", "film"],
        (f) => append(f, "stylesheet.md"),
      ],
    ] as [string, string[], Change][]) {
      test(`in an earlier film, ${name}, ${change}: ${asked.join(", ") || "nothing"}`, async () => {
        await withFixture(async (f) => {
          const call = machine(f, graph);
          await approveAll(call);
          make(f);
          assert.deepEqual(await askedAgain(call), inOrder(asked));
        });
      });
    }
  }
});

/** A film approved by an engine that asked nothing of fonts, then taken on by this one. */
describe("an approval recorded as picture-1", () => {
  const draws: Change = (f) => {
    f.write("beats/b1/a.html", '<html><img src="pic.svg">one</html>');
    f.write("beats/b1/pic.svg", "<svg>red</svg>");
  };
  const word: Change = (f) => f.write("beats/b1/a.html", '<html><img src="pic.svg">two</html>');

  test("is made of the hashes that engine gave", async () => {
    await withFixture(async (f) => {
      const film = await unaskedInputs(f, "film");
      // What `picture-1` was pinned to before the method was raised.
      const was = "picture-1:9e81e87007129791ffdcfa360e5fe12c09917ae08d21ed0f8535cf734cceae2a";
      assert.equal(film["the film as drawn in 9x16"], was);
      assert.equal(film["beat b1 as drawn in 9x16"], was);
    });
  });

  const cases: [change: string, asked: string[], make: Change][] = [
    ["nothing", [], () => {}],
    ["a word on a page", ["film"], word],
    ["a picture the page draws", ["film"], (f) => f.write("beats/b1/pic.svg", "<svg>lime</svg>")],
    [
      "the beat's length",
      ["film"],
      (f) => f.film((film) => Object.assign((film.beats as Json[])[0] as Json, { dur: 0.52 })),
    ],
    [
      "the page and the beat's video made again",
      ["beat", "film"],
      (f) => {
        word(f);
        append(f, "beats/b1/renders/b1-9x16.mp4");
      },
    ],
  ];
  for (const [change, asked, make] of cases) {
    test(`${change}: ${asked.join(", ") || "nothing"}`, async () => {
      await withFixture(async (f) => {
        draws(f);
        // No sound, whose own hash would say some of these changes.
        silent(f);
        await approveAll(machine(f, stageGraph(), (id) => unaskedInputs(f, id)));
        const drawn = () =>
          recordedInputs(f.journal, "demo", "demo.film")?.["the film as drawn in 9x16"] ?? "";
        assert.match(drawn(), /^picture-1:/);
        make(f);
        assert.deepEqual(await askedAgain(machine(f)), asked);
        // An approval given now is of today's method; one that stood is as it was.
        assert.ok(drawn().startsWith(`${asked.includes("film") ? PICTURE_METHOD : "picture-1"}:`));
      });
    });
  }
});
