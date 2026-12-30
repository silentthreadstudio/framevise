/** Who stands on the page of a step that is being made, and which picture is in whose hands. */
import { describe, expect, test } from "bun:test";
import type { RoomFilmResponse, RoomHelper, RoomWorkPicture } from "@framevise/spec";
import { isPainted, rowsOf, strokeAt } from "../../../src/renderer/features/steps/team/acts.ts";
import type { Shot } from "../../../src/renderer/features/steps/team/album.ts";
import {
  giftOf,
  type Hands,
  handsOf,
  likeness,
  saidOf,
  shapeOf,
} from "../../../src/renderer/features/steps/team/hands.ts";
import { workersOf } from "../../../src/renderer/features/steps/team/team.ts";

const NOW = Date.parse("2026-12-20T20:00:00.000Z");
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();
type Work = NonNullable<RoomFilmResponse["work"]>;

const helper = (id: string, agent: string, seconds: number, back?: number): RoomHelper => ({
  ...{ id, agent: `fv-${agent}`, task: `Task of ${id}`, since: ago(seconds) },
  ...(back === undefined ? { state: "working" } : { state: "back", until: ago(back) }),
});
const picture = (
  path: string,
  seconds: number,
  by?: string,
  more: Partial<RoomWorkPicture> = {},
): RoomWorkPicture => ({
  ...{ path, kind: "image", bytes: 9, w: 1080, h: 1920, at: ago(seconds) },
  ...(by ? { by } : {}),
  ...more,
});
const look = (work: Partial<Work>, before?: Hands, now = NOW) => {
  const all: Work = { director: "working", helpers: [], files: [], ...work };
  const workers = workersOf("looks", {}, all);
  return handsOf({ work: all }, { workers, still: false }, now, before?.places);
};
const seen = ({ places }: Hands) =>
  places.map(({ key, picture, works }) =>
    [key, works ? "works" : "rests", picture?.path].filter(Boolean).join(" "),
  );

describe("whose hands a picture is in", () => {
  test("the newest of each stands with the one who made it, two at most", () => {
    const helpers = [
      helper("c", "sound-maker", 10),
      helper("b", "art-director", 20),
      helper("a", "animator", 30),
    ];
    const pictures = [
      picture("b2.png", 1, "b"),
      picture("a.png", 2, "a"),
      picture("b1.png", 3, "b"),
      picture("c.png", 9, "c"),
    ];
    expect(seen(look({ helpers, pictures }))).toEqual([
      "a works a.png",
      "b works b2.png",
      "c works",
    ]);
  });

  test("who has ended rests beside what he made, and is the same one when he is called again", () => {
    const pictures = [picture("a.png", 90, "a")];
    const rests = look({ helpers: [helper("a", "animator", 100, 60)], pictures });
    expect(seen(rests)).toEqual(["a rests a.png", "director works"]);
    expect(rests.places[0]?.task).toBe("Made this");
    const again = look({ helpers: [helper("a", "animator", 5)], pictures }, rests);
    expect(seen(again)).toEqual(["a works a.png"]);
  });

  test("a picture goes over to whoever goes on with it, and stays with its maker for a viewer", () => {
    const given = (to: string) =>
      picture("a.png", 50, "a", { handed: { from: "a", to, at: ago(4) } });
    const maker = helper("a", "art-director", 100, 6);
    const next = [helper("n", "animator", 4), maker];
    const goes = look({ helpers: next, pictures: [given("n")] });
    expect(seen(goes)).toEqual(["n works a.png"]);
    expect(goes.places.map(giftOf)).toEqual([`a.png ${ago(50)} ${ago(4)}`]);
    const watches = [helper("v", "viewer", 4), maker];
    const stays = look({ helpers: watches, pictures: [given("v")] });
    expect(seen(stays)).toEqual(["a rests a.png", "v works"]);
    expect(stays.places.map(giftOf)).toEqual([undefined, undefined]);
  });

  test("what nothing tells is left open: a picture without a maker stands alone", () => {
    const hands = look({ helpers: [helper("a", "animator", 9)], pictures: [picture("x.png", 3)] });
    expect(seen(hands)).toEqual(["of x.png rests x.png", "a works"]);
    expect(hands.places[0]?.name).toBeUndefined();
  });
});

