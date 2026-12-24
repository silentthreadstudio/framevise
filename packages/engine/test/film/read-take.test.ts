/** A recording's take as `readFilm` reads it: only the film's own files, and only so much. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { readFilm } from "../../src/film/read.ts";
import { beat, beatRef, film } from "../cues/film.ts";
import { SCREEN, takeFiles, writeTake } from "../cues/take.ts";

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
