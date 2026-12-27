/**
 * Which code an engine runs: a client reads it in `engine.lock` and knows an engine that was started
 * before framevise was updated, which would go on answering by the old rules.
 */
import { createHash } from "node:crypto";
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const COMPILED = import.meta.url.includes("/$bunfs/");
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** The source an engine is made of: its own and the spec's. */
function ofSource(): string {
  const hash = createHash("sha256");
  for (const root of [here(".."), here("../../../spec/src")]) {
    const files = readdirSync(root, { recursive: true, encoding: "utf8" });
    for (const file of files.filter((path) => path.endsWith(".ts")).sort()) {
      hash
        .update(`${file}\0`)
        .update(readFileSync(join(root, file)))
        .update("\0");
    }
  }
  return `source ${hash.digest("hex").slice(0, 16)}`;
}

/** A compiled engine, by its file. */
function ofBinary(path: string): string {
  const { size, mtimeMs } = statSync(path);
  return `binary ${size} ${Math.round(mtimeMs)}`;
}

/** A script that starts an engine is not the engine: nothing is known of what it runs. */
function isScript(path: string): boolean {
  const file = openSync(path, "r");
  try {
    const start = Buffer.alloc(2);
    readSync(file, start);
    return start.toString("latin1") === "#!";
  } finally {
    closeSync(file);
  }
}

/** The code of this very engine, or undefined when it cannot be read. */
export function ownCode(): string | undefined {
  try {
    return COMPILED ? ofBinary(process.execPath) : ofSource();
  } catch {
    return undefined;
  }
}

/** The code an engine started by `command` would run, or undefined when that cannot be known. */
export function codeOf(command: readonly string[]): string | undefined {
  const [program = "", main] = command;
  try {
    if (main === here("../main.ts")) return COMPILED ? undefined : ofSource();
    return program.includes("/") && !isScript(program) ? ofBinary(program) : undefined;
  } catch {
    return undefined;
  }
}