describe("how much there is to see", () => {
  const five = ["e", "d", "c", "b", "a"].map((id, i) => helper(id, "animator", 10 + i));

  test("three of five stand there and the others are counted", () => {
    const hands = look({ helpers: five });
    expect(hands.places).toHaveLength(3);
    expect(hands.more).toBe(2);
  });

  test("a picture is seen also where three others have none", () => {
    const helpers = [...five.slice(0, 4), helper("z", "art-director", 99, 50)];
    const hands = look({ helpers, pictures: [picture("z.png", 60, "z")] });
    expect(seen(hands)[0]).toBe("z rests z.png");
    expect(hands.places).toHaveLength(3);
  });

  test("three who save in turn do not push each other off the page", () => {
    const helpers = five.slice(2);
    const first = [picture("a.png", 5, "a"), picture("b.png", 6, "b")];
    const before = look({ helpers, pictures: first });
    const then = [picture("c.png", 1, "c"), ...first];
    expect(shapeOf(look({ helpers, pictures: then }, before))).toBe(shapeOf(before));
    // Once it is long ago that somebody saved, his place is free.
    const later = look({ helpers, pictures: then }, before, NOW + 95_000);
    expect(seen(later).filter((one) => one.includes("png"))).toContain("c works c.png");
  });

  test("the Director does not run in and out between two of his helpers", () => {
    const pictures = [picture("a.png", 40, "a")];
    const just = look({ helpers: [helper("a", "animator", 100, 8)], pictures });
    expect(seen(just)).toEqual(["a rests a.png"]);
  });
});

describe("what a viewer found", () => {
  const viewer = helper("v", "viewer", 30, 9);
  const helpers = [helper("a", "animator", 5), viewer];
  const found = { at: ago(5), by: "v", words: "Who opens the window?" };

  test("is said beside the picture until there is a new one, and long enough to be read", () => {
    const old = [picture("a.png", 60, "a")];
    const hands = look({ helpers, found, pictures: old });
    expect(seen(hands)).toEqual(["a works a.png", "v rests"]);
    expect(hands.places[1]?.says).toBe("Who opens the window?");
    const fresh = [picture("a.png", 1, "a")];
    expect(look({ helpers, found, pictures: fresh }).places).toHaveLength(2);
    expect(look({ helpers, found, pictures: fresh }, hands, NOW + 40_000).places).toHaveLength(1);
    expect(look({ helpers, found, pictures: old }, hands, NOW + 40_000).places).toHaveLength(2);
  });

  test("without words and without a name nothing is made up", () => {
    const hands = look({ helpers, found: { at: ago(5) } });
    expect(hands.places.at(-1)).toMatchObject({ key: "viewer", says: "Found something" });
    expect(saidOf(hands)).toEqual(["A viewer found something."]);
  });
});

test("it is said in words who holds what", () => {
  const helpers = [helper("b", "art-director", 20), helper("a", "animator", 30)];
  const pictures = [picture("b.png", 1, "b"), picture("a.png", 2, "a")];
  expect(saidOf(look({ helpers, pictures }))).toEqual([
    "You see the newest pictures of the Animator and of the Art director, not finished yet.",
  ]);
});

describe("painting over", () => {
  const WIDE = 32;
  const draw = (light: (x: number, y: number) => number) =>
    Array.from({ length: WIDE * 40 }, (_, i) => light(i % WIDE, Math.floor(i / WIDE)));
  const house = (x: number, y: number) => (x > 8 && x < 20 && y > 12 && y < 30 ? 200 : 40);
  const boat = (x: number, y: number) => (y > 30 || (x + y > 40 && x < 26) ? 150 : 20);
  const shot = (light: number[]) => ({ light }) as unknown as Shot;

  test("only the same frame is, whatever its colours; and not where nothing changed", () => {
    const grey = draw(house);
    const colour = draw((x, y) => 255 - house(x, y) * 0.6);
    expect(likeness(grey, colour, WIDE)).toBeGreaterThan(0.9);
    expect(isPainted(shot(grey), shot(colour))).toBe(true);
    expect(isPainted(shot(grey), shot(draw(boat)))).toBe(false);
    expect(isPainted(shot(grey), shot(draw(house)))).toBe(false);
    expect(isPainted(undefined, shot(grey))).toBe(false);
  });

  test("the brush goes over all of it, from the top to the bottom", () => {
    for (const rows of [rowsOf(1080, 1920), rowsOf(1920, 1080)]) {
      const way = Array.from({ length: 401 }, (_, i) => strokeAt(i / 400, rows));
      expect(way.every(([, y], i) => i === 0 || y >= (way[i - 1]?.[1] ?? 0) - 1e-9)).toBe(true);
      expect(way[0]?.[1]).toBeCloseTo(0.5 / rows, 2);
      expect(way.at(-1)?.[1]).toBeCloseTo(1 - 0.5 / rows, 2);
      const xs = way.map(([x]) => x);
      expect([Math.min(...xs), Math.max(...xs)]).toEqual([0, 1]);
    }
  });
});
