/**
 * A film that plays a recording beside its voice, through what reads it: `cues build`, the submit's
 * misses, the sound, the grey-film lock, the word-cut check and the approvals.
 */
import assert from "node:assert/strict";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import type { Beat } from "@framevise/spec";
import { buildCueFile, cueMisses } from "../../src/api/cues.ts";
import { runChecks } from "../../src/checks/run.ts";
import { checkWordCuts } from "../../src/checks/words.ts";
import { differences, lockOf } from "../../src/film/lock.ts";
import { measureTakes, readFilm } from "../../src/film/read.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { openJournal } from "../../src/journal/index.ts";
import { soundOf, sounds } from "../../src/media/sound.ts";
import { approvalInputs } from "../../src/process/hashes.ts";
import { checkOutputs } from "../../src/process/outputs.ts";
import { beat, beatRef, VOICE } from "../cues/film.ts";
import { type Logged, SCREEN, screenFilm, takeFiles, wav, writeTake } from "../cues/take.ts";
import { test as engineTest } from "../helpers/deadline.ts";
import { tone } from "../media/fixtures.ts";
import { reach, withHome } from "./helpers.ts";

const root = mkdtempSync(join(tmpdir(), "fv-played-"));
after(() => rmSync(root, { recursive: true, force: true }));
let made = 0;

const STAGES = stageGraph().stages;
const RENDERING = { id: "build", allowedJobs: ["hyperframes"] };
const KEYS: Logged[] = [["key-1", 6, "a"]];
const WORDS = [{ id: "w0", text: "hi", start: 0.2, end: 0.6 }];

function put(dir: string, path: string, value: unknown): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), typeof value === "string" ? value : JSON.stringify(value));
}

const PLAYS = [{ source: "screen", segments: [{ from: 0, to: 1, at: 0.1 }] }];

/** Two 2 s beats: the first plays a voice and the screen, with a sound on its keys. */
function folder(own: Partial<Beat> = {}, events: Logged[] = KEYS): string {
  const dir = join(root, `film-${made++}`);
  const spec = screenFilm([
    { ...beatRef("b1", 2, { slice: [0, 1], at: 0 }), plays: PLAYS },
    beatRef("b2", 2),
  ]);
  put(dir, "film.json", spec);
  const b1: Beat = {
    ...beat("b1", { cues: { typed: { mark: "screen:key-1" } } }),
    takeSounds: { key: { asset: "tick", gainDb: -12 } },
    text: [{ id: "label", on: { mark: "screen:key-1" }, off: { t: 2 } }],
    ...own,
  };
  put(dir, "film.json", { ...spec, world: { ...spec.world, text: { label: { en: "one" } } } });
  put(dir, "beats/b1/beat.json", b1);
  put(dir, "beats/b2/beat.json", beat("b2", {}));
  for (const id of ["b1", "b2"]) put(dir, `beats/${id}/16x9.html`, "<html></html>");
  put(dir, "timeline/words.json", WORDS);
  put(dir, "capture/screen/tape.json", "{}");
  mkdirSync(join(dir, "sound"), { recursive: true });
  writeFileSync(join(dir, "sound/take.wav"), wav(2));
  put(dir, "sound/tick.wav", "tick");
  const rows = [
    [VOICE.take, "sound/take.wav"],
    ["tick", "sound/tick.wav"],
  ].map(([id, path]) =>
    JSON.stringify({
      id,
      kind: "audio",
      files: [{ path, sha256: "0".repeat(64) }],
      tool: "test",
      capability: "sfx",
      provider: "user",
      cost: { credits: 0 },
      licence: { id: "own", commercial: "yes" },
      made: { at: "2026-01-01T00:00:00Z" },
    }),
  );
  put(dir, "manifest.jsonl", `${rows.join("\n")}\n`);
  writeTake(dir, takeFiles(30, events));
  return dir;
}

const json = (dir: string, path: string) => JSON.parse(readFileSync(join(dir, path), "utf8"));

