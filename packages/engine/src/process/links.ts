/** What a submit tells of the film folder's links. */
import { readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { inside } from "../film/confine.ts";

/** The entries looked at and the links named at most, so a big folder stays quick. */
const LINKS_LOOKED = 5000;
const LINKS_TOLD = 5;

/**
 * The links in the film folder that lead outside it: what they hold is neither shown nor hashed.
 * It follows no link and skips dot folders.
 */
export function linkNotes(dir: string): string[] {
  const notes: string[] = [];
  let looked = 0;
  const walk = (root: string, at: string) => {
    for (const entry of readdirSync(join(root, at), { withFileTypes: true })) {
      if (notes.length === LINKS_TOLD || looked++ === LINKS_LOOKED) return;
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const path = at ? `${at}/${entry.name}` : entry.name;
      try {
        if (entry.isDirectory()) walk(root, path);
        else if (entry.isSymbolicLink() && !inside(root, realpathSync(join(root, path)))) {
          notes.push(
            `${path} is a link that leads outside the film folder, so the owner is not shown ` +
              "what it holds: put a copy in its place",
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
  return notes;
}
