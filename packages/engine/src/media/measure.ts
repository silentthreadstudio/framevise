/**
 * Measurements on rendered files (plan § 2.2, `measure.*`): length and size, loudness, the pixels
 * that change across a join, SSIM against a reference, stills, motion, blank frames, frames as RGB
 * or averaged down, where a sound peaks and how loud it is around a cut. Each runs ffprobe
 * or ffmpeg; frames and samples pass through a temporary `.noindex` folder, removed afterwards.
 */
import {
  closeSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { frameFolder } from "../jobs/frames.ts";
import { type Exec, filterPath, localExec, run } from "./exec.ts";

export interface Probe {
  /** Seconds, from the container. */
  duration: number;
  video?: { frames: number; w: number; h: number; fps: number };
  audio?: { sampleRate: number; channels: number };
  /** How many picture or sound streams the file holds, set only when there is more than one. */
  pictureStreams?: number;
  soundStreams?: number;
}

/**
 * The file's first video and audio streams; video frames are counted, not estimated. Cover art
 * (an `attached_pic` stream, as in an mp3) is not a video stream.
 */
export async function probe(file: string, exec: Exec = localExec): Promise<Probe> {
  const { lines } = await run(exec, [
    "ffprobe",
    "-v",
    "error",
    "-count_packets",
    "-show_entries",
    "stream=codec_type,width,height,r_frame_rate,nb_read_packets,sample_rate,channels:stream_disposition=attached_pic:format=duration",
    "-of",
    "json",
    file,
  ]);
  const json = JSON.parse(lines.join("\n")) as {
    streams?: (Record<string, string | number | undefined> & {
      disposition?: { attached_pic?: number };
    })[];
    format?: { duration?: string };
  };
  const streams = json.streams ?? [];
  const v = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const a = streams.find((s) => s.codec_type === "audio");
  const out: Probe = { duration: Number(json.format?.duration ?? 0) };
  if (v) {
    const [num = 0, den = 1] = String(v.r_frame_rate).split("/").map(Number);
    out.video = {
      frames: Number(v.nb_read_packets),
      w: Number(v.width),
      h: Number(v.height),
      fps: num / den,
    };
  }
  if (a) out.audio = { sampleRate: Number(a.sample_rate), channels: Number(a.channels) };
  const pictures = streams.filter((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const sounds = streams.filter((s) => s.codec_type === "audio");
  if (pictures.length > 1) out.pictureStreams = pictures.length;
  if (sounds.length > 1) out.soundStreams = sounds.length;
  return out;
}

/** The files already decoded whole, by what they were then. */
const decodedWhole = new Set<string>();

/**
 * Rejects with a `ShortReadError` unless every frame the file holds (`probe` counts its packets)
 * decodes: ffmpeg skips a frame it cannot decode and exits 0, so what reads frames would judge
 * less than the file and call it all. Every such read here asks this first; a file is decoded for
 * it once for as long as it keeps its size and times.
 */
export async function wholePicture(file: string, exec: Exec = localExec): Promise<void> {
  const v = (await probe(file, exec)).video;
  if (!v) return;
  const s = statSync(file);
  const key = JSON.stringify([file, s.size, s.mtimeMs, s.ctimeMs]);
  if (decodedWhole.has(key)) return;
  const dir = mkdtempSync(join(tmpdir(), "fv-whole-"));
  try {
    const log = join(dir, "frames.txt");
    const { stderr } = await run(exec, [
      "ffmpeg",
      "-v",
      "error",
      "-i",
      file,
      "-map",
      "0:v:0",
      "-vf",
      // A frame is printed only when it carries something, so each is given a key.
      `metadata=mode=add:key=read:value=1,metadata=mode=print:file=${filterPath(log)}`,
      "-fps_mode",
      "passthrough",
      "-f",
      "null",
      "-",
    ]);
    const read = [...readText(log).matchAll(/pts_time:(-?[\d.]+)/g)].map((m) => Number(m[1]));
    // ffmpeg patches over damage it can, and says so only here: the frames are all there.
    const said = stderr.trim().split("\n")[0];
    if (read.length < v.frames) {
      const skipped = await markedToSkip(file, exec);
      if (skipped >= v.frames - read.length) {
        throw new ShortReadError(
          file,
          read.length,
          v.frames,
          undefined,
          `${file} was cut without re-encoding: ${skipped} of its ${v.frames} frames are marked ` +
            "to be skipped, so a player and ffmpeg show less than the file holds: encode it again",
        );
      }
      const first = await firstUnread(file, read, exec);
      throw new ShortReadError(file, read.length, v.frames, first);
    }
    if (said) {
      const message = `${file} does not decode cleanly, so its picture is not the one encoded: render it again; ffmpeg: ${said}`;
      throw new ShortReadError(file, read.length, v.frames, undefined, message);
    }
    decodedWhole.add(key);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A sound ffmpeg cannot decode as it was encoded. */
export class DecodeError extends Error {
  override name = "DecodeError";
}

/** The sounds already decoded whole, by what they were then. */
const soundWhole = new Set<string>();

/**
 * Rejects with a `DecodeError` when ffmpeg reports an error decoding the file's first sound stream:
 * it patches over or drops what it cannot decode and exits 0, so what reads the sound would judge
 * what is left. A file is decoded for it once for as long as it keeps its size and times.
 */
export async function wholeSound(file: string, exec: Exec = localExec): Promise<void> {
  const s = statSync(file);
  const key = JSON.stringify([file, s.size, s.mtimeMs, s.ctimeMs]);
  if (soundWhole.has(key)) return;
  const argv = ["ffmpeg", "-v", "error", "-i", file, "-map", "0:a:0", "-f", "null", "-"];
  const exit = await exec(argv);
  if (exit.error) throw new Error(exit.hung ? exit.error : `ffmpeg failed (${exit.error})`);
  // Only the end of what it printed is kept, so its first line may be cut: a whole one opens "[".
  const lines = exit.stderr.trim().split("\n");
  const said = lines.find((line) => line.startsWith("[")) ?? lines[0];
  if (exit.code !== 0 || said) {
    throw new DecodeError(
      `${file} does not decode cleanly, so its sound is not the one encoded: encode it again, or replace it; ffmpeg: ${said || `exit ${exit.code}`}`,
    );
  }
  soundWhole.add(key);
}

/** How many of the picture's packets the container says not to show, as a stream copy leaves them. */
async function markedToSkip(file: string, exec: Exec): Promise<number> {
  const { lines } = await run(exec, [
    "ffprobe",
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "packet=flags",
    "-of",
    "csv=p=0",
    file,
  ]);
  return lines.filter((l) => l.includes("D")).length;
}

/** The number of the first frame whose packet's time no decoded frame has. */
async function firstUnread(file: string, read: readonly number[], exec: Exec): Promise<number> {
  const { lines } = await run(exec, [
    "ffprobe",
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "packet=pts_time",
    "-of",
    "csv=p=0",
    file,
  ]);
  const held = lines
    .map((l) => Number.parseFloat(l))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const seen = new Set(read.map((t) => Math.round(t * 1000)));
  const at = held.findIndex((t) => !seen.has(Math.round(t * 1000)));
  return at < 0 ? read.length : at;
}

export interface Loudness {
  /** Integrated loudness, LUFS. */
  lufs: number;
  /** True peak, dBTP. */
  dbtp: number;
  /** Loudness range, LU. */
  lra: number;
}

/** EBU R128 over the file's first audio stream (ffmpeg `ebur128`, true peak on). */
export async function loudness(file: string, exec: Exec = localExec): Promise<Loudness> {
  const { stderr } = await run(exec, [
    "ffmpeg",
    "-nostats",
    "-hide_banner",
    "-i",
    file,
    "-map",
    "0:a:0",
    "-af",
    "ebur128=peak=true:framelog=quiet",
    "-f",
    "null",
    "-",
  ]);
  const summary = stderr.slice(stderr.lastIndexOf("Summary:"));
  const value = (label: string) => {
    const m = new RegExp(`${label}:\\s+(-?[\\d.]+|-inf)`).exec(summary);
    if (!m?.[1]) throw new Error(`ebur128 printed no ${label} for ${file}`);
    return m[1] === "-inf" ? Number.NEGATIVE_INFINITY : Number(m[1]);
  };
  return { lufs: value("I"), dbtp: value("Peak"), lra: value("LRA") };
}

/** A still the picture holds, in seconds. */
export interface Still {
  start: number;
  end: number;
}

/**
 * Where the picture holds still for at least `minSeconds` (ffmpeg `freezedetect`; `noise` is its
 * `n`). A still that runs to the end of the file ends there.
 */
export async function stills(
  file: string,
  opts: { noise?: number; minSeconds?: number } = {},
  exec: Exec = localExec,
): Promise<Still[]> {
  await wholePicture(file, exec);
  const dir = mkdtempSync(join(tmpdir(), "fv-stills-"));
  try {
    const log = join(dir, "freeze.txt");
    const filter = `freezedetect=n=${opts.noise ?? 0.0008}:d=${opts.minSeconds ?? 1},metadata=mode=print:file=${filterPath(log)}`;
    await run(exec, [
      "ffmpeg",
      "-v",
      "error",
      "-i",
      file,
      "-map",
      "0:v:0",
      "-vf",
      filter,
      "-f",
      "null",
      "-",
    ]);
    const text = readText(log);
    const out: Still[] = [];
    let open: number | undefined;
    for (const m of text.matchAll(/lavfi\.freezedetect\.freeze_(start|end)=([\d.]+)/g)) {
      if (m[1] === "start") open = Number(m[2]);
      else if (open !== undefined) {
        out.push({ start: open, end: Number(m[2]) });
        open = undefined;
      }
    }
    if (open !== undefined) {
      const v = (await probe(file, exec)).video;
      out.push({ start: open, end: v ? v.frames / v.fps : open });
    }
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The short side, px, a frame is averaged down to before its motion is measured: 15x for 1080p,
 * so a pan of 1 px a frame moves 1/15 px and no area can change by more than about 255/15 = 17,
 * whatever the picture, while what appears, changes or crosses the frame changes far more.
 */
export const MOTION_SIDE = 72;

/**
 * The frame rate motion is stated at: each change is scaled to what it is over 1/30 s, so a
 * threshold means the same motion at 24, 25, 30 or 60 fps (at 60 fps a frame changes half as much).
 */
export const MOTION_RATE = 30;

/** How much a picture changes from frame to frame, per 1/`MOTION_RATE` s. */
export interface Motion {
  fps: number;
  /** For each change, the stream time of its later frame, seconds. */
  at: number[];
  /**
   * From each frame to the next, the largest change of luma (of 255) of any pixel of the frames
   * averaged down to `MOTION_SIDE`: `changes[i]` is from frame i to frame i + 1.
   */
  changes: number[];
  /** The share (0-1) of those pixels whose change is over the `over` asked for. */
  shares: number[];
}

/**
 * One level of 255 in the 16-bit full-range gray motion is measured in (65535 = 255). The frames
 * are averaged down and differenced at 16 bits, so a change is compared before it is rounded to a
 * whole level: `over` scaled to a frame rate (2.5 at 24 fps, 1 at 60) is exact at every rate.
 */
const LEVEL = 65535 / 255;

/**
 * A picture's motion energy over time: each frame's difference from the one before (ffmpeg
 * `tblend`), scaled to `MOTION_RATE`; its brightest pixel read by `signalstats` (YMAX), then the
 * share of its pixels over `over` (a `lut` to white or black, then YAVG). Both are read at 16 bits
 * (`LEVEL`) and given in levels of 255.
 */
export async function motion(
  file: string,
  opts: { over: number },
  exec: Exec = localExec,
): Promise<Motion> {
  const v = (await probe(file, exec)).video;
  if (!v) throw new Error(`${file} has no video stream`);
  await wholePicture(file, exec);
  const rate = v.fps / MOTION_RATE;
  const dir = mkdtempSync(join(tmpdir(), "fv-motion-"));
  try {
    const [most, share] = [join(dir, "most.txt"), join(dir, "share.txt")];
    const filter = [
      `scale=w=${MOTION_SIDE}:h=${MOTION_SIDE}:force_original_aspect_ratio=increase:flags=area:out_range=full`,
      "format=gray16le",
      // From the second frame on, each frame's absolute difference from the one before.
      "tblend=all_mode=difference",
      "signalstats",
      `metadata=mode=print:file=${filterPath(most)}`,
      `lut=y=gt(val\\,${(opts.over / rate) * LEVEL})*65535`,
      "signalstats",
      `metadata=mode=print:file=${filterPath(share)}`,
    ].join(",");
    await run(exec, [
      "ffmpeg",
      "-v",
      "error",
      "-i",
      file,
      "-map",
      "0:v:0",
      "-vf",
      filter,
      "-f",
      "null",
      "-",
    ]);
    const text = readText(most);
    const at = [...text.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1]));
    const changes = [...text.matchAll(/signalstats\.YMAX=(\d+)/g)].map(
      (m) => (Number(m[1]) / LEVEL) * rate,
    );
    const shares = [...readText(share).matchAll(/signalstats\.YAVG=([\d.]+)/g)].map(
      (m) => Number(m[1]) / 65535,
    );
    if (at.length !== changes.length || shares.length !== changes.length) {
      throw new Error(`${file}: motion read ${changes.length} changes, ${shares.length} shares`);
    }
    return { fps: v.fps, at, changes, shares };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** What makes a moment stand still: nothing that can be seen comes soon after it. */
export interface StillMeasure {
  /** How far ahead is looked, seconds. */
  seconds: number;
  /** A pixel has changed when it differs by more than this, of 255. */
  levels: number;
  /** The share (0-1) of the picture that must have changed for something to have happened. */
  area: number;
}

/** The moments of a picture that have `seconds` after them, and how many of those stand still. */
export interface Stillness {
  fps: number;
  moments: number;
  still: number;
}

/**
 * A moment (a frame) stands still when no frame in the `seconds` after it differs from it by more
 * than `levels` on at least `area` of the picture, averaged down to `MOTION_SIDE` at 16 bits. It
 * compares across time and not frame to frame, so a drawing held for two or three frames is not a
 * stop.
 */
export async function stillness(
  file: string,
  measure: StillMeasure,
  exec: Exec = localExec,
): Promise<Stillness> {
  const v = (await probe(file, exec)).video;
  if (!v) throw new Error(`${file} has no video stream`);
  const short = Math.min(v.w, v.h);
  const [w, h] = [v.w, v.h].map((side) => Math.round((side * MOTION_SIDE) / short)) as [
    number,
    number,
  ];
  const ahead = Math.max(1, Math.round(measure.seconds * v.fps));
  const over = measure.levels * LEVEL;
  const enough = measure.area * w * h;
  await wholePicture(file, exec);
  const dir = mkdtempSync(join(tmpdir(), "fv-still-"));
  try {
    const raw = join(dir, "gray.raw");
    await run(exec, [
      "ffmpeg",
      "-v",
      "error",
      "-i",
      file,
      "-map",
      "0:v:0",
      "-vf",
      `scale=${w}:${h}:flags=area:out_range=full,format=gray16le`,
      "-fps_mode",
      "passthrough",
      "-f",
      "rawvideo",
      raw,
    ]);
    // The last `ahead` + 1 frames, read one at a time: a long film is not held in memory.
    const ring = Array.from({ length: ahead + 1 }, () => new Uint16Array(w * h));
    const at = (frame: number) => ring[frame % ring.length] as Uint16Array;
    const out: Stillness = { fps: v.fps, moments: 0, still: 0 };
    const fd = openSync(raw, "r");
    try {
      for (let n = 0; readSync(fd, at(n)) === w * h * 2; n++) {
        const from = n - ahead;
        if (from < 0) continue;
        out.moments++;
        if (!moves(at, from, ahead, over, enough)) out.still++;
      }
    } finally {
      closeSync(fd);
    }
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Whether any of the `ahead` frames after `from` differs from it on `enough` pixels. */
function moves(
  at: (frame: number) => Uint16Array,
  from: number,
  ahead: number,
  over: number,
  enough: number,
): boolean {
  const first = at(from);
  for (let k = 1; k <= ahead; k++) {
    const next = at(from + k);
    let changed = 0;
    for (let i = 0; i < first.length; i++) {
      if (Math.abs((next[i] as number) - (first[i] as number)) > over && ++changed >= enough) {
        return true;
      }
    }
  }
  return false;
}

/** Seconds to the microsecond, so a span read from ffmpeg's times prints as it is. */
const us = (t: number) => Math.round(t * 1e6) / 1e6 || 0;

/**
 * The stretches in which every frame is quiet, in time order: its largest change is under
 * `floor`, or the share of the frame changing is under `share` (only a small part moves). A run
 * of quiet changes from frame i holds frames i to i + run, so it spans run + 1 frames.
 */
export function nearStills(m: Motion, limits: { floor: number; share: number }): Still[] {
  const out: Still[] = [];
  const frame = 1 / m.fps;
  let from = -1;
  for (let i = 0; i <= m.changes.length; i++) {
    const quiet =
      i < m.changes.length &&
      ((m.changes[i] as number) < limits.floor || (m.shares[i] as number) < limits.share);
    if (quiet && from < 0) from = i;
    else if (!quiet && from >= 0) {
      out.push({
        start: us((m.at[from] as number) - frame),
        end: us((m.at[i - 1] as number) + frame),
      });
      from = -1;
    }
  }
  return out;
}

/**
 * How far, of 255, a channel may sit from 255 or 0 in a blank frame: an encode's rounding, never
 * a picture. A frame is white when every channel of every pixel is at least 255 minus this, and
 * black when every one is at most this.
 */
export const BLANK_TOLERANCE = 4;

/** The blank frames of a picture, 0-based in the order decoded, and how many frames it holds. */
export interface Blanks {
  white: number[];
  black: number[];
  frames: number;
}

/**
 * A picture that held fewer frames than a blank check asked for: one it could not decode ends or
 * skips the read (ffmpeg exits 0 on it), so the frames after it were never judged.
 */
export class ShortReadError extends Error {
  override name = "ShortReadError";
  /** The frames read, from the first. */
  readonly read: number;
  readonly expected: number;
  constructor(file: string, read: number, expected: number, first?: number, message?: string) {
    const where = first === undefined ? "" : `; frame ${first} is the first that cannot be read`;
    super(message ?? `${file}: read ${read} of ${expected} frames${where}: render it again`);
    this.read = read;
    this.expected = expected;
  }
}

/**
 * Finds the white and black frames of a video, or of an image sequence (`frame_%06d.png` with
 * `start`, its first number, which must exist). `frames` bounds how many are judged (for a
 * sequence, the files numbered `start` to `start + frames - 1`), and fewer read rejects with a
 * `ShortReadError`. Each frame's
 * channels are laid side by side as one grey picture, so ffmpeg's `signalstats` gives the lowest
 * and highest value of any channel of any pixel.
 */
export async function blanks(
  file: string,
  opts: { start?: number; frames?: number } = {},
  exec: Exec = localExec,
): Promise<Blanks> {
  // A file read whole; a sequence, or a bounded read, is counted against what was asked below.
  if (opts.start === undefined && opts.frames === undefined) await wholePicture(file, exec);
  const dir = mkdtempSync(join(tmpdir(), "fv-blanks-"));
  try {
    const log = join(dir, "stats.txt");
    // Bounded in the graph: `-frames:v` limits only the output, and the filters see a frame more.
    // A sequence is bounded by file, not by frames decoded: image2 stamps each file's pts with its
    // place in the sequence, so a frame ffmpeg skips cannot pull in a file past the last asked for.
    const bound = opts.start === undefined ? "end_frame" : "end_pts";
    const trim = opts.frames === undefined ? "" : `trim=${bound}=${opts.frames},`;
    const graph = [
      `[0:v:0]${trim}format=gbrp,extractplanes=g+b+r[g][b][r]`,
      `[g][b][r]hstack=inputs=3,signalstats,metadata=mode=print:file=${filterPath(log)}`,
    ].join(";");
    await run(exec, [
      "ffmpeg",
      "-v",
      "error",
      // A range of 1: a missing first file fails, where image2 would quietly start a few later.
      ...(opts.start === undefined
        ? []
        : ["-start_number", String(opts.start), "-start_number_range", "1"]),
      "-i",
      file,
      "-filter_complex",
      graph,
      "-f",
      "null",
      "-",
    ]);
    const out: Blanks = { white: [], black: [], frames: 0 };
    let frame = -1;
    let min = 0;
    for (const m of readText(log).matchAll(/^frame:(\d+)|signalstats\.Y(MIN|MAX)=(\d+)/gm)) {
      if (m[1] !== undefined) {
        frame = Number(m[1]);
        out.frames = frame + 1;
      } else if (m[2] === "MIN") min = Number(m[3]);
      else {
        if (min >= 255 - BLANK_TOLERANCE) out.white.push(frame);
        if (Number(m[3]) <= BLANK_TOLERANCE) out.black.push(frame);
      }
    }
    if (opts.frames !== undefined && out.frames < opts.frames) {
      throw new ShortReadError(file, out.frames, opts.frames);
    }
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Frames decoded to RGB (8 bits per channel, row by row), read one at a time. */
export interface Frames {
  w: number;
  h: number;
  /** The frame's RGB bytes; it must be one of the frames asked for. */
  read(frame: number): Uint8Array;
  /** Removes the decoded frames. */
  close(): void;
}

/** Decodes the listed frames (0-based) of a video once, stopping after the last one. */
export async function frames(
  file: string,
  list: readonly number[],
  exec: Exec = localExec,
): Promise<Frames> {
  const v = (await probe(file, exec)).video;
  if (!v) throw new Error(`${file} has no video stream`);
  const wanted = [...new Set(list)].sort((a, b) => a - b);
  const bad = wanted.find((f) => !Number.isInteger(f) || f < 0 || f >= v.frames);
  if (bad !== undefined) throw new RangeError(`${file} has no frame ${bad} (it has ${v.frames})`);
  await wholePicture(file, exec);
  const dir = frameFolder(join(mkdtempSync(join(tmpdir(), "fv-frames-")), "frames"));
  const remove = () => rmSync(join(dir, ".."), { recursive: true, force: true });
  try {
    if (wanted.length > 0) {
      await run(exec, [
        "ffmpeg",
        "-v",
        "error",
        "-i",
        file,
        "-map",
        "0:v:0",
        "-vf",
        `select=${selectExpr(wanted)}`,
        "-fps_mode",
        "passthrough",
        "-frames:v",
        String(wanted.length),
        "-f",
        "image2",
        "-c:v",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        join(dir, "f_%06d.rgb"),
      ]);
    }
  } catch (e) {
    remove();
    throw e;
  }
  const size = v.w * v.h * 3;
  return {
    w: v.w,
    h: v.h,
    read(frame) {
      const k = wanted.indexOf(frame);
      if (k < 0) throw new RangeError(`frame ${frame} was not decoded`);
      const bytes = readFileSync(join(dir, `f_${String(k + 1).padStart(6, "0")}.rgb`));
      if (bytes.length !== size) throw new Error(`frame ${frame} decoded to ${bytes.length} bytes`);
      return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);
    },
    close: remove,
  };
}

/**
 * The `select` expression that keeps exactly these frame numbers (ascending), run by run. The
 * terms are added in pairs of pairs: ffmpeg refuses an expression nested over 100 deep, which a
 * plain sum of 101 terms is.
 */
function selectExpr(list: readonly number[]): string {
  const runs: string[] = [];
  for (let i = 0; i < list.length; ) {
    let j = i;
    while (list[j + 1] === (list[j] as number) + 1) j++;
    runs.push(j === i ? `eq(n\\,${list[i]})` : `between(n\\,${list[i]}\\,${list[j]})`);
    i = j + 1;
  }
  return sum(runs);
}

function sum(terms: readonly string[]): string {
  if (terms.length <= 2) return terms.join("+");
  const half = Math.ceil(terms.length / 2);
  return `(${sum(terms.slice(0, half))})+(${sum(terms.slice(half))})`;
}

/**
 * The short side, px, a frame is averaged down to before its regions are read: 7.5x for 1080p,
 * so a panel keeps its shape and a box its edges, while grain and an encode's noise average out.
 */
export const REGION_SIDE = 144;

/**
 * Frames averaged down to `REGION_SIDE` px on the short side, as full-range YUV (0-255, neutral
 * chroma at 128).
 */
export interface RegionFrames {
  /** The size decoded to. */
  w: number;
  h: number;
  /** The size of the file's picture. */
  source: { w: number; h: number };
  /** Each frame asked for (0-based): its Y, then U, then V plane, each `w * h` row by row. */
  frames: Map<number, Uint8Array>;
}

/** Decodes the listed frames (0-based) of a video once, averaged down (`REGION_SIDE`). */
export async function regionFrames(
  file: string,
  list: readonly number[],
  exec: Exec = localExec,
): Promise<RegionFrames> {
  const v = (await probe(file, exec)).video;
  if (!v) throw new Error(`${file} has no video stream`);
  const wanted = [...new Set(list)].sort((a, b) => a - b);
  const bad = wanted.find((f) => !Number.isInteger(f) || f < 0 || f >= v.frames);
  if (bad !== undefined) throw new RangeError(`${file} has no frame ${bad} (it has ${v.frames})`);
  await wholePicture(file, exec);
  const short = Math.min(v.w, v.h);
  const [w, h] = [v.w, v.h].map((side) => Math.round((side * REGION_SIDE) / short)) as [
    number,
    number,
  ];
  const out: RegionFrames = { w, h, source: { w: v.w, h: v.h }, frames: new Map() };
  if (wanted.length === 0) return out;
  const dir = mkdtempSync(join(tmpdir(), "fv-regions-"));
  try {
    const raw = join(dir, "yuv.raw");
    await run(exec, [
      "ffmpeg",
      "-v",
      "error",
      "-i",
      file,
      "-map",
      "0:v:0",
      "-vf",
      `select=${selectExpr(wanted)},scale=${w}:${h}:flags=area:out_range=full,format=yuv444p`,
      "-fps_mode",
      "passthrough",
      "-frames:v",
      String(wanted.length),
      "-f",
      "rawvideo",
      raw,
    ]);
    const bytes = readFileSync(raw);
    const size = 3 * w * h;
    if (bytes.length !== size * wanted.length) {
      throw new Error(`${file}: decoded ${bytes.length / size} of ${wanted.length} frames`);
    }
    for (const [k, frame] of wanted.entries()) {
      out.frames.set(frame, new Uint8Array(bytes.buffer, bytes.byteOffset + k * size, size));
    }
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A channel counts as changed when it moves by more than this (of 255), as in the hash map's edit list. */
export const CHANGE_THRESHOLD = 10;

/** The percentage of pixels in which any channel differs by more than `threshold`. */
export function changedPct(a: Uint8Array, b: Uint8Array, threshold = CHANGE_THRESHOLD): number {
  if (a.length !== b.length || a.length % 3 !== 0) throw new Error("frames differ in size");
  let changed = 0;
  for (let i = 0; i < a.length; i += 3) {
    if (
      Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > threshold ||
      Math.abs((a[i + 1] ?? 0) - (b[i + 1] ?? 0)) > threshold ||
      Math.abs((a[i + 2] ?? 0) - (b[i + 2] ?? 0)) > threshold
    ) {
      changed++;
    }
  }
  return (100 * changed) / (a.length / 3);
}

/** One cut: the change across it, and the same measure one frame either side, inside the beats. */
export interface Join {
  /** The first frame after the cut. */
  frame: number;
  pct: number;
  before: number;
  after: number;
}

/** Measures each cut (the first frame of a beat) on the decoded file. */
export async function joins(
  file: string,
  cuts: readonly number[],
  exec: Exec = localExec,
): Promise<Join[]> {
  const decoded = await frames(
    file,
    cuts.flatMap((f) => [f - 2, f - 1, f, f + 1]),
    exec,
  );
  try {
    return cuts.map((f) => {
      const [a, b, c, d] = [f - 2, f - 1, f, f + 1].map((n) => decoded.read(n)) as [
        Uint8Array,
        Uint8Array,
        Uint8Array,
        Uint8Array,
      ];
      return { frame: f, pct: changedPct(b, c), before: changedPct(a, b), after: changedPct(c, d) };
    });
  } finally {
    decoded.close();
  }
}

/** SSIM (ffmpeg `ssim`, all planes) of each listed frame of `candidate` against `reference`. */
export async function ssim(
  candidate: string,
  reference: string,
  list: readonly number[],
  exec: Exec = localExec,
): Promise<{ frame: number; ssim: number }[]> {
  const wanted = [...new Set(list)].sort((a, b) => a - b);
  if (wanted.length === 0) return [];
  for (const file of [candidate, reference]) await wholePicture(file, exec);
  const dir = mkdtempSync(join(tmpdir(), "fv-ssim-"));
  try {
    const stats = join(dir, "ssim.txt");
    // Renumbered after selecting, so the two streams pair frame by frame whatever their start times.
    const pick = `select=${selectExpr(wanted)},setpts=N/FRAME_RATE/TB`;
    await run(exec, [
      "ffmpeg",
      "-v",
      "error",
      "-i",
      candidate,
      "-i",
      reference,
      "-lavfi",
      `[0:v]${pick}[a];[1:v]${pick}[b];[a][b]ssim=stats_file=${filterPath(stats)}`,
      "-f",
      "null",
      "-",
    ]);
    const out: { frame: number; ssim: number }[] = [];
    for (const m of readText(stats).matchAll(/^n:(\d+) .*?All:([\d.]+)/gm)) {
      const frame = wanted[Number(m[1]) - 1];
      if (frame !== undefined) out.push({ frame, ssim: Number(m[2]) });
    }
    if (out.length !== wanted.length) {
      throw new Error(`ssim compared ${out.length} of ${wanted.length} frames`);
    }
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** How two still images differ: the largest channel difference, how many pixels, and SSIM. */
export interface ImageDiff {
  /** The largest difference of any channel of any pixel, 0-255. */
  maxDelta: number;
  /** Pixels with any channel different. */
  pixels: number;
  /** SSIM (ffmpeg `ssim`, all planes); 1 when the pixels are identical. */
  ssim: number;
}

/** Compares two still images of one size (a rendered frame twice), pixel by pixel. */
export async function imageDiff(a: string, b: string, exec: Exec = localExec): Promise<ImageDiff> {
  const dir = mkdtempSync(join(tmpdir(), "fv-diff-"));
  try {
    const rgb = async (image: string, name: string) => {
      const raw = join(dir, name);
      await run(exec, [
        "ffmpeg",
        "-v",
        "error",
        "-i",
        image,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        raw,
      ]);
      return readFileSync(raw);
    };
    const [p, q] = [await rgb(a, "a.rgb"), await rgb(b, "b.rgb")];
    if (p.length !== q.length) throw new Error(`${a} and ${b} differ in size`);
    let maxDelta = 0;
    let pixels = 0;
    for (let i = 0; i < p.length; i += 3) {
      let d = 0;
      for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs((p[i + c] ?? 0) - (q[i + c] ?? 0)));
      if (d > 0) pixels++;
      maxDelta = Math.max(maxDelta, d);
    }
    if (pixels === 0) return { maxDelta, pixels, ssim: 1 };
    const stats = join(dir, "ssim.log");
    await run(exec, [
      "ffmpeg",
      "-v",
      "error",
      ...["-i", a, "-i", b],
      "-lavfi",
      `ssim=stats_file=${filterPath(stats)}`,
      ...["-f", "null", "-"],
    ]);
    const all = /All:([\d.]+)/.exec(readText(stats))?.[1];
    if (all === undefined) throw new Error(`no ssim for ${a} against ${b}`);
    return { maxDelta, pixels, ssim: Number(all) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The rate sounds are decoded at, as the audio worker mixes. */
export const SAMPLE_RATE = 48_000;
/** How long after first reaching half its maximum a sound's attack peak is looked for, seconds. */
export const ATTACK_WINDOW = 0.01;
/** A sound's onset: its first sample at 3 % of its peak (-30 dB), as the builders trimmed. */
export const ONSET_LEVEL = 0.03;
/** A sound's first hit: its first sample at a quarter of its peak, then the top of that attack. */
export const HIT_LEVEL = 0.25;
/** A sound hits hard (a transient) when its first hit tops out this soon after its onset, s. */
export const HARD_RISE = 0.02;

/**
 * Seconds from `start` (into the file) to the sound's attack peak, mixed to mono, within `dur`
 * seconds (to the end when absent). The attack peak is the highest sample in the 10 ms after the
 * sound first reaches half its maximum: where a sound hits, not the loudest of a run of hits (a
 * line of typing, a slide that swells).
 */
export async function peakOffset(
  file: string,
  opts: { start?: number; dur?: number | null } = {},
  exec: Exec = localExec,
): Promise<number> {
  const x = await mono(file, opts, exec);
  const max = loudest(x).level;
  const hit = x.findIndex((v) => Math.abs(v) >= max / 2);
  return topOfAttack(x, hit) / SAMPLE_RATE;
}

/** Where a sound starts, first hits and peaks, seconds from the start of the span played. */
export interface SoundPoints {
  /** The first sample at `ONSET_LEVEL` of the peak. */
  onset: number;
  /** The top of the first hit: the first of a run of key ticks, a knock, a clink. */
  transient: number;
  /** The loudest sample: where a designed swell or a reversed sound peaks. */
  peak: number;
  /** Whether the first hit tops out within `HARD_RISE` of the onset (else the sound swells). */
  hard: boolean;
}

/** A sound's onset, first hit and peak over the span the mix plays (`peakOffset`'s options). */
export async function soundPoints(
  file: string,
  opts: { start?: number; dur?: number | null } = {},
  exec: Exec = localExec,
): Promise<SoundPoints> {
  const x = await mono(file, opts, exec);
  const { level: max, at } = loudest(x);
  const onset = x.findIndex((v) => Math.abs(v) >= ONSET_LEVEL * max);
  const transient = topOfAttack(
    x,
    x.findIndex((v) => Math.abs(v) >= HIT_LEVEL * max),
  );
  return {
    onset: onset / SAMPLE_RATE,
    transient: transient / SAMPLE_RATE,
    peak: at / SAMPLE_RATE,
    hard: transient - onset <= HARD_RISE * SAMPLE_RATE,
  };
}

/**
 * A sound's level is read block by block: each 10 ms's RMS, dBFS (a full-scale sine reads -3), on
 * its loudest channel. Channels are read apart, never summed, so a voice reads the same from a
 * mono or a stereo file, and the same on one side only.
 */
export const LEVEL_BLOCK = 0.01;

/**
 * How far either side of a cut its level is read, seconds: the 30 ms fade a voice slice ends on,
 * and half a frame at 30 fps (17 ms) that a cut may move to land on a frame.
 */
export const CUT_WINDOW = 0.05;

/** A point in a sound and its level: the loudest block centred within a window around it. */
export interface Level {
  /** Seconds into the file. */
  at: number;
  /** The loudest `LEVEL_BLOCK` RMS of any channel, dBFS; -Infinity in digital silence. */
  dbfs: number;
}

/**
 * The `LEVEL_BLOCK` RMS, dBFS, on the loudest channel, of the block centred on each whole
 * millisecond from `from` to `to` (seconds, `from` at 0 or later) of the file's first sound
 * stream. A block past the end of the sound counts what is missing as silence. `db[i]` is at
 * millisecond `ms + i`. `channels` is the stream's channel count, from the caller's `probe`.
 * The span is decoded once, so a caller with many windows reads it here and each `loudestBlock`.
 */
export async function blockLevels(
  file: string,
  from: number,
  to: number,
  channels: number,
  exec: Exec,
): Promise<{ ms: number; db: Float64Array }> {
  const half = Math.round((LEVEL_BLOCK * SAMPLE_RATE) / 2);
  const ms = Math.max(0, Math.ceil(from * 1000 - 1e-6));
  const last = Math.floor(to * 1000 + 1e-6);
  const start = Math.max(0, ms / 1000 - LEVEL_BLOCK / 2);
  const x = await pcm(file, { start, dur: last / 1000 + LEVEL_BLOCK / 2 - start }, channels, exec);
  const n = Math.floor(x.length / channels);
  const sums = Array.from({ length: channels }, () => new Float64Array(n + 1));
  for (const [c, sum] of sums.entries()) {
    for (let i = 0; i < n; i++)
      sum[i + 1] = (sum[i] as number) + (x[i * channels + c] as number) ** 2;
  }
  const db = new Float64Array(Math.max(0, last - ms + 1)).fill(Number.NEGATIVE_INFINITY);
  for (let i = 0; i < db.length; i++) {
    const mid = Math.round(((ms + i) / 1000 - start) * SAMPLE_RATE);
    const [a, b] = [Math.min(n, Math.max(0, mid - half)), Math.min(n, mid + half)];
    for (const sum of sums) {
      const energy = Math.max(0, (sum[b] as number) - (sum[a] as number));
      db[i] = Math.max(db[i] as number, 10 * Math.log10(energy / (2 * half)));
    }
  }
  return { ms, db };
}

/** The loudest of the blocks from millisecond `from` to `to`, -Infinity when there are none. */
export function loudestBlock(
  l: { ms: number; db: Float64Array },
  from: number,
  to: number,
): number {
  let top = Number.NEGATIVE_INFINITY;
  for (let k = Math.max(from, l.ms); k <= Math.min(to, l.ms + l.db.length - 1); k++) {
    top = Math.max(top, l.db[k - l.ms] as number);
  }
  return top;
}

/** The whole milliseconds of the blocks a window of ± `window` s around `at` reads. */
const windowMs = (at: number, window: number): [number, number] => [
  Math.ceil((at - window) * 1000 - 1e-6),
  Math.floor((at + window) * 1000 + 1e-6),
];

/** A probed file's channel count; refuses a file with no sound. */
function channelsOf(file: string, p: Probe): number {
  if (!p.audio?.channels) throw new Error(`${file} has no sound`);
  return p.audio.channels;
}

/** Refuses a time or a span that is not a finite number of 0 or more. */
function finite(opts: Record<string, number | undefined>): void {
  for (const [name, v] of Object.entries(opts)) {
    if (v !== undefined && !(Number.isFinite(v) && v >= 0)) {
      throw new RangeError(`${name} must be a finite number of 0 or more: ${v}`);
    }
  }
}

/**
 * The level around `at` (seconds): the loudest block centred within ± `window` of it. A caller
 * that has probed the file passes its `channels`, so it is not read through again.
 */
export async function levelAround(
  file: string,
  opts: { at: number; window?: number; channels?: number },
  exec: Exec = localExec,
): Promise<Level> {
  finite(opts);
  const w = opts.window ?? CUT_WINDOW;
  const channels = opts.channels ?? channelsOf(file, await probe(file, exec));
  const l = await blockLevels(file, opts.at - w, opts.at + w, channels, exec);
  return { at: opts.at, dbfs: loudestBlock(l, ...windowMs(opts.at, w)) };
}

/**
 * Where to snap a cut: of the whole milliseconds within ± `within` seconds of `at`, the one whose
 * level (`levelAround`, ± `window`) is lowest, with that level; `at` itself when no whole
 * millisecond is in reach. With `under` (dBFS), the nearest one at that level or lower instead,
 * or the lowest when none is. On a tie the one nearest `at` wins, so a cut moves no further than
 * it must; the earlier, at equal distance. The search is held between the start and the end of
 * the file: a point is never past either, and one wholly past the end lands on it. A file whose
 * header states no duration (one written through a pipe) has no end to hold to, and is refused.
 */
export async function quietest(
  file: string,
  opts: { at: number; within: number; window?: number; under?: number },
  exec: Exec = localExec,
): Promise<Level> {
  const { under, ...times } = opts;
  finite(times);
  if (Number.isNaN(under)) throw new RangeError(`under must be a level in dBFS: ${under}`);
  const w = opts.window ?? CUT_WINDOW;
  const p = await probe(file, exec);
  const channels = channelsOf(file, p);
  if (!(p.duration > 0)) throw new Error(`${file} states no duration`);
  const end = Math.floor(p.duration * 1000 + 1e-6);
  const [first, last] = windowMs(opts.at, opts.within).map((k) =>
    Math.min(end, Math.max(0, k)),
  ) as [number, number];
  const points = Array.from(
    { length: Math.max(0, last - first + 1) },
    (_, i) => (first + i) / 1000,
  );
  if (points.length === 0) points.push(Math.min(opts.at, p.duration));
  const [from, to] = [(points[0] as number) - w, (points.at(-1) as number) + w];
  const l = await blockLevels(file, from, to, channels, exec);
  // Every level at or under `under` ranks alike, so the nearest of them wins.
  const rank = (dbfs: number) => (under !== undefined && dbfs <= under ? -Infinity : dbfs);
  let best: Level | undefined;
  for (const at of points) {
    const level = { at, dbfs: loudestBlock(l, ...windowMs(at, w)) };
    const nearer = best && Math.abs(at - opts.at) < Math.abs(best.at - opts.at) - 1e-9;
    const [r, top] = [rank(level.dbfs), best ? rank(best.dbfs) : 0];
    if (!best || r < top || (r === top && nearer)) best = level;
  }
  return best as Level;
}

/**
 * The highest sample of a span of a file's first sound stream, mixed to mono, dBFS; -Infinity when
 * the span is silent or holds no sample (one past the end).
 */
export async function spanPeak(
  file: string,
  opts: { start?: number; dur?: number | null } = {},
  exec: Exec = localExec,
): Promise<number> {
  return 20 * Math.log10(loudest(await pcm(file, opts, 1, exec, true)).level);
}

/** A span of a file's first sound stream, mixed to mono at `SAMPLE_RATE`. */
function mono(
  file: string,
  opts: { start?: number; dur?: number | null },
  exec: Exec,
): Promise<Float32Array> {
  return pcm(file, opts, 1, exec);
}

/** A span of a file's first sound stream at `SAMPLE_RATE`, as `channels` interleaved channels. */
async function pcm(
  file: string,
  opts: { start?: number; dur?: number | null },
  channels: number,
  exec: Exec,
  mayBeEmpty = false,
): Promise<Float32Array> {
  const dir = mkdtempSync(join(tmpdir(), "fv-peak-"));
  try {
    const raw = join(dir, "pcm.f32");
    await run(exec, [
      "ffmpeg",
      "-v",
      "error",
      ...(opts.start ? ["-ss", String(opts.start)] : []),
      ...(opts.dur ? ["-t", String(opts.dur)] : []),
      "-i",
      file,
      "-map",
      "0:a:0",
      "-ac",
      String(channels),
      "-ar",
      String(SAMPLE_RATE),
      "-f",
      "f32le",
      raw,
    ]);
    const bytes = readFileSync(raw);
    const samples = new Float32Array(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
    );
    if (samples.length === 0 && !mayBeEmpty) throw new Error(`${file} has no sound in that span`);
    return samples;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The loudest sample's level and index. */
function loudest(x: Float32Array): { level: number; at: number } {
  let level = 0;
  let at = 0;
  for (let i = 0; i < x.length; i++) {
    const v = Math.abs(x[i] ?? 0);
    if (v > level) [level, at] = [v, i];
  }
  return { level, at };
}

/** The highest sample in the `ATTACK_WINDOW` from `from`. */
function topOfAttack(x: Float32Array, from: number): number {
  let top = from;
  const end = Math.min(x.length, from + ATTACK_WINDOW * SAMPLE_RATE);
  for (let i = from; i < end; i++) if (Math.abs(x[i] ?? 0) > Math.abs(x[top] ?? 0)) top = i;
  return top;
}

function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}
