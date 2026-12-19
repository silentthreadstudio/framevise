/**
 * The Claude-format source (D25, plan § 5.1), as text in memory so `plan` stays pure: `agents/fv-<name>.md`
 * with optional `fv-<name>.fv.yaml` sidecars, `skills/fv-<name>/` folders, and the loop rules template.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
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
    else out.push({ path, content: readFileSync(join(root, path), "utf8") });
  }
}

/** Reads `agents/` and `skills/` under `root`, and the loop template. Dot files are skipped. */
export function readSource(root: string = REPO_ROOT, loopTemplate: string = LOOP_TEMPLATE): Source {
  const files: SourceFile[] = [];
  walk(root, "agents", files);
  walk(root, "skills", files);
  return { files, loopTemplate: readFileSync(loopTemplate, "utf8") };
}
