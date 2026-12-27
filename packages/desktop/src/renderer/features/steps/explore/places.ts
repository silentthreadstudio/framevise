/**
 * Where things lie on the table. Each is placed once, in the order it came, by what it was then: the
 * same things give the same places after every start, and one that comes later moves none of them.
 */
import type { RoomHelper } from "@framevise/spec";
import { type Group, groupName, looksOf, type Thing } from "./things.ts";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Label {
  group: Group;
  name: string;
  x: number;
  y: number;
}
export interface Slot extends Box {
  helper: RoomHelper;
  key: string;
}
export interface Line {
  from: string;
  to: string;
  d: string;
  /** It leads to something that is still being made. */
  open: boolean;
}
export interface Layout {
  /** Of each thing, the box of its picture or its card; its words hang under it. */
  at: ReadonlyMap<string, Box>;
  labels: Label[];
  slots: Slot[];
  lines: Line[];
}

/** Where the first thing lies, with the name of its group over it. */
const START = { x: 32, y: 56 };
/** Between two groups: under one the name of the next has its room. */
const APART = { x: 44, y: 60 };
/** What the words under a picture take. */
const WORDS = 44;
/** A card, and between two of them. */
const CARD = { w: 267, h: 150 };
const GAP = 14;
/** As wide as this, two stand beside each other and not three. */
const WIDE = 330;
/** The part of the window that the table is seen in, as wide by as high. */
const SHAPE = 1.5;
/** A group goes on where it is until that makes the whole table this much smaller to look at. */
const STAYS = 1.12;

/** How a group lies: how high its things are, how far apart, and what their words take. */
const LIES: Record<Group, { high: number; gap: number; words: number }> = {
  yours: { high: CARD.h, gap: 14, words: 62 },
  film: { high: CARD.h, gap: 18, words: WORDS },
  song: { high: 58, gap: 8, words: 0 },
  voice: { high: 58, gap: 8, words: 0 },
  fact: { high: CARD.h, gap: 14, words: 0 },
  font: { high: 128, gap: 12, words: 0 },
  inspiration: { high: CARD.h, gap: 18, words: WORDS },
  picture: { high: CARD.h, gap: 18, words: WORDS },
  test: { high: 265, gap: 18, words: WORDS },
};
/** Sounds are a list: the room for three is kept, and after four they go on beside it. */
const LISTED = 4;
const KEPT = 3;
const isList = (group: Group) => group === "song" || group === "voice";

const within = (n: number, low: number, high: number) => Math.min(Math.max(n, low), high);

/** The size it came with. */
function sizeOf({ first }: Pick<Thing, "first">): { w: number; h: number } {
  const { kind, files } = first;
  const { high } = LIES[kind];
  // Its page's own picture may come yet: they are wide.
  if (files === 0 || isList(kind) || kind === "fact" || kind === "font") {
    return { w: CARD.w, h: Math.min(high, CARD.h) };
  }
  const ratio = within(first.w && first.h ? first.w / first.h : 1.2, 0.5, 2.4);
  // A wide test needs no more room than a tall one.
  const h = kind === "test" && ratio > 1.2 ? CARD.h : high;
  return { w: Math.round(within(h * ratio * Math.max(1, Math.min(files, 3)), 120, 430)), h };
}

/** Some of a group, one line under the other. */
interface Block extends Box {
  group: Group;
  /** The line that is being filled: where it is, how high, how many it holds and where it ends. */
  line: { y: number; h: number; n: number; end: number };
}

const over = (a: Box, b: Box) =>
  a.x < b.x + b.w + APART.x &&
  b.x < a.x + a.w + APART.x &&
  a.y < b.y + b.h + APART.y &&
  b.y < a.y + a.h + APART.y;

/**
 * Each group lies as a block, three across, and the blocks beside and under each other so that all
 * of them have the shape of the window. A block grows down; where another one lies there already, or
 * the table would become long and thin, its group goes on in a block of the same name.
 */
class Table {
  readonly labels: Label[];
  private readonly blocks: Block[];
  /** How far it reaches. */
  private size: { w: number; h: number };

