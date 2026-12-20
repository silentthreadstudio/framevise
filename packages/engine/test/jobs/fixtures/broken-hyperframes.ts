/**
 * Stands in for a HyperFrames render that died mid-write yet reported success: runs
 * `painted-hyperframes.ts` with the same arguments, then cuts a frame of the render to 0 bytes,
 * still exiting 0, so the file count matches. The case is picked by the project's name:
 * `broken-first` cuts the 1st frame (ffmpeg then fails to read the sequence at all),
 * `broken-first-white` also paints the 4th white, and `broken-once` cuts the 2nd frame on its
 * first render only. Any other project gets its 2nd frame cut and its 4th painted white: ffmpeg
 * stops reading at the 0-byte frame, which hides the white one from a check that does not count
 * the frames it read.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const PAINTED = join(import.meta.dirname, "painted-hyperframes.ts");
const args = process.argv.slice(2);
const painted = spawnSync(process.execPath, [PAINTED, ...args], { stdio: "inherit" });
if (painted.status !== 0) process.exit(painted.status ?? 1);

const project = args[1] ?? "";
const out = args[args.indexOf("--output") + 1] ?? "";
const name = basename(project);
const cut = (frame: number) => writeFileSync(join(out, `frame_00000${frame}.png`), "");
const white = (frame: number) => {
  const done = spawnSync("ffmpeg", [
    ...["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=white:s=16x16"],
    ...["-frames:v", "1", "-update", "1", join(out, `frame_00000${frame}.png`)],
  ]);
  if (done.status !== 0) throw new Error(`broken-hyperframes: ${done.stderr}`);
};

if (name === "broken-first" || name === "broken-first-white") {
  cut(1);
  if (name === "broken-first-white") white(4);
} else if (name === "broken-once") {
  // The first render leaves a mark in the project, so the next one is clean.
  const mark = join(project, ".broken");
  if (!existsSync(mark)) {
    cut(2);
    mkdirSync(project, { recursive: true });
    writeFileSync(mark, "");
  }
} else {
  cut(2);
  white(4);
}
