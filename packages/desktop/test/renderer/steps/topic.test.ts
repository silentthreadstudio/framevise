import { expect, test } from "bun:test";
import { dragged } from "../../../src/renderer/features/steps/Area.tsx";
import { markWhere, where } from "../../../src/renderer/features/steps/comments.ts";
import {
  aimAt,
  type Choice,
  soundOf,
  type Topics,
  topicOf,
  topicWords,
} from "../../../src/renderer/features/steps/parts/topic.ts";
import { type Mark, markPlace, messageNote } from "../../../src/renderer/shared/review/draft.ts";

const region = { x: 1, y: 1, w: 9, h: 9 };
const mark = (more: Partial<Mark> = {}): Mark => ({
  ...{ key: "m", at: { step: "cut" }, time: 16, text: "Quieter" },
  ...more,
});
const topics: Topics = {
  ...{ whole: { name: "The whole film", says: "" }, moment: "This moment", things: [] },
  onPick: () => {},
};
const aim = (choice: Choice, from?: Mark): Mark => ({
  ...{ key: "m", text: "Quieter" },
  ...aimAt(choice, {
    ...{ mark: from, step: "cut", at: { step: "cut" }, time: 16, nameAt: () => undefined },
  }),
});
const says = (one: Mark | undefined) => topicWords(one, topics).filter(Boolean).join(", ");

test("the button says what the comment is about, whatever he marked", () => {
  expect(says(undefined)).toBe("This moment");
  expect(topicWords(undefined, { ...topics, begins: "whole" })[0]).toBe("The whole film");
  expect(says(mark())).toBe("This moment, 0:16");
  expect(says(mark({ time: undefined }))).toBe("The whole film");
  expect(says(mark({ region }))).toBe("An area, 0:16");
  expect(says(mark({ part: "voice" }))).toBe("The voice, 0:16");
  expect(says(mark({ time: undefined, range: [36, 43], part: "music" }))).toBe(
    "The music, 0:36 to 0:43",
  );
  expect(says(mark({ also: [{ time: 20 }] }))).toBe("2 places");
  expect(says(mark({ also: [{ time: 20 }], part: "voice" }))).toBe("The voice, 2 places");
});

test("what he picks from the list goes to the team as it says", () => {
  const at = { step: "cut" as const, round: 2 };
  const text = "Quieter";
  expect(messageNote(aim("whole", mark()), 2)).toEqual({ text, at });
  expect(messageNote(aim("moment", mark({ region })), 2)).toEqual({ text, at, time: 16 });
  expect(messageNote(aim("picture"), 2)).toEqual({ text, at, time: 16, part: "picture" });
  const places = aim("voice", mark({ region, also: [{ time: 20, region }] }));
  expect(messageNote(places, 2)).toEqual({
    text,
    at,
    time: 16,
    part: "voice",
    also: [{ time: 20 }],
  });
});

test("a stretch of one sound is a stretch of the other, and one second of the picture", () => {
  const music = mark({ time: undefined, range: [36, 43], part: "music" });
  expect(aim("effects", music)).toMatchObject({ range: [36, 43], part: "effects" });
  expect(aim("picture", music)).toMatchObject({ time: 36, part: "picture" });
  expect(topicOf(aim("moment", music))).toBe("moment");
  expect(soundOf(music)).toBeUndefined();
  expect(soundOf(aim("voice", mark()))).toBe("voice");
});

test("a marked part is moved by its middle, sized by its corners, and stays in the picture", () => {
  const box = { x: 100, y: 100, w: 200, h: 100 };
  const size = { w: 1000, h: 800 };
  expect(dragged(box, "all", { x: 50, y: -300 }, size)).toEqual({ ...box, x: 150, y: 0 });
  expect(dragged(box, "se", { x: 50, y: 20 }, size)).toEqual({ ...box, w: 250, h: 120 });
  expect(dragged(box, "nw", { x: 50, y: 20 }, size)).toEqual({ x: 150, y: 120, w: 150, h: 80 });
  expect(dragged(box, "nw", { x: 900, y: 900 }, size)).toEqual({ x: 275, y: 180, w: 25, h: 20 });
});

test("a part is marked at the place it is of", () => {
  const two = mark({ also: [{ time: 20 }] });
  expect(markPlace(two, 1, region)).toMatchObject({ time: 16, also: [{ time: 20, region }] });
  expect(markPlace(mark({ region }), 0, undefined).region).toBeUndefined();
});

test("a title stands in quotes, since it may begin with any word", () => {
  const title = "On a phone, 4:5: the one I would take";
  const mark = { key: "m", text: "Warmer", on: title };
  const answers = [
    { id: "a", title },
    { id: "b", title: "Wide" },
  ];
  const sheet = { say: "", answers };
  const answer = { step: "intent" as const, answer: "a" };
  expect(markWhere({ ...mark, at: answer }, sheet)).toBe(`on “${title}”`);
  expect(where({ at: answer }, sheet)).toBe(`on “${title}”`);
  // The second behind it is no part of it.
  const second = { ...mark, at: answer, time: 8, on: `${title}, 0:08` };
  expect(markWhere(second, sheet)).toBe(`on “${title}”, 0:08`);
  // What the app calls a thing is no title.
  expect(where({ at: { step: "plan", row: 7 } }, { say: "" })).toBe("on Row 7");
  expect(markWhere({ ...mark, at: { step: "intent" }, on: undefined }, sheet)).toBe("on all of it");
});

test("a scene is a range with its name, and goes to the team as its seconds", () => {
  const scene = { name: "Three moves", range: [16, 24] as const };
  const at = { step: "cut" as const, round: 2 };
  const of = { step: "cut" as const, at: { step: "cut" as const }, time: 18, nameAt: () => "0:16" };
  const whole: Mark = {
    ...{ key: "m", text: "Slower" },
    ...aimAt("scene", { ...of, mark: undefined, scene }),
  };
  expect(says(whole)).toBe("The scene Three moves");
  expect(topicOf(whole)).toBe("scene");
  expect(markWhere(whole, { say: "" })).toBe("on the scene Three moves");
  expect(messageNote(whole, 2)).toEqual({ text: "Slower", at, range: [16, 24] });
  // Its sound is a stretch of the voice; and this moment is where it began.
  const voice: Mark = { ...whole, ...aimAt("voice", { ...of, mark: whole }) };
  expect(says(voice)).toBe("The voice, 0:16 to 0:24");
  expect(aimAt("moment", { ...of, mark: whole })).toMatchObject({ time: 16, on: "0:16" });
  const scenes = [{ title: "Three moves", from: 16, to: 24.02 }];
  expect(where({ at, range: [16, 24] }, { say: "", scenes })).toBe("on the scene Three moves");
  expect(where({ at, range: [16, 20] }, { say: "", scenes })).toContain("0:16 to 0:20");
});