describe("cues build with a recording", () => {
  test("writes take.json, and the event's frame in the table and in times.js", () => {
    const dir = folder();
    buildCueFile(dir);
    // Frame 6 of the take (0.2 s), placed from 0.1 s: film frame 9.
    assert.equal(json(dir, "cues.json").cues[0].frames["16x9"], 9);
    const take = json(dir, "beats/b1/take.json");
    assert.equal(take.sources.screen.frames.length, 60);
    assert.deepEqual(take.sources.screen.frames[9].keys, ["a"]);
    assert.match(readFileSync(join(dir, "beats/b1/times.js"), "utf8"), /"on":0.3/);
    assert.ok(!existsSync(join(dir, "beats/b2/take.json")));
    assert.deepEqual(cueMisses(dir, RENDERING), []);
  });

  test("misses a take.json that is absent or stale, and removes one no longer played", () => {
    const dir = folder();
    buildCueFile(dir);
    const path = join(dir, "beats/b1/take.json");
    const whole = readFileSync(path, "utf8");
    rmSync(path);
    assert.match(cueMisses(dir, RENDERING)[0]?.message ?? "", /take\.json is missing/);
    writeFileSync(path, whole.replace('"plate":6', '"plate":7'));
    assert.match(cueMisses(dir, RENDERING)[0]?.message ?? "", /does not hold the take/);
    const film = json(dir, "film.json");
    delete film.beats[0].plays;
    put(dir, "film.json", film);
    put(dir, "beats/b1/beat.json", beat("b1", {}));
    buildCueFile(dir);
    assert.ok(!existsSync(path));
    // Only that the recording it still lists is now played by no scene.
    assert.deepEqual(
      cueMisses(dir, RENDERING).map((m) => /\((unplayed-[a-z]+)\)/.exec(m.message)?.[1]),
      ["unplayed-recording"],
    );
  });

  test("gives a scene the plates the whole film shows, so one rendered alone shows the same", () => {
    const dir = folder();
    const spec = json(dir, "film.json");
    // The second scene goes on where the first stops, its piece starting a moment in.
    spec.beats[0].plays = [{ source: "screen", segments: [{ from: 0, to: 0.5, at: 0.1 }] }];
    spec.beats[1].plays = [{ source: "screen", segments: [{ from: 0.5, to: 0.8, at: 0.2 }] }];
    put(dir, "film.json", spec);
    buildCueFile(dir);
    const plates = (id: string): number[] =>
      json(dir, `beats/${id}/take.json`).sources.screen.frames.map(
        (f: { plate: number }) => f.plate,
      );
    // The first stops at 0.5 s of the take: its frame 14 holds until the second piece starts.
    assert.equal(plates("b1").at(-1), 14);
    assert.deepEqual(plates("b2").slice(0, 7), [14, 14, 14, 14, 14, 14, 15]);
    // A first scene that stops on the frame the second starts from leaves that one, which the
    // second must show too: its own folder says so, and is what its render is hashed from.
    const was = readFileSync(join(dir, "beats/b2/take.json"), "utf8");
    spec.beats[0].plays = [{ source: "screen", segments: [{ from: 0, to: 0.52, at: 0.1 }] }];
    put(dir, "film.json", spec);
    const stale = cueMisses(dir, RENDERING).map((m) => m.path);
    assert.ok(stale.includes("beats/b2/take.json"), stale.join(", "));
    buildCueFile(dir);
    assert.equal(plates("b2")[0], 15);
    assert.notEqual(readFileSync(join(dir, "beats/b2/take.json"), "utf8"), was);
    // One that runs on past it is not taken up: the second tells from its own start.
    spec.beats[0].plays = [{ source: "screen", segments: [{ from: 0, to: 0.7, at: 0.1 }] }];
    put(dir, "film.json", spec);
    buildCueFile(dir);
    assert.equal(plates("b2")[0], 14);
  });

  test("leaves a take.json of the scene's own, and writes nothing", () => {
    const dir = folder();
    put(dir, "beats/b1/take.json", "{}");
    assert.throws(() => buildCueFile(dir), /the names framevise writes/);
    assert.ok(!existsSync(join(dir, "cues.json")));
  });

  test("refuses a segment past the take's end, naming beat and source", () => {
    const dir = folder();
    const film = json(dir, "film.json");
    film.beats[0].plays[0].segments[0].to = 1.5;
    put(dir, "film.json", film);
    assert.throws(() => readFilm(dir), /the film at .* is not valid/);
  });
});

