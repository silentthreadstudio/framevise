/** Reads a fixture film folder the way the engine will: film.json, each beat.json, and the driver's marks. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { FilmInput } from "../src/index.ts";

export const FIXTURES = join(import.meta.dirname, "fixtures");

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));

/**
 * `marks.json` stands in for the marks `framevise cues build` resolves from the driver's files
 * (words.json, a grid, transcripts), which belong to the engine.
 */
export function loadFixture(name: string): Required<FilmInput> {
  const dir = join(FIXTURES, name);
  const beatsDir = join(dir, "beats");
  const beats: Record<string, unknown> = {};
  if (existsSync(beatsDir)) {
    for (const id of readdirSync(beatsDir)) beats[id] = readJson(join(beatsDir, id, "beat.json"));
  }
  const marksFile = join(dir, "marks.json");
  return {
    film: readJson(join(dir, "film.json")),
    beats,
    marks: existsSync(marksFile) ? (readJson(marksFile) as string[]) : [],
  };
}

/** Every fixture folder, as `valid/<name>` or `invalid/<name>`. */
export function fixtureNames(): string[] {
  return ["valid", "invalid"].flatMap((kind) =>
    readdirSync(join(FIXTURES, kind)).map((name) => `${kind}/${name}`),
  );
}
