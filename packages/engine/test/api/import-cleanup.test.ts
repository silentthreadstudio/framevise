/**
 * `POST /v0/import` writes nothing it cannot keep: a film id another registered folder holds is
 * refused before anything is written (the verifier's r3 restart probe, kept as a test), and a
 * failure after the folder is written leaves no folder, registry entry or journal row behind.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { importFilm } from "../../src/api/import.ts";
import { enginePaths, writeRegistry } from "../../src/client/index.ts";
import type { Journal } from "../../src/journal/index.ts";
import { type ImportHome, importHome, quiet } from "./import-home.ts";

let h: ImportHome;
beforeEach(() => {
  h = importHome();
});
afterEach(() => h.done());

/** Registers a film-mode film whose `film.json` id is `hashmap`, at another folder. */
function registerOther(): string {
  const other = join(h.tmp, "other");
  mkdirSync(other);
  writeFileSync(join(other, "film.json"), JSON.stringify({ id: "hashmap" }));
  const stage = { id: "write", refs: [], agent: "a", skill: "s", expects: [], allowedJobs: [] };
  writeRegistry([{ dir: other, definition: { mode: "film", stages: [stage] } }], h.home);
  return other;
}

/** The journal, but `method` throws: a disk that fills part way through the import's rows. */
function failing(method: "appendStage" | "appendGate"): Journal {
  return {
    ...h.journal,
    [method]: () => {
      throw new Error("the disk is full");
    },
  };
}

const importWith = (journal: Journal) =>
  importFilm({ from: h.lab, to: h.target }, { journal, home: h.home, log: quiet });

describe("POST /v0/import registers a film id once", () => {
  test("refuses an id another registered folder holds, before writing anything", async () => {
    const other = registerOther();
    const r = await h.engine()("import", { from: h.lab, to: h.target });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.match(String(r.body.message), /film id hashmap is registered already/);
    assert.deepEqual(h.registered(), [other]);
    assert.equal(h.journalRows("hashmap"), 0);
    assert.equal(existsSync(h.target), false);
  });

  test("still serves the other film after the refusal and an engine restart", async () => {
    const other = registerOther();
    await h.engine()("import", { from: h.lab, to: h.target });
    const r = await h.engine()("status", { film: other });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.mode, "film");
  });

  test("refuses a second import, keeping its empty target empty", async () => {
    const api = h.engine();
    const first = await api("import", { from: h.lab, to: join(h.tmp, "films", "a") });
    assert.equal(first.status, 200);
    const again = join(h.tmp, "films", "b");
    mkdirSync(again, { recursive: true });
    const r = await api("import", { from: h.lab, to: again });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.deepEqual(readdirSync(again), []);
  });
});

describe("POST /v0/import cleans up after a failure once the folder is written", () => {
  test("removes the folder when registering the film fails", async () => {
    writeRegistry([], h.home);
    chmodSync(h.home, 0o500);
    try {
      await assert.rejects(() => importWith(h.journal));
    } finally {
      chmodSync(h.home, 0o700);
    }
    assert.equal(existsSync(h.target), false);
    assert.deepEqual(h.registered(), []);
    assert.equal(h.journalRows("hashmap"), 0);
  });

  test("removes the folder and its registry entry when journaling fails, writing no row", async () => {
    await assert.rejects(() => importWith(failing("appendStage")), /the disk is full/);
    assert.equal(existsSync(h.target), false);
    assert.deepEqual(h.registered(), []);
    assert.equal(h.journalRows("hashmap"), 0);
  });

  test("removes the parent folders its mkdir made", async () => {
    await assert.rejects(() => importWith(failing("appendStage")), /the disk is full/);
    assert.equal(existsSync(join(h.tmp, "films")), false);
  });

  test("keeps a parent folder that was there before", async () => {
    mkdirSync(join(h.tmp, "films"));
    await assert.rejects(() => importWith(failing("appendStage")), /the disk is full/);
    assert.deepEqual(readdirSync(join(h.tmp, "films")), []);
  });

  test("keeps a parent folder it made once something else is in it", async () => {
    const journal: Journal = {
      ...h.journal,
      appendStage: () => {
        writeFileSync(join(h.tmp, "films", "other.txt"), "another import's");
        throw new Error("the disk is full");
      },
    };
    await assert.rejects(() => importWith(journal), /the disk is full/);
    assert.equal(existsSync(h.target), false);
    assert.deepEqual(readdirSync(join(h.tmp, "films")), ["other.txt"]);
  });

  test("empties a target that was there before, and keeps the folder itself", async () => {
    mkdirSync(h.target, { recursive: true });
    await assert.rejects(() => importWith(failing("appendGate")), /the disk is full/);
    assert.deepEqual(readdirSync(h.target), []);
    assert.deepEqual(h.registered(), []);
  });

  test("can import again once a failed import cleaned up", async () => {
    await assert.rejects(() => importWith(failing("appendStage")));
    const r = await h.engine()("import", { from: h.lab, to: h.target });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  });
});

describe("POST /v0/import refuses clearly when the registry is in the way", () => {
  test("refuses a registry it cannot read, before writing anything", async () => {
    mkdirSync(enginePaths(h.home).registry);
    const r = await h.engine()("import", { from: h.lab, to: h.target });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.match(String(r.body.message), /film registry .*films\.json cannot be read/);
    assert.equal(existsSync(h.target), false);
    assert.equal(h.journalRows("hashmap"), 0);
  });

  test("refuses to write through a symlink planted at the registry's temp name", async () => {
    const victim = join(h.tmp, "victim.txt");
    writeFileSync(victim, "victim");
    symlinkSync(victim, `${enginePaths(h.home).registry}.${process.pid}.tmp`);
    const r = await h.engine()("import", { from: h.lab, to: h.target });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.match(String(r.body.message), /temp file .* is there already/);
    assert.equal(readFileSync(victim, "utf8"), "victim");
    assert.equal(existsSync(h.target), false);
    assert.deepEqual(h.registered(), []);
    assert.equal(h.journalRows("hashmap"), 0);
  });
});
