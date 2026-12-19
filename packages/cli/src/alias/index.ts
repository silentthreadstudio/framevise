/**
 * The `fv` alias (D15). It lives apart from `main.ts` so a command (the installer) can import it at
 * run time: a command importing the entry module would deadlock against its top-level await on Node.
 */
import {
  accessSync,
  constants,
  lstatSync,
  readlinkSync,
  realpathSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { delimiter, join, resolve } from "node:path";

/**
 * Links `fv` to `framevise` in `binDir` unless another `fv` is on the PATH, and returns the name
 * to use. The PATH is always scanned, skipping only a link this function made before: any other
 * `fv`, on the PATH or in `binDir`, is left alone and the answer is `framevise`, even when our
 * link exists. A missing `binDir`, or an `fv` created there meanwhile, also answers `framevise`.
 */
export function linkAlias(
  binDir: string,
  path: string = process.env.PATH ?? "",
): "fv" | "framevise" {
  const alias = join(binDir, "fv");
  const ours = isOurLink(alias, join(binDir, "framevise"));
  const taken = path.split(delimiter).some((dir) => {
    if (dir === "" || (ours && sameDir(dir, binDir))) return false;
    return isExecutable(join(resolve(dir), "fv"));
  });
  if (taken) return "framevise";
  if (ours) return "fv";
  if (exists(alias)) return "framevise";
  try {
    symlinkSync("framevise", alias);
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    if (code === "EEXIST" || code === "ENOENT") return "framevise";
    throw e;
  }
  return "fv";
}

function sameDir(a: string, b: string): boolean {
  const real = (dir: string) => {
    try {
      return realpathSync(dir);
    } catch {
      return resolve(dir);
    }
  };
  return real(a) === real(b);
}

function isOurLink(alias: string, target: string): boolean {
  try {
    if (!lstatSync(alias).isSymbolicLink()) return false;
    return readlinkSync(alias) === "framevise" || realpathSync(alias) === realpathSync(target);
  } catch {
    return false;
  }
}

function isExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function exists(file: string): boolean {
  try {
    lstatSync(file);
    return true;
  } catch {
    return false;
  }
}
