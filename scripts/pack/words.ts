/**
 * Builds the small program that finds words in a film's pictures with the system's own text
 * recognition: `bin/framevise-words`, which only a Mac can build and run. Without it framevise places
 * its watermark by the picture alone. A checkout has it in `out/bin` after `bun scripts/pack/words.ts`.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");
const SOURCE = "packages/engine/src/mark/words.swift";
/** The oldest macOS it runs on. */
const OLDEST = "13.0";

export function buildWords(to: string): void {
  if (process.platform !== "darwin") return;
  mkdirSync(join(to, "bin"), { recursive: true });
  const target = `${process.arch === "arm64" ? "arm64" : "x86_64"}-apple-macosx${OLDEST}`;
  const argv = [
    "swiftc",
    "-O",
    "-target",
    target,
    "-o",
    join(to, "bin", "framevise-words"),
    SOURCE,
  ];
  // From the checkout and by a relative path, so that no folder of this computer is written into it.
  execFileSync("xcrun", argv, { cwd: ROOT, stdio: ["ignore", "pipe", "inherit"] });
}

if (import.meta.main) buildWords(join(ROOT, "out"));
