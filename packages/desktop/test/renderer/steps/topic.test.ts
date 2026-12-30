import { expect, test } from "bun:test";
import { dragged } from "../../../src/renderer/features/steps/Area.tsx";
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
