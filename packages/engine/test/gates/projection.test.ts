/**
 * The projection (D3, S9): decisions and notes written into the film folder, rebuilt from the
 * journal alone, so deleting it and projecting again gives the same bytes.
 */
import assert from "node:assert/strict";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { project } from "../../src/gates/index.ts";
import { openProcess, RefusalError } from "../../src/process/index.ts";
import { assertRefused, FILM, projection, type Rig, toy, withFilm } from "../process/toy.ts";

const RESEARCH = `${FILM}.research`;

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

/** Every file and folder under `dir`, each file with its text: what a refusal must leave alone. */
function tree(dir: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .sort()
      .map((path) => {
        const full = join(dir, path);
        return [path, statSync(full).isFile() ? readFileSync(full, "utf8") : "/"];
      }),
  );
}

/** A folder outside the film holding the owner's own files, by names the projection would use. */
function outside(rig: Rig): string {
  const dir = join(rig.dir, "..", "..", "outside");
  mkdirSync(dir);
  writeFileSync(join(dir, "important.json"), "mine\n");
  writeFileSync(join(dir, "research.json"), "mine too\n");
  writeFileSync(join(dir, "n1.json"), "and mine\n");
  return dir;
}

const refusedLink = (name: string) => (e: unknown) =>
  e instanceof RefusalError && e.message.includes(`${name} is a link`);

describe("projection into a film with links", () => {
  for (const name of ["decisions", "notes"]) {
    test(`refuses ${name}/ linked to a folder outside, touching nothing there`, () =>
      withFilm((rig) => {
        decidedFilm(rig);
        const away = outside(rig);
        const before = tree(away);
        rmSync(join(rig.dir, name), { recursive: true });
        symlinkSync(away, join(rig.dir, name));
        assert.throws(() => project(rig.journal, FILM, rig.dir), refusedLink(name));
        assert.deepEqual(tree(away), before);
      }));
  }

  test("refuses a chain of links that ends outside", () =>
    withFilm((rig) => {
      decidedFilm(rig);
      const away = outside(rig);
      const before = tree(away);
      rmSync(join(rig.dir, "decisions"), { recursive: true });
      symlinkSync(away, join(rig.dir, "hop"));
      symlinkSync("hop", join(rig.dir, "decisions"));
      assert.throws(() => project(rig.journal, FILM, rig.dir), refusedLink("decisions"));
      assert.deepEqual(tree(away), before);
    }));

  test("deletes through no link, one that stays inside the film included", () =>
    withFilm((rig) => {
      decidedFilm(rig);
      mkdirSync(join(rig.dir, "docs"));
      writeFileSync(join(rig.dir, "docs", "keep.json"), "{}\n");
      rmSync(join(rig.dir, "decisions"), { recursive: true });
      symlinkSync("docs", join(rig.dir, "decisions"));
      assert.throws(() => project(rig.journal, FILM, rig.dir), refusedLink("decisions"));
      assert.deepEqual(tree(join(rig.dir, "docs")), { "keep.json": "{}\n" });
    }));

  test("refuses research.json linked to a file outside, leaving that file", () =>
    withFilm((rig) => {
      decidedFilm(rig);
      const away = join(outside(rig), "important.json");
      rmSync(join(rig.dir, "decisions", "research.json"));
      symlinkSync(away, join(rig.dir, "decisions", "research.json"));
      assert.throws(() => project(rig.journal, FILM, rig.dir), refusedLink("research.json"));
      assert.equal(readFileSync(away, "utf8"), "mine\n");
    }));

  for (const [name, to] of [
    ["stray.json", "important.json"],
    ["stray.json", "."],
    ["stray.json", "nowhere"],
    [".research.json.tmp", "important.json"],
  ] as const) {
    test(`removes the link ${name} to ${to} outside, leaving its target, and goes on`, () =>
      withFilm((rig) => {
        decidedFilm(rig);
        const projected = projection(rig.dir);
        const away = outside(rig);
        const before = tree(away);
        symlinkSync(join(away, to), join(rig.dir, "decisions", name));
        project(rig.journal, FILM, rig.dir);
        assert.deepEqual(readdirSync(join(rig.dir, "decisions")), ["research.json"]);
        assert.deepEqual(projection(rig.dir), projected);
        assert.deepEqual(tree(away), before);
      }));
  }

  test("keeps the decision in the journal and says why the copy was not written", () =>
    withFilm((rig) => {
      const errors: unknown[] = [];
      const away = outside(rig);
      const before = tree(away);
      const p = openProcess({
        journal: rig.journal,
        film: FILM,
        dir: rig.dir,
        definition: toy(),
        onProjectionError: (e) => errors.push(e),
      });
      p.submit("research");
      p.openGate("research");
      rmSync(join(rig.dir, "decisions"), { recursive: true });
      // The link arrives after the folder was written: a pull, say.
      symlinkSync(away, join(rig.dir, "decisions"));
      p.decide(RESEARCH, "approve");
      assert.equal(rig.journal.decisions(FILM).length, 1);
      assert.equal(errors.length, 1);
      assert.match(
        (errors[0] as Error).message,
        /decisions is a link; framevise writes and deletes nothing through it: remove the link$/,
      );
      assert.deepEqual(tree(away), before);
    }));

  test("projects a film reached through a link to its own folder", () =>
    withFilm((rig) => {
      decidedFilm(rig);
      const before = projection(rig.dir);
      rmSync(join(rig.dir, "decisions"), { recursive: true });
      const alias = join(rig.dir, "..", "alias");
      symlinkSync(rig.dir, alias);
      project(rig.journal, FILM, alias);
      assert.deepEqual(projection(rig.dir), before);
    }));
});
