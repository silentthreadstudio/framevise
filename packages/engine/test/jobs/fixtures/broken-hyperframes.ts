/**
 * Stands in for a HyperFrames render that died mid-write yet reported success: runs
 * `painted-hyperframes.ts` with the same arguments, then cuts every render's 2nd frame to 0 bytes
 * and paints its 4th white. The file count still matches, and ffmpeg stops reading at the 0-byte
 * frame, so the white one is hidden from a check that does not count the frames it read.
 */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const PAINTED = join(import.meta.dirname, "painted-hyperframes.ts");
const args = process.argv.slice(2);
const painted = spawnSync(process.execPath, [PAINTED, ...args], { stdio: "inherit" });
if (painted.status !== 0) process.exit(painted.status ?? 1);

const out = args[args.indexOf("--output") + 1] ?? "";
writeFileSync(join(out, "frame_000002.png"), "");
const white = spawnSync("ffmpeg", [
  ...["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=white:s=16x16"],
  ...["-frames:v", "1", "-update", "1", join(out, "frame_000004.png")],
]);
if (white.status !== 0) throw new Error(`broken-hyperframes: ${white.stderr}`);
