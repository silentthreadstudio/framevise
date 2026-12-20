/**
 * Small media made at test time with ffmpeg's generators, in a temporary folder: no recorded
 * picture or sound lives in the repository.
 */
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BeatFilm, Format, FormatId } from "@framevise/spec";
import { film as cueFilm } from "../cues/film.ts";

export function ffmpeg(args: readonly string[]): Promise<void> {
  return new Promise((resolve, reject) =>
    execFile("ffmpeg", ["-v", "error", "-y", ...args], (e, _out, err) =>
      e ? reject(new Error(`ffmpeg ${args.join(" ")}: ${err || e.message}`)) : resolve(),
    ),
  );
}

/** A temporary folder and a way to remove it. */
export function scratch(prefix = "fv-media-"): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/**
 * A moving test pattern (`testsrc2`) of `frames` frames, w x h at `fps`, every frame different;
 * `color` gives a flat colour instead, every frame the same.
 */
export async function video(
  path: string,
  opts: { w: number; h: number; fps: number; frames: number; color?: string },
): Promise<string> {
  const size = `${opts.w}x${opts.h}`;
  const source = opts.color
    ? `color=c=${opts.color}:s=${size}:r=${opts.fps}`
    : `testsrc2=s=${size}:r=${opts.fps}`;
  await ffmpeg([
    ...["-f", "lavfi", "-i", source],
    ...["-frames:v", String(opts.frames), "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p"],
    path,
  ]);
  return path;
}

/** A sine tone as a WAV file. */
export async function tone(path: string, seconds: number, hz = 440): Promise<string> {
  await ffmpeg(["-f", "lavfi", "-i", `sine=f=${hz}:d=${seconds}:r=48000`, path]);
  return path;
}

/** A small format, so assembled test films encode fast. */
export function smallFormat(w: number, h: number): Format {
  return {
    w,
    h,
    safe: {
      title: { x: 0, y: 0, w, h },
      action: { x: 0, y: 0, w, h },
      captions: { x: 0, y: 0, w, h },
    },
    floors: { textPx: 40, labelCapPx: 54 },
  };
}

/** A beat film at 30 fps with beats of the given lengths (seconds) and small formats. */
export function beatFilm(
  durs: Record<string, number>,
  formats: Partial<Record<FormatId, Format>> = { "16x9": smallFormat(64, 36) },
): BeatFilm {
  const f = cueFilm(
    Object.entries(durs).map(([id, dur]) => ({ id, dur, dir: `beats/${id}/` })),
    { formats: Object.keys(formats) as FormatId[] },
  );
  return { ...f, formats };
}

/**
 * `seconds` of moving pattern, then `stillSeconds` of one flat colour, then `seconds` more of
 * pattern: a still in the middle of the picture.
 */
export async function withStill(
  path: string,
  opts: { w: number; h: number; fps: number; seconds: number; stillSeconds: number },
): Promise<string> {
  const s = `s=${opts.w}x${opts.h}:r=${opts.fps}`;
  await ffmpeg([
    "-filter_complex",
    [
      `testsrc2=${s}:d=${opts.seconds}[a]`,
      `color=c=gray:${s}:d=${opts.stillSeconds}[b]`,
      `testsrc2=${s}:d=${opts.seconds}[c]`,
      "[a][b][c]concat=n=3",
    ].join(";"),
    ...["-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p"],
    path,
  ]);
  return path;
}

/** Colour clips joined on straight cuts: `[["red", 10], ["blue", 10]]` cuts at frame 10. */
export async function colourCuts(
  path: string,
  clips: readonly [string, number][],
  opts: { w: number; h: number; fps: number },
): Promise<string> {
  const s = `s=${opts.w}x${opts.h}:r=${opts.fps}`;
  await ffmpeg([
    "-filter_complex",
    [
      ...clips.map(([c, n], i) => `color=c=${c}:${s}:d=${n / opts.fps}[c${i}]`),
      `${clips.map((_, i) => `[c${i}]`).join("")}concat=n=${clips.length}`,
    ].join(";"),
    ...["-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p"],
    path,
  ]);
  return path;
}

/**
 * A still pattern panned slowly, `seconds` long at 30 fps and w x h: a 1920x1080 window slides
 * 1 px a frame across a still twice its size (1.6 % of its width a second), averaged down.
 */
export async function slowPan(
  path: string,
  opts: { w: number; h: number; seconds: number },
): Promise<string> {
  const frames = Math.round(opts.seconds * 30);
  await ffmpeg([
    "-filter_complex",
    [
      "testsrc2=s=3840x2160:r=30,trim=end_frame=1",
      `loop=loop=${frames - 1}:size=1`,
      // Planar RGB, so the window moves a pixel at a time (4:2:0 would round it to two).
      "format=gbrp,crop=1920:1080:x=n:y=540",
      `scale=${opts.w}:${opts.h}:flags=area`,
    ].join(","),
    ...["-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p"],
    path,
  ]);
  return path;
}
