/**
 * Looks at a finished video itself, with ffmpeg alone: its length, rate and frame count, which
 * scene every frame shows, and when each sound starts. framevise's own records are not asked.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

export interface Expected {
  w: number;
  h: number;
  fps: number;
  /** In film order: each scene's length, and the colour that only it has on screen. */
  scenes: { id: string; seconds: number; colour: string }[];
  /** When each sound starts, in film seconds. */
  onsets: number[];
}

/** Frames are compared an eighth of their size: fast, and a scene's shape is far from small. */
const SCALE = 8;
/** How far each of red, green and blue may sit from a flat colour after lossy 4:2:0 encoding. */
const COLOUR_NEAR = 24;
/** A scene's own colour covers more than this share of its every frame (its shape at its least). */
const SHOWN = 0.01;
/** And another scene's colour less than this: edges blended by the scaling, not a shape. */
const ABSENT = 0.001;
/** Samples this loud are a sound: -34 dBFS, far over the silence between two effects. */
const LOUD = 0.02;
/** Quiet this long before a loud sample makes it the start of a new sound. */
const GAP_S = 0.3;
/**
 * How far a sound may start from its time: the mix places it to the sample, the audio encoder
 * smears a few milliseconds, and a frame at 30 fps is 33 ms.
 */
const ONSET_S = 0.03;
const RATE = 8000;

const ffmpeg = (args: string[]) =>
  execFileSync("ffmpeg", ["-v", "error", ...args], { maxBuffer: 1 << 28 });

interface Stream {
  codec_type: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  nb_read_frames?: string;
  duration?: string;
}

export function checkVideo(file: string, { w, h, fps, scenes, onsets }: Expected): void {
  const seconds = scenes.reduce((sum, s) => sum + s.seconds, 0);
  const probe = ["-v", "error", "-count_frames", "-show_streams", "-of", "json", file];
  const { streams } = JSON.parse(execFileSync("ffprobe", probe, { encoding: "utf8" })) as {
    streams: Stream[];
  };
  const picture = streams.find((s) => s.codec_type === "video");
  const sound = streams.find((s) => s.codec_type === "audio");
  assert.deepEqual(
    [picture?.width, picture?.height, picture?.avg_frame_rate, picture?.nb_read_frames],
    [w, h, `${fps}/1`, String(seconds * fps)],
    `${file}: size, frame rate and number of frames`,
  );
  for (const [name, stream] of [
    ["picture", picture],
    ["sound", sound],
  ] as const) {
    const off = Math.abs(Number(stream?.duration) - seconds);
    assert.ok(off < 0.05, `${file}: the ${name} is ${stream?.duration} s, not ${seconds} s`);
  }
  checkScenes(file, w / SCALE, h / SCALE, fps, scenes);
  checkOnsets(file, onsets);
}

const rgb = (colour: string) => [1, 3, 5].map((i) => Number.parseInt(colour.slice(i, i + 2), 16));

/** Every frame shows its own scene's colour and no other scene's, in the film's order. */
function checkScenes(
  file: string,
  w: number,
  h: number,
  fps: number,
  scenes: Expected["scenes"],
): void {
  const raw = ffmpeg([
    ...["-i", file, "-vf", `scale=${w}:${h}`],
    ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
  ]);
  const due = scenes.flatMap((s) => Array<string>(s.seconds * fps).fill(s.id));
  const size = w * h * 3;
  const wrong = due.flatMap((scene, frame) => {
    const shows = scenes.filter(({ colour, id }) => {
      const [r = 0, g = 0, b = 0] = rgb(colour);
      let near = 0;
      for (let at = frame * size; at < (frame + 1) * size; at += 3) {
        if (
          Math.abs((raw[at] as number) - r) <= COLOUR_NEAR &&
          Math.abs((raw[at + 1] as number) - g) <= COLOUR_NEAR &&
          Math.abs((raw[at + 2] as number) - b) <= COLOUR_NEAR
        )
          near++;
      }
      return near / (w * h) > (id === scene ? SHOWN : ABSENT);
    });
    const seen = shows.map((s) => s.id).join("+") || "no scene";
    return seen === scene ? [] : [`frame ${frame} shows ${seen}, not ${scene}`];
  });
  assert.equal(wrong.length, 0, `${file}: ${wrong.length} frames wrong: ${wrong[0]}`);
}

/** The sounds start at their times, and there is no other. */
function checkOnsets(file: string, onsets: number[]): void {
  const bytes = ffmpeg([
    "-i",
    file,
    "-map",
    "0:a",
    "-ac",
    "1",
    "-ar",
    `${RATE}`,
    "-f",
    "f32le",
    "-",
  ]);
  const found: number[] = [];
  let last = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < bytes.length / 4; i++) {
    if (Math.abs(bytes.readFloatLE(i * 4)) < LOUD) continue;
    if (i - last > GAP_S * RATE) found.push(i / RATE);
    last = i;
  }
  const right =
    found.length === onsets.length &&
    found.every((at, i) => Math.abs(at - (onsets[i] as number)) <= ONSET_S);
  const at = found.map((t) => t.toFixed(3)).join(", ");
  assert.ok(right, `${file}: sounds start at [${at}] s, not at [${onsets.join(", ")}] s`);
}
