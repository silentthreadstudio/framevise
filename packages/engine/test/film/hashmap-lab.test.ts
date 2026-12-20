/**
 * Local-only: `framevise import` on the real hash map (T13's acceptance). The lab is private, so
 * this suite skips unless FV_HASHMAP_LAB points at its `projects/hashmap` folder. The film is
 * written to a temp folder outside the repo and removed afterwards; nothing from the lab is copied
 * into the repo, and the lab is only read.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { ImportResponse } from "@framevise/spec";
import { checkSync } from "../../src/checks/index.ts";
import { buildCues } from "../../src/cues/index.ts";
import { type FilmFolder, readFilm } from "../../src/film/index.ts";
import { readManifest } from "../../src/manifest/index.ts";
import { cliImport } from "./cli.ts";

const LAB = process.env.FV_HASHMAP_LAB ?? "";
const present = LAB !== "" && existsSync(join(LAB, "film", "edl.md"));
const skip = present
  ? false
  : "set FV_HASHMAP_LAB to the lab's projects/hashmap folder to run the hash map import";
const REPO = resolve(import.meta.dirname, "..", "..", "..", "..");

describe("framevise import on the hash map (local-only)", () => {
  let tmp = "";
  let out = "";
  let answer: ImportResponse;
  let folder: FilmFolder;

  before(async () => {
    if (!present) return;
    tmp = mkdtempSync(join(tmpdir(), "fv-hashmap-import-"));
    out = join(tmp, "films", "hashmap");
    const run = await cliImport(LAB, out, join(tmp, "home"));
    assert.equal(run.code, 0, `${JSON.stringify(run.json).slice(0, 2000)} ${run.stderr}`);
    answer = ImportResponse.parse(run.json);
    folder = readFilm(out);
  });
  after(() => {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  });

  test("the imported folder validates against the Film Spec, outside the repo", { skip }, () => {
    assert.equal(folder.film.id, "hashmap");
    assert.ok("beats" in folder.film && folder.film.beats.length === 10);
    assert.ok(relative(REPO, out).startsWith(".."), `${out} is outside ${REPO}`);
    assert.equal(folder.film.deliverables, undefined, "no burned-in captions");
  });

  test("b6's typeSum keeps its time per format, with 16:9's as its single time", { skip }, () => {
    assert.deepEqual(folder.beats["b6-collision"]?.cues.typeSum, {
      t: 0.92,
      formats: { "16x9": { t: 0.92 }, "9x16": { t: 1.12 }, "1x1": { t: 1.12 } },
    });
  });

  test("the three recorded approvals are decided gates with source imported, in order", {
    skip,
  }, () => {
    const decided = answer.gates.filter((g) => g.status === "decided");
    assert.deepEqual(
      decided.map((g) => g.gate_id),
      ["hashmap.concept", "hashmap.styleframes", "hashmap.beat"],
    );
    for (const g of decided) assert.equal(g.decision.source, "imported");
    const ats = decided.map((g) => (g.status === "decided" ? g.decision.at : ""));
    assert.deepEqual([...ats].sort(), ats);
    const voice = answer.gates.find((g) => g.gate_id === "hashmap.voice");
    assert.equal(voice?.status, "skipped", "decision 90 did not approve the local voice");
    assert.equal(
      answer.gates.find((g) => g.gate_id === "hashmap.film"),
      undefined,
      "the film gate stays open",
    );
  });

  test("the lab's 10 manifest lines are valid asset rows with credits as numbers", { skip }, () => {
    const rows = readManifest(out);
    const lab = rows.filter((a) => /lab's manifest\.jsonl, line \d+/.test(a.source?.note ?? ""));
    assert.equal(lab.length, 10);
    for (const a of lab) assert.equal(typeof a.cost.credits, "number");
    assert.equal(rows.length, answer.assets);
  });

  test("the warning names anim.js's text selector by file and line", { skip }, () => {
    const flagged = answer.warnings
      .filter((w) => w.code === "text-selector")
      .map((w) => `${w.file}:${w.line}`);
    assert.ok(flagged.includes("beats/b4-find/assets/anim.js:153"), flagged.join("\n"));
  });

  test("every word trigger names its word, and the sync check passes against the word", {
    skip,
  }, () => {
    assert.ok("beats" in folder.film);
    const triggers = Object.values(folder.beats).flatMap((b) => Object.entries(b.triggers));
    assert.equal(triggers.length, 60);
    const marks = triggers.filter(([, t]) => "mark" in t);
    assert.equal(marks.length, 59, "all but `voice ends`");
    for (const [name, t] of marks) {
      assert.ok("mark" in t && Math.abs(t.offset ?? 0) <= 1 / 30, `${name} within a frame`);
    }
    const { table, issues } = buildCues({
      film: folder.film,
      beats: folder.beats,
      words: folder.words,
    });
    assert.deepEqual(issues, []);
    const sync = checkSync({ film: folder.film, table, words: folder.words });
    assert.deepEqual(
      sync.findings.filter((f) => !f.ok).map((f) => `${f.subject}: ${f.message}`),
      [],
    );
  });
});
