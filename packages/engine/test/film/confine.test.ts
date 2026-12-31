/**
 * The guard on what framevise writes and deletes in a film folder. Every case works in temp
 * folders it makes: a film, and an "outside" folder a link may lead to.
 */
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { discardFolder, filmPath } from "../../src/film/confine.ts";
import { RefusalError } from "../../src/process/index.ts";

let root: string;
let film: string;
let away: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fv-confine-")));
  film = join(root, "film");
  away = join(root, "outside");
  mkdirSync(join(film, "assets"), { recursive: true });
  mkdirSync(away);
  writeFileSync(join(away, "mine.txt"), "mine");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const refused = (message: RegExp) => (e: unknown) =>
  e instanceof RefusalError && e.body.error === "validation" && message.test(e.message);

describe("filmPath", () => {
  test("gives the path under the film's real folder, made or not", () => {
    assert.equal(filmPath(film, "a/b/c.json"), join(film, "a", "b", "c.json"));
    symlinkSync(film, join(root, "alias"));
    assert.equal(filmPath(join(root, "alias"), "assets"), join(film, "assets"));
  });

  test("refuses a link at any level, saying what to do", () => {
    symlinkSync(away, join(film, "assets", "out"));
    for (const path of ["assets/out", "assets/out/mine.txt", "assets/out/new/file"]) {
      assert.throws(
        () => filmPath(film, path),
        refused(/assets\/out is a link; .*nothing through it: remove the link$/),
        path,
      );
    }
  });

  test("refuses a link to a file, to nothing or back on itself", () => {
    symlinkSync(join(away, "mine.txt"), join(film, "file"));
    symlinkSync(join(root, "nowhere"), join(film, "dangling"));
    symlinkSync("loop", join(film, "loop"));
    assert.throws(() => filmPath(film, "file"), refused(/file is a link.*: remove the link$/));
    assert.throws(() => filmPath(film, "dangling"), refused(/dangling is a link/));
    assert.throws(() => filmPath(film, "loop/x"), refused(/loop is a link/));
  });

  test("gives a link itself, to delete it, only when it is the last name", () => {
    symlinkSync(away, join(film, "assets", "out"));
    const itself = { linkItself: true };
    assert.equal(filmPath(film, "assets/out", itself), join(film, "assets", "out"));
    assert.throws(() => filmPath(film, "assets/out/mine.txt", itself), refused(/out is a link/));
  });

  test("follows a link that stays inside the film only where the caller says so", () => {
    symlinkSync("assets", join(film, "near"));
    assert.throws(() => filmPath(film, "near/x"), refused(/near is a link/));
    assert.equal(filmPath(film, "near/x", { insideLinks: true }), join(film, "assets", "x"));
  });

  test("never follows a link out of the film, a chain or a link to nothing included", () => {
    symlinkSync(away, join(film, "hop"));
    symlinkSync("hop", join(film, "chain"));
    symlinkSync(join(root, "nowhere"), join(film, "dangling"));
    for (const path of ["hop/x", "chain/x", "dangling/x"]) {
      assert.throws(
        () => filmPath(film, path, { insideLinks: true }),
        refused(/is a link that leads outside the film/),
        path,
      );
    }
  });

  test("refuses a path that leaves the film by its spelling", () => {
    for (const path of ["..", "../outside/mine.txt", "assets/../../outside", away]) {
      assert.throws(() => filmPath(film, path), refused(/is not in the film folder/), path);
    }
  });
});

describe("discardFolder", () => {
  test("removes nothing from a folder that became a link", () => {
    symlinkSync(away, join(root, "made"));
    assert.throws(
      () => discardFolder({ dir: join(root, "made"), made: undefined }),
      refused(/made is a link/),
    );
    assert.ok(existsSync(join(away, "mine.txt")));
  });

  test("removes the folder and the ones above it that were made for it", () => {
    const dir = join(root, "new", "deep", "demo");
    const made = mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "film.json"), "{}");
    discardFolder({ dir, made });
    assert.equal(existsSync(join(root, "new")), false);
    assert.ok(existsSync(film));
  });

  test("keeps a folder above it once something else is in it", () => {
    const dir = join(root, "new", "deep", "demo");
    const made = mkdirSync(dir, { recursive: true });
    writeFileSync(join(root, "new", "other.txt"), "other");
    discardFolder({ dir, made });
    assert.equal(existsSync(join(root, "new", "deep")), false);
    assert.ok(existsSync(join(root, "new", "other.txt")));
  });

  test("empties a folder that was there before, following no link in it", () => {
    symlinkSync(away, join(film, "link"));
    discardFolder({ dir: film, made: undefined });
    assert.deepEqual(readdirSync(film), []);
    assert.ok(existsSync(join(away, "mine.txt")));
  });
});
