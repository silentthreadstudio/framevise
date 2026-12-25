// The film's sound, made from its movement: node sound.mjs   (after `framevise cues build`)
// It plays every scene's own move.js without a picture and listens to the numbers: when a line is
// born and how long it is, where the planets are, how fast the view turns. So a sound cannot be
// late: change the movement, run this again. It writes made/<scene>.wav, one file for each scene.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import vm from "node:vm";

const RATE = 48000;
const film = JSON.parse(readFileSync("film.json", "utf8"));
const TAU = 2 * Math.PI;

// 1 LISTEN. Each scene gives { at(t), cues, start, dur } in film seconds.
let start = 0;
const scenes = film.beats.map(({ id, dur, dir }) => {
  const world = vm.createContext({ Math, console });
  world.window = world;
  vm.runInContext(
    // No page is here: what draws does nothing.
    `var fvPage = () => ({ make: () => ({}), put() {}, stroke: () => ({}) });
     var fvLetters = { at: () => ({ d: "", wide: 0 }), from: () => () => "" };`,
    world,
  );
  for (const file of ["times.js", "motion.js", "sky.js"])
    vm.runInContext(readFileSync(`${dir}/${file}`, "utf8"), world);
  // A scene with two views is heard from the last.
  vm.runInContext("sky.play = (at) => { globalThis.at = at; };", world);
  vm.runInContext(readFileSync(`${dir}/move.js`, "utf8"), world);
  const scene = { id, dur, start, at: world.at, sky: world.sky, cues: world.sky.times().cues };
  start += dur;
  return scene;
});
const LONG = start;
const { sky } = scenes[0];
const by = Object.fromEntries(scenes.map((s) => [s.id, s]));
/** The state of the sky at any second of the film. */
const skyAt = (t) => {
  const s = scenes.findLast((one) => t >= one.start) ?? scenes[0];
  return s.at(Math.min(t - s.start, s.dur - 1e-6));
};

// 2 NOTES. Earth hums one note; Venus goes round 1.63 times as fast, so its note is 1.63 times as
// high. All other notes are tuned to these two.
const EARTH = 110;
const VENUS = (EARTH * sky.EARTH.year) / sky.VENUS.year;
const FIVE = [EARTH, (VENUS * 3) / 4, (EARTH * 4) / 3, VENUS, (VENUS * 9) / 8];
const note = (n) => FIVE[((n % 5) + 5) % 5] * 2 ** Math.floor(n / 5);

// 3 INSTRUMENTS. They add to `dry` (left, right); what goes to `wet` also gets a room.
const size = Math.round(LONG * RATE);
const dry = [new Float64Array(size), new Float64Array(size)];
const wet = [new Float64Array(size), new Float64Array(size)];
const add = (i, v, pan, room) => {
  if (i < 0 || i >= size) return;
  const [l, r] = [v * Math.cos(((pan + 1) * Math.PI) / 4), v * Math.sin(((pan + 1) * Math.PI) / 4)];
  dry[0][i] += l;
  dry[1][i] += r;
  wet[0][i] += l * room;
  wet[1][i] += r * room;
};
/** A small bell: [how high, how loud, how fast it dies] for each of its tones. */
function bell(t, hz, loud, { ring = 0.5, pan = 0, room = 0.5 } = {}) {
  const from = Math.round(t * RATE);
  for (let i = 0; i < ring * 6 * RATE; i += 1) {
    const s = i / RATE;
    let v = 0;
    for (const [up, part, dies] of [
      [1, 1, 1],
      [2.76, 0.28, 2.4],
      [5.4, 0.1, 5],
    ])
      v += part * Math.exp((-s * dies) / ring) * Math.sin(TAU * hz * up * s);
    add(from + i, loud * v * Math.min(1, s / 0.003), pan, room);
  }
}
/** A sound that goes on: `voice(t)` gives [Hz, loudness, pan] at any second. */
function hum(
  voice,
  tones = [
    [1, 1],
    [2, 0.22],
    [3, 0.08],
  ],
) {
  let turn = 0;
  const STEP = 240;
  let last = voice(0);
  for (let i = 0; i < size; i += STEP) {
    const next = voice((i + STEP) / RATE);
    for (let k = 0; k < STEP; k += 1) {
      const u = k / STEP;
      const [hz, loud, pan] = last.map((v, n) => v + (next[n] - v) * u);
      turn += (TAU * hz) / RATE;
      add(
        i + k,
        loud * tones.reduce((sum, [up, part]) => sum + part * Math.sin(turn * up), 0),
        pan,
        0.4,
      );
    }
    last = next;
  }
}
/** Air that moves: noise round one pitch. `voice(t)` gives [Hz, loudness, pan]. */
function air(voice) {
  let seed = 1610;
  let [low, band] = [0, 0];
  let now = voice(0);
  for (let i = 0; i < size; i += 1) {
    if (i % 240 === 0) now = voice(i / RATE);
    seed = (seed * 16807) % 2147483647;
    const f = 2 * Math.sin((Math.PI * now[0]) / RATE);
    low += f * band;
    band += f * (seed / 1073741824 - 1 - low - 0.5 * band);
    if (now[1] > 1e-4) add(i, now[1] * band, now[2], 0.5);
  }
}