describe("what else reads a film with a recording", () => {
  const heard = async (dir: string) => soundOf(readFilm(dir), undefined, "16x9");

  test("its sound holds the key sounds, and changes with the take", async () => {
    const first = await heard(folder());
    assert.deepEqual(
      first.plan?.takeSounds?.map((s) => [s.beat, s.mark, s.cue]),
      [["b1", "screen:key-1", 0.3]],
    );
    assert.ok(first.assets.some((a) => a.id === "tick"));
    const later = await heard(folder({}, [["key-1", 12, "a"]]));
    assert.notEqual(later.hash, first.hash);
  });

  test("the lock sees a new take and new plays, and not a changed key sound", () => {
    const dir = folder();
    buildCueFile(dir);
    const was = lockOf({ dir });
    const beatJson = json(dir, "beats/b1/beat.json");
    beatJson.takeSounds.key.gainDb = -20;
    put(dir, "beats/b1/beat.json", beatJson);
    assert.deepEqual(differences(was, lockOf({ dir })), []);
    const film = json(dir, "film.json");
    film.beats[0].plays[0].segments[0].at = 0.2;
    put(dir, "film.json", film);
    assert.deepEqual(differences(was, lockOf({ dir })), [
      "scene 1's plays in film.json changed",
      'cue "typed" of scene 1 is 3 frames later',
    ]);
  });

  test("word cuts are judged for the voice a beat places through plays", async () => {
    const film = readFilm(folder()).film;
    assert.ok("beats" in film);
    const [first] = film.beats;
    assert.ok(first);
    const { voice: _, ...entry } = first;
    const cut = { source: "voice", segments: [{ from: 0.4, to: 1, at: 0 }] };
    const stem = await tone(join(root, "stem.wav"), 4, 300);
    const beats = [{ ...entry, plays: [cut] }];
    const report = await checkWordCuts({ film: { ...film, beats }, words: WORDS, stem });
    assert.deepEqual(
      report.findings.slice(0, 2).map((f) => [f.ok, f.subject]),
      [
        [false, "beat b1: voice slice start at take 0.400 s"],
        [true, "beat b1: voice slice end at take 1.000 s"],
      ],
    );
  });

  test("the approvals watch the take's files, and the script step asks for them", async () => {
    const dir = folder();
    const journal = openJournal(join(root, `journal-${made}.db`));
    try {
      const film = { slug: "played", dir };
      const inputs = () => approvalInputs(journal, film, STAGES, "script", new Map());
      const names = Object.keys(await inputs()).filter((n) => n.includes("take/"));
      assert.deepEqual(names.sort(), [
        "capture/screen/take/events.json",
        "capture/screen/take/frames.json",
        "capture/screen/take/meta.json",
      ]);
    } finally {
      journal.close();
    }
    rmSync(join(dir, "capture/screen/take/events.json"));
    const misses = checkOutputs(dir, { id: "script", expects: [], allowedJobs: [] } as never);
    assert.ok(
      misses.some((m) => m.path === "capture/screen/take/events.json"),
      JSON.stringify(misses),
    );
  });

  test("a recording is heard alone: no voice, only its key sounds", async () => {
    const dir = folder();
    const film = json(dir, "film.json");
    film.sources = [SCREEN];
    delete film.beats[0].voice;
    put(dir, "film.json", film);
    assert.equal((await heard(dir)).plan?.takeSounds?.length, 1);
  });

  test("a film heard only by its keys is told to mix, and counts as sounding without a take", () => {
    const dir = folder();
    const film = json(dir, "film.json");
    film.sources = [SCREEN];
    delete film.beats[0].voice;
    put(dir, "film.json", film);
    const stage = { id: "build", allowedJobs: ["hyperframes", "mix", "assemble"] };
    assert.match(cueMisses(dir, stage)[0]?.message ?? "", /framevise mix/);
    const { film: spec, beats, takes } = readFilm(dir);
    assert.ok(sounds({ film: spec, beats }));
    assert.ok(takes && sounds({ film: spec, beats, takes }));
    assert.ok(!sounds({ film: spec, beats: {} }));
  });
});

