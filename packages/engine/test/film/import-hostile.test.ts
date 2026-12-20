/**
 * `importHashmap` on hostile lab layouts, made-up lab only (the verifier's T13 r5 race probe and
 * r6 hostile-lab probe, kept as tests): nothing from outside the lab lands in the film, whether a
 * symlink sits there before the import or flips in while it runs, and a refused import leaves no
 * folder behind.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  existsSync,
  linkSync,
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
import { afterEach, beforeEach, describe, test } from "node:test";
import { importHashmap } from "../../src/film/index.ts";
import { RefusalError } from "../../src/process/index.ts";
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
    timeout: 120_000,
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
      child.kill("SIGKILL");
    }
  });

  test("leaks nothing while a process flips a lab folder to a symlink, in 400 imports", {
    timeout: 120_000,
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
      for (let run = 0; run < 400; run++) {
        const to = join(tmp, "out", String(run));
        // A refusal is fine here (the folder is briefly gone or a symlink); a leak is not.
        await importHashmap({ from: lab, to }).catch(() => undefined);
        leaked.push(...leaks(to).map((p) => `${run}/${p}`));
        rmSync(to, { recursive: true, force: true });
      }
      assert.deepEqual(leaked, []);
    } finally {
      child.kill("SIGKILL");
    }
  });

  test("skips a file removed while the lab is read, in 200 imports", {
    timeout: 120_000,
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
      const raw: string[] = [];
      for (let run = 0; run < 200; run++) {
        const to = join(tmp, "out", String(run));
        // A refusal is fine (the file can vanish after it was checked); a raw error is not.
        await importHashmap({ from: lab, to }).catch((e: unknown) => {
          if (!(e instanceof RefusalError))
            raw.push(`${run}: ${e instanceof Error ? e.message : e}`);
        });
        rmSync(to, { recursive: true, force: true });
      }
      assert.deepEqual(raw, []);
    } finally {
      child.kill("SIGKILL");
    }
  });
});