// 4 THE FILM.
const change = (key, t) => Math.abs(skyAt(t + 0.01)[key] - skyAt(t - 0.01)[key]) / 0.02 || 0;
const inOut = (t) => Math.min(1, t / 0.4) * Math.min(1, (LONG - t) / 1.6);
/** The hum sinks away before the view turns and before the first loop: what comes after quiet is heard. */
const HUSH = [by.turn.start + by.turn.cues.call, by.loops.start + by.loops.cues.closed[0]];
const calm = (t) => {
  const quiet = HUSH.map(
    (at) =>
      Math.min(1, Math.max(0, (t - at + 1.9) / 1.2)) *
      Math.min(1, Math.max(0, (at + 0.9 - t) / 0.8)),
  );
  return inOut(t) * (1 - 0.97 * Math.max(...quiet));
};
const side = (planet, day) => 0.6 * sky.place(sky[planet], day)[0];

/** 0 when Venus is as near as it comes, 1 when it is as far as it goes. */
const far = (day) =>
  (sky.apart(day) - Math.abs(1 - sky.VENUS.away)) / (2 * Math.min(1, sky.VENUS.away));

// The two planets. From the ground only Venus moves: it is louder and higher when it is near.
hum((t) => {
  const { day, stand = 0 } = skyAt(t);
  return [EARTH, 0.05 * calm(t), side("EARTH", day) * (1 - stand)];
});
hum((t) => {
  const { day, stand = 0 } = skyAt(t);
  const near = 1 - far(day);
  return [
    VENUS * (1 + 0.5 * stand * near ** 3),
    (0.032 + 0.05 * stand * near ** 2) * calm(t),
    side("VENUS", day),
  ];
});

// One bell for each line, on the moment it is born: a short line is high, a long one low.
// The first sounds when it touches Venus: it was drawn slowly.
const born = [by.line.cues.touch, ...by.line.cues.line.slice(1)];
for (let t = by.rose.start; born.length < sky.LINES.length; t += 0.0005)
  while (born.length < sky.LINES.length && skyAt(t).day >= sky.LINES[born.length].day) born.push(t);
born.forEach((t, i) => {
  const { day } = sky.LINES[i];
  const crowd = born.filter((other) => Math.abs(other - t) < 0.06).length;
  const high = Math.round(21 - 11 * far(day));
  bell(t, note(high), 0.17 / crowd ** 0.62, { ring: i < 11 ? 0.32 : 0.1, pan: side("EARTH", day) });
});

