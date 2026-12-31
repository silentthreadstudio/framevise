import { describe, expect, test } from "bun:test";
import {
  around,
  type Box,
  type Layout,
  layOut,
  type Places,
} from "../../../src/renderer/features/steps/explore/places.ts";
import {
  ALL,
  comesTo,
  placeFor,
  placesOf,
  waits,
} from "../../../src/renderer/features/steps/explore/questions.ts";
import { ranksOf, regionsOf } from "../../../src/renderer/features/steps/explore/regions.ts";
import {
  countOf,
  type Thing,
  thingsOf,
} from "../../../src/renderer/features/steps/explore/things.ts";
import {
  edgeOf,
  fit,
  mostBeyond,
  opening,
  zoomed,
} from "../../../src/renderer/features/steps/explore/view.ts";
import { markRequest } from "../../../src/renderer/shared/review/draft.ts";
import { films } from "./app/film.ts";

const KINDS = ["song", "inspiration", "test", "film", "fact", "picture", "font", "voice"] as const;
const detail = films().find(({ slug }) => slug === "looking")?.answer;
if (!detail) throw new Error("no table");
const own = thingsOf(detail);
const [, sample] = own;
if (!sample) throw new Error("nothing on it");
/** Forty things of every kind, in the order they might come. */
const many = Array.from({ length: 40 }, (_, i) => {
  const kind = KINDS[(i * 5 + (i >> 2)) % KINDS.length] ?? "test";
  const first = { kind, files: i % 4, w: i % 3 ? 1920 : 1080, h: i % 3 ? 1080 : 1350 };
  return { ...sample, id: `t-${i}`, kind, first };
});
const hits = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const QUESTIONS = ["Which name?", "How does it move?", "What do others do?"];
/** Every fourth find answers no question. */
const asked = (some: readonly Thing[]) =>
  QUESTIONS.map((question, q) => ({
    question,
    finds: some.filter((_, i) => i % 4 === q).map(({ id }) => id),
  }));
const boxesOf = ({ laid }: Layout): Box[] => laid.map(({ x, y, w, h }) => ({ x, y, w, h }));
const overlaps = (boxes: readonly Box[]) =>
  boxes.filter((a, i) => boxes.some((b, j) => i < j && hits(a, b)));

