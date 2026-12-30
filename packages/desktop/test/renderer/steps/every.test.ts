import { expect, test } from "bun:test";
import {
  choicesOf,
  nextStop,
  placeAmong,
  stopAt,
  stopsOf,
} from "../../../src/renderer/features/steps/layers/every.ts";

const scenes = [
  { id: "a", name: "Old gang", from: 0, dur: 6 },
  { id: "b", name: "Turns", from: 6, dur: 2 },
  { id: "c", name: " ", from: 8, dur: 1 },
];
const clip = { frames: 270, rate: 30, scenes };

test("a scene has the frame of its middle, a second its first, and all are no choice", () => {
  expect(stopsOf("scenes", clip)).toEqual([90, 210]);
  expect(stopsOf("seconds", clip)).toEqual([0, 30, 60, 90, 120, 150, 180, 210, 240]);
  expect(stopsOf("all", clip)).toBeUndefined();
  expect(stopsOf("seconds", { frames: 72, rate: 23.976 })).toEqual([0, 24, 48, 71]);
});

test("a choice is there only where it has something to go through", () => {
  expect(choicesOf(clip)).toEqual(["scenes", "seconds", "all"]);
  expect(choicesOf({ ...clip, scenes: undefined })).toEqual(["seconds", "all"]);
  expect(choicesOf({ frames: 20, rate: 30 })).toEqual(["all"]);
});

test("the arrows go to the next card, and he stands at the one of his scene", () => {
  const stops = [90, 210];
  expect(nextStop(stops, 90, 1)).toBe(210);
  expect(nextStop(stops, 100, -1)).toBe(90);
  expect(nextStop(stops, 210, 1)).toBeUndefined();
  expect(stopAt(stops, 170, clip)).toBe(90);
  expect(stopAt(stops, 170)).toBe(210);
  expect(stopAt(stops, 250, clip)).toBe(210);
  expect(placeAmong(stops, 150)).toBe(0.5);
  expect([placeAmong(stops, 0), placeAmong(stops, 210), placeAmong(stops, 269)]).toEqual([0, 1, 1]);
});
