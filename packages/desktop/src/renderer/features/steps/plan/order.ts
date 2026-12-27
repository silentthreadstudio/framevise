/** The user's own order of the film plan: what he changed, one thing at a time, and each taken back. */
import {
  asPlanned,
  inSeconds,
  type MomentChange,
  type MomentNow,
  type MomentPut,
  momentChanges,
  momentsNow,
  putMoment,
  type SheetMoment,
  stamp,
} from "@framevise/spec";
import type { Draft, Mark } from "../../../shared/review/draft.ts";

export const orderOf = ({ order }: Draft, moments: readonly SheetMoment[]): MomentPut[] =>
  order?.put ?? asPlanned(moments);

/** `draft` with the moments in another order; as they were planned, nothing of it is kept. */
export function reorder(
  { order, writing, ...draft }: Draft,
  moments: readonly SheetMoment[],
  put: MomentPut[],
): Draft {
  const added = (all: readonly MomentPut[] = []) => all.filter((one) => !("of" in one));
  const [was, now] = [added(order?.put), added(put)];
  // Words he began for one that he added stay with it, and are no longer its own once it is gone.
  const own = was[(writing?.fresh ?? 0) - 1];
  const at = own && (now.includes(own) ? now.indexOf(own) + 1 : now.length === was.length);
  const fresh = at === true ? writing?.fresh : at || undefined;
  const { fresh: _, on: __, ...bare } = writing ?? {};
  const kept = writing?.fresh === undefined ? writing : fresh ? { ...writing, fresh } : bare;
  return {
    ...draft,
    ...(kept ? { writing: kept as Mark } : {}),
    ...(momentChanges(moments, put).length > 0 ? { order: { put, of: moments } } : {}),
  };
}

/** One change in few words: what it is about, what it was, and what it is now. */
export function brief({ what, name, from, to }: MomentChange): {
  on: string;
  was?: string;
  now: string;
} {
  const at = (text: string) => /\d+:\d\d/.exec(text)?.[0] ?? text;
  if (what === "moved") return { on: name, was: at(from), now: at(to) };
  if (what === "removed") return { on: name, now: "Taken out" };
  return what === "added"
    ? { on: name, now: `New, at ${at(to)}` }
    : { on: name, was: from, now: to };
}

/** `order` without that one change. */
export function undo(
  order: readonly MomentPut[],
  { what, of }: Pick<MomentChange, "what" | "of">,
): MomentPut[] {
  if (what === "added") return order.filter((_, i) => i !== of - 1);
  if (what === "seconds") {
    return order.map((put) => ("of" in put && put.of === of ? without(put, "seconds") : put));
  }
  if (what === "removed") {
    const next = [...order];
    next.splice(ownPlace(order, of), 0, { of });
    return next;
  }
  const from = order.findIndex((put) => "of" in put && put.of === of);
  const rest = order.filter((_, i) => i !== from);
  return putMoment(order, from, ownPlace(rest, of));
}

const without = <T extends object, K extends keyof T>(from: T, key: K): Omit<T, K> => {
  const { [key]: _, ...rest } = from;
  return rest;
};

/** Where moment `of` goes among those that stand in the plan's own order. */
function ownPlace(order: readonly MomentPut[], of: number): number {
  const before = order.findLastIndex((put) => "of" in put && !put.moved && put.of < of);
  return before + 1;
}

/** One place on the board: a moment, or where one was that he took out. */
export interface Tile {
  /** Stays the same while it moves. */
  key: string;
  /** Its place in the order; none of one that he took out. */
  at?: number;
  /** Its number in the plan; none of one that he added. */
  of?: number;
  now: MomentNow;
}

export function tilesOf(moments: readonly SheetMoment[], order: readonly MomentPut[]): Tile[] {
  let added = 0;
  const tiles = momentsNow(moments, order).map(
    (now, at): Tile =>
      now.of === undefined
        ? { key: `new-${++added}`, at, now }
        : { key: `m-${now.of}`, at, of: now.of, now },
  );
  const planned = momentsNow(moments, asPlanned(moments));
  for (const now of planned) {
    const { of = 0 } = now;
    if (tiles.some((tile) => tile.of === of)) continue;
    const before = tiles.findLastIndex((t) => t.of !== undefined && !t.now.moved && t.of < of);
    tiles.splice(before + 1, 0, { key: `m-${of}`, of, now });
  }
  return tiles;
}

/** What a length may be instead with a press: a little shorter, a little longer. */
export function lengthsNear(seconds: number): string[] {
  const by = seconds <= 3 ? 0.5 : 1;
  return [-2, -1, 1, 2].map((n) => seconds + n * by).flatMap((n) => (n > 0 ? [inSeconds(n)] : []));
}

/** The moment that plays at `time`, and how far into it that is. */
export function momentAt(now: readonly MomentNow[], time: number): number {
  const found = now.findLastIndex(({ at }) => at <= time + 0.001);
  return Math.max(0, found);
}

/** The second he stands on, as it was in the plan: what he writes there is about that one. */
export const inPlan = ({ was, at }: MomentNow, time: number): number =>
  Math.round(
    ((was?.at ?? at) + Math.min(time - at, was?.seconds ?? Number.POSITIVE_INFINITY)) * 100,
  ) / 100;

/** Where a moment of the plan, or a second of it, is on the film's time now. */
export function onNow(
  moments: readonly SheetMoment[],
  order: readonly MomentPut[],
  { of, time }: { of: number; time?: number | undefined },
): string {
  const now = momentsNow(moments, order).find((one) => one.of === of);
  const was = momentsNow(moments, asPlanned(moments))[of - 1];
  const one = now ?? was;
  if (!one) return `moment ${of}`;
  return stamp(one.at + (time === undefined ? 0 : Math.max(0, time - (was?.at ?? 0))));
}
