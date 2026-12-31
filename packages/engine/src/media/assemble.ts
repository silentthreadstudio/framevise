/**
 * Assembly (plan § 2.2, stage 8): each format's beat renders joined on straight cuts, in film
 * order, with the mix muxed in, or a silent track. Each beat covers its share of the film's clock
 * (`beatSpans`); a render one frame longer drops its last frame, one a frame shorter holds it, and
 * one further off is refused. A transition lies inside the incoming beat, so its picture is that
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

/**
 * The frames of the film each beat covers. The film's clock is in seconds, which voice, cues and
 * sound keep, so a beat runs from the frame nearest its start to the one before the frame nearest
 * its end, both the unrounded sums: the film holds `toFrame` of its length, and no cut is more
 * than half a frame from its time. A beat's own render holds `toFrame(dur)` frames, at most one
 * more or less than its share.
 */
export function beatSpans(
  beats: readonly { dur: number }[],
  fps: number,
): { from: number; count: number }[] {
  let end = 0;
  return beats.map(({ dur }) => {
    const from = toFrame(end, fps);
    end += dur;
    return { from, count: toFrame(end, fps) - from };
  });
}

/** The output encode, as the hash map's masters were made (`film/build.py`). */
const ENCODE = [
  ["-c:v", "libx264", "-preset", "medium", "-crf", "15", "-pix_fmt", "yuv420p"],
  ["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"],
  // The options above do not reach the stream's primaries and transfer; this writes all three.
  ["-bsf:v", "h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1"],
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
  /** Applied to the mix as it is encoded, dB. */
  gainDb?: number;
}

const SOUND_ENCODE = ["-c:a", "aac", "-b:a", "320k", "-ar", "48000"];

const trackInput = ({ mix, silent }: Track) =>
  mix ? ["-i", mix] : silent ? ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"] : [];

/** In float, so that a sample the gain takes past full scale is not clipped before the encoder. */
const gained = (gainDb: number | undefined) =>
  gainDb ? ["-af", `aformat=sample_fmts=fltp,volume=${gainDb}dB`] : [];

/**
 * A video with the picture stream of `video` as it is, byte for byte, and a new track: a video can
 * take a new mix with no render on disk.
 */
export async function replaceTrack(
  { video, file, mix, silent, gainDb }: Track & { video: string; file: string },
  fps: number,
  exec: Exec = localExec,
): Promise<number> {
  const total = (await probe(video, exec)).video?.frames ?? 0;
  const source = trackInput({ ...(mix ? { mix } : {}), ...(silent ? { silent } : {}) });
  await run(exec, [
    ...["ffmpeg", "-v", "error", "-y", "-i", video],
    ...source,
    ...["-map", "0:v:0", "-map", "1:a", "-c:v", "copy"],
    ...SOUND_ENCODE,
    ...gained(gainDb),
    ...["-t", String(total / fps), "-movflags", "+faststart", file],
  ]);
  const made = (await probe(file, exec)).video?.frames ?? 0;
  if (made !== total) throw new Error(`the copy has ${made} frames, the video had ${total}`);
  return total;
}

/** What a clip sounds like: a finished file, from this second of it on. */
export interface ClipSound {
  file: string;
  from: number;
}

/**
 * A video in itself of the pictures of `videos`, one after the other and as they are, with its
 * sound where it has one, cut or filled with silence to its length. The videos were packed alike,
 * and each begins with a whole picture.
 */
export async function packClip(
  { videos, file, fps, sound, scratch }: ClipPack,
  exec: Exec = localExec,
): Promise<number> {
  const list = join(scratch, "videos.txt");
  const quoted = (path: string) => `'${path.replaceAll("'", "'\\''")}'`;
  let total = 0;
  let lines = "";
  for (const video of videos) {
    const frames = (await probe(video, exec)).video?.frames ?? 0;
    total += frames;
    lines += `file ${quoted(video)}\nduration ${(frames / fps).toFixed(6)}\n`;
  }
  writeFileSync(list, lines);
  await run(exec, [
    ...["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", list],
    ...(sound ? ["-ss", String(sound.from), "-i", sound.file] : []),
    ...["-map", "0:v:0", "-c:v", "copy"],
    ...(sound ? ["-map", "1:a:0", "-af", "apad", ...SOUND_ENCODE] : ["-an"]),
    ...["-t", String(total / fps), "-movflags", "+faststart", file],
  ]);
  const made = (await probe(file, exec)).video?.frames ?? 0;
  if (made !== total) throw new Error(`the clip has ${made} pictures, ${total} were drawn`);
  return total;
}

export interface ClipPack {
  videos: readonly string[];
  file: string;
  fps: number;
  sound?: ClipSound | undefined;
  /** A folder to work in. */
  scratch: string;
}

/** A part of a video: its pictures `[from, to)`, and the file it goes to. */
export interface Part {
  file: string;
  from: number;
  to: number;
}

