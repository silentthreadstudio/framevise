/**
 * Invented clips of an oven window: dough that rises behind a round glass until the light comes on.
 * Each picture carries its own number, in 12 black or white blocks along its foot, so that a test
 * can read off the screen which one is shown.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export const BITS = 12;

export interface Clip {
  w: number;
  h: number;
  seconds: number;
  fps?: number;
  /** When the light comes on, and how long it takes. */
  light: [at: number, takes: number];
  /** How much the three colours keep. */
  tint: [red: number, green: number, blue: number];
  /** Its two notes; none is a clip without sound. */
  notes?: [low: number, high: number];
  /** Every how many pictures one stands on its own; few make the seeks of a test hard. */
  full?: number;
}

/** One grey picture, half the clip's size. */
function draw(frame: number, { w, h, seconds, fps = 30, light: [at, takes] }: Clip): Uint8Array {
  const [W, H] = [w / 2, h / 2];
  const pixels = new Uint8Array(W * H);
  const t = frame / fps;
  const lit = Math.min(Math.max((t - at) / Math.max(takes, 1 / fps), 0), 1);
  const r = Math.min(W, H) * 0.36;
  const [cx, cy] = [W / 2, H * 0.47];
  const grown = 0.35 + 0.65 * (t / seconds);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x - cx, y - cy);
      let grey = 26 + (y > H * 0.86 ? 10 : 0) + lit * Math.max(0, 70 - d * (180 / W));
      if (d < r + 7) grey = 74;
      if (d < r) {
        grey = 38 + lit * 150;
        // The dough, with a cut in its crust that opens in the light.
        const dx = (x - cx) / (r * 0.86);
        const dy = (y - (cy + r * 0.62)) / (r * 1.25 * grown);
        if (dx * dx + dy * dy < 1 && y < cy + r * 0.66) {
          grey = 150 + 50 * (1 - dy * dy) - 40 * dx * dx + lit * 40;
          if (Math.abs(x - cx - (y - cy) * 0.3) < 2 + lit * 10 && dy < -0.35) grey = 90 + lit * 165;
        }
      }
      pixels[y * W + x] = Math.min(255, grey);
    }
  }
  const block = Math.floor(W / BITS);
  for (let bit = 0; bit < BITS; bit++) {
    const on = (frame >> bit) & 1;
    for (let y = H - 6; y < H; y++) {
      pixels.fill(on ? 255 : 0, y * W + bit * block, y * W + (bit + 1) * block);
    }
  }
  return pixels;
}

export function clip(path: string, of: Clip): void {
  const { w, h, seconds, fps = 30, tint, notes } = of;
  const frames = Math.round(seconds * fps);
  const input = Buffer.concat(Array.from({ length: frames }, (_, n) => draw(n, of)));
  mkdirSync(dirname(path), { recursive: true });
  const [r, g, b] = tint;
  const tone = notes
    ? `aevalsrc=0.3*sin(2*PI*t*(if(lt(mod(t\\,1)\\,0.5)\\,${notes[0]}\\,${notes[1]})))*(0.25+0.75*t/${seconds}):d=${seconds}:s=44100`
    : undefined;
  const args = [
    ...["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "gray"],
    ...["-s", `${w / 2}x${h / 2}`, "-r", `${fps}`, "-i", "-"],
    ...(tone ? ["-f", "lavfi", "-i", tone] : []),
    "-vf",
    `scale=${w}:${h}:flags=bicubic,format=rgb24,lutrgb=r=val*${r}:g=val*${g}:b=val*${b}`,
    ...(tone ? ["-c:a", "aac"] : []),
    ...["-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p"],
    ...["-g", `${of.full ?? 250}`, "-movflags", "+faststart", path],
  ];
  const made = spawnSync("ffmpeg", args, { input, stdio: ["pipe", "ignore", "inherit"] });
  if (made.status !== 0) throw new Error(`ffmpeg ${made.status}`);
}

/** The clip's picture at `seconds`, as a PNG. */
export function picture(path: string, from: string, seconds: number): void {
  const args = ["-loglevel", "error", "-y", "-ss", `${seconds}`, "-i", from];
  const made = spawnSync("ffmpeg", [...args, "-frames:v", "1", path], { stdio: "inherit" });
  if (made.status !== 0) throw new Error(`ffmpeg ${made.status}`);
}
