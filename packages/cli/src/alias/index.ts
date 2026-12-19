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
  const { name, create } = decide(binDir, path);
  if (!create) return name;
  try {
    symlinkSync("framevise", join(binDir, "fv"));
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    if (code === "EEXIST" || code === "ENOENT") return "framevise";
    throw e;
  }
  return "fv";
}

/**
 * The name `linkAlias` would answer, without linking anything: the installer decides what to
 * write with it, and links only once every refusal has passed.
 */
export function probeAlias(
  binDir: string,
  path: string = process.env.PATH ?? "",
): "fv" | "framevise" {
  const { name, create } = decide(binDir, path);
  if (!create) return name;
  try {
    return statSync(binDir).isDirectory() ? "fv" : "framevise";
  } catch {
    return "framevise";
  }
}

function decide(binDir: string, path: string): { name: "fv" | "framevise"; create: boolean } {
  const alias = join(binDir, "fv");
  const ours = isOurLink(alias, join(binDir, "framevise"));
  const taken = path.split(delimiter).some((dir) => {
    if (dir === "" || (ours && sameDir(dir, binDir))) return false;
    return isExecutable(join(resolve(dir), "fv"));
  });
  if (taken) return { name: "framevise", create: false };
  if (ours) return { name: "fv", create: false };
  if (exists(alias)) return { name: "framevise", create: false };
  return { name: "fv", create: true };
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
