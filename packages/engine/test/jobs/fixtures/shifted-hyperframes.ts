/**
 * Stands in for a HyperFrames render that wrote a frame only in part yet reported success: runs
 * `painted-hyperframes.ts` with the same arguments, then, for the chunk at film frame 0 only
 * (output folder `.chunk-0`), cuts its 2nd frame to half its bytes, a truncated PNG that ffmpeg
 * skips rather than stopping at, and paints its 4th black. Still exits 0, so the file count
 * matches. Any other chunk renders clean, so a later chunk's frames can sit on disk beside it.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const PAINTED = join(import.meta.dirname, "painted-hyperframes.ts");
const args = process.argv.slice(2);
const painted = spawnSync(process.execPath, [PAINTED, ...args], { stdio: "inherit" });
if (painted.status !== 0) process.exit(painted.status ?? 1);

const out = args[args.indexOf("--output") + 1] ?? "";
if (basename(out) === ".chunk-0") {
  const second = join(out, "frame_000002.png");
  const bytes = readFileSync(second);
  writeFileSync(second, bytes.subarray(0, Math.floor(bytes.length / 2)));
  const done = spawnSync("ffmpeg", [
    ...["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=black:s=16x16"],
    ...["-frames:v", "1", "-update", "1", join(out, "frame_000004.png")],
  ]);
  if (done.status !== 0) throw new Error(`shifted-hyperframes: ${done.stderr}`);
}
