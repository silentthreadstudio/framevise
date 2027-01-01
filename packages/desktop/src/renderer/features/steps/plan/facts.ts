/** What the page says of a plan beside its drawings: its songs, what is new in it, and its doubt. */
import {
  type MomentNow,
  rowKind,
  rowValues,
  type Sheet,
  type SheetMoment,
  stamp,
} from "@framevise/spec";
import { nobodyWorks, type Told } from "../who.ts";

export interface Song {
  /** As the row has it: what is taken by a press. */
  value: string;
  name: string;
  /** What kind of song it is, or who made it. */
  line?: string;
  file?: string;
  /** It is only heard, and is none to take. */
  fixed?: true;
}

/** "Kemet" and "kontraamusic (CC0, Afrobeats)" of "Kemet — kontraamusic (CC0, Afrobeats)". */
function parted(value: string): { name: string; rest?: string } {
  const [name = value, ...rest] = value.split(/\s+[—–-]\s+/);
  return rest.length > 0 && name ? { name, rest: rest.join(", ") } : { name: value };
}

/** The row that is its song, by its place from 0, and all that this row can be. None without one. */
export function songsOf(sheet: Sheet): { at: number; songs: Song[] } | undefined {
  const { rows = [] } = sheet;
  for (const [at, row] of rows.entries()) {
    if (rowKind(row) !== "sound" && !/\b(?:song|music)\b/i.test(row.name)) continue;
    const values = rowValues(sheet, row);
    if (!values.some(({ file }) => file)) continue;
    const songs = values.map(({ value, line, file }): Song => {
      const { name, rest } = parted(value);
      const says = line ?? rest;
      return { value, name, ...(says ? { line: says } : {}), ...(file ? { file } : {}) };
    });
    return { at, songs };
  }
  return undefined;
}

const plain = (text: string) => text.trim().toLowerCase();

/** The parts, by their number from 1, that the round before did not have. */
export function newIn(
  moments: readonly SheetMoment[],
  before: readonly SheetMoment[] | undefined,
): ReadonlySet<number> {
  if (!before?.length) return new Set();
  const had = new Set(before.flatMap(({ title, see }) => [plain(title), plain(see)]));
  return new Set(
    moments.flatMap(({ title, see }, i) =>
      had.has(plain(title)) || had.has(plain(see)) ? [] : [i + 1],
    ),
  );
}

/** Whether the Director's one doubt is about this part: it has its name in it, or its second. */
export function doubts(weak: string | undefined, { was, at, title }: MomentNow): boolean {
  if (!weak) return false;
  if (plain(weak).includes(plain(title))) return true;
  const [, m, s] = /\b(\d+):(\d\d)\b/.exec(weak) ?? [];
  if (s === undefined) return false;
  const second = Number(m) * 60 + Number(s);
  const from = was?.at ?? at;
  return second >= Math.floor(from) && second < Math.floor(from + (was?.seconds ?? 0));
}

const NUMBERS =
  "no one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(
    " ",
  );
const said = (n: number) => NUMBERS[n] ?? String(n);

/** What is on the page, said large: parts until each has its drawing. */
export function headOf(all: number, drawn: number): string {
  if (all === 0) return "Your film, part by part";
  const what = drawn < all ? "part" : "drawing";
  return `Your film in ${said(all)} ${what}${all === 1 ? "" : "s"}`;
}

/** What to do with it, in one line. */
export function readOf(of: {
  all: number;
  drawn: number;
  /** The team is at it still, and somebody of it works. */
  making: boolean;
  away: boolean;
  /** Who does not, and why. */
  who?: Told | undefined;
  /** He may write on a part. */
  writes: boolean;
}): string {
  const { all, drawn, making, away, writes } = of;
  if (making && away) return nobodyWorks(of.who);
  if (all === 0) return "The first parts come here in about a minute.";
  if (drawn === all) return "They are drawings, not the video. The video comes later.";
  return `A drawing comes to each part, one after the other.${writes ? " You can write on a part now." : ""}`;
}

/** From when to when a part is on screen. */
export const span = ({ at, seconds }: Pick<MomentNow, "at" | "seconds">) =>
  `from ${stamp(at)} to ${stamp(at + seconds)}`;
