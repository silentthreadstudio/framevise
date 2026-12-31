/** Where a new film goes, in the order that counts, and that one that exists is found where it is. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { framevise as run, stopEngine } from "../core/helpers.ts";
import { type Rig, withRig } from "../install/helpers.ts";
import { test } from "../spawning.ts";

/** Runs framevise in `cwd` with a HOME and an engine home of the test's own. */
async function withPlaces(
  fn: (rig: Rig, call: (args: string[], cwd: string) => ReturnType<typeof run>) => Promise<void>,
) {
  await withRig(async (rig) => {
    const engine = join(realpathSync(rig.root), "e");
    mkdirSync(engine);
    const call = (args: string[], cwd: string) => {
      const { HOME, PATH } = process.env;
      Object.assign(process.env, { HOME: rig.home, PATH: `${rig.bin}:/usr/bin:/bin` });
      try {
        return run([...args, "--json"], cwd, engine);
      } finally {
        Object.assign(process.env, { HOME, PATH });
      }
    };
    try {
      await fn(rig, call);
    } finally {
      await stopEngine(engine);
    }
  });
}

const installed = async (done: ReturnType<typeof run>) => {
  const { code, stdout } = await done;
  assert.equal(code, 0, stdout);
};

test("a folder that is named comes first", () =>
  withPlaces(async ({ project, root }, call) => {
    await installed(call(["install", "--host", "claude"], project));
    const named = join(root, "named");
    await installed(call(["new", "one", "--dir", named], project));
    assert.ok(existsSync(join(named, "one", "film.json")));
  }));

test("then the folder framevise is installed in, also from a folder below", () =>
  withPlaces(async ({ project, home }, call) => {
    await installed(call(["install", "--host", "claude", "--scope", "user"], project));
    await installed(call(["install", "--host", "claude", "--scope", "project"], project));
    const deep = join(project, "src");
    mkdirSync(deep);
    await installed(call(["new", "two"], deep));
    assert.ok(existsSync(join(project, "two", "film.json")));
    assert.equal(existsSync(join(home, "Framevise")), false);
  }));

for (const scope of ["user", "folder"]) {
  test(`else ~/Framevise, never the other project it is typed in (${scope})`, () =>
    withPlaces(async ({ project, home }, call) => {
      await installed(call(["install", "--host", "claude", "--scope", scope], project));
      await installed(call(["new", "three"], project));
      const film = join(home, "Framevise", "three");
      assert.ok(existsSync(join(film, "film.json")));
      assert.equal(existsSync(join(project, "three")), false);
      const inside = await call(["next"], film);
      assert.equal(inside.code, 0, inside.stdout);
      const named = await call(["next", "--film", film], project);
      assert.equal(named.code, 0, named.stdout);
    }));
}

test("a film that lies in another project is found there after an install for the user", () =>
  withPlaces(async ({ project }, call) => {
    await installed(call(["new", "old"], project));
    await installed(call(["install", "--host", "claude", "--scope", "user"], project));
    for (const cwd of [project, join(project, "old")]) {
      const next = await call(["next"], cwd);
      assert.equal(next.code, 0, next.stdout);
    }
  }));
