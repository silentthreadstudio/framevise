/** `framevise import` end to end on the made-up lab: a thin client over the engine's import. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { ImportResponse } from "@framevise/spec";
import { readFilm } from "../../src/film/index.ts";
import { cliImport } from "./cli.ts";
import { SELECTOR, writeMiniLab } from "./mini-lab.ts";

describe("framevise import", () => {
  test("imports the lab into a registered film and prints the gates and warnings", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "fv-cli-import-"));
    try {
      const { lab } = writeMiniLab(join(tmp, "repo"));
      const out = join(tmp, "films", "hashmap");
      const run = await cliImport(lab, out, join(tmp, "home"));
      assert.equal(run.code, 0, `${JSON.stringify(run.json)} ${run.stderr}`);
      const answer = ImportResponse.parse(run.json);
      const decided = answer.gates.filter((g) => g.status === "decided");
      assert.equal(decided.length, 4);
      for (const g of decided) assert.equal(g.decision.source, "imported");
      assert.ok(answer.warnings.some((w) => w.file === SELECTOR.file && w.line === SELECTOR.line));
      assert.equal(readFilm(out).film.id, "hashmap");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("answers a refusal with exit 4 when the target is the lab itself", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "fv-cli-import-"));
    try {
      const { lab } = writeMiniLab(join(tmp, "repo"));
      const run = await cliImport(lab, lab, join(tmp, "home"));
      assert.equal(run.code, 4, JSON.stringify(run.json));
      assert.equal((run.json as { error?: string }).error, "validation");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
