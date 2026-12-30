import { expect, test } from "bun:test";
import type { Idea, RoomFilmResponse, RoomPlace } from "@framevise/spec";
import {
  fit,
  placeAt,
  placesOn,
  setsOf,
  windowOf,
  withNames,
} from "../../../src/renderer/features/steps/compare/sets.ts";

const idea = (id: string, title = id): Idea => ({ id, title, file: `${id}.mp4`, seconds: 2 });
const place = (part: Partial<RoomPlace> = {}): RoomPlace => ({
  step: "cut",
  from: 2,
  to: 4,
  versions: ["a", "b", "c", "d", "e"].map((id) => idea(id)),
  ...part,
});

test("versions stand beside each other as they were sent, and keep their numbers", () => {
  const answer = (id: string, ideas: string[]) => ({
    what: "answer" as const,
    answer: { id, step: "cut" as const, words: "", at: "", ideas: ideas.map((one) => idea(one)) },
  });
  const talk = [answer("one", ["a", "b"]), answer("two", ["c", "d", "e"])];
  const sets = setsOf(place(), talk as unknown as RoomFilmResponse["talk"]);
  expect(sets.map((set) => set.map(({ number }) => number))).toEqual([
    [1, 2],
    [3, 4, 5],
  ]);
  // Without the talk no more than three share the stage.
  expect(setsOf(place(), undefined).map((set) => set.length)).toEqual([3, 2]);
});

test("a second finds its place, the shortest first, and a single second is near enough", () => {
  const [long, short, one] = [
    place({ from: 0, to: 10 }),
    place(),
    place({ from: 12, to: 12 }),
  ] as const;
  const all = [long, short, one];
  expect(placeAt(all, 3)).toBe(short);
  expect(placeAt(all, 4)).toBe(long);
  expect(placeAt(all, 11.2)).toBe(one);
  expect(placeAt(all, 14)).toBeUndefined();
  const detail = { places: [place({ step: "moment", answer: "x" }), short] };
  expect(placesOn(detail, "moment", "y")).toEqual([]);
  expect(placesOn(detail, "moment", "x")).toHaveLength(1);
});

test("a number among his words says which version it is, a length stays a length", () => {
  const all = [idea("a", "Thin bones"), idea("b", "Dotted"), idea("c", "Whole")];
  expect(withNames("Use 3, but keep the coat from 1", all, "c")).toBe(
    "Use 3, but keep the coat from 1 (1 is “Thin bones”)",
  );
  for (const plain of ["Start from 2 seconds", "Wait 1 more", "from 1.5 on", "from 7"]) {
    expect(withNames(plain, all, "c")).toBe(plain);
  }
});

test("pictures are laid out as large as they can be", () => {
  const room = { w: 950, h: 420, gap: 24, foot: 58 };
  expect(fit({ ...room, n: 3, ratio: 9 / 16 }).columns).toBe(3);
  // Two rows of wide ones only where they win enough.
  expect(fit({ ...room, n: 3, ratio: 16 / 9 }).columns).toBe(3);
  expect(fit({ ...room, h: 700, n: 3, ratio: 16 / 9 }).columns).toBe(2);
  expect(fit({ ...room, n: 1, ratio: 1 })).toEqual({ columns: 1, w: 362 });
});

test("before and after are the same seconds around what he wrote on", () => {
  const spot = (time?: number) => ({
    ...{ step: "cut" as const, round: 1, path: "a.mp4" },
    ...(time === undefined ? {} : { time }),
  });
  expect(windowOf({ note: "n", before: spot(5), after: spot(6) })).toEqual({
    ...{ before: 3, after: 4, lasts: 4 },
  });
  // Near the start both begin the same time before it.
  expect(windowOf({ note: "n", before: spot(1), after: spot(6) })).toEqual({
    ...{ before: 0, after: 5, lasts: 3 },
  });
  expect(windowOf({ note: "n", before: spot(), after: spot(8) })).toMatchObject({ before: 6 });
  expect(windowOf({ note: "n", before: spot(), after: spot() })).toBeUndefined();
});
