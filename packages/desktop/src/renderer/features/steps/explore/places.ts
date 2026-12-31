/**
 * Where the regions lie on the table, and in them the cards. A region gets its place once, and keeps
 * it: it grows down as long as nothing lies there, and what has no room then stands behind "more".
 */
import { LATER, type Ranks, type Region } from "./regions.ts";
import { fontOf, looksOf, soundOf, type Thing, underOf } from "./things.ts";
import { linesIn } from "./wraps.ts";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** The room that is a region's own, kept from one time to the next. */
export type Places = Readonly<Record<string, Box>>;

export interface Laid extends Box {
  region: Region;
  /** How many lines its question and its answer take. */
  lines: { title: number; said: number };
  /** His idea is longer than the two lines of it that stand there. */
  long: boolean;
  /** Cards one under the other: it has nothing to look at but words and sounds. */
  list: boolean;
  /** One picture alone takes all of the region. */
  alone: boolean;
  /** How many of its finds are not shown. */
  more: number;
  /** He opened it: all of them are there. */
  open: boolean;
  /** Where the next find will stand; without room for it, it comes behind "more". */
  next?: Box | undefined;
}
export interface Layout {
  laid: readonly Laid[];
  /** Of each find that is shown, its card. */
  at: ReadonlyMap<string, Box>;
  places: Places;
}

/** One card with its picture, its name and the two keys. */
export const TILE = { w: 196, h: 262 };
const GAP = 14;
/** The least height of one in a list. */
const LOW = 64;
/** Between two of a list: the ring round one he likes takes 6 of it. */
const UNDER = 14;
/** A region is as wide as two cards or as three; one of each fill the table. */
const PAD = 16;
export const SMALL = 2 * TILE.w + GAP + 2 * PAD;
export const LARGE = 3 * TILE.w + 2 * GAP + 2 * PAD;
/** Between two regions, and around them all. */
const APART = 16;
export const EDGE = 12;
/** As wide as this the table is seen whole in its width. */
export const ACROSS = 2 * EDGE + SMALL + APART + LARGE;
/** With more regions than this each begins with one row, so that he sees more of them. */
const FEW = 4;
/** What "12 more" takes beside the question, and "At work". */
const KEY = 104;

/** The words over a region are never cut: so many lines hold the longest there may be. */
const MOST_LINES = 8;
const linesOf = (text: string, letter: number, w: number) =>
  Math.min(MOST_LINES, Math.max(1, Math.ceil((text.length * letter) / w)));

/** Of his idea so many lines stand there, under the name of the film; the rest when he asks. */
const IDEA_LINES = 2;
/** The name over the idea, and the key under it that opens the rest. */
const NAME = 22;
const READ_ALL = 30;

/** `read` is how high all of his idea is, once he opened it. */
function headOf({ title, said, things, kind, helpers, his }: Region, w: number, read?: number) {
  const beside = things.length > w / TILE.w || helpers.length > 0 || his ? KEY : 0;
  const lines = {
    title: linesOf(title, 10.4, w - 2 * PAD - beside),
    said: said ? linesOf(said, 7.1, w - 2 * PAD - 18) : 0,
  };
  if (kind !== "yours" || !said) return { lines, h: high(lines), long: false };
  const long = lines.said > IDEA_LINES || said.trim().includes("\n");
  lines.said = Math.min(IDEA_LINES, lines.said);
  const more = read === undefined ? 0 : read - lines.said * 20;
  return { lines, h: high(lines) + NAME + (long ? READ_ALL : 0) + more, long };
}
const high = ({ title, said }: Laid["lines"]) => 14 + title * 26 + (said ? 2 + said * 20 : 0) + 12;

/** The most that stands over the cards: the answer may become longer. */
const headMost = (region: Region, w: number) => {
  const { lines, h } = headOf(region, w);
  if (region.kind === "yours") return h;
  return high({
    title: lines.title,
    said: region.kind && !region.said ? 0 : Math.max(2, lines.said),
  });
};

const isList = ({ things }: Region) =>
  things.length > 0 && things.every((one) => looksOf(one).length === 0 && !fontOf(one));

/** A name of a few letters stands large. */
export const SHORT = 18;
/** What stands beside the words of one in a list, as thing.css has it. */
const BESIDE = { words: 22, play: 54, says: 131, answers: 190 };
const AIR = 10;

