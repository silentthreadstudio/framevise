/** `registerFilm` and `unregisterFilm`: one film per folder and per `film.json` id, kept at write time. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  enginePaths,
  registeredWithId,
  registerFilm,
  unregisterFilm,
} from "../../src/client/index.ts";

let tmp: string;
let home: string;
const definition = {
  mode: "lab",
  stages: [{ id: "write", refs: [], agent: "a", skill: "s", expects: [], allowedJobs: [] }],
};

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "fv-registry-"));
  home = join(tmp, "home");
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

function film(name: string, id: string): string {
  const dir = join(tmp, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "film.json"), JSON.stringify({ id }));
  return dir;
}

const dirs = () =>
  (
    JSON.parse(readFileSync(enginePaths(home).registry, "utf8")) as { films: { dir: string }[] }
  ).films.map((f) => f.dir);

describe("registerFilm", () => {
  test("adds a film and keeps the ones already registered", () => {
    const a = film("a", "alpha");
    const b = film("b", "beta");
    registerFilm({ dir: a, definition }, home);
    registerFilm({ dir: b, definition }, home);
    assert.deepEqual(dirs(), [a, b]);
  });

  test("refuses a folder registered already", () => {
    const a = film("a", "alpha");
    registerFilm({ dir: a, definition }, home);
    assert.throws(() => registerFilm({ dir: a, definition }, home), /registered already/);
  });

  test("refuses a film whose id another registered folder holds", () => {
    const a = film("a", "hashmap");
    const b = film("b", "hashmap");
    registerFilm({ dir: a, definition }, home);
    assert.throws(
      () => registerFilm({ dir: b, definition }, home),
      /film id hashmap is registered already, at .*\/a$/,
    );
    assert.deepEqual(dirs(), [a]);
  });

  test("names the folder holding an id, and none for a new one", () => {
    const a = film("a", "hashmap");
    assert.equal(registeredWithId("hashmap", home), undefined);
    registerFilm({ dir: a, definition }, home);
    assert.equal(registeredWithId("hashmap", home), a);
    assert.equal(registeredWithId("other", home), undefined);
  });
});

describe("unregisterFilm", () => {
  test("removes only the named folder", () => {
    const a = film("a", "alpha");
    const b = film("b", "beta");
    registerFilm({ dir: a, definition }, home);
    registerFilm({ dir: b, definition }, home);
    unregisterFilm(a, home);
    assert.deepEqual(dirs(), [b]);
  });

  test("leaves the registry alone for a folder not in it", () => {
    const a = film("a", "alpha");
    registerFilm({ dir: a, definition }, home);
    unregisterFilm(join(tmp, "nowhere"), home);
    assert.deepEqual(dirs(), [a]);
  });
});
