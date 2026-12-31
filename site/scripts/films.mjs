/**
 * Makes the web copies in `films/`, which git ignores, from the films in `showcase/`. Two more
 * folders are named in `.env` (see `.env.example`). Changes nothing in any of them.
 *
 *   npm run films            what is missing
 *   npm run films -- --all   everything again
 *   npm run films -- lio     only names that hold "lio"
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";
import { WALL } from "../src/data/films.ts";
import { RECIPES } from "../src/data/recipes.ts";
import { COPIES, SHEETS } from "../src/data/wanted.ts";

const OUT = fileURLToPath(new URL("../films/", import.meta.url));
const env = loadEnv("production", process.cwd(), "");
const words = process.argv.slice(2).filter((word) => word !== "--all");
const all = process.argv.includes("--all");

/** @param {string} name @param {string} file */
const from = (name, file) => {
  const folder = env[name];
  if (!folder) throw new Error(`${name} is not set: name the folder in .env, see .env.example`);
  return join(folder, file);
};
/** The finished films stand beside their recipes, and git ignores them. */
const SHOWCASE = env.FILMS_FROM || join(process.cwd(), "../showcase");
/** @param {import("../src/data/films.ts").FilmId} id */
const film = (id) => join(SHOWCASE, id, "film.mp4");

/** @param {string} command @param {(string | number)[]} words */
function run(command, words) {
  const done = spawnSync(command, words.map(String), { stdio: ["ignore", "inherit", "inherit"] });
  if (done.error) throw done.error;
  if (done.status !== 0) throw new Error(`${command} ended with ${done.status}`);
}

/** Fills w x h without squeezing. An upright film is cut from `top` on. */
const fit = (/** @type {number} */ w, /** @type {number} */ h, top = 0.5) =>
  `scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos,crop=${w}:${h}:(iw-${w})/2:(ih-${h})*${top}`;

const TV = "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p";
const QUIET = ["-hide_banner", "-v", "error", "-y", "-threads", "4"];

/**
 * A video every browser plays.
 * @param {{ source: string, out: string, start?: number, seconds?: number, filter: string, crf: number, sound?: boolean, graph?: boolean }} job
 */
function video({ source, out, start = 0, seconds, filter, crf, sound = false, graph = false }) {
  run("ffmpeg", [
    ...QUIET,
    ...["-ss", start, ...(seconds ? ["-t", seconds] : []), "-i", source],
    ...(graph ? ["-filter_complex", `${filter},${TV}`] : ["-vf", `${filter},${TV}`]),
    ...["-c:v", "libx264", "-profile:v", "main", "-preset", "slow", "-crf", crf],
    ...["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"],
    ...(sound ? ["-c:a", "aac", "-b:a", "112k", "-ac", "2"] : ["-an"]),
    ...["-movflags", "+faststart", "-map_metadata", "-1", "-threads", "4", out],
  ]);
}

/** @param {{ source: string, out: string, at?: number, filter: string, quality?: number }} job */
function picture({ source, out, at = 0, filter, quality = 78 }) {
  const raw = `${out}.png`;
  run("ffmpeg", [...QUIET, "-ss", at, "-i", source, "-vf", filter, "-frames:v", 1, raw]);
  run("cwebp", ["-quiet", "-q", quality, "-m", 6, "-sharp_yuv", raw, "-o", out]);
  rmSync(raw);
}

/** @type {Record<string, (out: string) => void>} */
const make = {};

for (const { id, from: start } of WALL) {
  const there = "split[a][b];[b]reverse[c];[a][c]concat=n=2:v=1:a=0";
  for (const [end, w, h, crf] of /** @type {const} */ ([
    ["", 448, 560, 28],
    ["-small", 256, 320, 29],
  ])) {
    make[`home/${id}${end}.mp4`] = (out) =>
      video({
        source: film(id),
        ...{ out, start, seconds: 3, crf, graph: true },
        filter: `[0:v]fps=24,${fit(w, h)},${there}`,
      });
    make[`home/${id}${end}.webp`] = (out) =>
      picture({ source: film(id), out, at: start + 1.6, filter: fit(w, h), quality: 72 });
  }
}

for (const [end, w, h, cell, crf] of /** @type {const} */ ([
  ["", 1080, 1350, 360, 25],
  ["-small", 640, 800, 208, 27],
])) {
  const source = () => film("circle");
  make[`home/sun${end}.mp4`] = (out) =>
    video({ source: source(), out, start: 11.6, seconds: 4, filter: `fps=30,${fit(w, h)}`, crf });
  make[`home/sun${end}.webp`] = (out) =>
    picture({ source: source(), out, at: 11.6, filter: fit(w / 2, h / 2), quality: 72 });
  make[`home/still${end}.webp`] = (out) =>
    picture({ source: source(), out, at: 12.6, filter: fit(w, h), quality: 80 });
  // The whole film, three pictures a second, for the time line: twenty-five to a sheet.
  for (let n = 0; n < SHEETS; n += 1) {
    make[`home/scenes-${n + 1}${end}.webp`] = (out) =>
      picture({
        source: source(),
        out,
        at: (n * 25) / 3,
        filter: `fps=3,${fit(cell, cell * 1.25)},tile=5x5`,
        quality: 66,
      });
  }
}
make["home/words.webp"] = (out) =>
  picture({ source: film("circle"), out, at: 12.6, filter: "crop=440:190:320:55", quality: 94 });