/** One in a list is as high as its words, with air over and under them. */
function rowOf(thing: Thing, w: number): number {
  const { title, failed } = thing;
  const [size, high] = title.length <= SHORT ? [20, 25] : [16, 20];
  const keys = failed ? BESIDE.answers : BESIDE.says;
  const room = w - BESIDE.words - keys - (soundOf(thing) && !failed ? BESIDE.play : 0);
  const under = underOf(thing);
  const words =
    linesIn(title, room, size, 600) * high + (under ? 2 + linesIn(under, room, 14, 400) * 20 : 0);
  return Math.max(LOW, words + 2 * AIR);
}

const across = (w: number) => Math.floor((w - 2 * PAD + GAP) / (TILE.w + GAP));
const rowsOf = (n: number) => n * TILE.h + (n - 1) * GAP;

/** How high a region of the width `w` wants to be, in one row of cards or in two. */
function wants(region: Region, w: number, few: boolean): number {
  const n = region.things.length + (region.helpers.length > 0 ? 1 : 0);
  const most = rowsOf(few ? 2 : 1);
  const inside = isList(region)
    ? Math.min(
        most,
        listed(region, w - 2 * PAD) - UNDER + (region.helpers.length > 0 ? LOW + UNDER : 0),
      )
    : rowsOf(Math.min(few ? 2 : 1, Math.ceil(n / across(w))));
  return headMost(region, w) + Math.max(TILE.h, inside) + PAD;
}
const listed = ({ things }: Region, w: number) =>
  things.reduce((sum, one) => sum + rowOf(one, w) + UNDER, 0);

