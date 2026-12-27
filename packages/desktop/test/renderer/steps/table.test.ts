import { describe, expect, test } from "bun:test";
import { around, type Box, layOut } from "../../../src/renderer/features/steps/explore/places.ts";
import { countOf, thingsOf } from "../../../src/renderer/features/steps/explore/things.ts";
import {
  edgeOf,
  fit,
  opening,
  WHOLE,
  zoomed,
} from "../../../src/renderer/features/steps/explore/view.ts";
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

describe("the table of Explore", () => {
  test("what lies there never moves when more comes, and nothing lies on another", () => {
    const whole = layOut(many, []).at;
    for (let n = 1; n < many.length; n++) {
      for (const [id, box] of layOut(many.slice(0, n), []).at) expect(whole.get(id)).toEqual(box);
    }
    const boxes = [...whole.values()];
    expect(boxes.filter((a, i) => boxes.some((b, j) => i < j && hits(a, b)))).toEqual([]);
  });

  test("what somebody works on takes a free place, and gives it to nobody else's", () => {
    const helpers = detail.work?.helpers ?? [];
    const { at, slots, lines } = layOut(own, helpers);
    expect(slots.map(({ helper }) => helper.agent)).toEqual(["scout"]);
    expect([...at.values()].some((box) => slots.some((slot) => hits(box, slot)))).toBe(false);
    expect(layOut(own, []).at).toEqual(at);
    expect(lines.map(({ from, open }) => [from, open])).toEqual([
      ["window", false],
      ["window", true],
    ]);
  });

  test("one that is taken away leaves its place empty, and a line only joins what is there", () => {
    const gone = own.map((one) => (one.id === "window" ? { ...one, gone: true } : one));
    const { at, lines } = layOut(gone, []);
    expect(at).toEqual(layOut(own, []).at);
    expect(lines).toEqual([]);
  });

  test("his idea and the sketch he chose lie there first", () => {
    expect(own[0]).toMatchObject({ id: "yours", title: "The dough" });
    expect(own[0]?.files).toHaveLength(1);
    expect(countOf(own.slice(1))).toBe(6);
  });

  test("the whole table has the shape of the window, so that few things are seen large", () => {
    /** What nine finds were with a cheap model, what a real table has, and one of every kind. */
    const mixes = [
      ["fact", "fact", "fact", "fact", ...Array(5).fill("inspiration")],
      ["film", "fact", "inspiration", "song", "test", "inspiration", "fact", "font", "picture"],
      KINDS,
    ] as const;
    const seen = (kinds: readonly (typeof KINDS)[number][], n: number, h: number) => {
      const things = Array.from({ length: n }, (_, i) => {
        const kind = kinds[i % kinds.length] ?? "fact";
        const own = kind === "film" ? { w: 1920, h: 1080 } : { w: h === 1080 ? 1920 : 1080, h };
        return { ...sample, id: `t-${i}`, kind, first: { kind, files: 1, ...own } };
      });
      const all = around([...layOut([own[0] ?? sample, ...things], []).at.values()]);
      // The table's part of a window of 1440 by 900, over the bar.
      return Math.round((fit(all, 1120, 756).z / WHOLE) * 100);
    };
    for (const h of [1080, 1920]) {
      for (const kinds of mixes) {
        expect(seen(kinds, 9, h)).toBeGreaterThanOrEqual(70);
        expect(seen(kinds, 20, h)).toBeGreaterThanOrEqual(45);
        expect(seen(kinds, 40, h)).toBeGreaterThanOrEqual(30);
      }
    }
  });

  test("whoever comes to it for the first time sees all of it, as long as it can be read", () => {
    const from = (n: number) => {
      const all = around([...layOut(many.slice(0, n), []).at.values()]);
      return { all, view: opening(all, 1120, 756, 900) };
    };
    const { all, view } = from(9);
    expect(all.x * view.z + view.x).toBeGreaterThanOrEqual(0);
    expect((all.x + all.w) * view.z + view.x).toBeLessThanOrEqual(1120);
    expect((all.y + all.h) * view.z + view.y).toBeLessThanOrEqual(756);
    expect(from(40).view).toMatchObject({ x: 0, y: 0, z: 1120 / 900 });
  });

  test("a thing out of sight is told at the edge it lies behind, and one in sight is not", () => {
    const view = { x: 0, y: 0, z: 1 };
    const at = (x: number, y: number) => edgeOf({ x, y, w: 200, h: 100 }, view, 1000, 600);
    expect([at(400, 200), at(-80, 200)]).toEqual([undefined, undefined]);
    expect([at(-300, 200), at(950, 200)]).toEqual(["left", "right"]);
    expect([at(400, -200), at(400, 590)]).toEqual(["up", "down"]);
  });

  test("it comes nearer around the pointer, and a group fits in what is seen", () => {
    const view = zoomed({ x: 10, y: 20, z: 1 }, 2, 300, 200);
    expect([(300 - view.x) / view.z, (200 - view.y) / view.z]).toEqual([290, 180]);
    const box = around([...layOut(many, []).at.values()]);
    const { x, y, z } = fit(box, 1100, 700);
    expect(box.x * z + x).toBeGreaterThanOrEqual(0);
    expect((box.y + box.h) * z + y).toBeLessThanOrEqual(700);
  });
});
