/**
 * A fixture video whose every frame says which it is: a strip of 16 black or white blocks, the frame
 * number in binary, over the same number in digits. A test reads the strip off the screen.
 */
import { spawnSync } from "node:child_process";

export const BITS = 16;
/** The strip before it is scaled: each bit a 6 × 6 block, digits under them. */
export const STRIP = { w: BITS * 6, h: 16 };
export const stripScale = (width: number) => Math.max(1, Math.floor((width * 0.8) / STRIP.w));

const DIGITS = [
  "111101101101111",
  "010110010010111",
  "111001111100111",
  "111001111001111",
  "101101111001001",
  "111100111001111",
  "111100111101111",
  "111001001001001",
  "111101111101111",
  "111101111001111",
];

function strip(n: number): Uint8Array {
  const pixels = new Uint8Array(STRIP.w * STRIP.h);
  for (let bit = 0; bit < BITS; bit++) {
    if (!((n >> bit) & 1)) continue;
    for (let y = 0; y < 6; y++) pixels.fill(255, y * STRIP.w + bit * 6, y * STRIP.w + bit * 6 + 6);
  }
  [...String(n).padStart(4, "0")].forEach((digit, at) => {
    [...(DIGITS[Number(digit)] ?? "")].forEach((on, i) => {
      if (on !== "1") return;
      const x = 2 + at * 10 + (i % 3) * 2;
      const y = 6 + Math.floor(i / 3) * 2;
      for (let row = 0; row < 2; row++)
        pixels.fill(255, (y + row) * STRIP.w + x, (y + row) * STRIP.w + x + 2);
    });
  });
  return pixels;
}

export function video(
  path: string,
  {
    w,
    h,
    fps = 30,
    frames,
    tone = 440,
  }: { w: number; h: number; fps?: number; frames: number; tone?: number },
): void {
  const seconds = String(frames / fps);
  const scale = stripScale(w);
  const graph = `[0:v]scale=${STRIP.w * scale}:${STRIP.h * scale}:flags=neighbor[c];[1:v][c]overlay=0:0:format=auto[v]`;
  const args = [
    ...["-loglevel", "error", "-y"],
    ...[
      "-f",
      "rawvideo",
      "-pix_fmt",
      "gray",
      "-s",
      `${STRIP.w}x${STRIP.h}`,
      "-r",
      `${fps}`,
      "-i",
      "-",
    ],
    ...["-f", "lavfi", "-i", `testsrc2=size=${w}x${h}:rate=${fps}:duration=${seconds}`],
    ...(tone ? ["-f", "lavfi", "-i", `sine=frequency=${tone}:duration=${seconds}`] : []),
    ...["-filter_complex", graph, "-map", "[v]", ...(tone ? ["-map", "2:a", "-c:a", "aac"] : [])],
    // A keyframe every 250 frames, as x264 does by itself: a step back has far to decode.
    ...["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-g", "250"],
    ...["-frames:v", `${frames}`, "-movflags", "+faststart", path],
  ];
  const input = Buffer.concat(Array.from({ length: frames }, (_, n) => strip(n)));
  const made = spawnSync("ffmpeg", args, { input, stdio: ["pipe", "ignore", "inherit"] });
  if (made.status !== 0) throw new Error(`ffmpeg ${made.status}`);
}