/** The cards of a region in the room it has. */
function fill(
  region: Region,
  place: Box,
  ranks: Ranks,
  open: boolean,
  read?: number,
): { laid: Laid; at: [string, Box][] } {
  const { things, helpers } = region;
  const { x, y, w } = place;
  const head = headOf(region, w, read);
  const room = open ? Number.POSITIVE_INFINITY : place.h - headOf(region, w).h - PAD;
  const list = isList(region);
  const busy = helpers.length > 0;
  const alone = !list && things.length === 1 && !busy;
  const strongest = things
    .map((one, i) => ({ one, i, rank: ranks.get(one.id) ?? LATER }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map(({ one }) => one);
  const [left, top] = [x + PAD, y + head.h];
  const inner = w - 2 * PAD;
  const at: [string, Box][] = [];
  let next: Box | undefined;
  let end = top;
  if (list) {
    const shown = new Set<Thing>();
    let used = 0;
    for (const one of strongest) {
      const h = rowOf(one, inner);
      if (shown.size > 0 && used + h > room) break;
      shown.add(one);
      used += h + UNDER;
    }
    for (const one of things) {
      if (!shown.has(one)) continue;
      const h = rowOf(one, inner);
      at.push([one.id, { x: left, y: end, w: inner, h }]);
      end += h + UNDER;
    }
    if (busy && shown.size === things.length && used + LOW <= room) {
      next = { x: left, y: end, w: inner, h: LOW };
      end += LOW + UNDER;
    }
    end -= UNDER;
  } else {
    const n = across(w);
    const rows = Math.max(1, Math.floor((room + GAP) / (TILE.h + GAP)));
    const cells = Math.min(n * rows, things.length + (busy ? 1 : 0));
    const cell = (i: number): Box => ({
      x: left + (i % n) * (TILE.w + GAP),
      y: top + Math.floor(i / n) * (TILE.h + GAP),
      ...TILE,
    });
    const shown = new Set(strongest.slice(0, cells));
    for (const one of things) {
      if (shown.has(one)) at.push([one.id, alone ? { ...cell(0), w: inner } : cell(at.length)]);
    }
    if (busy && at.length === things.length && at.length < cells) next = cell(at.length);
    end = top + rowsOf(Math.max(1, Math.ceil(cells / n)));
  }
  // An empty one keeps the height of a row, as the others beside it.
  if (things.length === 0 && !busy) end = top + LOW;
  return {
    laid: {
      ...{ region, x, y, w, h: end + PAD - y },
      ...{
        lines: head.lines,
        long: head.long,
        list,
        alone,
        more: things.length - at.length,
        open,
        next,
      },
    },
    at,
  };
}

const beside = (a: Box, b: Box) => a.x < b.x + b.w + APART && b.x < a.x + a.w + APART;
const over = (a: Box, b: Box) => beside(a, b) && a.y < b.y + b.h + APART && b.y < a.y + a.h + APART;

/** The highest free place, and the one farthest to the left of those. */
function begin(region: Region, taken: readonly Box[], few: boolean): Box {
  const { things, helpers } = region;
  const small = isList(region) || things.length + helpers.length < 3;
  const xs = new Set([EDGE, ...taken.map((one) => one.x + one.w + APART)]);
  const ys = new Set([EDGE, ...taken.map((one) => one.y + one.h + APART)]);
  let best: Box | undefined;
  // The other width only where that brings it higher by more than a row: else it folds its finds.
  for (const w of small && things.length > 0 ? [SMALL] : small ? [SMALL, LARGE] : [LARGE, SMALL]) {
    const h = wants(region, w, few);
    for (const y of ys) {
      for (const x of xs) {
        const box = { x, y, w, h };
        if (x + w > ACROSS - EDGE || taken.some((one) => over(box, one))) continue;
        const better =
          !best ||
          (w === best.w ? y < best.y || (y === best.y && x < best.x) : y < best.y - TILE.h);
        if (better) best = box;
      }
    }
  }
  return best ?? { x: EDGE, y: Math.max(...ys), w: SMALL, h: wants(region, SMALL, few) };
}

export interface How {
  places?: Places | undefined;
  ranks?: Ranks | undefined;
  /** Those he opened. */
  open?: ReadonlySet<string> | undefined;
  /** How high all of his idea is, while he reads it there. */
  read?: number | undefined;
}

export function layOut(regions: readonly Region[], how: How = {}): Layout {
  const { places: before = {}, ranks = new Map(), open = new Set(), read } = how;
  // What he brought is no question, and takes no room from them.
  const few = regions.filter(({ kind }) => kind !== "yours").length <= FEW;
  const places: Record<string, Box> = {};
  for (const { key } of regions) {
    const known = before[key];
    if (known) places[key] = known;
  }
  for (const region of regions) {
    const own = places[region.key];
    if (!own) continue;
    const grown = { ...own, h: Math.max(own.h, wants(region, own.w, true)) };
    const free = Object.entries(places).every(
      ([key, one]) => key === region.key || !over(grown, one),
    );
    if (free) places[region.key] = grown;
  }
  for (const region of regions) {
    places[region.key] ??= begin(region, Object.values(places), few);
  }
  const at = new Map<string, Box>();
  const down: { was: Box; now: Laid; end: number }[] = [];
  const all = regions
    .map((region) => ({ region, place: places[region.key] as Box }))
    .sort((a, b) => a.place.y - b.place.y || a.place.x - b.place.x);
  for (const { region, place } of all) {
    // What lies under one that he opened goes down with its end, and comes back when he closes it.
    const over = down.filter(({ was }) => beside(was, place) && was.y < place.y);
    const y = Math.max(place.y, ...over.map(({ end }) => end + APART));
    const { laid, at: cards } = fill(
      region,
      { ...place, y },
      ranks,
      open.has(region.key),
      region.kind === "yours" ? read : undefined,
    );
    for (const [id, box] of cards) at.set(id, box);
    down.push({ was: place, now: laid, end: Math.max(y + place.h, y + laid.h) });
  }
  const byKey = new Map(down.map(({ now }) => [now.region.key, now]));
  const laid = regions.flatMap(({ key }) => byKey.get(key) ?? []);
  return { laid, at, places };
}

/** What only he picks out, side by side in one region of its own. */
export function layOutSome(title: string, things: readonly Thing[]): Layout {
  const region: Region = { key: title, title, sign: "heart", kind: "yours", things, helpers: [] };
  const n = Math.min(5, Math.max(2, things.length));
  const w = n * TILE.w + (n - 1) * GAP + 2 * PAD;
  const { laid, at } = fill(region, { x: EDGE, y: EDGE, w, h: 0 }, new Map(), true);
  return { laid: [laid], at: new Map(at), places: {} };
}

/** What `boxes` take together. */
export function around(boxes: readonly Box[]): Box {
  if (boxes.length === 0) return { x: 0, y: 0, w: ACROSS, h: 500 };
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    ...{ x, y },
    w: Math.max(...boxes.map((b) => b.x + b.w)) - x,
    h: Math.max(...boxes.map((b) => b.y + b.h)) - y,
  };
}
