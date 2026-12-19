/**
 * The film registry (`films.json` in the engine home): the film folders the engine serves, each
 * with its stage graph. The engine re-reads it when a request names a film it has not loaded; a
 * film's slug comes from its own `film.json` `id`. For v0 the stage graph lives here; it moves
 * into the film folder once the engine's film loader exists.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { ProcessDefinition } from "@framevise/spec";
import { engineHome, enginePaths } from "./paths.ts";

export interface RegistryEntry {
  /** The film folder, stored absolute. */
  dir: string;
  /** The film's stage graph and mode. */
  definition: ProcessDefinition;
}

/** The file's shape: `{ "films": RegistryEntry[] }`. */
export interface Registry {
  films: RegistryEntry[];
}

/**
 * Replaces the registry with `entries`, each definition parsed with the spec's schema first. The
 * file is written whole (mode 0600) and renamed into place, so the engine never reads half of it.
 */
export function writeRegistry(
  entries: readonly { dir: string; definition: unknown }[],
  home: string = engineHome(),
): void {
  const registry: Registry = {
    films: entries.map((e) => ({
      dir: resolve(e.dir),
      definition: ProcessDefinition.parse(e.definition),
    })),
  };
  const { registry: file } = enginePaths(home);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(registry, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

/**
 * Adds one film to the registry, keeping every entry already there; refuses a folder that is
 * registered already. Written whole and renamed into place, like `writeRegistry`.
 */
export function registerFilm(
  entry: { dir: string; definition: unknown },
  home: string = engineHome(),
): void {
  const { registry: file } = enginePaths(home);
  let films: { dir: string; definition: unknown }[] = [];
  if (existsSync(file)) {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { films?: unknown } | null;
    if (!Array.isArray(raw?.films)) throw new Error(`the film registry ${file} has no films list`);
    films = raw.films as { dir: string; definition: unknown }[];
  }
  const dir = resolve(entry.dir);
  if (films.some((f) => resolve(f.dir) === dir)) {
    throw new Error(`${dir} is registered already`);
  }
  writeRegistry([...films, { dir, definition: entry.definition }], home);
}
