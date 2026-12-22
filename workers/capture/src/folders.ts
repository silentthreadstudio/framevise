/**
 * Keeping the film's `app/` safe: the take works on a copy that no path leads out of, and writes
 * nothing near the original.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

/** Whether `path` is `root` or lies below it. Both are real paths. */
export const within = (root: string, path: string) =>
  path === root || path.startsWith(`${root}${sep}`);

/** `path` with every link resolved, as far as it exists yet. */
export function realOf(path: string): string {
  const full = resolve(path);
  if (existsSync(full)) return realpathSync.native(full);
  const parent = dirname(full);
  return parent === full ? full : join(realOf(parent), basename(full));
}

/** Whether one of two folders holds the other, so writing into one could change the other. */
export function overlaps(a: string, b: string): boolean {
  const [x, y] = [realOf(a), realOf(b)];
  return within(x, y) || within(y, x);
}

/**
 * Copies `source` into the empty folder `copy`. A link to something inside `source` becomes a
 * relative link to the same thing inside the copy; a link leading anywhere else is refused.
 */
export function copyApp(source: string, copy: string): void {
  const root = realpathSync.native(source);
  const walk = (folder: string) => {
    for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
      const name = join(folder, entry.name);
      const from = join(root, name);
      const to = join(copy, name);
      if (entry.isSymbolicLink()) {
        if (!existsSync(from)) throw new Error(`app/${name} is a link that leads nowhere`);
        const target = realpathSync.native(from);
        if (!within(root, target)) throw new Error(`app/${name} is a link that leads outside app/`);
        symlinkSync(relative(dirname(to), join(copy, relative(root, target))) || ".", to);
      } else if (entry.isDirectory()) {
        mkdirSync(to);
        walk(name);
      } else if (entry.isFile()) {
        copyFileSync(from, to);
      }
    }
  };
  walk("");
  refuseLoops(root);
}

/** A link back to a folder it lies in would be walked for ever. `root` holds no outside link. */
function refuseLoops(root: string, folder = root, above = new Set<string>()): void {
  above.add(folder);
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (!entry.isDirectory() && !(entry.isSymbolicLink() && statSync(path).isDirectory())) continue;
    const real = realpathSync.native(path);
    if (above.has(real)) {
      throw new Error(`app/${relative(root, path)} is a link that loops back on itself`);
    }
    refuseLoops(root, real, above);
  }
  above.delete(folder);
}
