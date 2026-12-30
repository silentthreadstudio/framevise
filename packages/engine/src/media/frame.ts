/** A small picture of a clip at one second, as a note keeps it. */
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { type Exec, localExec, run } from "./exec.ts";

/** Its short side, px. */
const SHORT = 240;
/** The last frame begins before the clip ends. */
const BEFORE_END = 0.05;

/** Writes the picture of `file`, which is `seconds` long, at `at` to `out`; false when none came of it. */
export async function pictureAt(
  file: string,
  seconds: number,
  at: number,
  out: string,
  exec: Exec = localExec,
): Promise<boolean> {
  if (existsSync(out)) return true;
  mkdirSync(dirname(out), { recursive: true });
  const second = Math.max(0, Math.min(at, seconds - BEFORE_END));
  try {
    await run(exec, [
      ...["ffmpeg", "-v", "error", "-y", "-ss", second.toFixed(3), "-i", file, "-map", "0:v:0"],
      ...["-frames:v", "1", "-q:v", "4", "-vf"],
      `scale='if(lte(iw,ih),${SHORT},-2)':'if(lte(iw,ih),-2,${SHORT})'`,
      ...["-pix_fmt", "yuvj420p", "-f", "image2", "-update", "1", out],
    ]);
  } catch {
    return false;
  }
  return existsSync(out);
}
