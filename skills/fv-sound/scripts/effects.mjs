/**
 * Makes a scene's effects from its movement, one file for each sound.
 *
 * Use: copy it, put your own movement and contacts in, then: node effects.mjs <out folder>
 * A thing that moves gives a sound by its speed: still is silent, faster is louder and brighter.
 * A contact gives a knock: small and hard is high and short, large and soft is low and long.
 * Each file is one mono WAV at 48 kHz. The mix raises every file to the same peak and then applies
 * the entry's `gainDb`, so set the level there, not here.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const out = process.argv[2] ?? ".";
const RATE = 48000;

// The same function as in move.js: px along the floor, t seconds after the slide starts.
const SLIDE = 1.1;
const drawer = (t) => 600 * Math.min(1, Math.max(0, t / SLIDE)) ** 2;
const TOP_SPEED = (2 * 600) / SLIDE; // px a second, as it hits its stop

/** A fixed noise value for a whole number, so that every run writes the same file. */
const chance = (n) => {
  const s = Math.sin(n * 91.7) * 43758.5;
  return 2 * (s - Math.floor(s)) - 1;
};
/** Noise that changes `hz` times a second: higher is brighter. */
const hiss = (t, hz) => {
  const n = Math.floor(t * hz);
  const u = t * hz - n;
  return chance(n) * (1 - u) + chance(n + 1) * u;
};

/** The sound of the slide: louder and brighter with the speed of the thing. */
const slide = (t) => {
  const speed = Math.abs(drawer(t + 0.004) - drawer(t - 0.004)) / 0.008 / TOP_SPEED; // 0 to 1
  return speed * hiss(t, 1200 + 5000 * speed);
};

/** A struck thing: `hz` its note, `dies` how fast it stops. */
const knock = (hz, dies) => (t) =>
  [
    [1, 1, 1],
    [2.7, 0.4, 2],
    [5.1, 0.2, 4],
  ].reduce(
    (sum, [up, part, faster]) =>
      sum + part * Math.exp(-dies * faster * t) * Math.sin(2 * Math.PI * hz * up * t),
    0,
  );

/** `seconds` of `sound` as 16-bit mono, its peak at -3 dB, with 2 ms ramps so nothing clicks. */
function write(name, seconds, sound) {
  const n = Math.round(seconds * RATE);
  const ramp = RATE * 0.002;
  const samples = Array.from(
    { length: n },
    (_, i) => sound(i / RATE) * Math.min(1, i / ramp, (n - 1 - i) / ramp),
  );
  const top = samples.reduce((max, v) => Math.max(max, Math.abs(v)), 1e-9);
  const file = Buffer.alloc(44 + n * 2);
  file.write("RIFF", 0);
  file.writeUInt32LE(36 + n * 2, 4);
  file.write("WAVEfmt ", 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20); // PCM
  file.writeUInt16LE(1, 22); // mono
  file.writeUInt32LE(RATE, 24);
  file.writeUInt32LE(RATE * 2, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write("data", 36);
  file.writeUInt32LE(n * 2, 40);
  for (const [i, v] of samples.entries())
    file.writeInt16LE(Math.round((v / top) * 23000), 44 + i * 2);
  writeFileSync(join(out, `${name}.wav`), file);
}

write("slide", SLIDE, slide);
write("drawer-stop", 0.6, knock(110, 9)); // large and soft: low and long
write("key-turn", 0.12, knock(660, 40)); // small and hard: high and short
write("lid", 0.8, knock(82, 5));
console.log("wrote slide, drawer-stop, key-turn, lid");
