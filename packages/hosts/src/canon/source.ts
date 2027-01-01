/**
 * The source of the agents and skills, in Claude's format and as text in memory, so that `plan` reads
 * no file: `agents/fv-<name>.md` with optional `fv-<name>.fv.yaml` sidecars, `skills/fv-<name>/`
 * folders, the loop rules template and OpenCode's plugin. What framevise ships is in `steps/`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** A source file, by its POSIX path from the source root: `agents/fv-director.md`. */
export interface SourceFile {
  path: string;
  content: string;
}

export interface Source {
  files: SourceFile[];
  /** `fv-loop.md.hbs`. */
  loopTemplate: string;
  /** `opencode/fv-plugin.js`, which OpenCode alone gets. */
  plugin: string;
}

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

/** Reads `agents/`, `skills/`, `fv-loop.md.hbs` and the plugin under `root`. Dot files are skipped. */
export function readSource(root: string): Source {
  const files: SourceFile[] = [];
  walk(root, "agents", files);
  walk(root, "skills", files);
  return {
    files,
    loopTemplate: readFileSync(join(root, "fv-loop.md.hbs"), "utf8"),
    plugin: readFileSync(join(root, "opencode/fv-plugin.js"), "utf8"),
  };
}
