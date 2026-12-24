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

/** A note's place on a video of `total` seconds that starts `offset` seconds into the film. */
export function placed(note: Note, offset: number, total: number) {
  const start = startOf(note);
  if (start === undefined || total <= 0) return undefined;
  const from = start - offset;
  if (from < -1e-6 || from >= total) return undefined;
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
