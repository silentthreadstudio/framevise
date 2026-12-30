/** Where the watermark stands, when it steps out, and how loud the outro is. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { FilmCorner, WatermarkDesign } from "@framevise/spec";
import { changing } from "../../src/mark/layers.ts";
import {
  type Look,
  type Place,
  placeOf,
  planOf,
  RATE,
  roomIn,
  secondOf,
  whyThere,
} from "../../src/mark/places.ts";
import { gainAfter } from "../../src/mark/sound.ts";

const UPRIGHT = { w: 1080, h: 1920, seconds: 30 };

type Thing = [number, number, number, number];
/** Words low at the left, and low at the right, as shares of the picture. */
const LEFT: Thing = [0.05, 0.7, 0.4, 0.8];
const RIGHT: Thing = [0.6, 0.7, 0.95, 0.8];
const TOP: Thing = [0, 0, 1, 0.2];

/** A film in which each of these is seen from one second to another. */
function look(seen: [Thing, number, number][], { busy = {} as Record<string, number> } = {}): Look {
  const things = Array.from({ length: UPRIGHT.seconds * RATE }, (_, i) =>
    seen.filter(([, from, to]) => i / RATE >= from && i / RATE < to).map(([thing]) => thing),
  );
  const corners = Object.fromEntries(
    WatermarkDesign.options.map((design) => [
      design,
      Object.fromEntries(
        FilmCorner.options.map((corner) => [corner, { busy: busy[corner] ?? 5, light: 0.2 }]),
      ),
    ]),
  ) as Look["corners"];
  return { read: true, things, corners };
}

const auto = (seen: Look) => placeOf("auto", "moving", seen, UPRIGHT);

describe("the corner", () => {
  test("is the calmest of those that no words come to", () => {
    const seen = look([[TOP, 0, 30]], { busy: { "top-left": 0, "bottom-right": 1 } });
    const place = auto(seen);
    assert.equal(place?.corner, "bottom-right");
    assert.equal(
      whyThere("auto", place, seen, UPRIGHT),
      "No words come to this corner, and it is the calmest.",
    );
  });

  test("is the one that is free the longest where words come to all", () => {
    const seen = look([
      [TOP, 0, 30],
      [LEFT, 10, 20],
      [RIGHT, 10, 14],
    ]);
    const place = auto(seen);
    assert.equal(place?.corner, "bottom-right");
    // Half a second is left on both sides of what was seen, and as much for what was not.
    assert.deepEqual(place.free, [
      [0, 9.5],
      [14.5, 30],
    ]);
    assert.match(whyThere("auto", place, seen, UPRIGHT), /steps out for 5 of 30 seconds/);
  });

  test("is none where words never leave room for it", () => {
    const seen = look([
      [TOP, 0, 30],
      [LEFT, 0, 28],
      [RIGHT, 1, 30],
    ]);
    assert.equal(auto(seen), undefined);
    assert.match(whyThere("auto", undefined, seen, UPRIGHT), /fill every corner/);
  });

  test("says so where words could not be looked for", () => {
    const seen = { ...look([]), read: false };
    assert.match(whyThere("auto", auto(seen), seen, UPRIGHT), /could not look for words/);
  });

  test("leaves the buttons and the words of the apps free on an upright film", () => {
    const { x, y, w, h } = roomIn("bottom-right", "moving", UPRIGHT);
    assert.ok(x + w <= 1080 - 140 && y + h <= 1920 - 400);
    const wide = roomIn("bottom-right", "moving", { w: 1920, h: 1080 });
    assert.ok(wide.x + wide.w > 1920 - 60 && wide.x + wide.w < 1920);
  });
});

describe("the plan", () => {
  const place: Pick<Place, "free"> = {
    free: [
      [0, 9.5],
      [14.5, 30],
    ],
  };

  test("is gone before the words come, and opens the name again after them", () => {
    // Twelve seconds on, at 26.8, the name could not close again before the film ends.
    assert.deepEqual(planOf(place, "moving", UPRIGHT, false), [
      [0.3, "open"],
      [3, "mark"],
      [8.9, "none"],
      [14.8, "open"],
      [17.5, "mark"],
    ]);
    assert.deepEqual(planOf(place, "name", UPRIGHT, true), [
      [0.3, "mark"],
      [8.9, "none"],
      [14.8, "mark"],
      [29.4, "none"],
    ]);
  });

  test("is drawn only while something changes", () => {
    const plan = planOf(place, "name", UPRIGHT, true);
    const frames = changing(plan, { fps: 30, frames: 900 });
    assert.ok(frames.length < 130, String(frames.length));
    assert.ok(frames.includes(0) && !frames.includes(150) && (frames.at(-1) as number) < 900);
  });
});

test("the outro follows the end of the film, and stays under the film as a whole", () => {
  // Its own loudest moment is at -14.5 LUFS.
  assert.equal(gainAfter({ whole: -14, end: -18 }), -2.5);
  assert.equal(gainAfter({ whole: -14, end: -14 }), -1.5);
  // A film that ends in silence still gets it, and a loud one gets no more than it can bear.
  assert.equal(gainAfter({ whole: -20, end: -70 }), -13.5);
  assert.equal(gainAfter({ whole: -5, end: -5 }), 4);
});

test("the still is from near the middle, where the corner is free and there is something to see", () => {
  const free = [[0, 16] as const, [20, 30] as const];
  assert.equal(secondOf([{ free }], 30), 15);
  // Dark there: the nearest second that is not.
  const spread = Array.from({ length: 60 }, (_, i) => (i / RATE > 10 && i / RATE < 22 ? 3 : 40));
  assert.equal(secondOf([{ free }], 30, spread), 10);
  assert.equal(secondOf([{ free }, { free: [[2, 9]] }], 30, spread), 8.5);
  assert.equal(secondOf([{ free: [[12, 20]] }], 30, spread), undefined);
});
