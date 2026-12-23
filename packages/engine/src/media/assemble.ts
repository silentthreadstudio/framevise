/**
 * Assembly (plan § 2.2, stage 8): each format's beat renders joined on straight cuts, in film
 * order, with the mix muxed in, or a silent track. A render must hold exactly its beat's frames:
 * the beats were built so the last frame of one meets the first of the next, and nothing is
 * trimmed to make them fit. A transition lies inside the incoming beat, so its picture is that
 * beat's own and every beat enters on a straight cut. A full picture comes at least every half
 * second, so a player finds any time at once.
 *
 * `assemble` writes the cue table beside the videos, as the lab's importer and comparisons read it;
 * the engine's job encodes with `assembleFormat`, which writes the video and nothing else.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BeatFilm, FormatId } from "@framevise/spec";
import { type CueTable, toFrame } from "../cues/index.ts";
import { frameFile } from "../jobs/hyperframes.ts";
import { type Exec, localExec, run } from "./exec.ts";
import { probe } from "./measure.ts";

/** A beat's picture in one format: a video file, or a frame folder from the HyperFrames runner. */
export type BeatRender =
  | { video: string }
  /** `frame_000000.png`-named frames; `start` is the number of the beat's first frame. */
  | { frames: string; start: number };

export interface AssembleInput {
  film: BeatFilm;
  /** Each format's beat renders by beat id; a format left out is not assembled. */
  renders: Partial<Record<FormatId, Readonly<Record<string, BeatRender>>>>;
  /** The mix as a WAV file, muxed into every format; picture only when absent. */
  mix?: string;
  /** Written to `cues.json` beside the outputs. */
  cues: CueTable;
  /** The output folder: `<film id>-<format>.mp4` per format, and `cues.json`. */
  out: string;
}

export interface Assembled {
  format: FormatId;
  file: string;
  frames: number;
}

/** The output encode, as the hash map's masters were made (`film/build.py`). */
const ENCODE = [
  ["-c:v", "libx264", "-preset", "medium", "-crf", "15", "-pix_fmt", "yuv420p"],
  ["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"],
].flat();

export async function assemble(
  input: AssembleInput,
  exec: Exec = localExec,
): Promise<{ files: Assembled[]; cues: string }> {
  const { film } = input;
  mkdirSync(input.out, { recursive: true });
  const cues = join(input.out, "cues.json");
  writeFileSync(cues, `${JSON.stringify(input.cues, null, 2)}\n`);
  const files: Assembled[] = [];
  for (const [format, renders] of Object.entries(input.renders) as [
    FormatId,
    Readonly<Record<string, BeatRender>>,
  ][]) {
    const file = join(input.out, `${film.id}-${format}.mp4`);
    const sound = input.mix ? { mix: input.mix } : {};
    files.push(await assembleFormat(film, format, renders, { file, ...sound }, exec));
  }
  return { files, cues };
}

/** The track of a video: the mix, else silence when `silent`, else none. */
export interface Track {
  mix?: string;
  silent?: boolean;
}

/** One format's video of `film`, encoded to `file`. */
export async function assembleFormat(
  film: BeatFilm,
  format: FormatId,
  renders: Readonly<Record<string, BeatRender>>,
  { file, mix, silent }: Track & { file: string },
  exec: Exec = localExec,
): Promise<Assembled> {
  const size = film.formats[format];
  if (!size) throw new Error(`the film declares no ${format} format`);
  const args: string[] = [];
  let total = 0;
  let seconds = 0;
  for (const ref of film.beats) {
    const render = Object.hasOwn(renders, ref.id) ? renders[ref.id] : undefined;
    if (!render) throw new Error(`${format}: beat ${ref.id} has no render`);
    const frames = toFrame(ref.dur, film.fps);
    await checkRender(render, frames, size, `${format}: beat ${ref.id}`, exec);
    args.push(
      ...("video" in render
        ? ["-i", render.video]
        : [
            ["-framerate", String(film.fps), "-start_number", String(render.start)],
            ["-i", join(render.frames, "frame_%06d.png")],
          ].flat()),
    );
    total += frames;
    seconds += ref.dur;
  }
  const n = film.beats.length;
  const graph = [
    ...film.beats.map((_, k) => `[${k}:v]setpts=PTS-STARTPTS,fps=${film.fps}[v${k}]`),
    `${film.beats.map((_, k) => `[v${k}]`).join("")}concat=n=${n}:v=1:a=0[v]`,
  ].join(";");
  const source = mix
    ? ["-i", mix]
    : silent
      ? ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]
      : [];
  await run(exec, [
    "ffmpeg",
    "-v",
    "error",
    "-y",
    ...args,
    ...source,
    "-filter_complex",
    graph,
    "-map",
    "[v]",
    ...(source.length > 0
      ? ["-map", `${n}:a`, "-c:a", "aac", "-b:a", "320k", "-ar", "48000"]
      : ["-an"]),
    ...ENCODE,
    "-g",
    String(Math.max(1, Math.floor(film.fps / 2))),
    "-r",
    String(film.fps),
    "-t",
    String(seconds),
    "-movflags",
    "+faststart",
    file,
  ]);
  const made = (await probe(file, exec)).video?.frames ?? 0;
  if (made !== total) throw new Error(`${format}: assembled ${made} frames, the film has ${total}`);
  return { format, file, frames: total };
}

/** A render holds exactly the beat's frames, at the format's size. */
async function checkRender(
  render: BeatRender,
  frames: number,
  size: { w: number; h: number },
  what: string,
  exec: Exec,
): Promise<void> {
  if ("frames" in render) {
    for (let f = render.start; f < render.start + frames; f++) {
      if (!existsSync(join(render.frames, frameFile(f)))) {
        throw new Error(`${what}: frame ${f} is missing from ${render.frames}`);
      }
    }
    return;
  }
  const v = (await probe(render.video, exec)).video;
  if (!v) throw new Error(`${what}: ${render.video} has no picture`);
  if (v.frames !== frames)
    throw new Error(`${what}: the render has ${v.frames} frames, the beat ${frames}`);
  if (v.w !== size.w || v.h !== size.h) {
    throw new Error(`${what}: the render is ${v.w}x${v.h}, the format ${size.w}x${size.h}`);
  }
}
