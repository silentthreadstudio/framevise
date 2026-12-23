/**
 * `POST /v0/import` while other requests arrive, on the made-up lab: the engine keeps answering
 * them while an import copies the lab, and while one runs it refuses a second import of the same
 * film id, or into a folder that nests with its own (the verifier's DEBT-13 r3 nested-undo and
 * interleave probes, kept as tests): a failed import's undo never removes another's film.
 */
import assert from "node:assert/strict";
import {
  appendFileSync,
  closeSync,
  existsSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe } from "node:test";
import { writeMiniLab } from "../film/mini-lab.ts";
import { test } from "../helpers/spawning.ts";
import { type ImportHome, importHome } from "./import-home.ts";

let h: ImportHome;
beforeEach(() => {
  h = importHome();
});
afterEach(() => h.done());

describe("POST /v0/import runs alongside other requests", () => {
  test("answers another request before a running import is done", async () => {
    const api = h.engine();
    let imported = false;
    const running = api("import", { from: h.lab, to: h.target }).then((r) => {
      imported = true;
      return r;
    });
    const other = await api("status", { film: h.target });
    assert.equal(imported, false, "the import finished before the other request was answered");
    assert.ok(other.status >= 400 && other.status < 500, JSON.stringify(other.body));
    const r = await running;
    assert.equal(r.status, 200, JSON.stringify(r.body));
  });
});

/**
 * A second lab, `coatcheck`, that is slow (a 16 MB beat file) and fails late: its last manifest
 * line names a file outside it, so its undo runs after its copies.
 */
function slowFailingLab(): string {
  const made = writeMiniLab(join(h.tmp, "repo2")).lab;
  const lab = join(dirname(made), "coatcheck");
  renameSync(made, lab);
  const fd = openSync(join(lab, "beats", "b2-turn", "big.bin"), "w");
  ftruncateSync(fd, 16 * 1024 * 1024);
  closeSync(fd);
  const manifest = join(lab, "manifest.jsonl");
  writeFileSync(manifest, readFileSync(manifest, "utf8").replaceAll(made, lab));
  const outside = join(h.tmp, "outside.txt");
  writeFileSync(outside, "outside");
  appendFileSync(
    manifest,
    `${JSON.stringify({ files: [outside], time: "2026-12-18T00:00:00Z" })}\n`,
  );
  return lab;
}

/**
 * Starts the failing import B into `bTo`, then imports the mini lab A into `aTo` while B runs.
 * Whatever A is answered, a 200 must keep its folder once B's undo is done.
 */
async function overlap(bTo: string, aTo: string) {
  const api = h.engine();
  const b = api("import", { from: slowFailingLab(), to: bTo });
  const a = await api("import", { from: h.lab, to: aTo });
  const rb = await b;
  assert.equal(rb.status, 422, JSON.stringify(rb.body));
  if (a.status === 200) assert.ok(existsSync(join(aTo, "film.json")), "B's undo removed A's film");
  return a;
}

/** A folder and a symlink to it, for naming one folder two ways. */
function alias(): { real: string; link: string } {
  const real = join(h.tmp, "real");
  mkdirSync(real);
  symlinkSync(real, join(h.tmp, "alias"));
  return { real, link: join(h.tmp, "alias") };
}

const nested = (a: { status: number; body: Record<string, unknown> }) => {
  assert.equal(a.status, 409, JSON.stringify(a.body));
  assert.equal(a.body.error, "out_of_order");
  assert.match(String(a.body.message), /is running already, and .* holds it or lies inside it/);
  assert.deepEqual(h.registered(), []);
  assert.equal(h.journalRows("hashmap"), 0);
};

describe("POST /v0/import keeps one writer per film id and per folder", () => {
  test("refuses a second import of the same film id while the first runs", async () => {
    const api = h.engine();
    const running = api("import", { from: h.lab, to: h.target });
    const other = join(h.tmp, "films", "other");
    const second = await api("import", { from: h.lab, to: other });
    assert.equal(second.status, 409, JSON.stringify(second.body));
    assert.equal(second.body.error, "out_of_order");
    assert.match(String(second.body.message), /import of film hashmap is running already/);
    const first = await running;
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual(h.registered(), [first.body.dir]);
  });

  test("refuses a target inside a running import's folder that the import made", async () => {
    const outer = join(h.tmp, "films", "outer");
    nested(await overlap(outer, join(outer, "inner")));
  });

  test("refuses a target inside a running import's folder that was there, empty", async () => {
    const outer = join(h.tmp, "films", "outer");
    mkdirSync(outer, { recursive: true });
    nested(await overlap(outer, join(outer, "inner")));
  });

  test("refuses a target inside a running import's folder named through a symlink", async () => {
    const { real, link } = alias();
    nested(await overlap(join(real, "outer"), join(link, "outer", "inner")));
  });

  test("refuses a running import's own folder named through a symlink", async () => {
    const { real, link } = alias();
    nested(await overlap(join(real, "t"), join(link, "t")));
  });

  test("refuses a target that holds a running import's folder", async () => {
    const outer = join(h.tmp, "films", "outer");
    nested(await overlap(join(outer, "inner"), outer));
  });

  test("lets a sibling import finish and keep its film when the other one fails", async () => {
    const a = await overlap(join(h.tmp, "new", "b"), join(h.tmp, "new", "a"));
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.deepEqual(h.registered(), [a.body.dir]);
    assert.ok(existsSync(join(h.tmp, "new", "a", "film.json")));
  });

  test("refuses a target inside a registered film's folder", async () => {
    const api = h.engine();
    const first = await api("import", { from: h.lab, to: h.target });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const link = join(h.tmp, "film-link");
    symlinkSync(h.target, link);
    const inner = await api("import", { from: slowFailingLab(), to: join(link, "inner") });
    assert.equal(inner.status, 422, JSON.stringify(inner.body));
    assert.match(String(inner.body.message), /lies inside the registered film folder/);
    assert.ok(existsSync(join(h.target, "film.json")));
    assert.equal(existsSync(join(h.target, "inner")), false);
  });
  test("refuses a running import's own folder named in another letter case", async (t) => {
    // On a case-sensitive volume, Out and out are two folders.
    if (!existsSync(h.tmp.toUpperCase())) return t.skip("the temp folder is case-sensitive");
    nested(await overlap(join(h.tmp, "films", "Out"), join(h.tmp, "films", "out")));
  });
});
