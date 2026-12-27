/**
 * The film plan as moments: how the user puts them in another order, and what of it is another than
 * the plan he saw, for the app that shows it and the engine that writes it down.
 */
import { z } from "zod";
import { TextLine } from "../film/common.ts";
import { MOMENTS_MAX, MomentSeconds, type SheetMoment } from "./sheet.ts";

/** One moment as he wants it: one of the plan's, by its number from 1, or one that he added. */
export const MomentPut = z.union([
  z.strictObject({
    of: z.int().positive(),
    /** He put it here himself; the others only made room. */
    moved: z.literal(true).optional(),
    seconds: MomentSeconds.optional(),
  }),
  z.strictObject({
    /** His own words of what happens in it; none yet. */
    see: TextLine.max(300).optional(),
    seconds: MomentSeconds,
  }),
]);
export type MomentPut = z.infer<typeof MomentPut>;

/** All moments in his order. One of the plan's that is not among them was taken out. */
export const MomentOrder = z.array(MomentPut).min(1).max(MOMENTS_MAX);
export type MomentOrder = z.infer<typeof MomentOrder>;

/** The plan as it is, and as nobody changed it. */
export const asPlanned = (moments: readonly SheetMoment[]): MomentPut[] =>
  moments.map((_, i) => ({ of: i + 1 }));

/** A moment on the film's own time. */
export interface MomentNow {
  /** Its number in the plan; none of one he added. */
  of?: number;
  moment: SheetMoment | undefined;
  title: string;
  see: string | undefined;
  seconds: number;
  /** The second it begins at. */
  at: number;
  /** Where it was, when it is one of the plan's. */
  was?: { at: number; seconds: number };
  moved: boolean;
}

/** What he called one that he added: the first words of what happens in it. */
export function addedTitle(see: string | undefined): string {
  if (!see) return "New moment";
  if (see.length <= 40) return see;
  return `${see
    .slice(0, 39)
    .replace(/\s+\S*$/, "")
    .replace(/[\s,;:.–—-]+$/, "")}…`;
}

/** `order` on the film's time. */
export function momentsNow(
  moments: readonly SheetMoment[],
  order: readonly MomentPut[],
): MomentNow[] {
  const starts: number[] = [];
  let end = 0;
  for (const { seconds } of moments) {
    starts.push(end);
    end += seconds;
  }
  let at = 0;
  return order.map((put) => {
    const own = "of" in put ? moments[put.of - 1] : undefined;
    const seconds = put.seconds ?? own?.seconds ?? 0;
    const see = "of" in put ? own?.see : put.see;
    const now: MomentNow = {
      ...("of" in put ? { of: put.of } : {}),
      moment: own,
      title: own?.title ?? addedTitle(see),
      ...{ see, seconds, at },
      ...("of" in put && own ? { was: { at: starts[put.of - 1] ?? 0, seconds: own.seconds } } : {}),
      moved: "of" in put && put.moved === true,
    };
    at += seconds;
    return now;
  });
}

export const lengthOf = (moments: readonly { seconds: number }[]): number =>
  Math.round(moments.reduce((sum, { seconds }) => sum + seconds, 0) * 100) / 100;

/** `0:07`, as a person reads a film's time. */
export const stamp = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** `value` with the film's new length in place of the old number, as it is written. */
export const withLength = (value: string, seconds: number): string =>
  value.replace(/\d+(?:[.,]\d+)?/, String(seconds));

export const inSeconds = (seconds: number): string =>
  `${Math.round(seconds * 100) / 100} ${seconds === 1 ? "second" : "seconds"}`;

/** Whether the plan's moments follow each other as before, those he moved himself left out. */
export const holdsOrder = (order: readonly MomentPut[]): boolean => {
  const kept = order.flatMap((put) => ("of" in put && !put.moved ? [put.of] : []));
  return kept.every((of, i) => i === 0 || of > (kept[i - 1] ?? 0));
};

export interface MomentChange {
  what: "moved" | "seconds" | "added" | "removed";
  /** Its number in the plan; of one he added its place in the order, from 1. */
  of: number;
  name: string;
  /** What it was; empty of one that he added. */
  from: string;
  to: string;
}

/** What he changed, each thing once, in the film's order; those he took out come last. */
export function momentChanges(
  moments: readonly SheetMoment[],
  order: readonly MomentPut[],
): MomentChange[] {
  const now = momentsNow(moments, order);
  const place = (n: number, at: number) => `moment ${n}, at ${stamp(at)}`;
  const changes = now.flatMap((one, i): MomentChange[] => {
    const { of, title: name, seconds, at, was, moved, see } = one;
    if (of === undefined || !was) {
      const to = `${place(i + 1, at)}, ${inSeconds(seconds)}${see ? `: ${see}` : ""}`;
      return [{ what: "added", of: i + 1, name, from: "", to }];
    }
    return [
      ...(moved
        ? [{ what: "moved" as const, of, name, from: place(of, was.at), to: place(i + 1, at) }]
        : []),
      ...(seconds === was.seconds
        ? []
        : [
            {
              ...{ what: "seconds" as const, of, name },
              ...{ from: inSeconds(was.seconds), to: inSeconds(seconds) },
            },
          ]),
    ];
  });
  const planned = momentsNow(moments, asPlanned(moments));
  const left = new Set(now.flatMap(({ of }) => of ?? []));
  return [
    ...changes,
    ...planned.flatMap(({ of = 0, title, at, seconds }): MomentChange[] =>
      left.has(of)
        ? []
        : [
            {
              ...{ what: "removed", of, name: title, to: "taken out" },
              from: `${place(of, at)}, ${inSeconds(seconds)}`,
            },
          ],
    ),
  ];
}

/** Puts the thing at `from` in the order at `to`, and says of each whether he moved it. */
export function putMoment(order: readonly MomentPut[], from: number, to: number): MomentPut[] {
  const next = [...order];
  const [put] = next.splice(from, 1);
  if (!put) return next;
  next.splice(
    Math.max(0, Math.min(to, next.length)),
    0,
    "of" in put ? { ...put, moved: true } : put,
  );
  // One that lies between its neighbours again was not moved at all.
  return next.map((one, i) => {
    if (!("of" in one) || !one.moved) return one;
    const { moved: _, ...still } = one;
    return holdsOrder(next.map((other, n) => (n === i ? still : other))) ? still : one;
  });
}
