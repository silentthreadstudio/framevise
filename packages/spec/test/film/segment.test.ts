/** The one piece that places a source in time, and its arithmetic. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  frameAtOrAfter,
  placedAt,
  RATE_MAX,
  RATE_MIN,
  Segment,
  segmentEnd,
  shownAt,
  sourceFrame,
} from "../../src/index.ts";

const near = (a: number | undefined, b: number) =>
  assert.ok(a !== undefined && Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

describe("a segment", () => {
  const quarter = { from: 1, to: 3, at: 3, rate: 0.25 };

  test("places a source second at quarter speed", () => {
    near(placedAt(quarter, 2), 7);
    near(segmentEnd(quarter), 11);
  });

  test("holds `from` and never `to`", () => {
    near(placedAt(quarter, 1), 3);
    assert.equal(placedAt(quarter, 3), undefined);
    assert.equal(placedAt(quarter, 0.999), undefined);
  });

  test("plays at rate 1 when it names none, and twice as fast at 2", () => {
    near(placedAt({ from: 1, to: 3, at: 0 }, 2.5), 1.5);
    near(segmentEnd({ from: 1, to: 3, at: 0.5, rate: 2 }), 1.5);
  });

  test("is refused outside its bounds", () => {
    const ok = { from: 0, to: 1, at: 0 };
    assert.ok(Segment.safeParse(ok).success);
    for (const rate of [RATE_MIN, 1, RATE_MAX])
      assert.ok(Segment.safeParse({ ...ok, rate }).success);
    for (const rate of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1e9, RATE_MIN / 2]) {
      assert.ok(!Segment.safeParse({ ...ok, rate }).success, `rate ${rate}`);
    }
    for (const bad of [{ from: -1 }, { to: 0 }, { at: -0.1 }, { to: 1e9 }, { at: Number.NaN }]) {
      assert.ok(!Segment.safeParse({ ...ok, ...bad }).success, JSON.stringify(bad));
    }
  });
});

describe("what segments show", () => {
  const two = [
    { from: 4, to: 5, at: 3 },
    { from: 1, to: 2, at: 0.5, rate: 0.5 },
  ];

  test("before the first one placed, its first instant", () => {
    assert.deepEqual(shownAt(two, 0), { index: 1, t: 1, held: "start" });
  });

  test("inside one, the source second it is on", () => {
    assert.deepEqual(shownAt(two, 1.5), { index: 1, t: 1.5 });
  });

  test("between two, the last of the one before", () => {
    assert.deepEqual(shownAt(two, 2.5), { index: 1, t: 2, held: "end" });
    assert.deepEqual(shownAt(two, 2.999), { index: 1, t: 2, held: "end" });
  });

  test("on the next one's start, the next one", () => {
    assert.deepEqual(shownAt(two, 3), { index: 0, t: 4 });
  });

  test("after the last, its end", () => {
    assert.deepEqual(shownAt(two, 99), { index: 0, t: 5, held: "end" });
  });

  test("nothing when there is none", () => {
    assert.equal(shownAt([], 1), undefined);
  });
});

describe("frames", () => {
  for (const fps of [24, 25, 30, 60]) {
    test(`at ${fps} fps every frame's time reads back as that frame`, () => {
      for (let n = 0; n < 5000; n++) {
        const t = (n / fps) * 3 - 2 * (n / fps);
        assert.equal(sourceFrame(t, fps), n);
        assert.equal(frameAtOrAfter(t, fps), n);
      }
    });

    test(`at ${fps} fps a time between two frames shows the first and waits for the next`, () => {
      const t = 7.5 / fps;
      assert.equal(sourceFrame(t, fps), 7);
      assert.equal(frameAtOrAfter(t, fps), 8);
    });
  }

  test("float noise below a frame does not lose it", () => {
    assert.equal(sourceFrame(0.1 + 0.2, 10), 3);
    assert.equal(frameAtOrAfter(5.1, 30), 153);
  });
});

describe("two segments placed at one instant", () => {
  test("show the one listed later", () => {
    const tie = [
      { from: 0, to: 1, at: 1 },
      { from: 5, to: 6, at: 1 },
    ];
    assert.equal(shownAt(tie, 1.5)?.index, 1);
    assert.equal(shownAt(tie, 1.5)?.t, 5.5);
  });
});
