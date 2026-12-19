/**
 * The transport for the runtime this process runs on: `Bun.serve` under Bun, `node:http` under
 * Node. Loaded with a dynamic import so Node never reads `Bun`.
 */
import type { Listen } from "./port.ts";

export type { Handler, Listen, Listener, ListenOptions } from "./port.ts";

export const runtimeListen: Listen = (
  process.versions.bun ? await import("./bun.ts") : await import("./node.ts")
).listen;
