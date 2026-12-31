/** `framevise new`, run as the binary against a temp engine home: its film, notes and refusals. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enginePaths } from "@framevise/engine/client";
import { framevise, withRig } from "../core/helpers.ts";
import { test } from "../spawning.ts";

test("new then next gives the first stage, and a second new is refused", () =>
  withRig(async ({ root, home }) => {
    const words = "A film about hash maps.\nDry, nocturnal.\n";
    writeFileSync(join(root, "words.txt"), words);
    const args = ["new", "demo", "--idea", "words.txt", "--dir", join(root, "out"), "--json"];
    const made = await framevise(args, root, home);
    assert.equal(made.code, 0, made.stdout);
    const dir = join(realpathSync(root), "out", "demo");
    const { film, dir: at, now } = made.json as { film: string; dir: string; now: unknown };
    assert.deepEqual([film, at], ["demo", dir]);
    assert.equal(readFileSync(join(dir, "idea.md"), "utf8"), words);
    const next = await framevise(["next", "--json"], dir, home);
    assert.equal(next.code, 0, next.stdout);
    assert.equal((next.json as { step: string }).step, "intent");
    // The step's clock went on between the two commands.
    const { clock: ran, ...answer } = next.json as { clock: { limit: number } };
    const { clock: began, ...first } = now as { clock: { limit: number } };
    assert.deepEqual([answer, ran.limit], [first, began.limit]);

    const again = await framevise(args, root, home);
    assert.equal(again.code, 4, again.stdout);
    assert.match((again.json as { message: string }).message, /demo/);
  }));

test("new --format starts the film with that format alone", () =>
  withRig(async ({ root, home }) => {
    const made = await framevise(["new", "tall", "--format", "4x5", "--json"], root, home);
    assert.equal(made.code, 0, made.stdout);
    const film = JSON.parse(readFileSync(join(root, "tall", "film.json"), "utf8"));
    assert.deepEqual(Object.keys(film.formats), ["4x5"]);
  }));

test("new --title gives the film the name people read", () =>
  withRig(async ({ root, home }) => {
    const args = ["new", "on-friday", "--title", "We launch on Friday", "--json"];
    const made = await framevise(args, root, home);
    assert.equal(made.code, 0, made.stdout);
    const film = JSON.parse(readFileSync(join(root, "on-friday", "film.json"), "utf8"));
    assert.deepEqual([film.id, film.title], ["on-friday", "We launch on Friday"]);
  }));

test("new --pages hyperframes starts a film whose pages HyperFrames draws", () =>
  withRig(async ({ root, home }) => {
    const pins = [];
    for (const [slug, ...pages] of [["own"], ["older", "--pages", "hyperframes"]] as const) {
      const made = await framevise(["new", slug, ...pages, "--json"], root, home);
      assert.equal(made.code, 0, made.stdout);
      const film = JSON.parse(readFileSync(join(root, slug, "film.json"), "utf8"));
      pins.push(Object.keys(film.runners));
    }
    assert.deepEqual(pins, [["page"], ["hyperframes"]]);
  }));

test("new refuses the slug of a loaded film whose folder was deleted", () =>
  withRig(async ({ root, home }) => {
    const first = ["new", "loaded", "--dir", "wrong", "--json"];
    assert.equal((await framevise(first, root, home)).code, 0);
    const dir = join(root, "wrong", "loaded");
    assert.equal((await framevise(["next", "--json"], dir, home)).code, 0);
    rmSync(dir, { recursive: true });
    const second = await framevise(["new", "loaded", "--dir", "right", "--json"], root, home);
    assert.equal(second.code, 4, second.stdout);
    assert.match(
      (second.json as { message: string }).message,
      /wrong\/loaded.*choose another slug/,
    );
    assert.equal(existsSync(join(root, "right")), false);
  }));

test("new defaults to the current folder and says in plain lines what comes now", () =>
  withRig(async ({ root, home }) => {
    const made = await framevise(["new", "spoken"], root, home);
    assert.equal(made.code, 0, made.stdout);
    assert.match(made.stdout, /^Made in .*spoken\.\nVideo spoken\. Step: Intent\.\n/);
    assert.equal(existsSync(join(root, "spoken", "idea.md")), false);
  }));

test("new makes the film beside .claude from any folder below, and never in a hidden one", () =>
  withRig(async ({ root, home }) => {
    const skill = join(root, "work", ".claude", "skills", "fv-intent");
    const below = join(root, "work", "notes");
    for (const dir of [skill, below, join(root, "work", ".fv")])
      mkdirSync(dir, { recursive: true });
    writeFileSync(join(root, "work", ".fv", "install.json"), "{}");
    const work = join(realpathSync(root), "work");
    for (const [slug, from] of [
      ["one", skill],
      ["two", below],
    ] as const) {
      const made = await framevise(["new", slug], from, home);
      assert.equal(made.code, 0, made.stdout);
      const where = made.stdout.split("\n")[0];
      assert.equal(where, `Made in ${join(work, slug)}, not in the folder you are in now.`);
      const next = await framevise(["next"], from, home);
      assert.match(next.stdout, new RegExp(`^Video ${slug}\\. Step: Intent\\.`));
    }
    const hidden = await framevise(["new", "three", "--dir", ".", "--json"], skill, home);
    assert.equal(hidden.code, 2);
    assert.match((hidden.json as { message: string }).message, /is hidden.*leave --dir out/);
    // Without an install too.
    const other = join(root, "other", ".claude", "skills");
    mkdirSync(other, { recursive: true });
    assert.equal((await framevise(["new", "four"], other, home)).code, 0);
    assert.ok(existsSync(join(root, "other", "four", "film.json")));
  }));

test("new refuses bad arguments with exit 2 before any engine starts", () =>
  withRig(async ({ root, home }) => {
    writeFileSync(join(root, "latin1.txt"), Buffer.from([0x63, 0x61, 0x66, 0xe9]));
    const controlled = join(root, "a\u202eb");
    mkdirSync(controlled);
    const cases: [string[], string?][] = [
      [["new"]],
      [["new", "../up"]],
      [["new", "a\u0007b"]],
      [["new", "demo", "--driver", "voice"]],
      [["new", "demo", "--dir", ""]],
      [["new", "demo", "--format", "4x3"]],
      [["new", "demo", "--format", ""]],
      [["new", "demo", "--pages", "mine"]],
      [["new", "demo", "--title", ""]],
      [["new", "demo", "--title", "x".repeat(81)]],
      [["new", "demo", "--film", root]],
      [["new", "demo", "--after", "Old Film"]],
      [["new", "demo", "--after", "old", "--dir", "out"]],
      [["new", "demo", "--idea", "missing.txt"]],
      [["new", "demo", "--idea", root]],
      [["new", "demo", "--idea", "latin1.txt"]],
      [["new", "demo"], controlled],
    ];
    for (const [args, cwd] of cases) {
      const run = await framevise([...args, "--json"], cwd ?? root, home);
      assert.equal(run.code, 2, `${JSON.stringify(args)}: ${run.stdout}`);
    }
    assert.equal(existsSync(join(root, "demo")), false);
    assert.equal(existsSync(enginePaths(home).lock), false);
  }));
