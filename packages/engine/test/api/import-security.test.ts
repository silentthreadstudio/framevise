/**
 * `POST /v0/import`'s confinement and path refusals, on the made-up lab and never the private one
 * (the verifier's r3 probes, kept as tests): a symlinked target, parent or lab file never leads a
 * write into the lab or a copy out of it, bad paths are a 4xx, and import is not on the gate page.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe } from "node:test";
import { ImportResponse } from "@framevise/spec";
import { API_MAX_BODY, serve } from "../../src/api/index.ts";
import { enginePaths } from "../../src/client/index.ts";
import { test } from "../helpers/spawning.ts";
import { type ImportHome, importHome, quiet } from "./import-home.ts";

const SECRET = "TOP-SECRET-OUTSIDE-THE-LAB";

let h: ImportHome;
beforeEach(() => {
  h = importHome();
});
afterEach(() => h.done());

/** Every path under `dir`, sorted: a lab listing taken before and after an import must match. */
function listing(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" }).sort();
}

/** The files under `dir` whose bytes hold the secret. */
function leaks(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return listing(dir).filter((p) => {
    try {
      return readFileSync(join(dir, p)).includes(SECRET);
    } catch {
      return false;
    }
  });
}

/** A file outside the lab holding the secret. */
function secret(): string {
  const path = join(h.tmp, "secret.txt");
  writeFileSync(path, SECRET);
  return path;
}

/** Points the first effect of beat b1-open at `file`. */
function effectFile(file: string): void {
  const path = join(h.lab, "beats/b1-open/sfx.json");
  const sfx = JSON.parse(readFileSync(path, "utf8"));
  sfx.events[0].file = file;
  writeFileSync(path, JSON.stringify(sfx));
}

describe("POST /v0/import confines the lab and the target on real paths", () => {
  test("refuses a target that is a symlink to a folder inside the lab", async () => {
    mkdirSync(join(h.lab, "inner"));
    const before = listing(h.lab);
    symlinkSync(join(h.lab, "inner"), join(h.tmp, "link"));
    const r = await h.engine()("import", { from: h.lab, to: join(h.tmp, "link") });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.deepEqual(listing(h.lab), before);
  });

  test("refuses a target whose parent is a symlink to the lab", async () => {
    const before = listing(h.lab);
    symlinkSync(h.lab, join(h.tmp, "plink"));
    const r = await h.engine()("import", { from: h.lab, to: join(h.tmp, "plink", "newfilm") });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.deepEqual(listing(h.lab), before);
  });

  test("refuses a target inside the lab named in another letter case", async (t) => {
    const upper = join(dirname(h.lab), "HASHMAP");
    if (!existsSync(upper)) return t.skip("the temp folder is on a case-sensitive volume");
    const before = listing(h.lab);
    const r = await h.engine()("import", { from: h.lab, to: join(upper, "out") });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.match(String(r.body.message), /outside the lab/);
    assert.deepEqual(listing(h.lab), before);
  });

  test("refuses a target that is a dangling symlink into the lab, with a 4xx", async () => {
    const before = listing(h.lab);
    symlinkSync(join(h.lab, "newdir"), join(h.tmp, "dangling"));
    const r = await h.engine()("import", { from: h.lab, to: join(h.tmp, "dangling") });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.match(String(r.body.message), /symlink that leads nowhere/);
    assert.deepEqual(listing(h.lab), before);
  });

  test("refuses a target whose parent is a dangling symlink into the lab, with a 4xx", async () => {
    const before = listing(h.lab);
    symlinkSync(join(h.lab, "newdir"), join(h.tmp, "dangling"));
    const r = await h.engine()("import", { from: h.lab, to: join(h.tmp, "dangling", "film") });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.deepEqual(listing(h.lab), before);
  });

  test("refuses a lab reached through a symlink when the target is inside the real lab", async () => {
    const before = listing(h.lab);
    symlinkSync(h.lab, join(h.tmp, "hashmap"));
    const r = await h.engine()("import", { from: join(h.tmp, "hashmap"), to: join(h.lab, "out") });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.deepEqual(listing(h.lab), before);
  });
});

