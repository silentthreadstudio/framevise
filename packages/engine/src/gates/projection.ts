/**
 * The projection (S9, D3): the journal's gates, decisions and notes for one film, written into its
 * folder so the film stays portable and agents can read them. Derived only from the journal: each
 * run rewrites `decisions/<gate-slug>.json` and `notes/<note-id>.json` and removes any other JSON
 * file there, so deleting the folders and projecting again gives the same bytes. Files are written
 * read-only; agents never edit them. A link in the way is refused (`filmPath`): the journal keeps
 * what could not be copied.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { type GateDecisions, Slug } from "@framevise/spec";
import { filmPath } from "../film/confine.ts";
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
  writeFolder(dir, "decisions", decisions);
  writeFolder(dir, "notes", notes);
}

/**
 * Makes `name`'s JSON files exactly `files`; an empty projection creates no folder. A stray file or
 * a leftover that is a link goes as a link; a link at the folder, or at a file to be written, is
 * refused.
 */
function writeFolder(dir: string, name: string, files: Map<string, unknown>): void {
  const folder = () => filmPath(dir, name);
  const written = (file: string) => filmPath(dir, `${name}/${file}`);
  const deleted = (file: string) => filmPath(dir, `${name}/${file}`, { linkItself: true });
  if (files.size === 0 && !existsSync(folder())) return;
  mkdirSync(folder(), { recursive: true });
  for (const file of readdirSync(folder())) {
    if (file.endsWith(".json") && !files.has(file)) rmSync(deleted(file), { force: true });
  }
  for (const [file, body] of files) {
    const tmp = `.${file}.tmp`;
    const text = `${JSON.stringify(body, null, 2)}\n`;
    rmSync(deleted(tmp), { force: true });
    writeFileSync(written(tmp), text, { mode: 0o444, flag: "wx" });
    renameSync(written(tmp), written(file));
  }
}
