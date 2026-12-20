/**
 * The engine's film loader reads the registry the way the import's reader does: a registry that
 * is a symlink to nothing is refused by name, not read as an empty registry.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { openFilms } from "../../src/api/films.ts";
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
