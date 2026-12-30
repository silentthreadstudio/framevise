/**
 * Looks through a film for the place of the watermark: where words and faces are, which a small
 * program finds with the system's own recognition (`words.swift`), and how calm and how light each
 * corner is.
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type FilmCorner, WatermarkDesign } from "@framevise/spec";
import { BUILT, SHIPPED } from "../client/shipped.ts";
import { type Exec, run } from "../media/exec.ts";
import type { FilmFacts } from "./film.ts";
import { type Calm, CORNERS, type Look, RATE, roomIn } from "./places.ts";

/** The short side of the pictures that are looked at: small letters can still be read. */
const SIDE = 712;
/** The sides of the ones that only tell light from dark. */
const FEW = 24;
/** How much of the looking is over once the pictures are there. */
const PICTURES_SHARE = 0.25;

/** The program that finds words. A checkout has it once `scripts/pack/words.ts` has run. */
export const wordsProgram = (): string =>
  join(SHIPPED, ...(BUILT ? [] : ["out"]), "bin", "framevise-words");

export async function lookThrough(
  film: FilmFacts,
  scratch: string,
  exec: Exec,
  progress: (share: number) => void,
  program = wordsProgram(),
): Promise<Look> {
  let read = existsSync(program);
  const pictures = join(scratch, "pictures");
  mkdirSync(pictures, { recursive: true });
  const k = Math.min(1, SIDE / Math.min(film.w, film.h));
  const small = { w: 2 * Math.round((film.w * k) / 2), h: 2 * Math.round((film.h * k) / 2) };
  const grey = join(scratch, "corners.grey");
  const tiny = join(scratch, "tiny.grey");
  // The whole pictures for the words; for the rest the four corners, one under the other.
  const rooms = CORNERS.map((corner) => cornerRoom(corner, small));
  const [{ w, h }] = rooms as [Room];
  const crops = rooms.map(({ x, y }, i) => `[p${i}]crop=${w}:${h}:${x}:${y}[c${i}]`);
  const graph = [
    `[0:v:0]fps=${RATE},scale=${small.w}:${small.h}:out_range=pc,split=3[all][some][few]`,
    `[some]format=gray,split=4${rooms.map((_, i) => `[p${i}]`).join("")}`,
    ...crops,
    `${rooms.map((_, i) => `[c${i}]`).join("")}vstack=4[corners]`,
    `[few]scale=${FEW}:${FEW}:flags=area,format=gray[tiny]`,
  ];
  await run(exec, [
    ...["ffmpeg", "-v", "error", "-y", "-i", film.file, "-filter_complex", graph.join(";")],
    ...["-map", "[all]", "-q:v", "3", join(pictures, "%06d.jpg")],
    ...["-map", "[corners]", "-f", "rawvideo", "-pix_fmt", "gray", grey],
    ...["-map", "[tiny]", "-f", "rawvideo", "-pix_fmt", "gray", tiny],
  ]);
  progress(PICTURES_SHARE);
  const bytes = readFileSync(grey);
  const count = bytes.length / (w * h * CORNERS.length);
  let things: Look["things"] = Array.from({ length: count }, () => []);
  if (read) {
    let done = 0;
    const counted: Exec = (argv, options) =>
      exec(argv, {
        ...options,
        onLine(line) {
          options?.onLine?.(line);
          progress(PICTURES_SHARE + (1 - PICTURES_SHARE) * Math.min(1, ++done / count));
        },
      });
    try {
      const { lines } = await run(counted, [program, pictures]);
      things = lines.map((line) => JSON.parse(line));
    } catch {
      // It asks for more than this computer has: then the picture alone has to do.
      read = false;
    }
  }
  const corners = Object.fromEntries(
    WatermarkDesign.options.map((design) => [
      design,
      Object.fromEntries(
        CORNERS.map((corner, i) => {
          const room = within(roomIn(corner, design, small), rooms[i] as Room);
          return [corner, calmOf(bytes, { w, h, from: i * w * h, each: w * h * 4 }, room)];
        }),
      ),
    ]),
  ) as Look["corners"];
  return { read, things, corners, spread: spreadOf(readFileSync(tiny)) };
}

/** How far the light of each small picture is spread round its middle. */
function spreadOf(bytes: Uint8Array): number[] {
  const each = FEW * FEW;
  return Array.from({ length: bytes.length / each }, (_, i) => {
    const one = bytes.subarray(i * each, (i + 1) * each);
    const middle = one.reduce((sum, here) => sum + here, 0) / each;
    return Math.round(Math.sqrt(one.reduce((sum, here) => sum + (here - middle) ** 2, 0) / each));
  });
}

interface Room {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The room that holds every design in a corner, in whole pixels. */
function cornerRoom(corner: FilmCorner, film: { w: number; h: number }): Room {
  const all = WatermarkDesign.options.map((design) => roomIn(corner, design, film));
  const x = Math.floor(Math.min(...all.map((one) => one.x)));
  const y = Math.floor(Math.min(...all.map((one) => one.y)));
  // The same for all four, so that they can stand under each other.
  const w = Math.ceil(Math.max(...all.map((one) => one.w))) + 1;
  const h = Math.ceil(Math.max(...all.map((one) => one.h))) + 1;
  return { x: Math.max(0, Math.min(x, film.w - w)), y: Math.max(0, Math.min(y, film.h - h)), w, h };
}

const within = (one: Room, outer: Room): Room => ({
  ...{ x: Math.max(0, Math.round(one.x - outer.x)), y: Math.max(0, Math.round(one.y - outer.y)) },
  ...{ w: Math.floor(one.w), h: Math.floor(one.h) },
});

/** How busy and how light one room is, over all pictures. */
function calmOf(
  bytes: Uint8Array,
  { w, h, from, each }: { w: number; h: number; from: number; each: number },
  room: Room,
): Calm {
  const at = (start: number, x: number, y: number) => bytes[start + y * w + x] as number;
  const right = Math.min(w, room.x + room.w);
  const bottom = Math.min(h, room.y + room.h);
  let [light, across, down] = [0, 0, 0];
  let pictures = 0;
  for (let start = from; start < bytes.length; start += each, pictures++) {
    for (let y = room.y; y < bottom; y++) {
      for (let x = room.x; x < right; x++) {
        const here = at(start, x, y);
        light += here;
        if (x + 1 < right) across += Math.abs(at(start, x + 1, y) - here);
        if (y + 1 < bottom) down += Math.abs(at(start, x, y + 1) - here);
      }
    }
  }
  const [cols, rows] = [right - room.x, bottom - room.y];
  return {
    busy: (across / ((cols - 1) * rows) + down / (cols * (rows - 1))) / pictures,
    light: light / (cols * rows * pictures * 255),
  };
}
