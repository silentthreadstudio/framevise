/**
 * Stands in for the HyperFrames CLI with pixels: runs `children/fake-hyperframes.ts` with the same
 * arguments, then paints the frames it wrote as real PNGs, so the runner's blank check has
 * something to read. Software raster never draws a blank frame on purpose, so the blank cases are
 * picked by the project's name: `white` paints the first frame of every render white, `white-once`
 * does so on its first render only, and `black` paints every frame black. Any other project gets
 * a moving test pattern.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const FAKE = join(import.meta.dirname, "..", "children", "fake-hyperframes.ts");
const args = process.argv.slice(2);
const fake = spawnSync(process.execPath, [FAKE, ...args], { stdio: "inherit" });
if (fake.status !== 0) process.exit(fake.status ?? 1);

const ffmpeg = (source: string, frames: number, first: string) => {
  const done = spawnSync("ffmpeg", [
    ...["-v", "error", "-y", "-f", "lavfi", "-i", `${source}:s=16x16`],
    ...["-frames:v", String(frames), "-start_number", "1", join(out, first)],
  ]);
  if (done.status !== 0) throw new Error(`painted-hyperframes: ${done.stderr}`);
};

const project = args[1] ?? "";
const out = args[args.indexOf("--output") + 1] ?? "";
const count = readdirSync(out).filter((f) => f.endsWith(".png")).length;
if (count > 0) {
  const name = basename(project);
  ffmpeg(name === "black" ? "color=c=black:r=30" : "testsrc2=r=30", count, "frame_%06d.png");
  // The first render of `white-once` leaves a mark in the project, so the next one is clean.
  const mark = join(project, ".painted-white");
  if (name === "white" || (name === "white-once" && !existsSync(mark))) {
    ffmpeg("color=c=white:r=30", 1, "frame_000001.png");
    mkdirSync(project, { recursive: true });
    writeFileSync(mark, "");
  }
}
