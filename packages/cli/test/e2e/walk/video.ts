/**
 * Looks at a finished video itself, with ffmpeg alone: its length, rate and frame count, which
 * scene every frame shows, how some of them compare with the frames rendered for them, and when
 * each sound starts and how loud it is. framevise's own records are not asked.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

export interface Expected {
  w: number;
  h: number;
  fps: number;
  /** In film order: each scene's length, and the colour that only it has on screen. */
  scenes: { id: string; seconds: number; colour: string }[];
  /** When each sound starts, in film seconds. */
  onsets: number[];
  /** How loud each sound's loudest sample should be, in dBFS. */
  peakDb: number;
  /** The folder of a scene's rendered frames, `frame_000000.png` its first. */
  frames(scene: string): string;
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
const RATE = 48_000;
/**
 * A pixel differs from the rendered frame's when a channel is this far off. Lossy 4:2:0 encoding
 * moves flat colours by 1 and softens edges, by less than this once the frame is scaled down.
 */
const PIXEL_FAR = 40;
/** And a frame differs when more than this share of its pixels does: a few letters are more. */
const FAR_SHARE = 0.001;
/** A sound's peak may sit this far under the mix's ceiling, and this far over it (AAC overshoot). */
const UNDER_DB = 3;
const OVER_DB = 1;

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

export function checkVideo(file: string, expected: Expected): void {
  const { w, h, fps, scenes } = expected;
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
  const [sw, sh] = [w / SCALE, h / SCALE];
  const raw = pixels(file, sw, sh);
  checkScenes(file, raw, sw, sh, fps, scenes);
  checkRendered(file, raw, sw, sh, expected);
  checkSounds(file, expected);
}

/** A video's or a picture's frames as RGB bytes at `w` by `h`, one after the other. */
const pixels = (file: string, w: number, h: number) =>
  ffmpeg([
    ...["-i", file, "-vf", `scale=${w}:${h}:flags=area`],
    ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
  ]);

/** The colour of one pixel of a picture, as `#rrggbb`. */
export const pixelAt = (file: string, x: number, y: number) =>
  `#${ffmpeg([
    ...["-i", file, "-vf", `crop=1:1:${x}:${y}`],
    ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
  ]).toString("hex")}`;

const rgb = (colour: string) => [1, 3, 5].map((i) => Number.parseInt(colour.slice(i, i + 2), 16));

/** Every frame shows its own scene's colour and no other scene's, in the film's order. */
function checkScenes(
  file: string,
  raw: Buffer,
  w: number,
  h: number,
  fps: number,
  scenes: Expected["scenes"],
): void {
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

/** The first, middle and last frame of each scene look like the ones rendered for this format. */
function checkRendered(
  file: string,
  raw: Buffer,
  w: number,
  h: number,
  { fps, scenes, frames }: Expected,
): void {
  const size = w * h * 3;
  let first = 0;
  const wrong = scenes.flatMap(({ id, seconds }) => {
    const count = seconds * fps;
    const at = first;
    first += count;
    return [0, count / 2, count - 1].flatMap((n) => {
      const rendered = pixels(join(frames(id), `frame_${String(n).padStart(6, "0")}.png`), w, h);
      let far = 0;
      for (let p = 0; p < size; p += 3) {
        const video = (at + n) * size + p;
        const off = [0, 1, 2].some(
          (c) => Math.abs((raw[video + c] as number) - (rendered[p + c] as number)) > PIXEL_FAR,
        );
        if (off) far++;
      }
      const share = far / (w * h);
      return share > FAR_SHARE ? [`frame ${at + n}, ${(share * 100).toFixed(2)} % of it`] : [];
    });
  });
  assert.equal(wrong.length, 0, `${file}: differs from the rendered frames: ${wrong.join("; ")}`);
}

/** The sounds start at their times, each as loud as the mix makes it, and there is no other. */
function checkSounds(file: string, { onsets, peakDb }: Expected): void {
  const bytes = ffmpeg([
    "-i",
    file,
    "-map",
    "0:a",
    "-ac",
    "2",
    "-ar",
    `${RATE}`,
    "-f",
    "f32le",
    "-",
  ]);
  const found: { at: number; peak: number }[] = [];
  let last = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < bytes.length / 4; i++) {
    const level = Math.abs(bytes.readFloatLE(i * 4));
    if (level < LOUD) continue;
    // Two channels, interleaved.
    const at = Math.floor(i / 2) / RATE;
    if (at - last > GAP_S) found.push({ at, peak: 0 });
    last = at;
    const sound = found[found.length - 1] as { peak: number };
    sound.peak = Math.max(sound.peak, level);
  }
  const right =
    found.length === onsets.length &&
    found.every(({ at }, i) => Math.abs(at - (onsets[i] as number)) <= ONSET_S);
  const starts = found.map((s) => s.at.toFixed(3)).join(", ");
  assert.ok(right, `${file}: sounds start at [${starts}] s, not at [${onsets.join(", ")}] s`);
  const peaks = found.map((s) => 20 * Math.log10(s.peak));
  assert.ok(
    peaks.every((db) => db >= peakDb - UNDER_DB && db <= peakDb + OVER_DB),
    `${file}: sounds peak at [${peaks.map((db) => db.toFixed(1)).join(", ")}] dBFS, ` +
      `not near ${peakDb} dBFS`,
  );
}
