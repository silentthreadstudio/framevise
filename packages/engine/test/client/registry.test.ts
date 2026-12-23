/**
 * `registerFilm` and `unregisterFilm`: one film per folder and per `film.json` id, kept at write
 * time; `writeRegistry` never writes through its temp file's name.
 */
import assert from "node:assert/strict";
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe } from "node:test";
import {
  enginePaths,
  registeredWithId,
  registerFilm,
  unregisterFilm,
  writeRegistry,
} from "../../src/client/index.ts";
import { isSymlink, readFilmId } from "../../src/client/registry.ts";
import { makePipe, neverWaits } from "../api/room/pipe.ts";
import { test } from "../helpers/spawning.ts";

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

describe("writeRegistry", () => {
  const tmpName = () => `${enginePaths(home).registry}.${process.pid}.tmp`;

  test("never writes through a symlink planted at its temp name", () => {
    mkdirSync(home, { recursive: true });
    const victim = join(tmp, "victim.txt");
    writeFileSync(victim, "victim");
    symlinkSync(victim, tmpName());
    writeRegistry([], home);
    assert.equal(readFileSync(victim, "utf8"), "victim");
    assert.equal(lstatSync(enginePaths(home).registry).isSymbolicLink(), false);
    assert.deepEqual(dirs(), []);
  });

  test("replaces a stale temp file instead of being blocked by it", () => {
    mkdirSync(home, { recursive: true });
    writeFileSync(tmpName(), "left by a crash");
    registerFilm({ dir: film("a", "alpha"), definition }, home);
    assert.deepEqual(dirs(), [join(tmp, "a")]);
    assert.equal(existsSync(tmpName()), false);
  });

  test("removes its temp file when the rename fails, so the next write is not blocked", () => {
    mkdirSync(enginePaths(home).registry, { recursive: true });
    assert.throws(() => writeRegistry([], home));
    assert.equal(existsSync(tmpName()), false);
    rmSync(enginePaths(home).registry, { recursive: true });
    writeRegistry([], home);
    assert.deepEqual(dirs(), []);
    assert.deepEqual(readdirSync(home).sort(), ["films.json"]);
  });

  test("replaces a symlinked registry instead of writing through it", () => {
    mkdirSync(home, { recursive: true });
    const outside = join(tmp, "outside.json");
    writeFileSync(outside, JSON.stringify({ films: [] }));
    symlinkSync(outside, enginePaths(home).registry);
    registerFilm({ dir: film("a", "alpha"), definition }, home);
    assert.equal(readFileSync(outside, "utf8"), JSON.stringify({ films: [] }));
    assert.equal(lstatSync(enginePaths(home).registry).isSymbolicLink(), false);
  });
});

describe("a registry that cannot be read", () => {
  test("says which file and why", () => {
    mkdirSync(enginePaths(home).registry, { recursive: true });
    assert.throws(
      () => registeredWithId("hashmap", home),
      /film registry .*films\.json cannot be read/,
    );
  });

  test("says so when it is not JSON", () => {
    mkdirSync(home, { recursive: true });
    writeFileSync(enginePaths(home).registry, "{ half");
    assert.throws(() => registeredWithId("hashmap", home), /cannot be read/);
  });

  const bad: [string, string][] = [
    ["a null entry", '{"films":[null]}'],
    ["an entry whose dir is a number", '{"films":[{"dir":5}]}'],
    ["an entry with no valid definition", '{"films":[{"dir":"/x","definition":{"mode":"nope"}}]}'],
    ["an entry whose dir is relative", JSON.stringify({ films: [{ dir: "films/a", definition }] })],
  ];
  for (const [name, text] of bad) {
    test(`names the file and the entry for ${name}`, () => {
      mkdirSync(home, { recursive: true });
      writeFileSync(enginePaths(home).registry, text);
      assert.throws(
        () => registeredWithId("hashmap", home),
        /film registry .*films\.json has a bad entry, films\[0\]/,
      );
    });
  }

  test("refuses a registry that is a symlink to nothing, leaving the link as it is", () => {
    mkdirSync(home, { recursive: true });
    const nowhere = join(tmp, "moved", "films.json");
    symlinkSync(nowhere, enginePaths(home).registry);
    assert.throws(
      () => registerFilm({ dir: film("a", "alpha"), definition }, home),
      /film registry .*films\.json is a symlink that leads nowhere/,
    );
    assert.equal(lstatSync(enginePaths(home).registry).isSymbolicLink(), true);
    assert.equal(existsSync(nowhere), false);
  });
});

