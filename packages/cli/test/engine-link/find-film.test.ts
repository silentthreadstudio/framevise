/** What `next` and `status` say in a folder that is no film: the films in it, or how to start one. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enginePaths } from "@framevise/engine/client";
import { findFilm } from "../../src/engine-link/index.ts";
import { framevise, withRig } from "../core/helpers.ts";
import { test } from "../spawning.ts";

function withFolder(fn: (folder: string) => void): void {
  const folder = mkdtempSync(join(tmpdir(), "fv-find-"));
  try {
    fn(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function film(folder: string, ...path: string[]): string {
  const dir = join(folder, ...path);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "film.json"), "{}");
  return dir;
}

/** The refusal `findFilm` gives from `cwd`. */
function refusal(cwd: string): string {
  try {
    findFilm(undefined, cwd);
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error(`a film was found from ${cwd}`);
}

test("with no film around, it names framevise new", () =>
  withFolder((folder) => {
    mkdirSync(join(folder, "notes"));
    assert.match(refusal(folder), /no film\.json.*framevise new <slug>/);
  }));

test("films in direct subfolders are named with the --film to pass", () =>
  withFolder((folder) => {
    film(folder, "b-side");
    film(folder, "a film");
    const said = refusal(folder);
    assert.match(said, /pass --film='a film' or --film=b-side$/);
    assert.ok(!said.includes("framevise new"), said);
  }));

test("a film two folders down, or behind a link, is not named", () =>
  withFolder((folder) => {
    withFolder((elsewhere) => {
      const outside = film(elsewhere, "outside");
      symlinkSync(outside, join(folder, "linked"));
      mkdirSync(join(folder, "half"));
      symlinkSync(join(outside, "film.json"), join(folder, "half", "film.json"));
      film(folder, "deep", "er");
      assert.match(refusal(folder), /framevise new/);
    });
  }));

test("of many films, five are named and the rest counted", () =>
  withFolder((folder) => {
    for (let i = 1; i <= 8; i++) film(folder, `film-${i}`);
    const said = refusal(folder);
    assert.equal(said.match(/--film/g)?.length, 5, said);
    assert.match(said, /3 more/);
  }));

test("a folder name is escaped, and one the CLI would refuse is left out", () =>
  withFolder((folder) => {
    film(folder, 'say "hi"');
    film(folder, "cut\u202eneg");
    const said = refusal(folder);
    assert.ok(said.includes(`--film='say "hi"'`), said);
    assert.ok(!said.includes("neg"), said);
    assert.ok(!said.includes("\u202e"), said);
  }));

test("status beside a film names it and starts no engine", () =>
  withRig(async ({ root, home }) => {
    const run = await framevise(["status", "--json"], join(root, "films"), home);
    assert.equal(run.code, 2, run.stdout);
    assert.match((run.json as { message: string }).message, /--film=toy/);
    assert.equal(existsSync(enginePaths(home).lock), false);
  }));

test("next beside an earlier film asks the engine for the last one worked on, and names it", () =>
  withRig(async ({ root, home }) => {
    const run = await framevise(["next", "--json"], join(root, "films"), home);
    assert.equal(run.code, 2, run.stdout);
    assert.match((run.json as { message: string }).message, /--film=toy/);
  }));
