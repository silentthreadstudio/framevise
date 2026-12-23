/**
 * What the room's timeline draws for one video: the peaks of its sound, on one scale for all its
 * lanes, and a sheet of small pictures made from its full pictures alone. Every program runs at low priority on one thread, so that it gives way to a render, and
 * reads its input as the container named, so that a hostile file cannot pose as a list of others.
 */
import { open, rm } from "node:fs/promises";
import { join } from "node:path";
import { PEAKS_MAX, PICTURES_MAX, type RoomLane, type RoomPictures } from "@framevise/spec";
import { type Exec, localExec, run } from "./exec.ts";

export { PEAKS_MAX, PICTURES_MAX };

/** Peaks a second, until a lane reaches `PEAKS_MAX`. */
const PEAK_RATE = 30;
/** The rate the sound is decoded at to be measured. */
const RATE = 16_000;
/** A lane whose loudest sample is under this is silent: -60 dB of full scale. */
const SILENT_PEAK = 33;
/** The short side of a small picture, px, and the most of them in a row of the sheet. */
const PICTURE_SHORT = 160;
const COLUMNS = 11;
/** A picture longer than this many times its other side would make a sheet without bound. */
const SHAPE_MAX = 8;

const QUIETLY = ["nice", "-n", "10"];

const input = (format: "mov" | "wav" | "mjpeg", file: string) => [
  ...["-protocol_whitelist", "file", "-f", format, "-i", file],
];

export interface SoundSource {
  part: RoomLane["part"];
  file: string;
  format: "mov" | "wav";
}

export interface VideoInfo {
  seconds: number;
  sound: boolean;
  /** Absent when the file has no picture. */
  picture?: { w: number; h: number };
}

export async function videoInfo(file: string, exec: Exec = localExec): Promise<VideoInfo> {
  const { lines } = await run(exec, [
    ...QUIETLY,
    ...["ffprobe", "-v", "error", "-of", "json", "-show_entries"],
    "stream=codec_type,width,height,duration:stream_disposition=attached_pic:format=duration",
    ...input("mov", file),
  ]);
  const json = JSON.parse(lines.join("\n")) as {
    streams?: {
      codec_type?: string;
      width?: number;
      height?: number;
      duration?: string;
      disposition?: { attached_pic?: number };
    }[];
    format?: { duration?: string };
  };
  const streams = json.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const seconds = Number(video?.duration ?? json.format?.duration);
  if (!(seconds > 0)) throw new Error("the file says no length");
  return {
    seconds,
    sound: streams.some((s) => s.codec_type === "audio"),
    ...(video?.width && video.height ? { picture: { w: video.width, h: video.height } } : {}),
  };
}

/** The loudest sample in each of `count` equal slices of the first `seconds` of the sound. */
async function peaksOf(
  { file, format }: SoundSource,
  seconds: number,
  count: number,
  pcm: string,
  exec: Exec,
): Promise<number[]> {
  await run(exec, [
    ...QUIETLY,
    ...["ffmpeg", "-v", "error", "-y", "-threads", "1"],
    ...input(format, file),
    ...["-map", "0:a:0", "-ac", "1", "-ar", String(RATE), "-t", String(seconds)],
    ...["-f", "s16le", pcm],
  ]);
  const peaks = new Array<number>(count).fill(0);
  const total = seconds * RATE;
  const chunk = Buffer.alloc(1 << 18);
  const handle = await open(pcm, "r");
  try {
    for (let at = 0; ; ) {
      // A file is read whole up to its end, so each read holds whole samples.
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (bytesRead === 0) break;
      for (let byte = 0; byte + 1 < bytesRead; byte += 2, at++) {
        const slice = Math.min(count - 1, Math.floor((at * count) / total));
        const value = Math.abs(chunk.readInt16LE(byte));
        if (value > (peaks[slice] as number)) peaks[slice] = value;
      }
    }
  } finally {
    await handle.close();
    await rm(pcm, { force: true });
  }
  return peaks;
}

/**
 * The lanes of the sources, all divided by the loudest sample of them all; a silent one is left
 * out. `scratch` is a folder of the caller's to decode into.
 */
