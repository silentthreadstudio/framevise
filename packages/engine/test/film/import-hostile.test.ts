/**
 * `importHashmap` on hostile lab layouts, made-up lab only (the verifier's T13 r5 race probe and
 * r6 hostile-lab probe, kept as tests): nothing from outside the lab lands in the film, whether a
 * symlink sits there before the import or flips in while it runs, and a refused import leaves no
 * folder behind.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  linkSync,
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
import { afterEach, beforeEach, describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { importHashmap } from "../../src/film/index.ts";
import { RefusalError } from "../../src/process/index.ts";
import { killAndWait } from "../helpers/child-exit.ts";
import { writeMiniLab } from "./mini-lab.ts";

const SECRET = "TOP-SECRET-OUTSIDE-THE-LAB";

let tmp: string;
let lab: string;
let outside: string;
let target: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "fv-hostile-"));
  lab = writeMiniLab(join(tmp, "repo")).lab;
  outside = join(tmp, "outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "secret.js"), `if (x.textContent === '${SECRET}') {}\n`);
  target = join(tmp, "films", "out");
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

/** The files under `dir` whose bytes hold the secret. */
function leaks(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((p) => {
    try {
      return readFileSync(join(dir, p)).includes(SECRET);
    } catch {
      return false;
    }
  });
}

const refusal = (e: unknown) => e instanceof RefusalError && e.body.error === "validation";

describe("importHashmap refuses a lab whose folders lead outside it", () => {
  const layouts: [string, () => void][] = [
    [
      "a beat folder that is a symlink to a folder outside",
      () => {
        renameSync(join(lab, "beats", "b2-turn"), join(outside, "b2"));
        writeFileSync(join(outside, "b2", "secret.js"), SECRET);
        symlinkSync(join(outside, "b2"), join(lab, "beats", "b2-turn"));
      },
    ],
    [
      "checks/ as a symlink to a folder outside",
      () => {
        rmSync(join(lab, "checks"), { recursive: true });
        symlinkSync(outside, join(lab, "checks"));
      },
    ],
    [
      "beats/ itself as a symlink to an outside copy",
      () => {
        renameSync(join(lab, "beats"), join(outside, "beats"));
        writeFileSync(join(outside, "beats", "b1-open", "secret.js"), SECRET);
        symlinkSync(join(outside, "beats"), join(lab, "beats"));
      },
    ],
    [
      "film/edl.md as a symlink to a file outside",
      () => {
        renameSync(join(lab, "film", "edl.md"), join(outside, "edl.md"));
        symlinkSync(join(outside, "edl.md"), join(lab, "film", "edl.md"));
      },
    ],
  ];
  for (const [name, layout] of layouts) {
    test(`refuses ${name}, leaving no folder`, async () => {
      layout();
      await assert.rejects(() => importHashmap({ from: lab, to: target }), refusal);
      assert.equal(existsSync(target), false);
      assert.deepEqual(leaks(join(tmp, "films")), []);
    });
  }
});

describe("importHashmap copies no hard-linked lab file", () => {
  test("leaves out a stage document hard-linked to a file outside the lab, with a warning", async () => {
    rmSync(join(lab, "notes.md"));
    linkSync(join(outside, "secret.js"), join(lab, "notes.md"));
    const { warnings } = await importHashmap({ from: lab, to: target });
    assert.deepEqual(leaks(target), []);
    assert.equal(existsSync(join(target, "research", "notes.md")), false);
    assert.ok(
      warnings.some(
        (w) => w.code === "missing-document" && /notes\.md has other hard links/.test(w.message),
      ),
    );
  });

  test("leaves out a beat file hard-linked to a file outside the lab, with a warning", async () => {
    linkSync(join(outside, "secret.js"), join(lab, "beats", "b1-open", "assets", "linked.js"));
    const { warnings } = await importHashmap({ from: lab, to: target });
    assert.deepEqual(leaks(target), []);
    assert.equal(existsSync(join(target, "beats", "b1-open", "assets", "linked.js")), false);
    const skipped = warnings.filter((w) => w.code === "hardlink-skipped");
    assert.deepEqual(
      skipped.map((w) => w.message),
      ["beats/b1-open/assets/linked.js has other hard links; it was not copied"],
    );
  });
});

