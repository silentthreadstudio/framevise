/**
 * A film that plays a recording beside its voice, through what reads it: `cues build`, the submit's
 * misses, the sound, the grey-film lock, the word-cut check and the approvals.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import type { Beat } from "@framevise/spec";
import { buildCueFile, cueMisses } from "../../src/api/cues.ts";
import { checkWordCuts } from "../../src/checks/words.ts";
import { differences, lockOf } from "../../src/film/lock.ts";
import { readFilm } from "../../src/film/read.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { openJournal } from "../../src/journal/index.ts";
import { soundOf, sounds } from "../../src/media/sound.ts";
import { approvalInputs } from "../../src/process/hashes.ts";
import { checkOutputs } from "../../src/process/outputs.ts";
import { beat, beatRef, VOICE } from "../cues/film.ts";
import { type Logged, SCREEN, screenFilm, takeFiles, writeTake } from "../cues/take.ts";
import { tone } from "../media/fixtures.ts";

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
  put(dir, "sound/take.wav", "take");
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
    assert.deepEqual(cueMisses(dir, RENDERING), []);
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
