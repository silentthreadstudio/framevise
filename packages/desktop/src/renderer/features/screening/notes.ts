/** The film's notes that are not closed, in the order of their times, each with its number. */
import type { Note } from "@framevise/spec";
import { formatName, words } from "../../shared/words.ts";
import { moment } from "./model.ts";

export interface Numbered {
  note: Note;
  number: number;
}

/** Film seconds where a note starts; undefined for one on the film as a whole. */
export const startOf = ({ where }: Note) => where.range?.[0] ?? where.time;

export function numbered(notes: readonly Note[]): Numbered[] {
  return notes
    .filter((note) => note.state !== "closed")
    .sort((a, b) => (startOf(a) ?? Infinity) - (startOf(b) ?? Infinity))
    .map((note, i) => ({ note, number: i + 1 }));
}

/**
 * How much of the film, in seconds, a video of `total` seconds stands for. A beat's render holds
 * its length's frames and its `share` of the film can be one more or less: the film holds the last
 * frame or drops it.
 */
export function covered(total: number, rate: number, share: number | undefined): number {
  if (!(total > 0) || share === undefined) return total;
  const short = Math.round(share * rate) - Math.round(total * rate);
  return short === 1 ? share : Math.min(share, total);
}

/** A note's place on a video of `total` seconds that starts `offset` seconds into the film. */
export function placed(note: Note, offset: number, total: number) {
  const start = startOf(note);
  if (start === undefined || total <= 0) return undefined;
  const from = start - offset;
  // Film times are sums of frames: the exact end can come out a hair short of `total`.
  if (from < -1e-6 || from >= total - 1e-6) return undefined;
  const end = note.where.range?.[1];
  return {
    from: Math.max(from, 0),
    ...(end === undefined ? {} : { to: Math.min(Math.max(end - offset, from), total) }),
  };
}

/** A note's time as written beside it, in film time. */
export function when({ where }: Note): string | undefined {
  if (where.range) return `${moment(where.range[0], 1)} to ${moment(where.range[1], 1)}`;
  return where.time === undefined ? undefined : moment(where.time);
}

const STATES: Record<Note["state"], string> = {
  open: "open",
  ready: "fix ready",
  closed: "closed",
};

/** What a note is on, and where it stands. */
export function about({ where, state }: Note): string {
  const on = where.part ? words(where.part) : where.region ? "Picture" : undefined;
  const format = where.format && formatName(where.format);
  const said = [on, format, STATES[state]].filter(Boolean).join(", ");
  return said.charAt(0).toUpperCase() + said.slice(1);
}

/**
 * Where along the track a pin is drawn, in seconds of the video: on its time, but no later than the
 * last frame, nor so near the end of a track `width` wide that its number or its focus ring would be
 * cut. `chars` is the length of what its badge may say; a stretch starts at its left edge. The
 * note's own time is left as it is.
 */
export function drawnAt(
  { from, to }: { from: number; to?: number },
  { total, rate, width, chars }: { total: number; rate: number; width: number; chars: number },
): number {
  if (!(total > 0)) return from;
  // The pin is 22 px, or its digits in 12 px mono inside the badge's padding; the ring is 4 px.
  const wide = Math.max(22, chars * 7.2 + 8);
  const reach = (to === undefined ? wide / 2 : wide) + 4;
  const fits = width > 0 ? (total * (width - reach)) / width : total;
  return Math.max(0, Math.min(from, total - 1 / rate, fits));
}

/** Room a pin needs to itself along the track: closer than this, one would lie on the other. */
export const PIN_ROOM = 32;

/**
 * Pins that would lie on each other, kept together. `pins` are in the order of their times, on a
 * track `width` wide that lasts `total` seconds.
 */
export function stacked<T extends { from: number }>(
  pins: readonly T[],
  total: number,
  width: number,
): T[][] {
  const room = total > 0 && width > 0 ? (PIN_ROOM * total) / width : 0;
  const groups: T[][] = [];
  for (const pin of pins) {
    const last = groups.at(-1);
    const first = last?.[0];
    if (last && first && pin.from - first.from < room) last.push(pin);
    else groups.push([pin]);
  }
  return groups;
}