describe("importHashmap copies from the file it checked", () => {
  test("leaks nothing while a process flips a lab file to a symlink, in 400 imports", {
    // About 6 s quiet, over 120 s on a loaded Mac; 400 imports are the least that catch a re-open.
    timeout: 300_000,
  }, async () => {
    const secret = join(tmp, "secret.txt");
    writeFileSync(secret, SECRET);
    // Flips notes.md between a plain file and a symlink to the secret, by atomic renames.
    const flipper = `
      const fs = require("fs"); const p = require("path");
      const [lab, secret] = process.argv.slice(-2);
      const doc = p.join(lab, "notes.md"), a = p.join(lab, ".a"), b = p.join(lab, ".b");
      for (;;) {
        try { fs.rmSync(a, { force: true }); fs.symlinkSync(secret, a); fs.renameSync(a, doc); } catch {}
        try { fs.writeFileSync(b, "# Notes"); fs.renameSync(b, doc); } catch {}
      }`;
    const child = spawn(process.execPath, ["-e", flipper, lab, secret], { stdio: "ignore" });
    try {
      await new Promise((ready) => setTimeout(ready, 200));
      let copied = 0;
      let skipped = 0;
      const leaked: string[] = [];
      const failed: string[] = [];
      for (let run = 0; run < 400; run++) {
        const to = join(tmp, "out", String(run));
        try {
          const { warnings } = await importHashmap({ from: lab, to });
          if (existsSync(join(to, "research", "notes.md"))) copied++;
          if (warnings.some((w) => w.code === "missing-document" && /notes\.md/.test(w.message))) {
            skipped++;
          }
        } catch (e) {
          failed.push(`${run}: ${e instanceof Error ? e.message : e}`);
        }
        leaked.push(...leaks(to).map((p) => `${run}/${p}`));
        rmSync(to, { recursive: true, force: true });
      }
      assert.deepEqual(leaked, []);
      assert.deepEqual(failed, []);
      assert.ok(
        copied > 0 && skipped > 0,
        `the race never flipped: ${copied} copied, ${skipped} skipped`,
      );
    } finally {
      await killAndWait(child);
    }
  });

  test("leaks nothing while a process flips a lab folder to a symlink, in 400 imports", {
    // About 3 s quiet, 100 s on a loaded Mac; 300 s is 3x the slowest node --test run seen.
    timeout: 300_000,
  }, async () => {
    // Flips beats/b1-open/assets between the real folder and a symlink to `outside` (which holds
    // a secret.js): O_NOFOLLOW guards only the last name, so the folder is checked after the open.
    const assets = join(lab, "beats", "b1-open", "assets");
    const flipper = `
      const fs = require("fs");
      const [assets, outside] = process.argv.slice(-2);
      const ra = assets + ".ra", sa = assets + ".sa";
      for (;;) {
        try { fs.renameSync(assets, ra); fs.rmSync(sa, { force: true }); fs.symlinkSync(outside, sa); fs.renameSync(sa, assets); } catch {}
        try { fs.unlinkSync(assets); fs.renameSync(ra, assets); } catch {}
      }`;
    const child = spawn(process.execPath, ["-e", flipper, assets, outside], { stdio: "ignore" });
    try {
      await new Promise((ready) => setTimeout(ready, 200));
      const leaked: string[] = [];
      const raw: string[] = [];
      let ok = 0;
      let refused = 0;
      for (let run = 0; run < 400; run++) {
        const to = join(tmp, "out", String(run));
        // A refusal is fine here (the folder is briefly gone or a symlink); a leak is not.
        await importHashmap({ from: lab, to }).then(
          () => ok++,
          (e: unknown) => {
            if (e instanceof RefusalError) refused++;
            else raw.push(`${run}: ${e instanceof Error ? e.message : e}`);
          },
        );
        leaked.push(...leaks(to).map((p) => `${run}/${p}`));
        rmSync(to, { recursive: true, force: true });
      }
      assert.deepEqual(leaked, []);
      assert.deepEqual(raw, []);
      assert.ok(ok > 0 && refused > 0, `the race never flipped: ${ok} ok, ${refused} refused`);
    } finally {
      await killAndWait(child);
    }
  });

  test("refuses, never fails raw, while a process flips a lab folder to a symlink loop", {
    // About 5 s quiet, 75 s on a loaded Mac; 300 s is 4x the slowest node --test run seen.
    timeout: 300_000,
  }, async () => {
    // Flips beats/b1-open/assets between the real folder and a symlink to itself, so the lstat of
    // a name listed in it can meet the loop (ELOOP, or EINVAL on macOS): about 1 in 1000 imports.
    const assets = join(lab, "beats", "b1-open", "assets");
    const flipper = `
      const fs = require("fs");
      const [assets] = process.argv.slice(-1);
      const ra = assets + ".ra";
      for (;;) {
        try { fs.renameSync(assets, ra); fs.symlinkSync(assets, assets); } catch {}
        try { fs.unlinkSync(assets); fs.renameSync(ra, assets); } catch {}
      }`;
    const child = spawn(process.execPath, ["-e", flipper, assets], { stdio: "ignore" });
    try {
      await new Promise((ready) => setTimeout(ready, 200));
      const raw: string[] = [];
      let looped = 0;
      for (let run = 0; run < 400; run++) {
        const to = join(tmp, "out", String(run));
        await importHashmap({ from: lab, to }).then(
          ({ warnings }) => {
            if (warnings.some((w) => /b1-open\/assets is a symlink/.test(w.message))) looped++;
          },
          (e: unknown) => {
            if (e instanceof RefusalError) looped++;
            else raw.push(`${run}: ${e instanceof Error ? e.message : e}`);
          },
        );
        rmSync(to, { recursive: true, force: true });
      }
      assert.deepEqual(raw, []);
      assert.ok(looped > 0, "the race never flipped: no import met the loop or a missing folder");
    } finally {
      await killAndWait(child);
    }
  });

  test("skips a file removed while the lab is read, in 200 imports or more", {
    // About 3 s quiet, 45 s on a loaded Mac; a rare race runs up to 2000 imports, not 200.
    timeout: 300_000,
  }, async () => {
    // Makes and removes a file in a beat folder over and over, so the copy lists it and then
    // finds it gone.
    const churn = `
      const fs = require("fs"); const p = require("path");
      const [folder] = process.argv.slice(-1);
      const file = p.join(folder, "churn.js");
      for (;;) {
        try { fs.writeFileSync(file, "// churn"); } catch {}
        try { fs.unlinkSync(file); } catch {}
      }`;
    const assets = join(lab, "beats", "b1-open", "assets");
    const child = spawn(process.execPath, ["-e", churn, assets], { stdio: "ignore" });
    try {
      await new Promise((ready) => setTimeout(ready, 200));
      const { raw, removed } = await importsWhile(/assets\/churn\.js was removed/);
      assert.deepEqual(raw, []);
      assert.ok(removed > 0, "the race never hit: no import found churn.js gone");
    } finally {
      await killAndWait(child);
    }
  });

  test("skips a folder removed while the lab is read, in 200 imports or more", {
    // About 3 s quiet, 42 s on a loaded Mac; a rare race runs up to 2000 imports, not 200.
    timeout: 300_000,
  }, async () => {
    // Makes a folder with a file in a beat folder and removes it whole, over and over, so the copy
    // finds the folder and then cannot list it.
    const churn = `
      const fs = require("fs"); const p = require("path");
      const [beat] = process.argv.slice(-1);
      const dir = p.join(beat, "churn");
      for (;;) {
        try { fs.mkdirSync(dir); fs.writeFileSync(p.join(dir, "a.js"), "// churn"); } catch {}
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
      }`;
    const child = spawn(process.execPath, ["-e", churn, join(lab, "beats", "b1-open")], {
      stdio: "ignore",
    });
    try {
      await new Promise((ready) => setTimeout(ready, 200));
      const { raw, removed } = await importsWhile(/b1-open\/churn\/ was removed/);
      assert.deepEqual(raw, []);
      assert.ok(removed > 0, "the race never hit: no import found churn/ gone as it listed it");
    } finally {
      await killAndWait(child);
    }
  });

  test("skips a beat subfolder renamed away while the lab is read, in 200 imports or more", {
    // About 3 s quiet, 40 s on a loaded Mac; a rare race runs up to 2000 imports, not 200.
    timeout: 300_000,
  }, async () => {
    // Renames beats/b1-open/assets out of the beat and back, over and over.
    const mover = `
      const fs = require("fs");
      const [assets, away] = process.argv.slice(-2);
      for (;;) {
        try { fs.renameSync(assets, away); } catch {}
        try { fs.renameSync(away, assets); } catch {}
      }`;
    const assets = join(lab, "beats", "b1-open", "assets");
    const away = join(lab, "beats", "assets-away");
    const child = spawn(process.execPath, ["-e", mover, assets, away], { stdio: "ignore" });
    try {
      await new Promise((ready) => setTimeout(ready, 200));
      const { raw, removed } = await importsWhile(/b1-open\/assets\/ was removed/);
      assert.deepEqual(raw, []);
      assert.ok(removed > 0, "the race never hit: no import found assets/ gone as it listed it");
    } finally {
      await killAndWait(child);
    }
  });
});