describe("isSymlink", () => {
  test("is true for a symlink, one to nothing included, and false for a file or nothing", () => {
    const file = join(tmp, "file");
    writeFileSync(file, "x");
    symlinkSync(file, join(tmp, "to-file"));
    symlinkSync(join(tmp, "moved"), join(tmp, "to-nothing"));
    assert.deepEqual(
      ["to-file", "to-nothing", "file", "absent"].map((name) => isSymlink(join(tmp, name))),
      [true, true, false, false],
    );
  });
});

describe("a registered film whose film.json is a named pipe", () => {
  test("is named, and blocks neither a lookup nor another film's registration", async () => {
    const piped = join(tmp, "piped");
    mkdirSync(piped);
    makePipe(join(piped, "film.json"));
    const good = film("good", "alpha");
    writeRegistry([{ dir: piped, definition }], home);
    const said: string[] = [];
    const found = await neverWaits(join(piped, "film.json"), () => {
      registerFilm({ dir: good, definition }, home);
      return registeredWithId("alpha", home, (m) => said.push(m));
    });
    assert.equal(found, good);
    assert.match(said.join("\n"), /piped.*film\.json is not a file but a named pipe/);
  });
});

describe("a registered film whose id cannot be read", () => {
  const big = " ".repeat(1024 * 1024 + 1);
  for (const [name, spoil, why] of [
    ["is over the size limit", (at: string) => writeFileSync(at, big), /larger than 1 MiB/],
    ["has other hard links", (at: string) => linkSync(`${film("x", "x")}/film.json`, at), /copy/],
    ["is a folder", (at: string) => mkdirSync(at), /not a file but a folder/],
    ["is not JSON", (at: string) => writeFileSync(at, "{"), /is not JSON/],
  ] as const) {
    test(`is named when its film.json ${name}`, () => {
      const bad = join(tmp, "bad");
      mkdirSync(bad);
      spoil(join(bad, "film.json"));
      writeRegistry([{ dir: bad, definition }], home);
      const said: string[] = [];
      assert.equal(
        registeredWithId("alpha", home, (m) => said.push(m)),
        undefined,
      );
      assert.match(said.join("\n"), why);
    });
  }

  test("says nothing of a folder that is gone", () => {
    writeRegistry([{ dir: join(tmp, "gone"), definition }], home);
    const said: string[] = [];
    registeredWithId("alpha", home, (m) => said.push(m));
    assert.deepEqual(said, []);
  });
});

describe("readFilmId while a folder is swapped under it", () => {
  test("does not take the id of a file outside the film", () => {
    const dir = film("swapped", "mine");
    mkdirSync(join(dir, "sub"));
    renameSync(join(dir, "film.json"), join(dir, "sub", "film.json"));
    symlinkSync("sub/film.json", join(dir, "film.json"));
    const outside = film("outside", "stolen");
    assert.deepEqual(readFilmId(dir), { id: "mine" });
    const got = readFilmId(dir, () => {
      renameSync(join(dir, "sub"), join(dir, "was"));
      symlinkSync(outside, join(dir, "sub"));
    });
    assert.equal(got.id, undefined);
    assert.match(got.why ?? "", /resolves outside the film folder/);
  });
});

describe("what the registry says of a film", () => {
  test("holds no control character or text-direction mark, and is cut", () => {
    const bad = join(tmp, `bad\u001b[31m\n\u202E${"x".repeat(200)}`);
    mkdirSync(bad);
    writeFileSync(join(bad, "film.json"), "{");
    writeRegistry([{ dir: bad, definition }], home);
    const said: string[] = [];
    registeredWithId("alpha", home, (m) => said.push(m));
    assert.doesNotMatch(said[0] ?? "", /[\p{Cc}\p{Bidi_Control}]/u);
    assert.ok((said[0]?.length ?? 0) <= 300);
  });
});
