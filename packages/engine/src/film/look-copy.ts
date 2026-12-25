/**
 * Holds a look to the scene it paints: `looks/<look>/` is the scene's folder with another `look/`,
 * so that what the user picks from is the approved movement, page and words. Left out are what the
 * scene's folder holds of framevise's own, and hidden files, which a Mac and the renderer write.
 */
import { closeSync, type Dirent, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join, posix } from "node:path";

/** At the top of the folder: the paint itself, a scene's videos, and what `cues build` writes, which a render brings. */
const APART = new Set(["look", "renders", "times.js", "take.json"]);
/** Read at a time, so that a long clip is never whole in memory. */
const CHUNK = 2 ** 20;

/** How the folder `look` differs from `scene` outside `look/`, a phrase for each file. */
export function strayFiles(dir: string, scene: string, look: string): string[] {
  const own = filesOf(join(dir, scene));
  const copied = filesOf(join(dir, look));
  return [...new Set([...own, ...copied])].sort().flatMap((path) => {
    if (!copied.has(path)) return [`${path} is missing`];
    if (!own.has(path)) return [`${path} is not in ${posix.join(scene, "/")}`];
    return sameFile(join(dir, scene, path), join(dir, look, path)) ? [] : [`${path} differs`];
  });
}

/** Every file of a folder that counts, by its path there. A link is an entry, never walked. */
function filesOf(root: string): Set<string> {
  const files = new Set<string>();
  const walk = (folder: string) => {
    for (const entry of readdirSync(join(root, folder), { withFileTypes: true }) as Dirent[]) {
      if (entry.name.startsWith(".") || (folder === "" && APART.has(entry.name))) continue;
      const path = posix.join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else files.add(path);
    }
  };
  walk("");
  return files;
}

/** Whether two files, where their links lead, hold the same bytes; two links to one folder are. */
function sameFile(a: string, b: string): boolean {
  const [one, other] = [a, b].map((path) => statSync(path, { throwIfNoEntry: false }));
  if (!one || !other) return one === other;
  if (one.dev === other.dev && one.ino === other.ino) return true;
  if (!one.isFile() || !other.isFile() || one.size !== other.size) return false;
  const files: number[] = [];
  try {
    for (const path of [a, b]) files.push(openSync(path, "r"));
    const read = (file: number, bytes: Buffer) => bytes.subarray(0, readSync(file, bytes));
    const [left, right] = [Buffer.alloc(CHUNK), Buffer.alloc(CHUNK)];
    for (;;) {
      const [l, r] = [read(files[0] as number, left), read(files[1] as number, right)];
      if (!l.equals(r)) return false;
      if (l.length === 0) return true;
    }
  } finally {
    for (const file of files) closeSync(file);
  }
}
