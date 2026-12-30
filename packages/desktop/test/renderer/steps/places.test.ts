import { expect, test } from "bun:test";
import {
  addPlace,
  type Mark,
  messageNote,
  placesOf,
  withPlaces,
} from "../../../src/renderer/shared/review/draft.ts";

const mark = (more: Partial<Mark> = {}): Mark => ({
  ...{ key: "m", at: { step: "cut" }, time: 2, text: "Lighter" },
  ...more,
});
const region = { x: 10, y: 10, w: 40, h: 40 };

test("one comment takes more places, each once, and a marked part says more of the same one", () => {
  const twice = addPlace(addPlace(mark(), { time: 5 }), { time: 5 });
  expect(placesOf(twice).map(({ time }) => time)).toEqual([2, 5]);
  const marked = addPlace(twice, { time: 5, region });
  expect(placesOf(marked)).toEqual([
    { time: 2, region: undefined },
    { time: 5, region },
  ]);
  expect(placesOf(addPlace(marked, { time: 5 }))).toHaveLength(2);
  expect(addPlace(mark({ time: undefined }), { time: 5 }).also).toBeUndefined();
});

test("taking the first place away leaves the next one first", () => {
  const all = placesOf(addPlace(mark({ region }), { time: 5 }));
  const left = withPlaces(mark({ region }), all.slice(1));
  expect(left).toMatchObject({ time: 5, text: "Lighter" });
  expect(left.region).toBeUndefined();
  expect(left.also).toBeUndefined();
});

test("all places go to the team in one note", () => {
  const many = addPlace(addPlace(mark(), { time: 5, region }), { time: 9 });
  expect(messageNote(many, 1)).toEqual({
    ...{ text: "Lighter", time: 2, at: { step: "cut", round: 1 } },
    also: [{ time: 5, region }, { time: 9 }],
  });
});
