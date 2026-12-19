/**
 * `POST /v0/import` (T13): the engine imports the lab folder, registers the new film and journals
 * the lab's history, so the journal and the registry keep their one writer.
 *
 * Nothing is written while a refusal is still possible: the folders are confined, and the film id
 * must be new to the journal and to the registry. Then the folder is written, the film is
 * registered, and its history is journaled in one transaction, as lab mode would have recorded it:
 * each lab stage submitted, each gate it ran past `skipped: lab`, the owner's recorded approvals
 * decided with `source: imported`, and the import's notes for the owner. If registering or
 * journaling fails, the folder and the registry entry are removed again. Later stages, and the film gate, stay unopened for the run
 * that rebuilds the film.
 *
 * The import copies with streams, so the engine answers other requests meanwhile; a second import
 * of the same film id, or into the same folder, is refused (`out_of_order`) while one runs.
 */
import {
  Decision,
  Gate,
  type ImportRequest,
  type ImportResponse,
  Note,
  Stage,
} from "@framevise/spec";
import { registeredWithId, registerFilm, unregisterFilm } from "../client/registry.ts";
import { discardImport, type HashmapImport, hashmapFolders, importHashmap } from "../film/index.ts";
import { gateId, project } from "../gates/index.ts";
import type { Journal } from "../journal/index.ts";
import { parseRecord, RefusalError } from "../process/index.ts";

export interface ImportOptions {
  journal: Journal;
  /** The engine home, whose registry the film joins. */
  home: string;
  log: (message: string) => void;
}

const refuse = (message: string) => new RefusalError({ error: "validation", message });

/** The film ids (per engine home) and the real target folders of the imports running now. */
const running = new Set<string>();

export async function importFilm(
  { from, to }: ImportRequest,
  { journal, home, log }: ImportOptions,
): Promise<ImportResponse> {
  const { slug, target } = hashmapFolders(from, to);
  const slot = [`film ${slug} in ${home}`, `folder ${target}`];
  if (slot.some((key) => running.has(key))) {
    throw new RefusalError({
      error: "out_of_order",
      message: `an import of film ${slug}, or into ${target}, is running already`,
    });
  }
  if (journal.gates(slug).length > 0 || journal.submissions(slug).length > 0) {
    throw refuse(
      `the journal already holds a film ${slug}; an import never writes over its history`,
    );
  }
  let holder: string | undefined;
  try {
    holder = registeredWithId(slug, home);
  } catch (e) {
    throw refuse(e instanceof Error ? e.message : String(e));
  }
  if (holder) throw refuse(`film id ${slug} is registered already, at ${holder}`);

  for (const key of slot) running.add(key);
  try {
    return await writeImport({ from, to }, slug, { journal, home, log });
  } finally {
    for (const key of slot) running.delete(key);
  }
}

/** Writes the folder, registers the film and journals its history, undoing all of it on a failure. */
async function writeImport(
  { from, to }: ImportRequest,
  slug: string,
  { journal, home, log }: ImportOptions,
): Promise<ImportResponse> {
  const imported = await importHashmap({ from, to });
  let registered = false;
  try {
    try {
      registerFilm({ dir: imported.dir, definition: imported.definition }, home);
    } catch (e) {
      throw refuse(e instanceof Error ? e.message : String(e));
    }
    registered = true;
    journalHistory(journal, slug, imported);
  } catch (e) {
    // Best effort: a cleanup that fails is logged, and the import's own error is the answer.
    try {
      if (registered) unregisterFilm(imported.dir, home);
    } catch (cleanup) {
      log(`the import of ${slug} failed and its registry entry could not be removed: ${cleanup}`);
    }
    try {
      discardImport(imported);
    } catch (cleanup) {
      log(`the import of ${slug} failed and ${imported.dir} could not be removed: ${cleanup}`);
    }
    throw e;
  }
  try {
    project(journal, slug, imported.dir);
  } catch (e) {
    log(
      `the projection failed; the journal holds the import: ${e instanceof Error ? e.message : e}`,
    );
  }
  return {
    film: slug,
    dir: imported.dir,
    gates: journal.gates(slug),
    assets: imported.assets,
    warnings: imported.warnings,
  };
}

/**
 * The lab's stages as lab mode records them, in one transaction: a stage row per stage, then a
 * `skipped: lab` row for each earlier gate still unopened, then the stage's imported decision and
 * note. The process reads these rows like any it wrote itself.
 */
function journalHistory(journal: Journal, slug: string, imported: HashmapImport): void {
  const stages = imported.definition.stages;
  const unopened: { id: string; stage: string }[] = [];
  journal.transaction(() => {
    for (const work of imported.work) {
      const stage = stages.find((s) => s.id === work.stage);
      if (!stage) throw new Error(`stage ${work.stage} is not in the imported definition`);
      journal.appendStage(slug, parseRecord(Stage, stage, "stage"));
      for (const gate of unopened.splice(0)) {
        const row = { gate_id: gate.id, stage: gate.stage, status: "skipped", reason: "lab" };
        journal.appendGate(slug, parseRecord(Gate, row, "gate"));
      }
      if (stage.gate) {
        const id = gateId(slug, stage.gate);
        if (work.decision) {
          const decision = parseRecord(Decision, work.decision, "decision");
          const row = { gate_id: id, stage: stage.id, status: "decided", decision };
          journal.appendDecision(slug, id, decision);
          journal.appendGate(slug, parseRecord(Gate, row, "gate"));
        } else {
          unopened.push({ id, stage: stage.id });
        }
      }
      if (work.note) journal.appendNote(slug, parseRecord(Note, work.note, "note"));
    }
  });
}
