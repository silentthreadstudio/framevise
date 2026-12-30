/**
 * What the room's timeline draws for one video: the peaks of its sound, on one scale for all its
 * lanes, and a sheet of small pictures. Every program runs at low priority on one thread, so that it
 * gives way to a render, and reads its input as the container named, so that a hostile file cannot
 * pose as a list of others.
 */
import { PEAKS_MAX, PICTURES_MAX, type RoomLane, type RoomPictures } from "@framevise/spec";
import { type Exec, localExec, run } from "./exec.ts";

export { PEAKS_MAX, PICTURES_MAX };

/** Peaks a second, until a lane reaches `PEAKS_MAX`. */
const PEAK_RATE = 30;
/** The rate sound is measured at, which holds all that is heard, and the samples taken together. */
const RATE = 48_000;
const WINDOW = 960;
/** A lane whose loudest sample is under this part of full scale is silent: -60 dB. */
const SILENT_PEAK = 0.001;
/** The short side of a small picture, px, and the most of them in a row of the sheet. */
const PICTURE_SHORT = 160;
const COLUMNS = 11;
/** The line of time in a large window, as its width over its height: what the pictures must fill. */
const LINE = 1440 / 46;
/** The most pictures of a video that is decoded whole for them: a minute and a half. */
const SHORT_MAX = 2700;
/** A picture longer than this many times its other side would make a sheet without bound. */
const SHAPE_MAX = 8;

/** The most pixels a picture may have to be decoded, a little over 8K, so memory stays bounded. */
const MAX_PIXELS = 36_000_000;

const QUIETLY = ["nice", "-n", "10"];

const input = (format: SoundSource["format"] | "mjpeg", file: string) => [
  ...(format === "mov" ? ["-max_pixels", String(MAX_PIXELS)] : []),
  ...["-protocol_whitelist", "file", "-f", format, "-i", file],
];

export interface SoundSource {
  part: RoomLane["part"];
  file: string;
  format: "mov" | "wav" | "mp3";
}

export interface VideoInfo {
  /** The film's length: from the file's start to where its picture ends. */
  seconds: number;
  sound: boolean;
  /** Absent when the file has no picture. */
  picture?: { w: number; h: number };
}

export async function videoInfo(file: string, exec: Exec = localExec): Promise<VideoInfo> {
  const { lines } = await run(exec, [
    ...QUIETLY,
    ...["ffprobe", "-v", "error", "-of", "json", "-show_entries"],
    [
      "stream=codec_type,width,height,start_time,duration",
      "stream_disposition=attached_pic",
      "format=start_time,duration",
    ].join(":"),
    ...input("mov", file),
  ]);
  const json = JSON.parse(lines.join("\n")) as {
    streams?: {
      codec_type?: string;
      width?: number;
      height?: number;
      start_time?: string;
      duration?: string;
      disposition?: { attached_pic?: number };
    }[];
    format?: { start_time?: string; duration?: string };
  };
  const streams = json.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  // A picture that starts late ends that much later on the film's clock.
  const late = Number(video?.start_time ?? 0) - Number(json.format?.start_time ?? 0) || 0;
  const seconds = video?.duration ? late + Number(video.duration) : Number(json.format?.duration);
  if (!(seconds > 0)) throw new Error("the file says no length");
  return {
    seconds,
    sound: streams.some((s) => s.codec_type === "audio"),
    ...(video?.width && video.height ? { picture: { w: video.width, h: video.height } } : {}),
  };
}

/**
 * The loudest sample in each of `count` equal slices of the first `seconds` of the film. It is
 * taken over every channel at `RATE`, so nothing is averaged or filtered away, and the sound is
 * laid on the film's clock: silence stands where it starts late or has a gap.
 */
async function peaksOf(
  { file, format }: SoundSource,
  seconds: number,
  count: number,
  exec: Exec,
): Promise<number[]> {
  const peaks = new Array<number>(count).fill(0);
  let at = 0;
  const hear = (line: string) => {
    const time = /pts_time:(-?[\d.]+)/.exec(line);
    if (time) {
      at = Number(time[1]);
      return;
    }
    const level = /Peak_level=(.+)$/.exec(line);
    if (!level || at >= seconds) return;
    // `-inf` for a window of nothing.
    const value = 10 ** (Number(level[1]) / 20) || 0;
    // By its middle, so that a window is at most half its 20 ms off.
    const middle = at + WINDOW / 2 / RATE;
    const slice = Math.min(count - 1, Math.floor((middle * count) / seconds));
    if (value > (peaks[slice] as number)) peaks[slice] = value;
  };
  const filters = [
    `aresample=${RATE}:async=1:first_pts=0`,
    `asetnsamples=n=${WINDOW}:p=0`,
    "astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=Peak_level",
    "ametadata=print:key=lavfi.astats.Overall.Peak_level:file=-",
  ];
  // The lines are read as they come, so that an hour of them is never held.
  await run(
    (argv, options) =>
      exec(argv, {
        ...options,
        onLine: hear,
        // What a try that hung had said does not count: its last line may be cut short.
        onRetry: () => {
          peaks.fill(0);
          at = 0;
          options?.onRetry?.();
        },
      }),
    [
      ...QUIETLY,
      ...["ffmpeg", "-v", "error", "-threads", "1"],
      ...input(format, file),
      ...["-map", "0:a:0", "-af", filters.join(",")],
      ...["-t", String(seconds), "-f", "null", "-"],
    ],
  );
  return peaks;
}

