/** What the mark of a picture tells apart, on the bytes the stage takes it from. */
import assert from "node:assert/strict";
import { alike, MARKER, markBytes } from "../../../src/jobs/page-engine/marks.ts";
import { test } from "../../helpers/deadline.ts";
import { SIZE } from "./helpers.ts";

const { w, h } = SIZE;
type Mark = (bytes: Uint8Array) => Uint16Array;
const mark = (new Function(`${MARKER}; return marker;`)() as (w: number, h: number) => Mark)(w, h);

/** The mark of a grey picture with a bright square of `side` at `x`, and some pixels rounded. */
function marked({ x = 0, side = 0, rounded = 0, tint = 128 } = {}): Buffer {
  const bytes = new Uint8Array(w * h * 1.5).fill(100, 0, w * h).fill(tint, w * h);
  for (let row = 0; row < side; row++)
    bytes.fill(200, (66 + row) * w + x, (66 + row) * w + x + side);
  for (let i = 0; i < rounded; i++) bytes[(64 + (i % 32)) * w + 80 + (i >> 5)] = 101;
  return Buffer.from(mark(bytes).buffer);
}

test("a mark tells a small thing that comes or moves within its square, and no rounding", () => {
  const still = marked({ x: 66, side: 10 });
  assert.equal(still.length, markBytes(w, h));
  assert.ok(alike(still, marked({ x: 66, side: 10 })));
  assert.ok(alike(still, marked({ x: 66, side: 10, rounded: 200 })));
  assert.ok(!alike(still, marked()));
  for (const x of [74, 78, 82, 98]) assert.ok(!alike(still, marked({ x, side: 10 })), `${x}`);
  assert.ok(!alike(still, marked({ x: 66, side: 10, tint: 132 })));
});