// The rose is there, both times.
const full = by.rose.start + by.rose.cues.full;
const whole = by.name.start + by.name.cues.there;
const chord = (t, ring, notes) => {
  for (const [n, loud] of notes) bell(t, note(n), loud, { ring });
};
for (const [at, ring] of [
  [full, 1.3],
  [whole, 0.9],
])
  chord(at, ring, [
    [0, 0.2],
    [3, 0.12],
    [6, 0.09],
    [10, 0.06],
  ]);

// Earth pulls the lines to the middle, and at the end they go over to the Sun: air, as loud as they
// are fast.
const call = by.turn.start + by.turn.cues.call;
bell(call, note(15), 0.18, { ring: 0.7, pan: -0.2 });
air((t) => [240 + 900 * (skyAt(t).stand ?? 0), 0.3 * (change("stand", t) + change("moved", t)), 0]);

// Seen from Earth, Venus stops here and goes back: a low bell, and after it the way back.
let stops = by.loops.start;
while (skyAt(stops).day < sky.NEAR[0] - 21) stops += 0.01;
bell(stops, note(5), 0.13, { ring: 0.9, pan: -0.2 });

// Five loops closed, one step higher each time; the same five notes then make the word.
by.loops.cues.closed.forEach((t, i) => {
  bell(by.loops.start + t, note(10 + i), 0.26, { ring: 0.8 });
});
by.name.cues.letter.forEach((t, i) => {
  bell(by.name.start + t, note(15 + i), 0.05, { ring: 0.2, pan: 0.4 });
  bell(by.name.start + t + 0.86, note(10 + i), 0.17, { ring: 0.9, pan: -0.5 + 0.15 * i });
});
const last = by.name.start + by.name.cues.letter.at(-1) + 0.86;
chord(last, 1.6, [
  [0, 0.2],
  [3, 0.14],
  [5, 0.09],
  [6, 0.07],
]);

// 5 THE ROOM: four echoes that feed themselves, not the same on both sides.
function room(input, times) {
  const out = new Float64Array(size);
  for (const time of times) {
    const d = Math.round(time * RATE);
    const line = new Float64Array(d);
    let soft = 0;
    for (let i = 0; i < size; i += 1) {
      const back = line[i % d];
      soft += 0.35 * (back - soft);
      line[i % d] = input[i] + 0.84 * soft;
      out[i] += 0.16 * back;
    }
  }
  return out;
}
const echo = [
  room(wet[0], [0.0437, 0.0531, 0.0671, 0.0797]),
  room(wet[1], [0.0453, 0.0563, 0.0643, 0.0829]),
];

// 6 WRITE. One level for the whole film, then cut at the scenes: played in a row they are one sound.
const both = [0, 1].map((side) => dry[side].map((v, i) => v + echo[side][i]));
let peak = 0;
for (const one of both) for (const v of one) peak = Math.max(peak, Math.abs(v));
mkdirSync("made", { recursive: true });
for (const { id, start: from, dur } of scenes) {
  const [first, count] = [Math.round(from * RATE), Math.round(dur * RATE)];
  const file = Buffer.alloc(44 + count * 4);
  file.write("RIFF");
  file.writeUInt32LE(36 + count * 4, 4);
  file.write("WAVEfmt ", 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(2, 22);
  file.writeUInt32LE(RATE, 24);
  file.writeUInt32LE(RATE * 4, 28);
  file.writeUInt16LE(4, 32);
  file.writeUInt16LE(16, 34);
  file.write("data", 36);
  file.writeUInt32LE(count * 4, 40);
  for (let i = 0; i < count; i += 1)
    for (const s of [0, 1])
      file.writeInt16LE(Math.round((both[s][first + i] / peak) * 0.8 * 32767), 44 + i * 4 + s * 2);
  writeFileSync(`made/${id}.wav`, file);
}
console.log(`${scenes.length} files in made/, ${LONG.toFixed(1)} s, ${born.length} lines`);