/** The lanes of the sources, all divided by the loudest sample of them all; a silent one is left out. */
export async function lanesOf(
  sources: readonly SoundSource[],
  seconds: number,
  exec: Exec = localExec,
): Promise<RoomLane[]> {
  const count = Math.min(PEAKS_MAX, Math.max(1, Math.ceil(seconds * PEAK_RATE)));
  const found: { part: RoomLane["part"]; peaks: number[]; loudest: number }[] = [];
  for (const source of sources) {
    const peaks = await peaksOf(source, seconds, count, exec);
    const loudest = peaks.reduce((a, b) => Math.max(a, b), 0);
    if (loudest >= SILENT_PEAK) found.push({ part: source.part, peaks, loudest });
  }
  const scale = found.reduce((a, lane) => Math.max(a, lane.loudest), 0);
  return found.map(({ part, peaks }) => ({
    part,
    peaks: peaks.map((v) => Math.round((v / scale) * 1000) / 1000),
  }));
}

/**
 * When each picture of the video is shown, in seconds from the file's start, and when the full ones
 * are, read from its packets: nothing is decoded.
 */
async function pictureTimes(file: string, exec: Exec): Promise<{ all: number[]; full: number[] }> {
  const { lines } = await run(exec, [
    ...QUIETLY,
    ...["ffprobe", "-v", "error", "-select_streams", "v:0"],
    ...["-show_entries", "packet=pts_time,flags:format=start_time", "-of", "compact"],
    ...input("mov", file),
  ]);
  let start = 0;
  const all: number[] = [];
  const full: number[] = [];
  for (const line of lines) {
    const from = /^format\|.*start_time=(-?[\d.]+)/.exec(line);
    if (from) start = Number(from[1]);
    const packet = /^packet\|pts_time=(-?[\d.]+)\|flags=([^|]*)/.exec(line);
    const [, pts, flags = ""] = packet ?? [];
    if (pts === undefined || flags.includes("D")) continue;
    all.push(Number(pts));
    if (flags.includes("K")) full.push(Number(pts));
  }
  const inFile = (times: readonly number[]) =>
    times.map((at) => Math.max(0, Math.round((at - start) * 1000) / 1000)).sort((a, b) => a - b);
  return { all: inFile(all), full: inFile(full) };
}

/** Why a video can have no small pictures, however often it is asked: its `message` says it. */
export class NoPictures extends Error {}

/** The terms added in pairs: ffmpeg refuses a sum of 120 written in a row. */
function sum(terms: readonly string[]): string {
  if (terms.length === 1) return terms[0] as string;
  const half = Math.ceil(terms.length / 2);
  return `(${sum(terms.slice(0, half))}+${sum(terms.slice(half))})`;
}

/**
 * Writes to `sheet` small pictures of the video, spread over it, and says where each is. They are
 * its full pictures, at most `PICTURES_MAX`, and nothing else is decoded; a short video has too few
 * of these to fill a line of time, so there as many of all its pictures are taken as do.
 */
export async function picturesOf(
  file: string,
  picture: { w: number; h: number },
  sheet: string,
  exec: Exec = localExec,
): Promise<Omit<RoomPictures, "url">> {
  if (Math.max(picture.w, picture.h) > SHAPE_MAX * Math.min(picture.w, picture.h)) {
    throw new NoPictures("the picture is too narrow to make small pictures of");
  }
  const { all, full } = await pictureTimes(file, exec);
  const enough = Math.min(PICTURES_MAX, Math.ceil((LINE * picture.h) / picture.w));
  const short = full.length > 0 && full.length < enough && all.length <= SHORT_MAX;
  const from = short ? all : full;
  const count = Math.min(short ? enough : PICTURES_MAX, from.length);
  if (count === 0) {
    throw new NoPictures("the video has no full picture to make small pictures of");
  }
  const chosen = Array.from({ length: count }, (_, i) =>
    count === from.length ? i : Math.round((i * (from.length - 1)) / (count - 1)),
  );
  const columns = Math.min(COLUMNS, count);
  const rows = Math.ceil(count / columns);
  const select = sum(chosen.map((n) => `eq(n,${n})`));
  const size = [`lte(iw,ih),${PICTURE_SHORT},-2`, `lte(iw,ih),-2,${PICTURE_SHORT}`];
  await run(exec, [
    ...QUIETLY,
    ...["ffmpeg", "-v", "error", "-y", "-threads", "1"],
    ...["-skip_frame", short ? "default" : "nokey"],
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
    times: chosen.map((n) => from[n] as number),
  };
}