  constructor(from?: Table) {
    this.labels = [...(from?.labels ?? [])];
    this.blocks = (from?.blocks ?? []).map((one) => ({ ...one, line: { ...one.line } }));
    this.size = { ...(from?.size ?? { w: 0, h: 0 }) };
  }

  place(group: Group, w: number, h: number): Box {
    const { gap, words } = LIES[group];
    const own = this.blocks.findLast((one) => one.group === group);
    const fresh = this.open(group, w, h);
    if (!own) return this.begin(group, fresh, words);
    const { line } = own;
    const most = isList(group) ? 1 : Math.max(w, line.end - own.x) > 3 * WIDE ? 2 : 3;
    const beside = { x: line.end + GAP, y: line.y, w, h };
    const under = { x: own.x, y: line.y + line.h + words + gap, w, h };
    const ways = [
      {
        box: beside,
        n: line.n + 1,
        fits: line.n < most && h <= line.h && beside.x + w - own.x <= across(w),
      },
      { box: under, n: 1, fits: !isList(group) || (under.y - own.y) / (h + gap) < LISTED },
    ].filter(({ box, fits }) => fits && this.isFree(box, words, own));
    const way = ways.toSorted((a, b) => this.reach(a.box, words) - this.reach(b.box, words))[0];
    if (!way || this.reach(way.box, words) > this.reach(fresh, words) * STAYS) {
      return this.begin(group, fresh, words);
    }
    return this.put(own, way.box, words, way.n);
  }

  /** How small the whole table is seen when it reaches as far as `box` too. */
  private reach({ x, y, w, h }: Box, words: number): number {
    return Math.max(this.size.w / SHAPE, (x + w) / SHAPE, this.size.h, y + h + words);
  }

  private isFree({ x, y, w, h }: Box, words: number, own?: Block): boolean {
    const box = { x, y, w, h: h + words };
    return !this.blocks.some((one) => one !== own && over(box, one));
  }

  /** The free place for a new block that keeps the table's shape best, near its beginning. */
  private open(group: Group, w: number, h: number): Box {
    const kept = this.keeps(group, w, h);
    const xs = [START.x, ...this.blocks.flatMap((b) => [b.x, b.x + b.w + APART.x])];
    const ys = [START.y, ...this.blocks.flatMap((b) => [b.y, b.y + b.h + APART.y])];
    let best: { box: Box; cost: number } | undefined;
    for (const x of new Set(xs)) {
      for (const y of new Set(ys)) {
        if (!this.isFree({ x, y, ...kept }, 0)) continue;
        const cost = this.reach({ x, y, ...kept }, 0) + (x / SHAPE + y) / 50;
        if (!best || cost < best.cost) best = { box: { x, y, w, h }, cost };
      }
    }
    return best?.box ?? { x: START.x, y: this.size.h + APART.y, w, h };
  }

  /** The room a block has from its beginning. */
  private keeps(group: Group, w: number, h: number): { w: number; h: number } {
    const { gap, words } = LIES[group];
    const lines = isList(group) ? KEPT : 1;
    return { w, h: lines * (h + words) + (lines - 1) * gap };
  }

  private begin(group: Group, box: Box, words: number): Box {
    const { x, y, w, h } = box;
    const block: Block = {
      ...{ group, x, y, ...this.keeps(group, w, h) },
      line: { y, h, n: 0, end: x },
    };
    this.blocks.push(block);
    this.labels.push({ group, name: groupName(group), x, y });
    return this.put(block, box, words, 1);
  }

  private put(block: Block, box: Box, words: number, n: number): Box {
    const { x, y, w, h } = box;
    block.line = { y, h: n === 1 ? h : block.line.h, n, end: x + w };
    block.w = Math.max(block.w, x + w - block.x);
    block.h = Math.max(block.h, y + h + words - block.y);
    this.size = { w: Math.max(this.size.w, x + w), h: Math.max(this.size.h, y + h + words) };
    return box;
  }
}

/** How wide a line of things as wide as `w` may be. */
const across = (w: number) => (w > WIDE ? 2 * 430 + GAP : 3 * WIDE + 2 * GAP);

