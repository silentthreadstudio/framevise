/** A sound decoded for measuring. Importing this does nothing, so any suite may use it. */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localExec, run } from "../../src/media/exec.ts";

/**
 * A sound decoded to mono float samples at 48 kHz. It runs through `localExec`, so the test's
 * deadline (`mediaTest`) kills it and the failure reads `stopped, <reason>` on node and bun alike;
 * the samples come back through a file, which `localExec` has no way to hand over in memory.
 */
export async function decode(file: string): Promise<Float32Array> {
  const dir = mkdtempSync(join(tmpdir(), "fv-decode-"));
  try {
    const out = join(dir, "samples.f32");
    await run(localExec, [
      ...["ffmpeg", "-v", "error", "-y", "-i", file, "-ac", "1", "-ar", "48000"],
      ...["-f", "f32le", out],
    ]);
    const bytes = readFileSync(out);
    return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
