/**
 * `POST /v0/import` (T13): the engine imports the lab folder, registers the new film and journals
 * the lab's history, so the journal keeps its one writer. The lab's stages are submitted in lab
 * mode, which records each gate they ran past as `skipped: lab`; the owner's recorded approvals
 * are journaled as decided gates with `source: imported`. Later stages, and the film gate, stay
 * unopened for the run that rebuilds the film.
 */
import { Decision, Gate, type ImportRequest, type ImportResponse } from "@framevise/spec";
import { registerFilm } from "../client/registry.ts";
import { hashmapSlug, importHashmap } from "../film/index.ts";
import { gateId, project } from "../gates/index.ts";
import type { Journal } from "../journal/index.ts";
import { parseRecord, RefusalError } from "../process/index.ts";
import type { Films } from "./films.ts";

export interface ImportOptions {
  journal: Journal;
  films: Films;
  /** The engine home, whose registry the film joins. */
  home: string;
}

export function importFilm(
  { from, to }: ImportRequest,
  { journal, films, home }: ImportOptions,
): ImportResponse {
  const slug = hashmapSlug(from, to);
  if (journal.gates(slug).length > 0 || journal.submissions(slug).length > 0) {
    throw new RefusalError({
      error: "validation",
      message: `the journal already holds a film ${slug}; an import never writes over its history`,
    });
  }
  const imported = importHashmap({ from, to });
  try {
    registerFilm({ dir: imported.dir, definition: imported.definition }, home);
  } catch (e) {
    throw new RefusalError({
      error: "validation",
      message: e instanceof Error ? e.message : String(e),
    });
  }
  const { process } = films.byDir(imported.dir);
  const stages = imported.definition.stages;
  for (const { stage, decision } of imported.work) {
    process.submit(stage);
    const gate = stages.find((s) => s.id === stage)?.gate;
    if (!gate || !decision) continue;
    const id = gateId(slug, gate);
    const record = parseRecord(Decision, decision, "decision");
    const row = parseRecord(
      Gate,
      { gate_id: id, stage, status: "decided", decision: record },
      "gate",
    );
    journal.transaction(() => {
      journal.appendDecision(slug, id, record);
      journal.appendGate(slug, row);
    });
  }
  project(journal, slug, imported.dir);
  return {
    film: slug,
    dir: imported.dir,
    gates: journal.gates(slug),
    assets: imported.assets,
    warnings: imported.warnings,
  };
}