/** How a part is packed: as a finished film is, on its own, so that `packClip` can join it. */
const partEncode = (fps: number) => [
  ...ENCODE,
  ...["-g", String(wholeEvery(fps)), "-r", String(fps)],
  ...["-video_track_timescale", String(fps * 512)],
];

/** What the packing of a part depends on: parts are joined only where it is the same. */
export const partPacking = (fps: number) => partEncode(fps).join(" ");

/** Packs parts of `video`, a few of them, each as a file of its own; all at once. */
export async function packParts(
  { video, fps, parts }: { video: string; fps: number; parts: readonly Part[] },
  exec: Exec = localExec,
): Promise<void> {
  await run(exec, [
    ...["ffmpeg", "-v", "error", "-y"],
    // A little before its first picture, whose time may not be a whole number of anything.
    ...parts.flatMap(({ from }) => ["-ss", String(Math.max(0, (from - 0.25) / fps)), "-i", video]),
    ...parts.flatMap(({ file, from, to }, i) => [
      ...["-map", `${i}:v:0`, "-vf", `setpts=N/(${fps}*TB)`, ...partEncode(fps)],
      ...["-frames:v", String(to - from), file],
    ]),
  ]);
  for (const { file, from, to } of parts) {
    const made = (await probe(file, exec)).video?.frames ?? 0;
    if (made !== to - from) {
      throw new Error(`a part of the film has ${made} pictures, ${to - from} were drawn`);
    }
  }
}

/** A whole picture comes this often, in pictures: every half second. */
const wholeEvery = (fps: number) => Math.max(1, Math.floor(fps / 2));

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
  const chains: string[] = [];
  const spans = beatSpans(film.beats, film.fps);
  let total = 0;
  for (const [i, ref] of film.beats.entries()) {
    const render = Object.hasOwn(renders, ref.id) ? renders[ref.id] : undefined;
    if (!render) throw new Error(`${format}: beat ${ref.id} has no render`);
    const share = spans[i]?.count ?? 0;
    const own = toFrame(ref.dur, film.fps);
    const held = await checkRender(render, own, share, size, `${format}: beat ${ref.id}`, exec);
    total += share;
    if (share === 0) continue;
    const k = chains.length;
    const steps = [
      `setpts=PTS-STARTPTS,fps=${film.fps}`,
      `trim=end_frame=${Math.min(held, share)}`,
      ...(held < share ? [`tpad=stop_mode=clone:stop=${share - held}`] : []),
    ];
    chains.push(`[${k}:v]${steps.join(",")}[v${k}]`);
    args.push(
      ...("video" in render
        ? ["-i", render.video]
        : [
            ["-framerate", String(film.fps), "-start_number", String(render.start)],
            // ffmpeg reads `%` in the path as part of the pattern; `%%` is the sign itself.
            ["-i", join(render.frames.replaceAll("%", "%%"), "frame_%06d.png")],
          ].flat()),
    );
  }
  const n = chains.length;
  const graph = [...chains, `${chains.map((_, k) => `[v${k}]`).join("")}concat=n=${n}:v=1:a=0[v]`];
  const source = trackInput({ ...(mix ? { mix } : {}), ...(silent ? { silent } : {}) });
  await run(exec, [
    "ffmpeg",
    "-v",
    "error",
    "-y",
    ...args,
    ...source,
    "-filter_complex",
    graph.join(";"),
    "-map",
    "[v]",
    ...(source.length > 0 ? ["-map", `${n}:a`, ...SOUND_ENCODE] : ["-an"]),
    ...ENCODE,
    "-g",
    String(wholeEvery(film.fps)),
    "-r",
    String(film.fps),
    "-t",
    String(total / film.fps),
    "-movflags",
    "+faststart",
    file,
  ]);
  const made = (await probe(file, exec)).video?.frames ?? 0;
  if (made !== total) throw new Error(`${format}: assembled ${made} frames, the film has ${total}`);
  return { format, file, frames: total };
}

/**
 * The frames a beat's render holds, at the format's size: `own`, what its length renders to, and
 * at most one more or less than `share`, what the film's clock gives it.
 */
async function checkRender(
  render: BeatRender,
  own: number,
  share: number,
  size: { w: number; h: number },
  what: string,
  exec: Exec,
): Promise<number> {
  if ("frames" in render) {
    if (own === 0 && share > 0) throw new Error(`${what}: the beat is shorter than one frame`);
    for (let f = render.start; f < render.start + Math.min(own, share); f++) {
      if (!existsSync(join(render.frames, frameFile(f)))) {
        throw new Error(`${what}: frame ${f} is missing from ${render.frames}`);
      }
    }
    return own;
  }
  const v = (await probe(render.video, exec)).video;
  if (!v) throw new Error(`${what}: ${render.video} has no picture`);
  if (Math.abs(v.frames - share) > 1) {
    throw new Error(
      `${what}: the render has ${v.frames} frames, its share of the film is ${share}`,
    );
  }
  if (v.w !== size.w || v.h !== size.h) {
    throw new Error(`${what}: the render is ${v.w}x${v.h}, the format ${size.w}x${size.h}`);
  }
  return v.frames;
}