describe("the table of Explore", () => {
  test("a region keeps its place while finds arrive, and lies on no other", () => {
    let places: Places = {};
    const corner = new Map<string, string>();
    for (let n = 1; n <= many.length; n++) {
      const some = many.slice(0, n);
      const layout = layOut(regionsOf(some, asked(some)), { places });
      places = layout.places;
      for (const { region, x, y, w } of layout.laid) {
        const at = `${x} ${y} ${w}`;
        expect(corner.get(region.key) ?? at).toBe(at);
        corner.set(region.key, at);
      }
      expect(overlaps(boxesOf(layout))).toEqual([]);
      expect(overlaps([...layout.at.values()])).toEqual([]);
    }
  });

  test("forty finds: each region shows its strongest, and opening one shows all and moves none", () => {
    const liked = many.map((one): Thing => (one.id === "t-36" ? { ...one, mark: "like" } : one));
    const regions = regionsOf(liked, asked(liked));
    const ranks = ranksOf(liked, new Set());
    const shut = layOut(regions, { ranks });
    const [first] = shut.laid;
    expect(first?.more).toBeGreaterThan(0);
    expect(shut.at.has("t-36")).toBe(true);
    const key = first?.region.key ?? "";
    const open = layOut(regions, { places: shut.places, ranks, open: new Set([key]) });
    expect(open.laid[0]?.more).toBe(0);
    expect(open.places).toEqual(shut.places);
    expect(overlaps(boxesOf(open))).toEqual([]);
  });

  test("a song in a list is as high as its two lines and its two lines, with air to the next", () => {
    const file = { path: "a.mp3", kind: "audio", bytes: 1 } as const;
    const song = (id: string, title: string, line: string): Thing => ({
      ...{ id, title, line, kind: "song", files: [file], first: { kind: "song", files: 1 } },
      ...{ version: "1", mark: undefined, found: true, failed: undefined },
    });
    const songs = [
      song("s-1", "1. A river that forgets", "No beat, half a second of near silence, then all."),
      song("s-2", "2. Dust", "No beat."),
    ];
    const { at } = layOut(regionsOf(songs));
    const [long, short] = [at.get("s-1") as Box, at.get("s-2") as Box];
    // Two lines of 20 and two of 20, and what is between and around them.
    expect(long.h).toBeGreaterThanOrEqual(2 * 20 + 2 + 2 * 20 + 16);
    expect(short.h).toBeLessThan(long.h);
    expect(short.y - long.y - long.h).toBeGreaterThanOrEqual(12);
  });

  test("a refused find keeps its card, and one that is left has none", () => {
    const [, second, third] = own;
    const marked = own.map((one): Thing => {
      if (one.id === second?.id) return { ...one, mark: "no" };
      return one.id === third?.id ? { ...one, mark: "leave" } : one;
    });
    const { at } = layOut(regionsOf(marked));
    expect([at.has(second?.id ?? ""), at.has(third?.id ?? "")]).toEqual([true, false]);
  });

  test("the question somebody works on has a place for the next find, clear of the others", () => {
    const helpers = detail.work?.helpers ?? [];
    const questions = [{ question: "What says somebody waits?", finds: ["window"] }];
    const { laid, at } = layOut(regionsOf(own, questions, helpers));
    const busy = laid.filter(({ next }) => next);
    expect(busy.map(({ region }) => region.key)).toEqual(["What says somebody waits?"]);
    expect([...at.values()].some((box) => hits(box, busy[0]?.next as Box))).toBe(false);
  });

  test("his idea and the sketch he chose lie there first", () => {
    expect(own[0]).toMatchObject({ id: "yours", title: "The dough" });
    expect(own[0]?.files).toHaveLength(1);
    expect(countOf(own.filter(({ kind }) => kind !== "yours"))).toBe(6);
  });

  test("every picture he approved in Intent stands under Yours", () => {
    const clear = films().find(({ slug }) => slug === "clear")?.answer;
    const mine = clear ? thingsOf(clear).filter(({ kind }) => kind === "yours") : [];
    expect(mine.length).toBeGreaterThan(1);
    expect(new Set(mine.map(({ files }) => files[0]?.path)).size).toBe(mine.length);
    expect(mine.map(({ id }) => id).slice(0, 2)).toEqual(["yours", "yours-2"]);
  });

  test("his idea takes two lines at the most, and all of it moves what is under it", () => {
    const told = (line: string) =>
      many.slice(0, 9).map((one, i) => ({
        ...one,
        ...(i < 3 ? { id: `yours-${i}`, kind: "yours" as const } : {}),
        ...(i === 0 ? { line } : {}),
      }));
    const top = ({ laid, at }: Layout) => {
      const own = laid.find(({ region }) => region.kind === "yours");
      if (!own) throw new Error("nothing of his");
      const cards = [...at].flatMap(([id, box]) => (id.startsWith("yours") ? [box.y] : []));
      return { own, head: Math.min(...cards) - own.y };
    };
    const short = top(layOut(regionsOf(told("A snail in the rain."))));
    expect(short.own.long).toBe(false);
    const regions = regionsOf(told("A snail waits. ".repeat(300)));
    const shut = layOut(regions);
    expect(top(shut).own).toMatchObject({ long: true, lines: { said: 2 } });
    const open = layOut(regions, { places: shut.places, read: 900 });
    expect(top(open).head - top(shut).head).toBe(900 - 2 * 20);
    expect(overlaps(boxesOf(open))).toEqual([]);
    // As many of his pictures as before.
    expect(open.at.size).toBe(shut.at.size);
  });

  test("it opens at 100 percent, in the middle of a window wider than the table", () => {
    const all = { x: 12, y: 12, w: 900, h: 600 };
    expect(opening(all, 1000)).toEqual({ x: 38, y: 0, z: 1 });
    expect(opening({ ...all, w: 1200 }, 1000)).toEqual({ x: 0, y: 0, z: 1 });
  });

  test("a thing out of sight is told at the edge it lies behind, and one in sight is not", () => {
    const view = { x: 0, y: 0, z: 1 };
    const at = (x: number, y: number) => edgeOf({ x, y, w: 200, h: 100 }, view, 1000, 600);
    expect([at(400, 200), at(-80, 200)]).toEqual([undefined, undefined]);
    expect([at(-300, 200), at(950, 200)]).toEqual(["left", "right"]);
    expect([at(400, -200), at(400, 590)]).toEqual(["up", "down"]);
  });

  test("all that is new out of sight is counted, and the way goes to the most of it", () => {
    const at = (x: number, y: number): Box => ({ x, y, w: 100, h: 100 });
    const boxes = [at(0, 0), at(900, 0), at(0, 800), at(200, 800)];
    const seen = mostBeyond(boxes, { x: 0, y: 0, z: 1 }, 500, 500);
    expect(seen).toEqual({ edge: "down", there: [at(0, 800), at(200, 800)], all: 3 });
    expect(mostBeyond([at(0, 0)], { x: 0, y: 0, z: 1 }, 500, 500).edge).toBeUndefined();
  });

  test("it comes nearer around the pointer, and a group fits in what is seen", () => {
    const view = zoomed({ x: 10, y: 20, z: 1 }, 2, 300, 200);
    expect([(300 - view.x) / view.z, (200 - view.y) / view.z]).toEqual([290, 180]);
    const box = around(layOut(regionsOf(many)).laid);
    const { x, y, z } = fit(box, 1100, 700);
    expect(box.x * z + x).toBeGreaterThanOrEqual(0);
    expect((box.y + box.h) * z + y).toBeLessThanOrEqual(700);
  });
});