describe("POST /v0/import copies nothing out of the lab through a symlink", () => {
  test("refuses a manifest line whose file is a symlink to a file outside the lab", async () => {
    unlinkSync(join(h.lab, "art", "queue.png"));
    symlinkSync(secret(), join(h.lab, "art", "queue.png"));
    const r = await h.engine()("import", { from: h.lab, to: h.target });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.match(String(r.body.message), /manifest\.jsonl line 1 .*symlink/);
    assert.deepEqual(leaks(join(h.tmp, "films")), []);
    assert.equal(existsSync(h.target), false);
  });

  test("leaves out an effect whose sound is a symlink to a file outside the lab", async () => {
    unlinkSync(join(h.lab, "beats", "b1-open", "audio", "tick.wav"));
    mkdirSync(join(h.lab, "sfxlinks"));
    symlinkSync(secret(), join(h.lab, "sfxlinks", "tick.wav"));
    effectFile("sfxlinks/tick.wav");
    const r = await h.engine()("import", { from: h.lab, to: h.target });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(leaks(h.target), []);
    const warnings = ImportResponse.parse(r.body).warnings;
    assert.ok(warnings.some((w) => w.code === "missing-sound" && /symlink/.test(w.message)));
  });

  test("leaves out a stage document that is a symlink to a file outside the lab", async () => {
    unlinkSync(join(h.lab, "notes.md"));
    symlinkSync(secret(), join(h.lab, "notes.md"));
    const r = await h.engine()("import", { from: h.lab, to: h.target });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(leaks(h.target), []);
    const warnings = ImportResponse.parse(r.body).warnings;
    assert.ok(warnings.some((w) => w.code === "missing-document" && /notes\.md/.test(w.message)));
  });

  test("leaves out an effect whose sound climbs out of the lab repo with ..", async () => {
    secret();
    effectFile("../../../secret.txt");
    const r = await h.engine()("import", { from: h.lab, to: h.target });
    assert.deepEqual(leaks(h.target), []);
    const warnings = ImportResponse.parse(r.body).warnings;
    assert.ok(warnings.some((w) => w.code === "missing-sound"));
  });

  test("refuses a manifest line naming a file outside the lab by absolute path", async () => {
    const lines = readFileSync(join(h.lab, "manifest.jsonl"), "utf8").split("\n");
    const first = JSON.parse(lines[0] ?? "{}");
    first.files = [secret()];
    lines[0] = JSON.stringify(first);
    writeFileSync(join(h.lab, "manifest.jsonl"), lines.join("\n"));
    const r = await h.engine()("import", { from: h.lab, to: h.target });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.deepEqual(leaks(join(h.tmp, "films")), []);
    assert.equal(existsSync(h.target), false);
  });
});

describe("POST /v0/import refuses bad paths with a 4xx", () => {
  const cases: [string, (lab: string) => Record<string, string>][] = [
    ["a NUL byte in to", (lab) => ({ from: lab, to: "/tmp/fv\0x" })],
    ["a NUL byte in from", () => ({ from: "/tmp/fv\0lab", to: "/tmp/fv-out-never" })],
    ["a relative from", () => ({ from: "lab", to: "/tmp/fv-out-never" })],
    ["a relative to", () => ({ from: "/tmp", to: "out" })],
    ["an extra key", () => ({ from: "/tmp", to: "/tmp/x", home: "/tmp/evil" })],
  ];
  for (const [name, body] of cases) {
    test(`refuses ${name}`, async () => {
      const r = await h.engine()("import", body(h.lab));
      assert.equal(r.status, 422, JSON.stringify(r.body));
      assert.equal(r.body.error, "validation");
    });
  }

  test("refuses a target whose ancestor is a file", async () => {
    writeFileSync(join(h.tmp, "afile"), "x");
    const r = await h.engine()("import", { from: h.lab, to: join(h.tmp, "afile", "out") });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.match(String(r.body.message), /afile is not a folder/);
  });

  test("refuses a target under a folder it cannot search, naming that folder", async () => {
    const locked = join(h.tmp, "locked");
    mkdirSync(join(locked, "sub"), { recursive: true });
    chmodSync(locked, 0o000);
    try {
      const r = await h.engine()("import", { from: h.lab, to: join(locked, "sub", "film") });
      assert.equal(r.status, 422, JSON.stringify(r.body));
      assert.match(String(r.body.message), /locked cannot be searched \(EACCES\)/);
    } finally {
      chmodSync(locked, 0o700);
    }
  });

  test("never resolves a relative target against the engine's working folder", async () => {
    const cwd = process.cwd();
    const work = join(h.tmp, "engine-cwd");
    mkdirSync(work);
    process.chdir(work);
    try {
      const r = await h.engine()("import", { from: h.lab, to: "rel-film" });
      assert.equal(r.status, 422, JSON.stringify(r.body));
    } finally {
      process.chdir(cwd);
    }
    assert.equal(existsSync(join(work, "rel-film")), false);
  });
});

describe("the real engine keeps import off its gate page", () => {
  test("caps the import body and answers import only on the socket", async () => {
    const engineHome = join(h.tmp, "engine-home");
    const running = await serve({ home: engineHome, log: quiet });
    try {
      const paths = enginePaths(engineHome);
      const big = JSON.stringify({ from: "/tmp", to: `/tmp/${"a".repeat(API_MAX_BODY + 10)}` });
      const status = await new Promise<number>((done) => {
        const req = request(
          { socketPath: paths.socket, method: "POST", path: "/v0/import" },
          (res) => {
            res.resume();
            res.on("end", () => done(res.statusCode ?? 0));
          },
        );
        (req as unknown as { once(e: "error", l: () => void): void }).once("error", () => done(-1));
        req.end(big);
      });
      assert.ok(status === 413 || status === -1, `status ${status}`);
      const token = readFileSync(paths.token, "utf8");
      const page = await fetch(`http://127.0.0.1:${running.pagePort}/v0/import?token=${token}`, {
        method: "POST",
        body: JSON.stringify({ from: "/tmp", to: "/tmp/x" }),
      });
      await page.body?.cancel();
      assert.ok(page.status === 404 || page.status === 403, `status ${page.status}`);
    } finally {
      await running.stop();
    }
  });
});
