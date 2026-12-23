/**
 * What a fixture film needs to be taken by the engine's gates: beats a grey film can be joined
 * from, and a record that framevise made each video a gate shows.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openJournal } from "@framevise/engine";

/** The spec's film of two beats with no voice, so that it needs no words and no take. */
export function beatFilm(id: string) {
  const fixture = "../../../../../spec/test/fixtures/valid/beat-film/film.json";
  const { timeline, beats, sound, ...film } = JSON.parse(
    readFileSync(join(import.meta.dirname, fixture), "utf8"),
  );
  return {
    ...film,
    id,
    beats: beats.map(({ voice, ...beat }: { voice?: unknown }) => beat),
    sound: { mix: sound.mix },
  };
}

/** Writes each beat of the film at `dir` its `beat.json` and a page for each of `formats`. */
export function writeBeats(dir: string, formats: readonly string[]): void {
  for (const beat of ["b1-open", "b2-turn"]) {
    const folder = `beats/${beat}`;
    mkdirSync(join(dir, folder), { recursive: true });
    const roots = Object.fromEntries(formats.map((f) => [f, `${folder}/${f}.html`]));
    for (const page of Object.values(roots)) writeFileSync(join(dir, page), "<html></html>");
    const json = { id: beat, triggers: {}, cues: {}, sfx: [], roots };
    writeFileSync(join(dir, folder, "beat.json"), JSON.stringify(json));
  }
}

/**
 * Records in the home's journal that framevise made the videos of film `id` at `paths`, as they
 * lie now. The engine holds the journal once it runs, so this comes before the first connect.
 */
export function recordMade(home: string, id: string, dir: string, paths: readonly string[]): void {
  const journal = openJournal(join(home, "journal.sqlite"));
  try {
    const made = paths.map((path) => ({
      path,
      sha256: createHash("sha256")
        .update(readFileSync(join(dir, path)))
        .digest("hex"),
    }));
    journal.appendJob(id, { id: "made", kind: "assemble", status: "done", made });
  } finally {
    journal.close();
  }
}