describe("one question to a page", () => {
  const thing = (id: string, more: Partial<Thing> = {}): Thing => ({
    ...{ id, kind: "picture", title: id, files: [], version: "0", found: true },
    ...{ first: { kind: "picture", files: 0 }, ...more },
  });
  const questions = [
    { question: "Which name?", answer: "The first.", finds: ["a", "b", "c", "d"] },
    { question: "How does it move?", finds: [] },
  ];

  test("each question holds its finds in the engine's order, and says how many", () => {
    const things = [
      thing("a", { mark: "like" }),
      thing("b", { mark: "no" }),
      thing("c", { gone: true }),
      thing("d", { mark: "leave" }),
      thing("e"),
      thing("mine", { kind: "yours", found: false }),
    ];
    const places = placesOf(things, questions);
    expect(places.map(({ question, finds }) => [question, finds.map(({ id }) => id)])).toEqual([
      ["Which name?", ["a", "b"]],
      ["How does it move?", []],
      ["Also found", ["e"]],
    ]);
    // A refused one stays where it was, and is not counted as found.
    expect(places[0]).toMatchObject({ answer: "The first.", liked: 1, found: 1 });
  });

  test("only a question that is put to him waits for him, and his words name it", () => {
    const why = "Nothing in your folder says it.";
    const his = { question: "Who is it for?", finds: [], forHim: true as const, why };
    const [one] = placesOf([], [his]);
    expect(one && waits(one)).toBe(true);
    expect(regionsOf([], [his])[0]).toMatchObject({ his: true, said: why });
    const [told] = placesOf([], [{ ...his, answer: "For children." }]);
    expect(told && waits(told)).toBe(false);
    const [theirs] = placesOf([], [{ question: "Which name?", finds: [] }]);
    expect(theirs && waits(theirs)).toBe(false);
    const mark = {
      key: "m",
      at: { step: "explore" as const },
      on: his.question,
      text: " Children ",
    };
    expect(markRequest("rain", mark, undefined).text).toBe('To "Who is it for?": Children');
    expect(markRequest("rain", { ...mark, on: undefined }, 1).text).toBe("Children");
  });

  test("with no question written there is only everything", () => {
    expect(placesOf([thing("a")], undefined)).toEqual([]);
  });

  test("he comes to all of the canvas, unless he was in a question or one waits for him", () => {
    const places = placesOf([thing("a")], questions);
    expect(placeFor(places, undefined)).toBe(ALL);
    expect(placeFor(places, "q1")).toBe("q1");
    expect(placeFor(places, "q9")).toBe(ALL);
    const his = { question: "Who is it for?", finds: [], forHim: true as const, why: "Not said." };
    const some = placesOf([], [...questions, his]);
    expect(placeFor(some, undefined)).toBe("q2");
    expect(placeFor(some, ALL)).toBe(ALL);
  });

  test("he comes to the ways once they are ready, and else to where he was", () => {
    const now = { ways: 3, round: 2, pending: true, back: false };
    // Never here since they are ready.
    expect(comesTo(undefined, now)).toBe("ways");
    expect(comesTo({ at: "canvas", ways: 1 }, now)).toBe("ways");
    // Here with these ways before: where he left.
    expect(comesTo({ at: "canvas", ways: 2 }, now)).toBe("canvas");
    // Here before, and never gone from one to the other.
    expect(comesTo({ ways: 2 }, now)).toBe("ways");
    // The team makes new ones, or there are none yet.
    expect(comesTo({ at: "canvas", ways: 1 }, { ...now, pending: false })).toBe("canvas");
    expect(comesTo({ at: "ways" }, { ...now, ways: 0, round: undefined })).toBe("canvas");
    expect(comesTo({ at: "canvas", ways: 2 }, { ...now, pending: false, back: true })).toBe("ways");
  });
});
