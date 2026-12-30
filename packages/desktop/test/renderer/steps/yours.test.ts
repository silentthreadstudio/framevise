import { expect, test } from "bun:test";
import type { Comment } from "../../../src/renderer/features/steps/comments.ts";
import type { Said } from "../../../src/renderer/features/steps/talk.ts";
import {
  aroundOf,
  pinsOf,
  stretchesOf,
  tonesOf,
} from "../../../src/renderer/features/steps/watch/yours.ts";
import { sceneBeside } from "../../../src/renderer/shared/player/scenes.ts";

const mine = (key: string, number: number, more: Partial<Comment>): Said => ({
  kind: "mine",
  key,
  tells: false,
  comment: { key, number, where: "", text: `words of ${key}`, state: "sent", ...more },
});
const promise = (note: string, state: "now" | "done"): Said =>
  ({ kind: "answer", key: `a-${note}`, answer: { note }, promised: { state } }) as unknown as Said;

test("a comment is yellow until it is sent, blue while it is worked on and green once done", () => {
  const tones = tonesOf([
    mine("own", 1, { state: "unsent" }),
    mine("sent", 2, { state: "sent" }),
    mine("promised", 3, { state: "answered" }),
    mine("kept", 4, { state: "answered" }),
    mine("said", 5, { state: "answered" }),
    promise("promised", "now"),
    promise("kept", "done"),
  ]);
  expect([...tones.values()]).toEqual(["his", "team", "team", "done", "said"]);
});

test("the numbers on the line of time are those of the talk, in the order of the seconds", () => {
  const note = { id: "n-a", kind: "frame", where: { time: 5 }, text: "Lower", state: "open" };
  const pins = pinsOf({
    own: [{ note: note as never, number: 1, from: 5 }],
    came: [{ key: "n-b", number: 2, time: 3, done: true, words: "Shorter" }],
    said: [mine("n-a", 7, { state: "sent" })],
  });
  expect(pins.map(({ number, from, tone }) => [number, from, tone])).toEqual([
    [2, 3, "done"],
    [7, 5, "team"],
  ]);
});

test("a part of the sound lies on its lane, and the one he writes on can be moved", () => {
  const on = { at: { step: "cut", round: 2 }, range: [1, 2], part: "music" } as const;
  const said = [
    mine("n-a", 1, { on: { ...on, at: { ...on.at }, range: [1, 2] } }),
    mine("n-old", 2, { on: { at: { step: "cut", round: 1 }, range: [1, 2], part: "music" } }),
  ];
  const writing = { key: "w", at: { step: "cut" }, range: [3, 4.5], part: "voice", text: "" };
  const all = stretchesOf(said, 2, writing as never);
  expect(all.map(({ key, lane, open }) => [key, lane, open])).toEqual([
    ["n-a", "music", undefined],
    ["w", "voice", true],
  ]);
  expect(all[1]?.label).toBe("Play it: voice from 0:03 to 0:04.5");
});

test("around a second are two seconds on both sides, and a stretch is played as it is", () => {
  expect(aroundOf({ time: 1 })).toEqual([0, 3]);
  expect(aroundOf({ time: 9, range: [4, 5] })).toEqual([4, 5]);
  expect(aroundOf({})).toBeUndefined();
});

test("back goes to where the scene began, and from there to the one before", () => {
  const scenes = [0, 4, 9].map((from, i) => ({ id: `s${i}`, name: `S${i}`, from, dur: 4 }));
  expect(sceneBeside(scenes, 200, 30, -1)?.id).toBe("s1");
  expect(sceneBeside(scenes, 122, 30, -1)?.id).toBe("s0");
  expect(sceneBeside(scenes, 122, 30, 1)?.id).toBe("s2");
  expect(sceneBeside(scenes, 280, 30, 1)).toBeUndefined();
});
