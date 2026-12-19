/**
 * The Db adapters this runtime can load, so one suite runs against each: Bun loads both, Node only
 * `node:sqlite` (it cannot resolve `bun:sqlite`).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OpenDb } from "../../src/journal/index.ts";

export const RUNTIME = process.versions.bun
  ? `Bun ${process.versions.bun}`
  : `Node ${process.versions.node}`;

export const ADAPTERS: { name: string; openDb: OpenDb }[] = [
  ...(process.versions.bun
    ? [{ name: "bun:sqlite", openDb: (await import("../../src/journal/db/bun.ts")).openDb }]
    : []),
  { name: "node:sqlite", openDb: (await import("../../src/journal/db/node.ts")).openDb },
];

/** A journal path in a fresh temporary folder, and a way to remove the folder. */
export function tempJournal(): { path: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "fv-journal-"));
  return {
    path: join(dir, "user", "journal.sqlite"),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}