/** The things, and beside them those that somebody is at work on now. */
export function layOut(things: readonly Thing[], helpers: readonly RoomHelper[]): Layout {
  const table = new Table();
  const at = new Map<string, Box>();
  for (const thing of things) {
    const { w, h } = sizeOf(thing);
    at.set(thing.id, table.place(thing.first.kind, w, h));
  }
  // Placed on a copy: what somebody works on takes no place from what is really there.
  const next = new Table(table);
  const slots = helpers.map((helper): Slot => {
    const group = helper.brings ?? "inspiration";
    const { high } = LIES[group];
    const w = group === "test" ? 212 : CARD.w;
    return { helper, key: `${helper.agent} ${helper.since}`, ...next.place(group, w, high) };
  });
  const there = new Map(things.filter(({ gone }) => !gone).map((thing) => [thing.id, thing]));
  const lines: Line[] = [];
  const join = (from: string | undefined, to: string, box: Box | undefined, open: boolean) => {
    const start = from !== to && from && there.has(from) ? at.get(from) : undefined;
    if (!from || !start || !box) return;
    const named = next.labels.some(({ y }) => y === box.y);
    lines.push({ from, to, open, d: lineOf(start, box, named ? 40 : 12) });
  };
  for (const { id, from } of there.values()) join(from, id, at.get(id), false);
  for (const slot of slots) join(slot.helper.from, slot.key, slot, true);
  return { at, labels: next.labels, slots, lines };
}

/** What only he picks out, side by side; the table itself stays as it is. */
export function layOutSome(things: readonly Thing[]): Layout {
  const at = new Map<string, Box>();
  const [wide, gap] = [1180, 28];
  let [x, y, high] = [START.x, START.y, 0];
  for (const thing of things) {
    const own = sizeOf(thing);
    // Larger than on the table, where there is something to look at.
    const by = looksOf(thing).length > 0 ? 250 / own.h : 1;
    const [w, h] = [Math.round(own.w * by), Math.round(own.h * by)];
    if (x > START.x && x + w > START.x + wide) {
      x = START.x;
      y += high + WORDS + gap;
      high = 0;
    }
    at.set(thing.id, { x, y, w, h });
    x += w + gap;
    high = Math.max(high, h);
  }
  const ids = new Set(things.map(({ id }) => id));
  const lines = things.flatMap(({ id, from }): Line[] => {
    const [start, end] = [from && ids.has(from) ? at.get(from) : undefined, at.get(id)];
    return start && end && from ? [{ from, to: id, open: false, d: lineOf(start, end, 14) }] : [];
  });
  return { at, labels: [], slots: [], lines };
}

/**
 * The line that grows from `from` into the left side of `to`. It runs between the rows, `over` the one
 * it goes to, and never over words.
 */
function lineOf(from: Box, to: Box, over: number): string {
  const r = 10;
  const sx = from.x + from.w - 14;
  const sy = from.y + from.h;
  const gx = to.x - 7;
  const ey = to.y + Math.min(40, to.h / 2);
  const under = to.y > sy;
  // Up and round, where both lie in one row.
  const by = under ? to.y - over : sy + WORDS + 4;
  const left = gx < sx ? -1 : 1;
  const down = under ? 1 : -1;
  if (under && Math.abs(gx - sx) < 2 * r) {
    return `M${sx} ${sy}V${ey - r}Q${sx} ${ey} ${to.x} ${ey}`;
  }
  return [
    `M${sx} ${sy}V${by - r}Q${sx} ${by} ${sx + left * r} ${by}`,
    `H${gx - left * r}Q${gx} ${by} ${gx} ${by + down * r}`,
    `V${ey - down * 7}Q${gx} ${ey} ${to.x} ${ey}`,
  ].join("");
}

/** What `boxes` take together, with the words under them. */
export function around(boxes: readonly Box[]): Box {
  if (boxes.length === 0) return { x: 0, y: 0, w: 800, h: 500 };
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y)) - 34;
  return {
    ...{ x, y },
    w: Math.max(...boxes.map((b) => b.x + b.w)) - x,
    h: Math.max(...boxes.map((b) => b.y + b.h + WORDS)) - y,
  };
}
