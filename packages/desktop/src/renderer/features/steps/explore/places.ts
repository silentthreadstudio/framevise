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

/** The two columns: what is read and heard at the left, what is watched beside it. */
const LEFT = { x: 32, w: 352 };
const RIGHT = { x: 424, w: 1340 };
const TOP = 56;
/** Between two groups: the room for the name of the lower one is in it. */
const APART = 64;
/** What the words under a picture take. */
const WORDS = 44;

/** How a group lies: how high its things are, how far apart, and what their words take. */
const LIES: Record<Group, { high: number; gap: number; words: number }> = {
  yours: { high: 150, gap: 14, words: 62 },
  film: { high: 150, gap: 14, words: WORDS },
  song: { high: 58, gap: 8, words: 0 },
  voice: { high: 58, gap: 8, words: 0 },
  fact: { high: 66, gap: 14, words: 0 },
  font: { high: 128, gap: 12, words: 0 },
  inspiration: { high: 150, gap: 24, words: WORDS },
  picture: { high: 150, gap: 24, words: WORDS },
  test: { high: 265, gap: 24, words: WORDS },
};
/** Under one another in the left column, before the next ones stand beside them. */
const KEEPS: Partial<Record<Group, number>> = { song: 3, voice: 3, fact: 3, font: 3 };
const isRight = (group: Group) =>
  group === "inspiration" || group === "test" || group === "picture";

const within = (n: number, low: number, high: number) => Math.min(Math.max(n, low), high);

/** The size it came with. */
function sizeOf({ first }: Pick<Thing, "first">): { w: number; h: number } {
  const { kind, files } = first;
  const { high } = LIES[kind];
  // Its page's own picture may come yet: they are wide.
  if (files === 0 && (isRight(kind) || kind === "film")) return { w: 267, h: 150 };
  if (!isRight(kind) && kind !== "yours" && kind !== "film") return { w: LEFT.w, h: high };
  const ratio = within(first.w && first.h ? first.w / first.h : 1.2, 0.5, 2.4);
  if (kind === "film" && files > 3) return { w: LEFT.w, h: high };
  // A wide test needs no more room than a tall one.
  const h = kind === "test" && ratio > 1.2 ? 190 : high;
  const most = isRight(kind) ? 430 : LEFT.w;
  return { w: Math.round(within(h * ratio * Math.max(1, Math.min(files, 3)), 120, most)), h };
}

/** One group: where its next thing goes. */
interface Own {
  y: number;
  /** How many it holds, and where the last one in a row ends. */
  n: number;
  next: number;
}

/**
 * Each group has one place, and grows to where nothing else ever comes: at the left out to the left, a
 * row at the right on to the right, and our own tests, which are many, down.
 */
class Table {
  readonly labels: Label[];
  private readonly groups: Map<Group, Own>;
  private readonly edge: { left: number; above: number; below: number };

  constructor(from?: Table) {
    this.labels = [...(from?.labels ?? [])];
    this.groups = new Map([...(from?.groups ?? [])].map(([id, own]) => [id, { ...own }]));
    this.edge = { ...(from?.edge ?? { left: 0, above: 0, below: 0 }) };
  }

  place(group: Group, w: number, h: number): Box {
    const own = this.groups.get(group) ?? this.open(group);
    const { high, gap, words } = LIES[group];
    const n = own.n++;
    if (!isRight(group)) {
      if (group === "film") {
        // One beside the other, each as wide as it is.
        const x = n === 0 ? LEFT.x : own.next - 28 - w;
        own.next = x;
        return { x, y: own.y, w, h };
      }
      const keeps = KEEPS[group] ?? 1;
      const x = LEFT.x - Math.floor(n / keeps) * (LEFT.w + 2 * 14);
      return { x, y: own.y + (n % keeps) * (high + words + gap), w, h };
    }
    if (group === "test" && own.next > RIGHT.x && own.next + w > RIGHT.x + RIGHT.w) {
      own.next = RIGHT.x;
      own.y += high + words + gap;
    }
    const x = own.next;
    own.next += w + 14;
    return { x, y: own.y, w, h };
  }

  private open(group: Group): Own {
    const { high, gap, words } = LIES[group];
    const { edge } = this;
    let y: number;
    if (!isRight(group)) {
      const keeps = KEEPS[group] ?? 1;
      y = edge.left === 0 ? TOP : edge.left + APART;
      edge.left = y + keeps * (high + words) + (keeps - 1) * gap;
    } else if (edge.below === 0) {
      y = TOP;
      edge.above = y;
      // Nothing is ever put under the tests.
      edge.below = group === "test" ? Number.POSITIVE_INFINITY : y + high + words;
    } else if (group === "test") {
      y = edge.below + APART;
      edge.below = Number.POSITIVE_INFINITY;
    } else if (edge.below < Number.POSITIVE_INFINITY) {
      y = edge.below + APART;
      edge.below = y + high + words;
    } else {
      y = edge.above - APART - high - words;
      edge.above = y;
    }
    const { x } = isRight(group) ? RIGHT : LEFT;
    const own = { y, n: 0, next: x };
    this.groups.set(group, own);
    this.labels.push({ group, name: groupName(group), x, y });
    return own;
  }
}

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
    const size = isRight(group)
      ? { w: group === "test" ? 212 : 220, h: high }
      : { w: LEFT.w, h: high };
    return { helper, key: `${helper.agent} ${helper.since}`, ...next.place(group, size.w, size.h) };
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
  let [x, y, high] = [LEFT.x, TOP, 0];
  for (const thing of things) {
    const own = sizeOf(thing);
    // Larger than on the table, where there is something to look at.
    const by = looksOf(thing).length > 0 ? 250 / own.h : 1;
    const [w, h] = [Math.round(own.w * by), Math.round(own.h * by)];
    if (x > LEFT.x && x + w > LEFT.x + wide) {
      x = LEFT.x;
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
