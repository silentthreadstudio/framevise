/** `POST /v0/films/new`: the film it makes and registers, and what it refuses to write. */
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe } from "node:test";
import { DEFAULT_HYPERFRAMES_VERSION, DEFAULT_PAGE_VERSION } from "@framevise/spec";
import { openFilms } from "../../src/api/films.ts";
import { createApi } from "../../src/api/server.ts";
import { enginePaths, registerFilm } from "../../src/client/index.ts";
import { readFilm } from "../../src/film/index.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { type Journal, openJournal } from "../../src/journal/index.ts";
import { test } from "../helpers/spawning.ts";

const quiet = () => {};

let tmp: string;
let root: string;
let home: string;
let journal: Journal;
let api: ReturnType<typeof createApi>;

beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "fv-new-")));
  root = join(tmp, "films");
  home = join(tmp, "home");
  mkdirSync(home);
  journal = openJournal(enginePaths(home).journal);
  restart();
});
afterEach(() => {
  journal.close();
  rmSync(tmp, { recursive: true, force: true });
});

/** A new in-process API on this home, holding no film yet, as a restarted engine does. */
function restart() {
  const films = openFilms({
    journal,
    registry: enginePaths(home).registry,
    onProjectionError: quiet,
    log: quiet,
  });
  const info = { protocol: 0 as const, version: "0.0.0", pid: process.pid };
  const page = { origin: "http://127.0.0.1:1", token: "t" };
  api = createApi({ info, journal, films, home, page, log: quiet, earlierFilms: true });
}