const sandboxed =
  process.platform === "darwin" &&
  spawnSync("sandbox-exec", ["-p", "(version 1)(allow default)", "/usr/bin/true"]).status === 0;

describe("importHashmap refuses a lab folder the system will not let it read", () => {
  test("refuses a folder whose contents the sandbox denies (EPERM), leaving no folder", {
    skip: sandboxed ? false : "needs macOS sandbox-exec",
    timeout: 60_000,
  }, () => {
    // Denies reading beats/b1-open/assets' contents but not its metadata, as macOS does for a
    // privacy-protected folder, and imports in a child process under that sandbox.
    const real = realpathSync(lab);
    const assets = join(real, "beats", "b1-open", "assets");
    const to = join(realpathSync(tmp), "films", "eperm");
    const url = (path: string) => pathToFileURL(join(import.meta.dirname, path)).href;
    const child = `
      const [film, proc, lab, to] = process.argv.slice(-4);
      Promise.all([import(film), import(proc)]).then(async ([{ importHashmap }, { RefusalError }]) => {
        const end = await importHashmap({ from: lab, to }).then(
          () => ({ ok: true }),
          (e) => ({ refusal: e instanceof RefusalError, message: String(e && e.message) }),
        );
        console.log(JSON.stringify(end));
      });`;
    const profile = `(version 1)(allow default)(deny file-read-data (subpath "${assets}"))`;
    const r = spawnSync(
      "sandbox-exec",
      [
        "-p",
        profile,
        process.execPath,
        "-e",
        child,
        url("../../src/film/index.ts"),
        url("../../src/process/index.ts"),
        real,
        to,
      ],
      { encoding: "utf8" },
    );
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "null"), {
      refusal: true,
      message: "beats/b1-open/assets cannot be listed (EPERM)",
    });
    assert.equal(existsSync(to), false);
  });
});

/**
 * Imports the lab 200 times, and on (up to 2000 times) until one import warns that a path matching
 * `gone` was removed while the lab was read, since a narrow race may hit only a few times in 200.
 * Returns the raw (non-refusal) errors and how many imports gave that warning.
 */
async function importsWhile(gone: RegExp): Promise<{ raw: string[]; removed: number }> {
  const raw: string[] = [];
  let removed = 0;
  for (let run = 0; run < 200 || (removed === 0 && run < 2000); run++) {
    const to = join(tmp, "out", String(run));
    // A refusal is fine (a path can vanish after it was checked); a raw error is not.
    await importHashmap({ from: lab, to }).then(
      ({ warnings }) => {
        if (warnings.some((w) => w.code === "removed-while-read" && gone.test(w.message)))
          removed++;
      },
      (e: unknown) => {
        if (!(e instanceof RefusalError)) raw.push(`${run}: ${e instanceof Error ? e.message : e}`);
      },
    );
    rmSync(to, { recursive: true, force: true });
  }
  return { raw, removed };
}
