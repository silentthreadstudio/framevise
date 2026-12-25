/**
 * Sheets of pictures from a finished video, or from two videos under each other, so that a film can
 * be judged by somebody who cannot watch it at speed. Needs ffmpeg and node (or bun), nothing else.
 *
 *   node sheets.mjs <film.mp4> --out <folder> --strip 5-7 --strip 17.4-22.3 --full 1.2,3
 *   node sheets.mjs <old.mp4> <new.mp4> --out <folder> --strip 5-7 --blind <key file>
 *
 * It writes into the folder:
 *   whole-1.png …        one picture a second, and the last one of the film
 *   strip-5-7-1.png …    8 to 12 pictures a second (--rate) of each range you name
 *   full-1.2.png …       one picture at full size, for each second you name
 *   measured.md          for each second how much of the picture changes and how loud it is; where
 *                        nothing moves; where it is silent; where a sound begins. First the full
 *                        path of every file, because a viewer cannot list a folder
 *   scorecard.md         a copy, when it is one film
 *
 * Read a sheet from left to right, then down. The second stands under each picture. With two films
 * the rows go in pairs: A, and under it B at the same seconds. --blind decides by chance which film
 * is A, and writes that into the key file: open it only after somebody has chosen. A film that has
 * already ended shows its last picture.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const WIDE = 1560; // a sheet's width: more is made smaller again before a model sees it
const BAND = 22; // under each picture, for its second
const GAP = 4;

const stop = (why) => {
  console.error(why);
  process.exit(1);
};

const run = (tool, args, input) => {
  const done = spawnSync(tool, args, { input, maxBuffer: 2 ** 32, timeout: 300_000 });
  if (done.error) stop(`${tool} did not start: ${done.error.message}`);
  if (done.status !== 0) stop(`${tool} failed: ${done.stderr.toString().trim()}`);
  return done.stdout;
};

function readArguments(all) {
  const out = { films: [], strips: [], full: [], rate: 10 };
  for (let i = 0; i < all.length; i += 1) {
    const value = () => all[++i] ?? stop(`${all[i - 1]} needs a value`);
    if (all[i] === "--out") out.folder = resolve(value());
    else if (all[i] === "--blind") out.key = resolve(value());
    else if (all[i] === "--rate") out.rate = Number(value());
    else if (all[i] === "--full") {
      out.full.push(...value().split(",").map(Number));
      if (!out.full.every((s) => s >= 0)) stop(`--full ${all[i]}: write it like --full 1.2,3,5.8`);
    } else if (all[i] === "--strip") {
      const [, from, to] = /^([\d.]+)-([\d.]+)$/.exec(value()) ?? [];
      if (!(Number(from) < Number(to))) stop(`--strip ${all[i]}: write it like --strip 5.2-6.4`);
      out.strips.push([Number(from), Number(to)]);
    } else if (all[i].startsWith("--")) stop(`${all[i]} is not known`);
    else out.films.push(resolve(all[i]));
  }
  if (out.films.length < 1 || out.films.length > 2) stop("name one film, or two to compare");
  for (const film of out.films) if (!existsSync(film)) stop(`${film} is not there`);
  if (!out.folder) stop("say where the sheets go: --out <folder>");
  if (!(out.rate > 0)) stop("--rate is pictures a second, such as 10");
  if (out.key && out.films.length < 2) stop("--blind needs two films");
  return out;
}

function look(path, name) {
  const show = "stream=codec_type,width,height,r_frame_rate,duration";
  const { streams } = JSON.parse(
    run("ffprobe", ["-v", "error", "-show_entries", show, "-of", "json", path]),
  );
  const video = streams.find((s) => s.codec_type === "video") ?? stop(`${path} has no picture`);
  const [a, b] = video.r_frame_rate.split("/").map(Number);
  const fps = a / b;
  const frames = Math.round(Number(video.duration) * fps);
  if (!(frames > 0)) stop(`${path} does not say how long it is`);
  const sound = streams.some((s) => s.codec_type === "audio");
  return { path, name, fps, frames, sound, wide: video.width, high: video.height };
}

/** The numbers of the frames from `from` to `to` seconds, `rate` a second as near as the film allows. */
function numbers({ fps, frames }, rate, from = 0, to = Infinity) {
  const step = Math.max(1, Math.round(fps / rate));
  const end = Math.min(frames - 1, Math.round(to * fps));
  const all = [];
  for (let n = Math.min(Math.round(from * fps), end); n <= end; n += step) all.push(n);
  if (to === Infinity && all.at(-1) !== frames - 1) all.push(frames - 1);
  return all;
}