/** Sends one request to the running API. */
async function call(path: string, body: unknown) {
  const response = await api(
    new Request(`http://engine/v0/${path}`, { method: "POST", body: JSON.stringify(body) }),
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

const make = (over: Record<string, unknown> = {}) =>
  call("films/new", { slug: "demo", root, ...over });

const registry = () => {
  const file = enginePaths(home).registry;
  if (!existsSync(file)) return [];
  return (JSON.parse(readFileSync(file, "utf8")) as { films: { dir: string }[] }).films;
};

async function refused(over: Record<string, unknown>, message: RegExp) {
  const before = registry().length;
  const r = await make(over);
  assert.equal(r.status, 422, JSON.stringify(r.body));
  assert.equal(r.body.error, "validation");
  assert.match(String(r.body.message), message);
  assert.equal(registry().length, before);
}

describe("POST /v0/films/new", () => {
  test("makes a valid 9:16 film with the user's words and next returns research", async () => {
    const idea = "\uFEFFMi idea:\r\n\tun film sobre hash maps  \n\n";
    const r = await make({ idea });
    const dir = join(root, "demo");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body, { film: "demo", dir });
    assert.deepEqual(readdirSync(dir).sort(), ["film.json", "idea.md"]);
    assert.deepEqual(readFileSync(join(dir, "idea.md")), Buffer.from(idea, "utf8"));
    const { film } = readFilm(dir);
    assert.equal(film.id, "demo");
    assert.deepEqual(Object.keys(film.formats), ["9x16"]);
    assert.equal(film.timeline, undefined);
    assert.equal(film.sources, undefined);
    assert.deepEqual(
      registry().map((f) => f.dir),
      [dir],
    );
    const next = await call("next", { film: dir });
    assert.equal(next.body.stage, "research", JSON.stringify(next.body));
  });

  for (const [format, w, h] of [
    ["16x9", 1920, 1080],
    ["9x16", 1080, 1920],
    ["1x1", 1080, 1080],
    ["4x5", 1080, 1350],
  ] as const) {
    test(`asked for ${format}, makes a film with that format alone`, async () => {
      const r = await make({ format });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const { film } = readFilm(join(root, "demo"));
      assert.deepEqual(Object.keys(film.formats), [format]);
      const made = film.formats[format];
      assert.deepEqual([made?.w, made?.h], [w, h]);
      assert.deepEqual(made?.safe.action, { x: 0, y: 0, w, h });
      assert.ok("composition" in film);
      assert.deepEqual(Object.keys(film.composition.roots), [format]);
      const next = await call("next", { film: join(root, "demo") });
      assert.equal(next.body.stage, "research", JSON.stringify(next.body));
    });
  }

  test("has framevise draw the film's pages itself, and HyperFrames only when asked to", async () => {
    const pins = [];
    for (const [slug, pages] of [["plain"], ["own", "own"], ["older", "hyperframes"]] as const) {
      const r = await make({ slug, ...(pages ? { pages } : {}) });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      pins.push(readFilm(join(root, slug)).film.runners);
    }
    assert.deepEqual(pins, [
      { page: DEFAULT_PAGE_VERSION },
      { page: DEFAULT_PAGE_VERSION },
      { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
    ]);
  });

  test("a 4:5 film holds text to a phone's floor and keeps the feed's frame clear", async () => {
    assert.equal((await make({ format: "4x5" })).status, 200);
    const made = readFilm(join(root, "demo")).film.formats["4x5"];
    assert.deepEqual(made?.floors, { textPx: 50, labelCapPx: 50 });
    assert.deepEqual(made?.safe.title, { x: 75.6, y: 75.6, w: 928.8, h: 1198.8 });
    assert.deepEqual(made?.safe.captions, { x: 75.6, y: 1074.4, w: 928.8, h: 200 });
    assert.equal(made?.safe.decorationBelowY, undefined);
  });

  test("takes an empty folder that is there already", async () => {
    mkdirSync(join(root, "demo"), { recursive: true });
    assert.equal((await make()).status, 200);
  });

  test("refuses a second film of the same slug, in this root or another, naming it", async () => {
    assert.equal((await make()).status, 200);
    await refused({}, /demo/);
    await refused({ root: join(tmp, "elsewhere") }, /film id demo is registered already/);
    assert.equal(existsSync(join(tmp, "elsewhere")), false);
  });

  test("refuses a slug the journal holds a history for", async () => {
    journal.appendGate("demo", { gate_id: "demo.research", stage: "research", status: "pending" });
    await refused({}, /journal already holds a film demo/);
    assert.equal(existsSync(root), false);
  });

  test("refuses a folder that is not empty, or a file, and leaves it alone", async () => {
    mkdirSync(join(root, "demo"), { recursive: true });
    writeFileSync(join(root, "demo", "mine.txt"), "x");
    await refused({}, /demo already exists and is not an empty folder/);
    assert.deepEqual(readdirSync(join(root, "demo")), ["mine.txt"]);
    writeFileSync(join(root, "other"), "x");
    await refused({ slug: "other" }, /other already exists and is not an empty folder/);
  });

  test("refuses a symlink at the film's name, writing nothing outside the root", async () => {
    mkdirSync(root);
    mkdirSync(join(tmp, "outside"));
    symlinkSync(join(tmp, "outside"), join(root, "demo"));
    await refused({}, /demo is a symlink/);
    assert.deepEqual(readdirSync(join(tmp, "outside")), []);
    symlinkSync(join(tmp, "nowhere"), join(root, "gone"));
    await refused({ slug: "gone" }, /symlink that leads nowhere/);
  });

  test("refuses a film inside a registered film's folder", async () => {
    assert.equal((await make()).status, 200);
    await refused({ slug: "inner", root: join(root, "demo") }, /inside the registered film folder/);
    assert.equal(existsSync(join(root, "demo", "inner")), false);
  });

  test("refuses a bad slug, root, driver or control character at the boundary", async () => {
    const hostile = [
      { slug: "../up" },
      { slug: "a/b" },
      { slug: "Demo" },
      { slug: "a\n" },
      { root: "relative" },
      { root: `${tmp}/a\u0007` },
      { driver: "voice" },
    ];
    for (const over of hostile) {
      const r = await make(over);
      assert.equal(r.status, 422, JSON.stringify(over));
    }
    assert.deepEqual(registry(), []);
    assert.equal(existsSync(root), false);
  });

  test("removes what it wrote when the film cannot be registered", async () => {
    mkdirSync(`${enginePaths(home).registry}.${process.pid}.tmp/held`, { recursive: true });
    const r = await make({ root: join(tmp, "deep", "films") });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.equal(existsSync(join(tmp, "deep")), false);
  });

  test("takes a slug of 116 characters, and refuses a longer one by naming it", async () => {
    const longest = "a".repeat(116);
    assert.equal((await make({ slug: longest })).status, 200);
    assert.equal((await call("next", { film: join(root, longest) })).body.stage, "research");
    for (const length of [117, 300]) {
      const slug = "b".repeat(length);
      await refused({ slug }, new RegExp(`^the slug ${slug} is too long`));
      assert.equal(existsSync(join(root, slug)), false);
    }
  });

  test("refuses a film inside a registered folder since moved behind a symlink", async () => {
    assert.equal((await make()).status, 200);
    renameSync(root, join(tmp, "moved"));
    symlinkSync(join(tmp, "moved"), root);
    await refused({ slug: "inner", root: join(root, "demo") }, /inside the registered film folder/);
    assert.equal(existsSync(join(root, "demo", "inner")), false);
  });
});

describe("POST /v0/films/new on the slug of a film whose folder is gone", () => {
  const wrong = () => join(tmp, "wrong", "demo");
  const held = () =>
    new RegExp(`held by the film registered at ${wrong()}, .*put it back, or choose another slug`);
  const next = async (dir: string) => (await call("next", { film: dir })).body.stage;

  /** Makes `demo` under `wrong/`, maybe has the engine load it, then deletes its folder. */
  async function lose(load: boolean) {
    assert.equal((await make({ root: join(tmp, "wrong") })).status, 200);
    if (load) assert.equal(await next(wrong()), "research");
    rmSync(wrong(), { recursive: true });
  }

  for (const [when, load] of [
    ["the engine has loaded", true],
    ["is only registered", false],
  ] as const) {
    test(`is refused in another root and the same one when the film ${when}`, async () => {
      await lose(load);
      await refused({}, held());
      assert.equal(existsSync(root), false);
      await refused({ root: join(tmp, "wrong") }, held());
      assert.equal(existsSync(wrong()), false);
      restart();
      await refused({}, held());
    });
  }

  test("is refused when only film.json is gone", async () => {
    await lose(false);
    mkdirSync(wrong());
    await refused({}, held());
  });

  test("is refused while loaded, whatever the lost folder was called", async () => {
    const dir = join(tmp, "elsewhere");
    mkdirSync(dir);
    writeFileSync(join(dir, "film.json"), JSON.stringify({ id: "demo" }));
    registerFilm({ dir, definition: stageGraph() }, home);
    assert.equal(await next(dir), "research");
    rmSync(dir, { recursive: true });
    await refused({}, /held by the film registered at .*elsewhere, .*choose another slug/);
  });

  test("leaves another slug free", async () => {
    await lose(true);
    assert.equal((await make({ slug: "demo-2" })).status, 200);
    assert.equal(await next(join(root, "demo-2")), "research");
  });
});
