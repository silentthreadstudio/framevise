import { expect, test } from "bun:test";
import type { SheetTake } from "@framevise/spec";
import {
  groupsOf,
  lineAt,
  nameTakes,
  pickedTakes,
  pickTake,
  sameLine,
} from "../../../src/renderer/features/steps/compare/choices.ts";
import type { Draft } from "../../../src/renderer/shared/review/draft.ts";

const lines = [
  { text: "A dot.", from: 0, to: 1.2 },
  { text: "It jumps.", from: 1.6, to: 2.8 },
];
const take = (id: string, more: Partial<SheetTake> = {}): SheetTake => ({
  ...{ id, title: id, file: `${id}.wav`, part: "voice" },
  ...more,
});
const takes = [take("slow", { part: "music" }), take("deep", { lines }), take("high", { lines })];
const empty: Draft = { on: "1", note: "", notes: [], earlier: [] };
const pick = (draft: Draft, id: string) =>
  pickTake(draft, "cut", takes.find((one) => one.id === id) as SheetTake, takes);

test("voices and songs stand apart, and are numbered as he sees them", () => {
  const groups = groupsOf(takes);
  expect(groups.map(({ name }) => name)).toEqual(["2 voices", "1 song"]);
  expect(groups[1]?.takes[0]?.number).toBe(3);
  expect(nameTakes(groups)).toBe("Voices and songs");
  expect(nameTakes(groupsOf(takes.slice(1)))).toBe("2 voices");
});

test("he has one of each part, and a song takes no voice away", () => {
  const voice = pick(empty, "deep");
  expect(voice.writing).toMatchObject({ at: { step: "cut", take: "deep", use: true }, on: "deep" });
  const both = pick(voice, "slow");
  expect(pickedTakes(both, "cut", takes)).toEqual({ voice: "deep", music: "slow" });
  const other = pick(both, "high");
  expect(pickedTakes(other, "cut", takes)).toEqual({ voice: "high", music: "slow" });
  expect(pickedTakes(pick(other, "slow"), "cut", takes)).toEqual({ voice: "high" });
});

test("another press lets it go, and never takes his words", () => {
  const voice = pick(empty, "deep");
  expect(pick(voice, "deep").writing).toBeUndefined();
  const words = { ...voice, writing: { ...voice.writing, text: "But slower" } } as Draft;
  expect(pick(words, "deep").writing).toMatchObject({ text: "But slower" });
  expect(pickedTakes(pick(words, "deep"), "cut", takes)).toEqual({});
  expect(pick(words, "high").writing).toMatchObject({ text: "But slower", on: "high" });
});

test("the same sentence is played of each, the one he pressed first", () => {
  const [, deep, high] = takes as [SheetTake, SheetTake, SheetTake];
  expect(sameLine(takes, high, 1).map(({ id }) => id)).toEqual(["high", "deep"]);
  expect(sameLine(takes, deep, 5)).toEqual([]);
  expect(lineAt(deep, 1.4)).toBe(0);
  expect(lineAt(deep, 2)).toBe(1);
});