export async function lanesOf(
  sources: readonly SoundSource[],
  seconds: number,
  scratch: string,
  exec: Exec = localExec,
): Promise<RoomLane[]> {
  const count = Math.min(PEAKS_MAX, Math.max(1, Math.ceil(seconds * PEAK_RATE)));
  const found: { part: RoomLane["part"]; peaks: number[]; loudest: number }[] = [];
  for (const source of sources) {
    const pcm = join(scratch, `${source.part}.pcm`);
    const peaks = await peaksOf(source, seconds, count, pcm, exec);
    const loudest = peaks.reduce((a, b) => Math.max(a, b), 0);
    if (loudest >= SILENT_PEAK) found.push({ part: source.part, peaks, loudest });
  }
  const scale = found.reduce((a, lane) => Math.max(a, lane.loudest), 0);
  return found.map(({ part, peaks }) => ({
    part,
    peaks: peaks.map((v) => Math.round((v / scale) * 1000) / 1000),
  }));
}

/** When each full picture of the video is shown, read from its packets: nothing is decoded. */
async function fullPictures(file: string, exec: Exec): Promise<number[]> {
  const { lines } = await run(exec, [
    ...QUIETLY,
    ...["ffprobe", "-v", "error", "-select_streams", "v:0"],
    ...["-show_entries", "packet=pts_time,flags", "-of", "csv=p=0"],
    ...input("mov", file),
  ]);
  let start = Number.POSITIVE_INFINITY;
  const full: number[] = [];
  for (const line of lines) {
    const [pts, flags = ""] = line.split(",");
    const at = Number.parseFloat(pts ?? "");
    if (Number.isNaN(at) || flags.includes("D")) continue;
    start = Math.min(start, at);
    if (flags.includes("K")) full.push(at);
  }
  return full.map((at) => Math.round((at - start) * 1000) / 1000).sort((a, b) => a - b);
}

/** The terms added in pairs: ffmpeg refuses a sum of 120 written in a row. */
function sum(terms: readonly string[]): string {
  if (terms.length === 1) return terms[0] as string;
  const half = Math.ceil(terms.length / 2);
  return `(${sum(terms.slice(0, half))}+${sum(terms.slice(half))})`;
}

/**
 * Writes to `sheet` small pictures of at most `PICTURES_MAX` of the video's full pictures, spread
 * over them, and says where each is; no other picture is decoded.
 */
export async function picturesOf(
  file: string,
  picture: { w: number; h: number },
  sheet: string,
  exec: Exec = localExec,
): Promise<Omit<RoomPictures, "url">> {
  if (Math.max(picture.w, picture.h) > SHAPE_MAX * Math.min(picture.w, picture.h)) {
    throw new Error("the picture is too narrow to make small pictures of");
  }
  const full = await fullPictures(file, exec);
  const count = Math.min(PICTURES_MAX, full.length);
  if (count === 0) throw new Error("the video has no full picture");
  const chosen = Array.from({ length: count }, (_, i) =>
    count === full.length ? i : Math.round((i * (full.length - 1)) / (count - 1)),
  );
  const columns = Math.min(COLUMNS, count);
  const rows = Math.ceil(count / columns);
  const select = sum(chosen.map((n) => `eq(n,${n})`));
  const size = [`lte(iw,ih),${PICTURE_SHORT},-2`, `lte(iw,ih),-2,${PICTURE_SHORT}`];
  await run(exec, [
    ...QUIETLY,
    ...["ffmpeg", "-v", "error", "-y", "-threads", "1", "-skip_frame", "nokey"],
    ...input("mov", file),
    ...["-map", "0:v:0", "-vf"],
    `select='${select}',scale='if(${size[0]})':'if(${size[1]})',tile=${columns}x${rows}`,
    ...["-frames:v", "1", "-c:v", "mjpeg", "-pix_fmt", "yuvj420p", "-q:v", "5"],
    ...["-f", "image2", "-update", "1", sheet],
  ]);
  const { lines } = await run(exec, [
    ...QUIETLY,
    ...["ffprobe", "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0"],
    ...input("mjpeg", sheet),
  ]);
  const [width = 0, height = 0] = (lines[0] ?? "").split(",").map(Number);
  return {
    w: width / columns,
    h: height / rows,
    columns,
    times: chosen.map((n) => full[n] as number),
  };
}
