/**
 * The projection (S9, D3): the journal's gates, decisions and notes for one film, written into its
 * folder so the film stays portable and agents can read them. Derived only from the journal: each
 * run rewrites `decisions/<gate-slug>.json` and `notes/<note-id>.json` and removes any other JSON
 * file there, so deleting the folders and projecting again gives the same bytes. Files are written
 * read-only; agents never edit them.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type GateDecisions, Slug } from "@framevise/spec";
import type { Journal } from "../journal/index.ts";
import { RefusalError } from "../process/refusal.ts";

/** A note id names its file, so it must be a slug: no `/`, `..` or anything else to escape with. */
export function assertNoteId(id: string): void {
  if (!Slug.safeParse(id).success) {
    throw new RefusalError({
      error: "validation",
      message: `note id ${JSON.stringify(id)} must be a slug`,
    });
  }
}

/** Rewrites the film's `decisions/` and `notes/` folders under `dir` from the journal. */
export function project(journal: Journal, film: string, dir: string): void {
  const history = journal.decisions(film);
  const decisions = new Map<string, GateDecisions>();
  for (const gate of journal.gates(film)) {
    decisions.set(`${gate.gate_id.slice(film.length + 1)}.json`, {
      gate_id: gate.gate_id,
      stage: gate.stage,
      status: gate.status,
      ...(gate.status === "skipped" ? { reason: gate.reason } : {}),
      decisions: history.filter((d) => d.gate_id === gate.gate_id).map((d) => d.decision),
    });
  }
  const notes = new Map<string, unknown>();
  for (const note of journal.notes(film)) {
    assertNoteId(note.id);
    notes.set(`${note.id}.json`, note);
  }
  writeFolder(join(dir, "decisions"), decisions);
  writeFolder(join(dir, "notes"), notes);
}

/** Makes `folder`'s JSON files exactly `files`; an empty projection creates no folder. */
function writeFolder(folder: string, files: Map<string, unknown>): void {
  if (files.size === 0 && !existsSync(folder)) return;
  mkdirSync(folder, { recursive: true });
  for (const name of readdirSync(folder)) {
    if (name.endsWith(".json") && !files.has(name)) rmSync(join(folder, name));
  }
  for (const [name, body] of files) {
    const tmp = join(folder, `.${name}.tmp`);
    rmSync(tmp, { force: true });
    writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o444 });
    renameSync(tmp, join(folder, name));
  }
}