/** Those frames, each `w` by `h`, 3 bytes a pixel. */
function pictures({ path }, wanted, w, h) {
  if (wanted.length === 0) return [];
  const step = (wanted[1] ?? wanted[0] + 1) - wanted[0];
  const last = wanted.at(-1);
  const pick = `between(n,${wanted[0]},${last})*not(mod(n-${wanted[0]},${step}))+eq(n,${last})`;
  const filter = `select='${pick}',scale=${w}:${h}:flags=area,format=rgb24`;
  const args = [
    "-v",
    "error",
    "-i",
    path,
    "-map",
    "0:v:0",
    "-vf",
    filter,
    "-frames:v",
    wanted.length,
  ];
  const raw = run(
    "ffmpeg",
    [...args, "-fps_mode", "passthrough", "-f", "rawvideo", "-"].map(String),
  );
  const size = w * h * 3;
  if (raw.length !== wanted.length * size) {
    stop(
      `${path} gave ${Math.floor(raw.length / size)} of ${wanted.length} pictures from frame ${wanted[0]} on`,
    );
  }
  return wanted.map((n, i) => ({ n, rgb: raw.subarray(i * size, (i + 1) * size) }));
}

/** Five by seven, a row in each number. This ffmpeg may have no text filter, so we write ourselves. */
const LETTERS = {
  0: [14, 17, 19, 21, 25, 17, 14],
  1: [4, 12, 4, 4, 4, 4, 14],
  2: [14, 17, 1, 2, 4, 8, 31],
  3: [31, 2, 4, 2, 1, 17, 14],
  4: [2, 6, 10, 18, 31, 2, 2],
  5: [31, 16, 30, 1, 1, 17, 14],
  6: [6, 8, 16, 30, 17, 17, 14],
  7: [31, 1, 2, 4, 8, 8, 8],
  8: [14, 17, 17, 14, 17, 17, 14],
  9: [14, 17, 17, 15, 1, 2, 12],
  A: [14, 17, 17, 31, 17, 17, 17],
  B: [30, 17, 17, 30, 17, 17, 30],
  s: [0, 0, 15, 16, 14, 1, 30],
  ".": [0, 0, 0, 0, 0, 12, 12],
  " ": [0, 0, 0, 0, 0, 0, 0],
};

function write(sheet, text, x, y) {
  [...text].forEach((letter, at) => {
    LETTERS[letter].forEach((row, r) => {
      for (let c = 0; c < 10; c += 1) {
        if (!((row >> (4 - (c >> 1))) & 1)) continue;
        for (const line of [0, 1]) {
          const p = ((y + r * 2 + line) * WIDE + x + at * 12 + c) * 3;
          sheet.fill(235, p, p + 3);
        }
      }
    });
  });
}

