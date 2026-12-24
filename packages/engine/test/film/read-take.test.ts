/** A recording's take as `readFilm` reads it: only the film's own files, and only so much. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { measureTakes, readFilm } from "../../src/film/read.ts";
import { beat, beatRef, film, VOICE } from "../cues/film.ts";
import { SCREEN, takeFiles, wav, writeTake } from "../cues/take.ts";

const root = mkdtempSync(join(tmpdir(), "fv-take-"));
after(() => rmSync(root, { recursive: true, force: true }));
let made = 0;

const FILES = takeFiles(10, [["key-1", 2, "a"]]);

/** A film folder with the recording `screen`, whose take holds `files`. */
function folder(files: Record<string, unknown> = FILES): string {
  const dir = join(root, `film-${made++}`);
  mkdirSync(join(dir, "beats", "b1"), { recursive: true });
  const { timeline: _, ...spec } = film([beatRef("b1", 1)], { formats: ["16x9"] });
  writeFileSync(join(dir, "film.json"), JSON.stringify({ ...spec, sources: [SCREEN] }));
  writeFileSync(join(dir, "beats/b1/beat.json"), JSON.stringify(beat("b1", {})));
  writeTake(dir, files);
  return dir;
}

describe("a recording's take", () => {
  test("is read from the files its manifest row lists", () => {
    const read = readFilm(folder()).takes?.screen;
    assert.equal(read?.frames.length, 10);
    assert.deepEqual(read?.events, [{ id: "key-1", kind: "key", frame: 2, key: "a" }]);
    assert.deepEqual(read?.files, [
      "capture/screen/take/frames.json",
      "capture/screen/take/events.json",
      "capture/screen/take/meta.json",
    ]);
  });

  test("is refused, naming the source, without one of its files", () => {
    const { "events.json": _, ...rest } = FILES;
    assert.throws(() => readFilm(folder(rest)), /source "screen".*lists no events\.json: record/);
  });

  test("is refused, naming the source, when the manifest has no such asset", () => {
    const dir = folder();
    writeFileSync(join(dir, "manifest.jsonl"), "");
    assert.throws(() => readFilm(dir), /source "screen".*no asset "screen-take"/);
  });

  test("is refused when a file is not what a take holds", () => {
    const dir = folder({ ...FILES, "meta.json": { fps: 0 } });
    assert.throws(() => readFilm(dir), /source "screen": meta\.json: fps.*record it again/);
  });

  test("is never read through a link that leaves the film", () => {
    const dir = folder();
    const outside = join(root, "events.json");
    writeFileSync(outside, "[]");
    rmSync(join(dir, "capture/screen/take/events.json"));
    symlinkSync(outside, join(dir, "capture/screen/take/events.json"));
    assert.throws(() => readFilm(dir), /events\.json resolves outside the film folder/);
  });

  test("is refused past its size limit", () => {
    const dir = folder();
    writeFileSync(join(dir, "capture/screen/take/meta.json"), " ".repeat(2 ** 20 + 1));
    assert.throws(() => readFilm(dir), /meta\.json is larger than 1 MiB/);
  });
});

/** A 2 s beat of a film with the voices `voice` and `host`, each a 4 s take, playing `plays`. */
function voices(plays: object[], own: object = {}, take: Buffer = wav(4)): string {
  const dir = join(root, `film-${made++}`);
  mkdirSync(join(dir, "beats", "b1"), { recursive: true });
  mkdirSync(join(dir, "sound"), { recursive: true });
  const { timeline: _, ...spec } = film([beatRef("b1", 2)], { formats: ["16x9"] });
  const sources = [
    { id: "voice", ...VOICE },
    { id: "host", ...VOICE, take: "take-2", words: "host.json" },
  ];
  const beats = [{ ...beatRef("b1", 2), plays }];
  writeFileSync(join(dir, "film.json"), JSON.stringify({ ...spec, sources, beats }));
  writeFileSync(join(dir, "beats/b1/beat.json"), JSON.stringify({ ...beat("b1", {}), ...own }));
  const words = (path: string, text: string) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), JSON.stringify([{ id: "w0", text, start: 0.2, end: 0.6 }]));
  };
  words("timeline/words.json", "one");
  words("host.json", "two");
  const rows = ["take-1", "take-2"].map((id) => {
    writeFileSync(join(dir, `sound/${id}.wav`), take);
    return JSON.stringify({
      id,
      kind: "audio",
      files: [{ path: `sound/${id}.wav`, sha256: "0".repeat(64) }],
      tool: "test",
      capability: "voice",
      provider: "user",
      cost: { credits: 0 },
      licence: { id: "own", commercial: "yes" },
      made: { at: "2026-01-01T00:00:00Z" },
    });
  });
  writeFileSync(join(dir, "manifest.jsonl"), `${rows.join("\n")}\n`);
  return dir;
}

const speaks = (source: string, to = 1) => ({ source, segments: [{ from: 0, to, at: 0 }] });
const misses = (dir: string) => {
  try {
    readFilm(dir);
    return "";
  } catch (e) {
    const body = (e as { body?: { message: string; misses?: { message: string }[] } }).body;
    return [body?.message, ...(body?.misses ?? []).map((m) => m.message)].join("\n");
  }
};

describe("a film with two voices", () => {
  test("keeps which voice says each word", () => {
    const read = readFilm(voices([speaks("voice"), speaks("host")]));
    assert.deepEqual(
      read.words.map((w) => [w.source, w.text]),
      [
        [undefined, "one"],
        ["host", "two"],
      ],
    );
  });

  test("refuses a piece past the end of a take, by the length of its file", async () => {
    const dir = voices([speaks("host", 9)]);
    await measureTakes(dir);
    assert.match(
      misses(dir),
      /source "host": segment 0 reads to 9 s, past the end of its take at 4 s/,
    );
  });

  test("says which take it cannot measure, and does not guess", async () => {
    const dir = voices([speaks("host", 9)], {}, Buffer.from("not a sound"));
    await measureTakes(dir);
    const read = readFilm(dir);
    assert.deepEqual(
      read.unmeasured?.map((u) => [u.source, u.path]),
      [["host", "sound/take-2.wav"]],
    );
  });

  test("refuses a key sound the manifest does not have, naming beat and kind", () => {
    const own = { takeSounds: { save: { asset: "nothing", gainDb: 0 } } };
    assert.match(
      misses(voices([speaks("voice")], own)),
      /beat "b1" takeSounds\.save: manifest\.jsonl has no asset "nothing"/,
    );
  });
});