/** The folder's film.json, changed. */
function film(dir: string, change: (f: ReturnType<typeof screenFilm>) => void): void {
  const f = json(dir, "film.json");
  change(f);
  put(dir, "film.json", f);
}

/** Adds the take `take-2`, `seconds` long, and a voice `host` of it. */
function hosted(dir: string, seconds = 3): void {
  writeFileSync(join(dir, "sound/host.wav"), wav(seconds));
  const row = {
    id: "take-2",
    kind: "audio",
    files: [{ path: "sound/host.wav", sha256: "0".repeat(64) }],
    tool: "test",
    capability: "voice",
    provider: "user",
    cost: { credits: 0 },
    licence: { id: "own", commercial: "yes" },
    made: { at: "2026-01-01T00:00:00Z" },
  };
  writeFileSync(join(dir, "manifest.jsonl"), `${JSON.stringify(row)}\n`, { flag: "a" });
  put(dir, "host.json", []);
  film(dir, (f) => {
    f.sources = [
      ...(f.sources ?? []),
      { id: "host", ...VOICE, take: "take-2", words: "host.json" },
    ];
  });
}

const hostPlays = (dir: string) =>
  film(dir, (f) => {
    const second = f.beats[1] as (typeof f.beats)[number];
    second.plays = [{ source: "host", segments: [{ from: 0, to: 1, at: 0 }] }];
  });

const told = (dir: string) => cueMisses(dir, RENDERING).map((m) => m.message);

