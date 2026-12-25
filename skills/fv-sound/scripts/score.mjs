/**
 * A score made in code, for a film with no song: one key, one tempo, on the picture's own times.
 *
 * Use: copy it into the film folder, change the lines under SCORE, run `cues build`, then
 *   node score.mjs score-a.wav pluck
 *   node score.mjs score-b.wav bell
 * Two files that differ in instrument, for the user to pick from. Then add the picked one with
 * `asset add` as music. It reads cues.json and film.json when they are there, and runs without.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const [out = "score.wav", lead = "pluck"] = process.argv.slice(2);
const RATE = 48000;
const read = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null);
const table = read("cues.json");
const film = read("film.json");
/** The film second of a scene's cue, the same one the picture uses; `otherwise` with no table. */
function cue(scene, name, otherwise) {
  if (!table) return otherwise;
  const found = table.cues.find((c) => c.beat === scene && c.name === name);
  if (!found) throw new Error(`cues.json has no cue "${name}" in scene "${scene}"`);
  return found.t;
}

// SCORE: change these.
const LONG = film?.beats?.reduce((sum, b) => sum + b.dur, 0) ?? 16;
const BPM = 96;
const KEY = 220; // Hz, the home note
const SCALE = [0, 3, 5, 7, 10]; // semitones: minor, five notes. Bright: [0, 2, 4, 7, 9]
const PEAK = cue("open", "stops", 10); // the one biggest moment
const HUSH = 1; // s of true silence before it: 1 before a hit, almost 3 before a line to feel
const END = LONG - 2.5; // the last note starts here and rings
const COUNT = []; // film seconds of things that are counted: one note up for each

/** The n-th note of the scale; 5 is the home note one octave up. */
const note = (n) => KEY * 2 ** (Math.floor(n / 5) + SCALE[((n % 5) + 5) % 5] / 12);
const TAU = 2 * Math.PI;
const wave = (hz, s, up = 1) => Math.sin(TAU * hz * up * s);

// INSTRUMENTS: hz and seconds since the start give one sample; `ring` is how long it lasts.
const VOICES = {
  pluck: {
    ring: 0.9,
    play: (hz, s) =>
      [1, 2, 3, 4].reduce((v, k) => v + (Math.exp(-s * 4 * k) * wave(hz, s, k)) / k, 0),
  },
  bell: {
    ring: 1.8,
    play: (hz, s) => Math.exp(-s * 2.5) * wave(hz, s) + 0.3 * Math.exp(-s * 6) * wave(hz, s, 2.76),
  },
  bass: {
    ring: 1.2,
    play: (hz, s) =>
      Math.min(1, s / 0.03) * Math.exp(-s * 2.5) * (wave(hz, s) + 0.2 * wave(hz, s, 2)),
  },
  tick: { ring: 0.05, play: (hz, s) => Math.exp(-s * 130) * wave(hz, s, 8) },
};
if (!VOICES[lead]) throw new Error(`no instrument "${lead}": ${Object.keys(VOICES).join(", ")}`);

const mono = new Float64Array(Math.round(LONG * RATE));
/** One note at film second `t`. It stops dead where the silence starts. */
function add(name, t, hz, loud) {
  const { ring, play } = VOICES[name];
  const stop = t < PEAK - HUSH ? PEAK - HUSH : LONG;
  const n = Math.round(Math.min(ring, stop - t) * RATE);
  const from = Math.round(t * RATE);
  for (let i = 0; i < n && from + i < mono.length; i += 1) {
    const edge = Math.min(1, i / 96, (n - i) / 480); // 2 ms in, 10 ms out: no click
    mono[from + i] += loud * edge * play(hz, i / RATE);
  }
}

// THE PIECE: a pattern that swells to the silence, one hit, open and light after it, an ending.
const BEAT = 60 / BPM;
const PATTERN = [0, 2, 1, 3, 2, 4, 3, 5];
for (let i = 0; i * (BEAT / 2) < END; i += 1) {
  const t = i * (BEAT / 2);
  if (t >= PEAK - HUSH && t < PEAK + 2 * BEAT) continue; // silence, then the hit rings alone
  const swell = t < PEAK ? 0.35 + 0.45 * (t / (PEAK - HUSH)) : 0.5;
  add(lead, t, note(PATTERN[i % 8] + (t > PEAK ? 5 : 0)), 0.5 * swell);
  if (i % 8 === 0) add("bass", t, note(-5), 0.7 * swell);
  if (i % 2 === 0) add("tick", t, KEY, 0.25 * swell);
}
for (const [i, t] of COUNT.entries()) add("bell", t, note(5 + i), 0.3);
for (const n of [0, 2, 4, 5]) add(lead, PEAK, note(n), 0.6);
add("bass", PEAK, note(-5), 1);
for (const n of [-5, 0, 2, 5]) add(n < 0 ? "bass" : lead, END, note(n), 0.45);

// WRITE: 16-bit mono, the peak at -3 dB. The round top (tanh) keeps single peaks from holding the
// whole score quiet, so that the mix can reach its loudness.
const top = mono.reduce((max, v) => Math.max(max, Math.abs(v)), 1e-9);
const file = Buffer.alloc(44 + mono.length * 2);
file.write("RIFF", 0);
file.writeUInt32LE(36 + mono.length * 2, 4);
file.write("WAVEfmt ", 8);
file.writeUInt32LE(16, 16);
file.writeUInt16LE(1, 20); // PCM
file.writeUInt16LE(1, 22); // mono
file.writeUInt32LE(RATE, 24);
file.writeUInt32LE(RATE * 2, 28);
file.writeUInt16LE(2, 32);
file.writeUInt16LE(16, 34);
file.write("data", 36);
file.writeUInt32LE(mono.length * 2, 40);
const fade = 0.3 * RATE; // the last ring dies before the film ends
for (const [i, v] of mono.entries()) {
  const tail = Math.min(1, (mono.length - 1 - i) / fade);
  file.writeInt16LE(
    Math.round((Math.tanh((3 * v) / top) / Math.tanh(3)) * tail * 23000),
    44 + i * 2,
  );
}
writeFileSync(out, file);
console.log(`wrote ${out}: ${LONG.toFixed(1)} s, ${lead}, peak at ${PEAK} s`);
