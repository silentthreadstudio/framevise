/**
 * Measures a song, a voice take or a finished film: length, level of each second, holes, the
 * strongest hits and the tempo. You cannot hear; this is what you go by.
 *
 * Use: node take.mjs <sound or video file>. Needs ffmpeg.
 * A hit is a sudden rise in level. The tempo is a guess from how the rises repeat: it is often
 * half, double, two thirds or three halves of the true one, and it does not tell a count of three
 * from a count of four.
 */
import { execFileSync } from "node:child_process";

const file = process.argv[2];
if (!file) {
  console.error("use: node take.mjs <sound or video file>");
  process.exit(2);
}
const RATE = 24000;
const HOP = 240; // 10 ms
const raw = execFileSync(
  "ffmpeg",
  ["-nostdin", "-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", `${RATE}`, "-f", "f32le", "-"],
  { maxBuffer: 1024 * 1024 * 1024, timeout: 120_000 },
);
const x = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4));
const frames = Math.floor(x.length / HOP);
const db = (power) => 10 * Math.log10(power + 1e-12);

const level = new Float64Array(frames);
const bright = new Float64Array(frames); // the same for the high part: snaps, plucks, ticks
for (let f = 0; f < frames; f += 1) {
  let all = 0;
  let high = 0;
  for (let i = f * HOP; i < (f + 1) * HOP; i += 1) {
    const d = x[i] - (i > 0 ? x[i - 1] : 0);
    all += x[i] * x[i];
    high += d * d;
  }
  level[f] = db(all / HOP);
  bright[f] = db(high / HOP);
}

// How much the level jumps over the 30 ms before, silence held at -60 dB.
const jump = (of, f) => Math.max(0, Math.max(-60, of[f]) - Math.max(-60, of[f - 3] ?? -60));
const rise = Array.from({ length: frames }, (_, f) => jump(level, f) + jump(bright, f));

const at = (f) => (f / 100).toFixed(2);
console.log(`length ${(x.length / RATE).toFixed(2)} s`);

const seconds = [];
for (let s = 0; s < frames; s += 100) {
  const part = level.slice(s, s + 100);
  seconds.push(Math.round(db(part.reduce((sum, v) => sum + 10 ** (v / 10), 0) / part.length)));
}
console.log(`level of each second, dB: ${seconds.join(" ")}`);

const holes = [];
let from = null;
for (let f = 0; f <= frames; f += 1) {
  const quiet = f < frames && level[f] < -50;
  if (quiet && from === null) from = f;
  if (!quiet && from !== null) {
    if (f - from >= 30) holes.push(`${at(from)}-${at(f)}`);
    from = null;
  }
}
console.log(`holes (under -50 dB for 0.3 s or more): ${holes.join(", ") || "none"}`);

const hits = [];
for (const f of [...rise.keys()].sort((a, b) => rise[b] - rise[a])) {
  if (rise[f] < 6 || hits.length === 24) break;
  if (hits.every((h) => Math.abs(h - f) >= 25)) hits.push(f);
}
hits.sort((a, b) => a - b);
console.log(`hits, s: ${hits.map(at).join(" ") || "none"}`);

// The gap between beats that the rises repeat at best, from 60 to 180 beats a minute.
const mean = rise.reduce((sum, v) => sum + v, 0) / Math.max(1, frames);
const soft = rise.map((_, f) => ((rise[f - 1] ?? 0) + 2 * rise[f] + (rise[f + 1] ?? 0)) / 4 - mean);
let best = { lag: 0, score: 0 };
for (let lag = 33; lag <= 100; lag += 1) {
  let score = 0;
  for (let f = lag; f < frames; f += 1) score += soft[f] * soft[f - lag];
  score /= Math.max(1, frames - lag);
  if (score > best.score) best = { lag, score };
}
const bpm = Math.round(6000 / best.lag);
console.log(
  best.lag
    ? `tempo about ${bpm} beats a minute (the true one may be half, double, 2/3 or 3/2 of it)`
    : "tempo: none found",
);
