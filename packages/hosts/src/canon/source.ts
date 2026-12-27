/**
 * The Claude-format source (D25, plan § 5.1), as text in memory so `plan` stays pure: `agents/fv-<name>.md`
 * with optional `fv-<name>.fv.yaml` sidecars, `skills/fv-<name>/` folders, and the loop rules template.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** A source file, by its POSIX path from the source root: `agents/fv-director.md`. */
export interface SourceFile {
  path: string;
  content: string;
}

export interface Source {
  files: SourceFile[];
  /** `packages/hosts/templates/fv-loop.md.hbs`. */
  loopTemplate: string;
}

/** The repo root, which holds `agents/` and `skills/` (ADR 006). */
export const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

/** The loop rules template shipped with this package. */
export const LOOP_TEMPLATE = fileURLToPath(
  new URL("../../templates/fv-loop.md.hbs", import.meta.url),
);

const UTF8 = new TextDecoder("utf-8", { fatal: true });

/**
 * Source files are text: every one is rendered or copied as a string. A binary file (an image, a
 * font) would be corrupted on the way, so it is refused until assets are supported.
 */
function readText(root: string, path: string): string {
  const bytes = readFileSync(join(root, path));
  let text: string | undefined;
  try {
    text = UTF8.decode(bytes);
  } catch {
    text = undefined;
  }
  if (text === undefined || text.includes("\0")) {
    throw new Error(`${path}: binary or non-UTF-8 files are not supported in the source yet`);
  }
  return text;
}

function walk(root: string, rel: string, out: SourceFile[]): void {
  let entries: string[];
  try {
    entries = readdirSync(join(root, rel)).sort();
  } catch {
    return;
  }
  for (const name of entries) {
    if (name.startsWith(".")) continue;
    const path = `${rel}/${name}`;
    if (statSync(join(root, path)).isDirectory()) walk(root, path, out);
    else out.push({ path, content: readText(root, path) });
  }
}

/** A root's own `fv-loop.md.hbs` when it has one (`steps/`), else the one shipped here. */
function loopOf(root: string): string {
  const own = join(root, "fv-loop.md.hbs");
  return existsSync(own) ? own : LOOP_TEMPLATE;
}

/** Reads `agents/` and `skills/` under `root`, and the loop template. Dot files are skipped. */
export function readSource(root: string = REPO_ROOT, loopTemplate: string = loopOf(root)): Source {
  const files: SourceFile[] = [];
  walk(root, "agents", files);
  walk(root, "skills", files);
  return { files, loopTemplate: readFileSync(loopTemplate, "utf8") };
}
