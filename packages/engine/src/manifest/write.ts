/**
 * `manifest.jsonl` (plan § 3.2): one `Asset` per line, append-only, written only by the engine.
 * Every row is checked with the spec's schema before any is written, and an id already in the file
 * (or twice in one append) is refused, so a row is never replaced.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Asset } from "@framevise/spec";
import { readFilmFile } from "../film/read.ts";
import { parseRecord, RefusalError } from "../process/index.ts";
import { fromOldLine } from "./legacy.ts";
import { MANIFEST } from "./name.ts";

export { MANIFEST };

/**
 * Every row of the film's manifest, each checked with the spec's schema; none when it is absent.
 * A line from before `capability` and `provider` is read through its old `backend`.
 */
export function readManifest(dir: string): Asset[] {
  if (!existsSync(join(dir, MANIFEST))) return [];
  return readFilmFile(dir, MANIFEST)
    .toString("utf8")
    .split("\n")
    .flatMap((text, i) => {
      if (text.trim() === "") return [];
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        throw new RefusalError({
          error: "validation",
          message: `${MANIFEST} line ${i + 1} is not JSON`,
        });
      }
      return [parseRecord(Asset, fromOldLine(raw), `${MANIFEST} line ${i + 1}`)];
    });
}

/** Whether the file at `path` holds something and its last line has no end. */
function unended(path: string): boolean {
  if (!existsSync(path)) return false;
  const last = readFileSync(path).at(-1);
  return last !== undefined && last !== "\n".charCodeAt(0);
}

/** Appends `assets` to the film's manifest; refuses them all if one is invalid or its id is taken. */
export function appendAssets(dir: string, assets: readonly unknown[]): Asset[] {
  const rows = assets.map((a, i) => parseRecord(Asset, a, `asset ${i}`));
  const taken = new Set(readManifest(dir).map((a) => a.id));
  for (const row of rows) {
    if (taken.has(row.id)) {
      throw new RefusalError({
        error: "validation",
        message: `asset id ${row.id} is already in ${MANIFEST}`,
      });
    }
    taken.add(row.id);
  }
  if (rows.length > 0) {
    const path = join(dir, MANIFEST);
    // One saved by hand may lack its last newline; the rows must not join that line. One write, so
    // a kill leaves no newline without its rows.
    const start = unended(path) ? "\n" : "";
    appendFileSync(path, start + rows.map((r) => `${JSON.stringify(r)}\n`).join(""));
  }
  return rows;
}
