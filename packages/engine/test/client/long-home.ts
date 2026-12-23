/** A home under `root` whose socket path is exactly as long as a test needs. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { enginePaths } from "../../src/client/index.ts";

/** A home, with accents in its name, whose socket path is `bytes` bytes long. */
export function homeOfSocketBytes(root: string, bytes: number): string {
  const start = join(root, "éé");
  const more = bytes - Buffer.byteLength(enginePaths(start).socket);
  assert.ok(more >= 0, `${root} is too long a folder for this test`);
  return `${start}${"h".repeat(more)}`;
}
