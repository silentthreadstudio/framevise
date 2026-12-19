/**
 * The adapter for the runtime this process runs on: `bun:sqlite` under Bun, `node:sqlite` under
 * Node. Loaded with a dynamic import so Node never resolves `bun:sqlite`.
 */
import type { OpenDb } from "./port.ts";

export const openRuntimeDb: OpenDb = (
  process.versions.bun ? await import("./bun.ts") : await import("./node.ts")
).openDb;
