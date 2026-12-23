/**
 * A note in words an agent can act on without the picture: when, in which format, where in the
 * frame, which part of the sound, the owner's own words and whether it still waits on a fix.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Note, NoteWhere } from "@framevise/spec";
import { escaped } from "../../control/index.ts";

export interface Size {
  w: number;
  h: number;
}

/**
 * The pixel size of each format, from the film's `film.json`. A file that cannot say leaves the
 * boxes in pixels alone.
 */
export function formatSizes(dir: string): Record<string, Size> {
  try {
    const film = JSON.parse(readFileSync(join(dir, "film.json"), "utf8"));
    const sizes: Record<string, Size> = {};
    for (const [format, size] of Object.entries<Partial<Size>>(film.formats ?? {})) {
      const { w, h } = size;
      if (typeof w === "number" && typeof h === "number" && w > 0 && h > 0) {
        sizes[format] = { w, h };
      }
    }
    return sizes;
  } catch {
    return {};
  }
}

const seconds = (at: number) => `${Number(at.toFixed(3))} s`;

function when({ time, range }: NoteWhere): string {
  if (range) return `from ${seconds(range[0])} to ${seconds(range[1])} of the film`;
  if (time !== undefined) return `at ${seconds(time)} of the film`;
  return "no time given";
}

/** The region in thirds of the frame and shares of its size, then in source pixels. */
function box({ region, format }: NoteWhere, sizes: Record<string, Size>): string {
  if (!region) return "no box: the whole picture";
  const { x, y, w, h } = region;
  const pixels = `x ${x}, y ${y}, width ${w}, height ${h} pixels from the top left`;
  const size = format === undefined ? undefined : sizes[format];
  if (!size) return pixels;
  const third = (middle: number, of: number) =>
    Math.max(0, Math.min(2, Math.floor((middle / of) * 3)));
  const row = ["top", "middle", "bottom"][third(y + h / 2, size.h)];
  const column = ["left", "centre", "right"][third(x + w / 2, size.w)];
  const place = row === "middle" && column === "centre" ? "centre" : `${row} ${column}`;
  const share = (part: number, of: number) => Math.max(1, Math.round((part / of) * 100));
  return (
    `${place}, ${share(w, size.w)}% wide, ${share(h, size.h)}% tall ` +
    `(${pixels} of the ${size.w} by ${size.h} frame)`
  );
}

const STATES: Record<Note["state"], string> = {
  open: "open: fix it",
  ready: "not closed: your fix waits on the owner",
  closed: "closed by the owner",
};

/**
 * Text a person or a film wrote, with every control character but a newline shown as its escape.
 * It is only ever printed inside a JSON string, so a newline in it starts no line of output.
 */
const shown = (text: string) => text.split("\n").map(escaped).join("\n");

export function inWords(note: Note, sizes: Record<string, Size>) {
  const { id, where, state, fix, reply, text } = note;
  return {
    id,
    state: STATES[state],
    owner_wrote: shown(text),
    when: when(where),
    format: where.format ?? "no one format",
    box: box(where, sizes),
    sound: where.part ? `the ${where.part}` : "no one part of the sound",
    ...(fix === undefined ? {} : { fix: shown(fix) }),
    ...(reply === undefined ? {} : { you_said: shown(reply) }),
  };
}
