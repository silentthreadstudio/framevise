/** What can be held against each other, worked out without a screen: versions, and two rounds. */
import type { Idea, RoomFilmResponse, RoomPair, RoomPlace, StepId } from "@framevise/spec";

/** A version with its number, which it keeps for good in its place. */
export interface Numbered {
  number: number;
  idea: Idea;
}

export const keyOf = ({ step, answer, from, to }: RoomPlace) =>
  [step, answer ?? "", from ?? "", to ?? ""].join(" ");

/** The places of a step, or of one answer of it, that versions were made for. */
export const placesOn = (
  detail: Pick<RoomFilmResponse, "places">,
  step: StepId,
  answer?: string | undefined,
): RoomPlace[] =>
  (detail.places ?? []).filter(
    (one) => one.step === step && (one.answer === undefined || one.answer === answer),
  );

/**
 * The versions of a place as they came, two or three with one answer: so many are looked at beside
 * each other. The numbers go through all of them.
 */
export function setsOf(place: RoomPlace, talk: RoomFilmResponse["talk"]): Numbered[][] {
  const from = new Map(
    (talk ?? []).flatMap((one) =>
      one.what === "answer"
        ? (one.answer.ideas ?? []).map((idea) => [idea.id, one.answer.id] as const)
        : [],
    ),
  );
  const sets = new Map<string, Numbered[]>();
  place.versions.forEach((idea, i) => {
    const key = from.get(idea.id) ?? "";
    sets.set(key, [...(sets.get(key) ?? []), { number: i + 1, idea }]);
  });
  return [...sets.values()].flatMap((set) =>
    Array.from({ length: Math.ceil(set.length / 3) }, (_, i) => set.slice(i * 3, i * 3 + 3)),
  );
}

/** A place on a single second is there a little before and after it. */
const NEAR = 1;

/** The place that a second of the film is in; the shortest where they lie on each other. */
export function placeAt(places: readonly RoomPlace[], second: number): RoomPlace | undefined {
  const long = ({ from = 0, to = Number.POSITIVE_INFINITY }: RoomPlace) => to - from;
  return places
    .filter((one) => {
      if (one.from === undefined || one.to === undefined) return true;
      const wide = one.to - one.from > 0 ? 0 : NEAR;
      return second >= one.from - wide - 1e-3 && second < one.to + wide - 1e-3;
    })
    .sort((a, b) => long(a) - long(b))[0];
}

/** He says "from 1": the words keep their number and say which one that is, for who reads them. */
export function withNames(text: string, all: readonly Idea[], own: string | undefined): string {
  const found = new Map<number, string>();
  const said =
    /\b(?:versions?|number|from|of|like|in|as|with|and|than|take|use|mix)\s+#?([1-9])\b(?!\s*(?:s|sec|seconds?|frames?|times?|px|%|x)\b|[.,:]\d)/gi;
  for (const [, digit] of text.matchAll(said)) {
    const idea = all[Number(digit) - 1];
    if (idea && idea.id !== own) found.set(Number(digit), idea.title);
  }
  if (found.size === 0) return text;
  const names = [...found].map(([number, title]) => `${number} is “${title}”`);
  return `${text.trim()} (${names.join(", ")})`;
}

/** How several pictures of one shape are laid out so that each is as large as it can be. */
export function fit(of: {
  n: number;
  ratio: number;
  w: number;
  h: number;
  gap: number;
  /** What stands under each picture. */
  foot: number;
}): { columns: number; w: number } {
  const { n, ratio, w, h, gap, foot } = of;
  let best = { columns: n, w: 0 };
  // One row is calmer to compare: more rows have to be worth it.
  for (let columns = n; columns >= 1; columns--) {
    const rows = Math.ceil(n / columns);
    const wide = (w - gap * (columns - 1)) / columns;
    const high = ((h - gap * (rows - 1)) / rows - foot) * ratio;
    const own = Math.max(0, Math.min(wide, high));
    if (own > best.w * 1.12) best = { columns, w: own };
  }
  return { ...best, w: Math.floor(best.w) };
}

/** What of a round before and of the one after is held against each other. */
export interface Window {
  /** Where each begins, in seconds of its own film, and how long both are. */
  before: number;
  after: number;
  lasts: number;
}

const AROUND = 2;

/** Two seconds on both sides of what he wrote on, the same in both. */
export function windowOf(pair: RoomPair): Window | undefined {
  const after = pair.after.time ?? pair.before.time;
  if (after === undefined) return undefined;
  const before = pair.before.time ?? after;
  const lead = Math.min(AROUND, before, after);
  return { before: before - lead, after: after - lead, lasts: lead + AROUND };
}
