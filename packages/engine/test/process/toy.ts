/**
 * The two-stage toy graph (research, then concept, each closed by a gate), loaded from JSON as a
 * film loads its own, and a film to run it on: a fresh journal and film folder per test.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ApiError, ProcessMode } from "@framevise/spec";
import { type Journal, openJournal } from "../../src/journal/index.ts";
import { openProcess, type Process, RefusalError } from "../../src/process/index.ts";

export const FILM = "toy";

/** The toy graph as data, in the given mode. */
export function toy(mode: ProcessMode = "film"): unknown {
  const raw = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "toy.json"), "utf8"));
  return { ...raw, mode };
}

export interface Rig {
  journal: Journal;
  dir: string;
  journalPath: string;
  process(mode?: ProcessMode): Process;
  /** Closes the journal and opens it again, as a restarted engine does. */
  restart(): void;
}

/** Runs `fn` with a journal and a film folder in a fresh temp folder, then removes it. */
export async function withFilm(fn: (rig: Rig) => void | Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "fv-process-"));
  const dir = join(root, "films", FILM);
  mkdirSync(dir, { recursive: true });
  const journalPath = join(root, "user", "journal.sqlite");
  const rig: Rig = {
    journal: openJournal(journalPath),
    dir,
    journalPath,
    process: (mode = "film") =>
      openProcess({ journal: rig.journal, film: FILM, dir, definition: toy(mode) }),
    restart: () => {
      rig.journal.close();
      rig.journal = openJournal(journalPath);
    },
  };
  try {
    await fn(rig);
  } finally {
    rig.journal.close();
    rmSync(root, { recursive: true, force: true });
  }
}

/** Everything the journal and the projection hold for the toy film, to show a refusal wrote nothing. */
export function snapshot(rig: Rig) {
  const j = rig.journal;
  return {
    stages: j.stages(FILM),
    gates: j.gates(FILM),
    decisions: j.decisions(FILM),
    approvals: j.approvals(FILM),
    notes: j.notes(FILM),
    projection: projection(rig.dir),
  };
}

/** Every projected file, by its path in the film folder, with its text. */
export function projection(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const folder of ["decisions", "notes"]) {
    if (!existsSync(join(dir, folder))) continue;
    for (const name of readdirSync(join(dir, folder)).sort()) {
      files[`${folder}/${name}`] = readFileSync(join(dir, folder, name), "utf8");
    }
  }
  return files;
}

/** Asserts `fn` is refused with `want` (a subset of the ApiError body) and writes nothing. */
export function assertRefused(rig: Rig, fn: () => unknown, want: Partial<ApiError>): ApiError {
  const before = snapshot(rig);
  let body: ApiError | undefined;
  assert.throws(fn, (e) => {
    assert.ok(e instanceof RefusalError, `expected a RefusalError, got ${e}`);
    body = e.body;
    return true;
  });
  assert.ok(body);
  for (const [key, value] of Object.entries(want)) {
    assert.deepEqual(body[key as keyof ApiError], value, `refusal ${key}`);
  }
  assert.deepEqual(snapshot(rig), before, "a refusal writes nothing");
  return body;
}
