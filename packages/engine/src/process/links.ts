/** What a submit tells of the film folder and refuses nothing for: its links, its title. */
import { readdirSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { said } from "../client/registry.ts";
import { inside } from "../film/confine.ts";
import { readFilmJson } from "../film/read.ts";

/** The entries looked at and the links named at most, so a big folder stays quick. */
const LINKS_LOOKED = 5000;
const LINKS_TOLD = 5;
export const LINKS_CUT =
  "not every file of the film folder was looked at for links that lead outside it";

/**
 * The links in the film folder that lead outside it: what they hold is neither shown nor hashed.
 * It follows no link and skips dot folders.
 */
export function linkNotes(dir: string): string[] {
  const notes: string[] = [];
  let looked = 0;
  let cut = false;
  const walk = (root: string, at: string) => {
    for (const entry of readdirSync(join(root, at), { withFileTypes: true })) {
      if (notes.length >= LINKS_TOLD || looked >= LINKS_LOOKED) {
        cut = true;
        return;
      }
      looked++;
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const path = at ? `${at}/${entry.name}` : entry.name;
      try {
        if (entry.isDirectory()) walk(root, path);
        else if (entry.isSymbolicLink()) {
          const to = realpathSync(join(root, path));
          if (to === root || inside(root, to)) continue;
          // Quoted: a file's name is not the engine's sentence.
          notes.push(
            `${JSON.stringify(said(path))} is a link that leads outside the film folder, so the ` +
              "owner is not shown what it holds: put a copy in its place",
          );
        }
      } catch {
        // A link to nothing, or a folder that cannot be read, holds nothing to tell of.
      }
    }
  };
  try {
    walk(realpathSync(dir), "");
  } catch {}
  return cut ? [...notes, LINKS_CUT] : notes;
}

export const TITLE_NOTE =
  "film.json \"title\" is still the folder's name: set it to the film's name, a few words from idea.md";

/** Said when `film.json` still names the film as its folder does; nothing when it cannot be read. */
export function titleNotes(dir: string): string[] {
  try {
    const film = readFilmJson(dir, "film.json") as { title?: unknown } | null;
    return film?.title === basename(dir) ? [TITLE_NOTE] : [];
  } catch {
    return [];
  }
}
