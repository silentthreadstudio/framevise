/**
 * Builds the small program that finds words in a film's pictures with the system's own text
 * recognition: `bin/framevise-words`, which only a Mac can build and run. Without it framevise places
 * its watermark by the picture alone. A checkout has it in `out/bin` after `bun scripts/pack/words.ts`.
 */
import { join, resolve } from "node:path";
import { buildSwift } from "./swift.ts";

export function buildWords(to: string): void {
  if (process.platform !== "darwin") return;
  buildSwift("packages/engine/src/mark/words.swift", join(to, "bin", "framevise-words"));
}

if (import.meta.main) buildWords(join(resolve(import.meta.dirname, "../.."), "out"));
