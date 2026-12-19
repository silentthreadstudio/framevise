/**
 * The projection (D3, S9): decisions and notes written into the film folder, rebuilt from the
 * journal alone, so deleting it and projecting again gives the same bytes.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { project } from "../../src/gates/index.ts";
import { assertRefused, FILM, type Rig, withFilm } from "../process/toy.ts";

const RESEARCH = `${FILM}.research`;

/** Every projected file, by its path in the film folder, with its text. */
function projection(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const folder of ["decisions", "notes"]) {
    if (!existsSync(join(dir, folder))) continue;
    for (const name of readdirSync(join(dir, folder)).sort()) {
      files[`${folder}/${name}`] = readFileSync(join(dir, folder, name), "utf8");
    }
  }
  return files;
}

/** A film with a gate sent back once and then approved, and two notes, one of them changed. */
function decidedFilm(rig: Rig) {
  const p = rig.process();
  const note = { id: "n1", kind: "frame", where: { time: 1.5 }, text: "the stamp lands late" };
  p.putNote({ ...note, state: "open" });
  p.putNote({ id: "n2", kind: "text", where: {}, text: "cite it", state: "open" });
  p.submit("research");
  p.openGate("research");
  const changes = p.decide(RESEARCH, "changes", "cite the 2019 figure").decision;
  p.submit("research");
  p.openGate("research");
  const approve = p.decide(RESEARCH, "approve").decision;
  p.putNote({ ...note, state: "ready", fix: "beats/b1/index.html" });
  return { changes, approve };
}

describe("projection", () => {
  test("writes each gate with its decisions, and each note's latest state", () =>
    withFilm((rig) => {
      const { changes, approve } = decidedFilm(rig);
      const files = projection(rig.dir);
      assert.deepEqual(Object.keys(files), [
        "decisions/research.json",
        "notes/n1.json",
        "notes/n2.json",
      ]);
      assert.deepEqual(JSON.parse(files["decisions/research.json"] ?? ""), {
        gate_id: RESEARCH,
        stage: "research",
        status: "decided",
        decisions: [changes, approve],
      });
      assert.equal(JSON.parse(files["notes/n1.json"] ?? "").state, "ready");
      assert.equal(statSync(join(rig.dir, "decisions", "research.json")).mode & 0o222, 0);
    }));

  test("deleting the projection and projecting again regenerates it identically", () =>
    withFilm((rig) => {
      decidedFilm(rig);
      const before = projection(rig.dir);
      rmSync(join(rig.dir, "decisions"), { recursive: true });
      rmSync(join(rig.dir, "notes"), { recursive: true });
      rig.restart();
      project(rig.journal, FILM, rig.dir);
      assert.deepEqual(projection(rig.dir), before);
    }));

  test("removes a JSON file the journal does not hold", () =>
    withFilm((rig) => {
      decidedFilm(rig);
      const before = projection(rig.dir);
      writeFileSync(join(rig.dir, "decisions", "forged.json"), "{}\n");
      project(rig.journal, FILM, rig.dir);
      assert.deepEqual(projection(rig.dir), before);
    }));

  test("records a lab skip with its reason", () =>
    withFilm((rig) => {
      const p = rig.process("lab");
      p.submit("research");
      p.submit("concept");
      assert.deepEqual(JSON.parse(projection(rig.dir)["decisions/research.json"] ?? ""), {
        gate_id: RESEARCH,
        stage: "research",
        status: "skipped",
        reason: "lab",
        decisions: [],
      });
    }));

  test("refuses a note id that would name a path outside notes/", () =>
    withFilm((rig) => {
      const p = rig.process();
      const note = { id: "../escape", kind: "text", where: {}, text: "x", state: "open" };
      assertRefused(rig, () => p.putNote(note), { error: "validation" });
    }));
});
