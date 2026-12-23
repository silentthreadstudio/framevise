/**
 * What the room's timeline draws for one video: the peaks of its sound, on one scale for all its
 * lanes. Every program runs at low priority on one thread, so that it gives way to a render, and
 * reads its input as the container named, so that a hostile file cannot pose as a list of others.
 */
import { open, rm } from "node:fs/promises";
import { join } from "node:path";
import { PEAKS_MAX, type RoomLane } from "@framevise/spec";
import { type Exec, localExec, run } from "./exec.ts";

export { PEAKS_MAX };

/** Peaks a second, until a lane reaches `PEAKS_MAX`. */
const PEAK_RATE = 30;
/** The rate the sound is decoded at to be measured. */
const RATE = 16_000;
/** A lane whose loudest sample is under this is silent: -60 dB of full scale. */
const SILENT_PEAK = 33;

const QUIETLY = ["nice", "-n", "10"];

const input = (format: "mov" | "wav", file: string) => [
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
