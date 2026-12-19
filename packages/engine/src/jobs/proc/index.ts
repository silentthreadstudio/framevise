/**
 * The process adapter for the runtime this process runs on: `Bun.spawn` under Bun,
 * `node:child_process` under Node. Loaded with a dynamic import so Node never reads `Bun`.
 */
import type { Spawn } from "./port.ts";

export type { Exit, Proc, Spawn, SpawnOptions } from "./port.ts";

export const runtimeSpawn: Spawn = (
  process.versions.bun ? await import("./bun.ts") : await import("./node.ts")
).spawn;