describe("what a film asks to be heard and will not be", () => {
  const built = (dir: string) => {
    buildCueFile(dir);
    return told(dir);
  };

  test("a voice no beat plays is told, though another is heard", () => {
    const dir = folder();
    hosted(dir);
    const said = built(dir);
    assert.equal(said.length, 1);
    assert.match(
      said[0] ?? "",
      /\(unplayed-voice\): the film lists the voice "host" and no scene plays/,
    );
  });

  test("a recording no beat plays is told, one line each", () => {
    const dir = folder({ cues: {}, text: [], takeSounds: undefined });
    hosted(dir);
    film(dir, (f) => {
      delete f.beats[0]?.plays;
    });
    const said = built(dir);
    assert.equal(said.length, 2);
    assert.match(said.join("\n"), /the voice "host"/);
    assert.match(said.join("\n"), /\(unplayed-recording\): the film lists the recording "screen"/);
  });

  test("a tape nobody has recorded yet is not told", () => {
    const dir = folder({ cues: {}, text: [], takeSounds: undefined });
    film(dir, (f) => {
      delete f.beats[0]?.plays;
      const { take: _, ...tape } = SCREEN as typeof SCREEN & { take: string };
      f.sources = [f.sources?.[0], tape] as never;
    });
    assert.deepEqual(built(dir), []);
  });

  test("a key sound that sounds for nothing is told, by beat and kind", () => {
    const sound = { asset: "tick", gainDb: -12 };
    const dir = folder({ takeSounds: { key: sound, click: sound } });
    const said = built(dir);
    assert.equal(said.length, 1);
    assert.match(said[0] ?? "", /beat\.json\/takeSounds\/click \(silent-take-sound\): beat "b1"/);
  });

  test("a voice whose length cannot be read is let through, and the check says so", async () => {
    const dir = folder();
    put(dir, "sound/take.wav", "not a sound");
    await measureTakes(dir);
    assert.deepEqual(built(dir), []);
    const [report] = await runChecks(readFilm(dir), ["word-cuts"]);
    const said = report?.findings.filter((f) => /length could not be read/.test(f.message));
    assert.deepEqual(
      said?.map((f) => [f.ok, f.subject]),
      [[null, "voice"]],
    );
    assert.match(said?.[0]?.message ?? "", /so its end is not checked \(ffprobe reads no sound/);
  });
});

describe("the sound of two voices", () => {
  const hash = async (dir: string) => (await soundOf(readFilm(dir), undefined, "16x9")).hash;

  test("changes when the second voice's take does", async () => {
    const dir = folder();
    hosted(dir);
    hostPlays(dir);
    const was = await hash(dir);
    writeFileSync(join(dir, "sound/host.wav"), wav(3.5));
    assert.notEqual(await hash(dir), was);
  });

  test("changes when the two swap their takes, the beats as they were", async () => {
    const dir = folder();
    hosted(dir);
    hostPlays(dir);
    put(dir, "timeline/words.json", []);
    const was = await hash(dir);
    film(dir, (f) => {
      const [voice, screen, host] = f.sources as { id: string }[];
      (voice as { id: string }).id = "host";
      (host as { id: string }).id = "voice";
      f.sources = [voice, screen, host] as never;
    });
    assert.notEqual(await hash(dir), was);
  });
});

describe("the checks of a film with a recording", () => {
  const checked = async (
    dir: string,
    kind: "cue-range" | "reading-time" | "onsets" | "word-cuts",
  ) => {
    const [report] = await runChecks(readFilm(dir), [kind]);
    assert.ok(report);
    return report;
  };

  test("place its event marks, and judge by its take's files", async () => {
    const dir = folder();
    buildCueFile(dir);
    const range = await checked(dir, "cue-range");
    assert.deepEqual(
      range.findings.filter((f) => f.ok !== true),
      [],
    );
    assert.ok(range.files?.includes("capture/screen/take/events.json"), String(range.files));
    const reading = await checked(dir, "reading-time");
    assert.deepEqual(
      reading.findings.filter((f) => f.ok !== true),
      [],
    );
  });

  test("do not say a film of key sounds has no effect", async () => {
    const [finding] = (await checked(folder(), "onsets")).findings;
    assert.equal(finding?.ok, null);
    assert.match(finding?.message ?? "", /1 key sound.*does not judge/);
  });

  test("see a voice of another id than voice", async () => {
    const dir = folder({ cues: {}, text: [], takeSounds: undefined });
    film(dir, (f) => {
      f.sources = [{ ...(f.sources?.[0] as object), id: "host" }, SCREEN] as never;
      const first = f.beats[0] as (typeof f.beats)[number];
      delete first.voice;
      first.plays = [{ source: "host", segments: [{ from: 0, to: 1, at: 0 }] }];
    });
    const [finding] = (await checked(dir, "word-cuts")).findings;
    assert.doesNotMatch(finding?.message ?? "", /does not apply/);
  });
});

describe("a voice's take is measured before the film is read", () => {
  test("by a submit, for what it then judges", async () => {
    const dir = folder();
    const journal = openJournal(join(root, `journal-measured-${made}.db`));
    try {
      const film = { slug: "played", dir };
      assert.equal(readFilm(dir).unmeasured?.length, 1);
      await approvalInputs(journal, film, STAGES, "brief", new Map());
      assert.deepEqual(readFilm(dir).unmeasured ?? [], []);
    } finally {
      journal.close();
    }
  });

  engineTest("by the cues build route, which refuses a piece past it", () =>
    withHome(async (h) => {
      const dir = folder();
      put(dir, "film.json", { ...json(dir, "film.json"), id: "toy" });
      writeFileSync(join(dir, "sound/take.wav"), wav(0.5));
      cpSync(dir, h.film, { recursive: true });
      const engine = await reach({ home: h.home });
      await assert.rejects(engine.cuesBuild({ film: h.film }), /is not valid/);
    }),
  );
});