make["home/takes.webp"] = (out) => {
  const takes = ["record", "marble", "whale"].map((n) => from("TAKES_FROM", `${n}.jpg`));
  const raw = `${out}.png`;
  run("ffmpeg", [
    ...QUIET,
    ...takes.flatMap((take) => ["-i", take]),
    "-filter_complex",
    `${takes.map((_, i) => `[${i}]${fit(300, 375)}[t${i}]`).join(";")};[t0][t1][t2]hstack=3`,
    raw,
  ]);
  run("cwebp", ["-quiet", "-q", 74, "-m", 6, raw, "-o", out]);
  rmSync(raw);
};

for (const { id, moves, picture: at, loop, top } of RECIPES) {
  make[`recipes/${id}.mp4`] = (out) =>
    video({ source: film(id), out, filter: `fps=30,${fit(720, 900, top)}`, crf: 27, sound: true });
  make[`recipes/${id}.webp`] = (out) =>
    picture({ source: film(id), out, at, filter: fit(1040, 1300, top), quality: 80 });
  make[`recipes/${id}-loop.mp4`] = (out) =>
    video({
      source: film(id),
      ...{ out, start: loop, seconds: 5, crf: 28 },
      filter: `fps=30,${fit(640, 800, top)}`,
    });
  moves.forEach(({ from: start, seconds }, i) => {
    make[`recipes/${id}-${i + 1}.mp4`] = (out) =>
      video({
        source: film(id),
        out,
        start,
        seconds,
        crf: 28,
        filter: `fps=30,${fit(480, 600, top)}`,
      });
    make[`recipes/${id}-${i + 1}.webp`] = (out) =>
      picture({ source: film(id), out, at: start + seconds / 2, filter: fit(480, 600, top) });
  });
}

/** The making of Lío: name, file (none: the film itself), first second, seconds, the picture's second. */
for (const [
  name,
  file,
  start,
  seconds,
  at,
  w,
] of /** @type {[string, string | undefined, number, number, number, number][]} */ ([
  ["jump", "motion-test/motion-test.mp4", 0, 6.65, 3.2, 720],
  ["look-1", "tests/look/look-1.mp4", 0, 6.6, 2.4, 720],
  ["look-2", "tests/look/look-2.mp4", 0, 6.6, 2.4, 720],
  ["look-3", "tests/look/look-3.mp4", 0, 6.6, 2.4, 720],
  ["reveal", undefined, 28.4, 6, 32.4, 1080],
])) {
  const source = () => (file ? from("LIO_FROM", file) : film("lio"));
  make[`making/${name}.mp4`] = (out) =>
    video({
      source: source(),
      ...{ out, start, seconds, crf: w > 720 ? 26 : 28 },
      filter: `fps=30,${fit(w, w * 1.25)}`,
    });
  make[`making/${name}.webp`] = (out) =>
    picture({ source: source(), out, at, filter: fit(w, w * 1.25) });
}
for (const n of [1, 2, 3]) {
  make[`making/song-${n}.m4a`] = (out) =>
    run("ffmpeg", [
      ...QUIET,
      ...["-i", from("LIO_FROM", `explore/audition/song-${n}.mp4`), "-vn"],
      ...["-c:a", "aac", "-b:a", "96k", "-map_metadata", "-1", out],
    ]);
}
// The nine moments of the plan, each as the finished film shows it, in one row.
make["making/plan.webp"] = (out) => {
  const source = film("lio");
  const raw = `${out}.png`;
  const seconds = [1.4, 7, 13, 16.6, 23, 26.2, 28.6, 32.6, 41];
  run("ffmpeg", [
    ...QUIET,
    ...seconds.flatMap((at) => ["-ss", at, "-i", source]),
    "-filter_complex",
    `${seconds.map((_, i) => `[${i}:v]${fit(320, 400)}[m${i}]`).join(";")};` +
      `${seconds.map((_, i) => `[m${i}]`).join("")}hstack=${seconds.length}`,
    ...["-frames:v", 1, raw],
  ]);
  run("cwebp", ["-quiet", "-q", 76, "-m", 6, raw, "-o", out]);
  rmSync(raw);
};

let bytes = 0;
const listed = COPIES.map(({ name }) => name);
for (const name of listed) {
  const out = join(OUT, name);
  const begun = Date.now();
  if (words.length > 0 && !words.some((word) => name.includes(word))) continue;
  if (all || words.length > 0 || !existsSync(out)) {
    const maker = make[name];
    if (!maker) throw new Error(`nobody makes ${name}`);
    mkdirSync(dirname(out), { recursive: true });
    // Made beside its place, so that a run that was stopped leaves no half file.
    const half = join(dirname(out), `half-${name.split("/").at(-1)}`);
    maker(half);
    renameSync(half, out);
    console.log(
      `${name}  ${Math.round(statSync(out).size / 1024)} KB  ${((Date.now() - begun) / 1000).toFixed(1)} s`,
    );
  }
  bytes += statSync(out).size;
}
console.log(`${(bytes / 1024 / 1024).toFixed(1)} MB in films/`);