function save(rgb, w, h, file) {
  const as = ["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${w}x${h}`, "-i", "-"];
  run("ffmpeg", ["-v", "error", "-y", ...as, "-frames:v", "1", file], rgb);
  if (!existsSync(file)) stop(`${file} was not written`);
}

/** Lays the chosen frames on as many sheets as they need, and returns the names of the files. */
function sheets(films, chosen, name, columns, rows, folder) {
  const w = Math.floor((WIDE - GAP * (columns - 1)) / columns);
  const h = Math.round((w * films[0].high) / films[0].wide);
  const shown = films.map((film, i) => pictures(film, chosen[i], w, h));
  const most = Math.max(...shown.map((s) => s.length));
  const per = columns * Math.max(1, Math.floor(rows / films.length));
  const files = [];
  for (let from = 0; from < most; from += per) {
    const used = Math.ceil(Math.min(per, most - from) / columns) * films.length;
    const high = used * (h + BAND);
    const sheet = Buffer.alloc(WIDE * high * 3, 24);
    films.forEach((film, f) => {
      shown[f].slice(from, from + per).forEach(({ n, rgb }, i) => {
        const x = (i % columns) * (w + GAP);
        const y = (Math.floor(i / columns) * films.length + f) * (h + BAND);
        for (let r = 0; r < h; r += 1)
          rgb.copy(sheet, ((y + r) * WIDE + x) * 3, r * w * 3, (r + 1) * w * 3);
        write(
          sheet,
          `${film.name ? `${film.name} ` : ""}${(n / film.fps).toFixed(2)} s`,
          x + 4,
          y + h + 4,
        );
      });
    });
    const file = `${name}-${files.length + 1}.png`;
    save(sheet, WIDE, high, join(folder, file));
    files.push(file);
  }
  return files;
}

/** Spans of `least` seconds or more in which `quiet(i)` holds, `rate` values a second. */
function spans(count, rate, least, quiet) {
  const out = [];
  let from = 0;
  for (let i = 0; i <= count; i += 1) {
    if (i < count && quiet(i)) continue;
    if ((i - from) / rate >= least)
      out.push(`${(from / rate).toFixed(1)}-${(i / rate).toFixed(1)}`);
    from = i + 1;
  }
  return out.join(", ") || "none";
}

/** What changes and what sounds. The film's own checks judge; this only shows where to look. */
function measure(film) {
  const [w, h] = [160, Math.round((160 * film.high) / film.wide)];
  const every = Math.max(1, Math.round(film.fps / 10));
  const rate = film.fps / every;
  const filter = `select='not(mod(n,${every}))',scale=${w}:${h}:flags=area,format=gray`;
  const as = ["-fps_mode", "passthrough", "-f", "rawvideo", "-"];
  const grey = run("ffmpeg", [
    "-v",
    "error",
    "-i",
    film.path,
    "-map",
    "0:v:0",
    "-vf",
    filter,
    ...as,
  ]);
  const count = Math.floor(grey.length / (w * h)) - 1;
  const change = Array.from({ length: count }, (_, i) => {
    let changed = 0;
    for (let p = i * w * h; p < (i + 1) * w * h; p += 1) {
      if (Math.abs(grey[p] - grey[p + w * h]) > 8) changed += 1;
    }
    return changed / (w * h);
  });

  const HZ = 8000;
  const slot = HZ / 20;
  const pcm = film.sound
    ? run("ffmpeg", [
        "-v",
        "error",
        "-i",
        film.path,
        "-map",
        "0:a:0",
        "-ac",
        "1",
        "-ar",
        `${HZ}`,
        "-f",
        "s16le",
        "-",
      ])
    : Buffer.alloc(0);
  const level = Array.from({ length: Math.floor(pcm.length / 2 / slot) }, (_, i) => {
    let sum = 0;
    for (let k = i * slot; k < (i + 1) * slot; k += 1) sum += (pcm.readInt16LE(k * 2) / 32768) ** 2;
    return 10 * Math.log10(sum / slot + 1e-10);
  });
  const begins = level.flatMap((now, i) => {
    const before = Math.max(...level.slice(Math.max(0, i - 3), i), -100);
    return now > -45 && now - before >= 9 ? [(i / 20).toFixed(2)] : [];
  });

  const lines = Array.from({ length: Math.ceil(count / rate) }, (_, s) => {
    const moves = change.slice(Math.round(s * rate), Math.round((s + 1) * rate));
    const loud = Math.max(...level.slice(s * 20, (s + 1) * 20), -100);
    const top = Math.max(...moves);
    return `| ${s}-${s + 1} | ${(top * 100).toFixed(0)} % | ${loud <= -60 ? "silent" : `${loud.toFixed(0)} dB`} |`;
  });
  return [
    `## ${film.name || "The film"}, ${(film.frames / film.fps).toFixed(2)} s, ${+film.fps.toFixed(2)} pictures a second`,
    "",
    `- Next to nothing changes (0.5 s or more): ${spans(count, rate, 0.5, (i) => change[i] < 0.002)}`,
    `- Silent (0.3 s or more): ${film.sound ? spans(level.length, 20, 0.3, (i) => level[i] < -50) : "the film has no sound"}`,
    `- A sound begins: ${begins.join(", ") || "none that stands out"}`,
    "",
    "| Second | Most of the picture that changes in 0.1 s | Loudest |",
    "|---|---|---|",
    ...lines,
    "",
  ].join("\n");
}

const { films: paths, strips, full, rate, folder, key } = readArguments(process.argv.slice(2));
if (key && Math.random() < 0.5) paths.reverse();
const films = paths.map((path, i) => look(path, paths.length > 1 ? "AB"[i] : ""));
const end = Math.max(...films.map((f) => f.frames / f.fps));
for (const at of [...strips.map(([from]) => from), ...full]) {
  if (at >= end) stop(`you ask for ${at} s, and the film ends at ${end.toFixed(2)} s`);
}
const shape = (film) => film.wide / film.high;
if (films[1] && Math.abs(shape(films[0]) / shape(films[1]) - 1) > 0.01) {
  stop("the two films have different formats: make the sheets of each alone");
}
mkdirSync(folder, { recursive: true });
const upright = films[0].high > films[0].wide;
const made = sheets(
  films,
  films.map((f) => numbers(f, 1)),
  "whole",
  upright ? 8 : 5,
  upright ? 3 : 6,
  folder,
);
for (const [from, to] of strips) {
  const chosen = films.map((f) => numbers(f, rate, from, to));
  made.push(
    ...sheets(films, chosen, `strip-${from}-${to}`, upright ? 6 : 4, upright ? 2 : 4, folder),
  );
}
for (const film of films) {
  for (const at of full) {
    const n = Math.min(Math.round(at * film.fps), film.frames - 1);
    const [{ rgb }] = pictures(film, [n], film.wide, film.high);
    const file = `full-${film.name}${at}.png`;
    save(rgb, film.wide, film.high, join(folder, file));
    made.push(file);
  }
}
const files = [...made, "measured.md"].map((file) => join(folder, file));
if (films.length === 1) {
  const card = join(folder, "scorecard.md");
  copyFileSync(join(import.meta.dirname, "../references/scorecard.md"), card);
  files.push(`${card}   (for the second job)`);
}
const list = `Give the viewer the path of every file:\n\n${files.join("\n")}\n`;
writeFileSync(join(folder, "measured.md"), [list, ...films.map(measure)].join("\n"));
if (key) writeFileSync(key, `A is ${films[0].path}\nB is ${films[1].path}\n`);
console.log(list);
if (key) console.log(`Which film is A stands in ${key}: open it only after the choice.`);
