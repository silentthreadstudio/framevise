/** What the page says of a film that grows: how each scene stands, and what came with a new video. */
import { expect, test } from "bun:test";
import type { Note, RoomFilmResponse } from "@framevise/spec";
import { threadOf } from "../../../src/renderer/features/steps/comments.ts";
import {
  cameWith,
  type Growing,
  type GrowingScene,
  growingOf,
  readyWords,
  seenOf,
  toldOf,
} from "../../../src/renderer/features/steps/watch/grow.ts";

const early = "2026-01-01T10:00:00.000Z";
const sent = "2026-01-01T11:00:00.000Z";
const late = "2026-01-01T12:00:00.000Z";
type State = GrowingScene["state"];
/** Scenes of two seconds each, by how they stand and when they came. */
const grows = (path: string, ...scenes: [State, string?][]): Growing => ({
  ...{ path, seconds: scenes.length * 2 },
  scenes: scenes.map(([state, at], i) => ({
    ...{ title: `S${i + 1}`, from: i * 2, to: i * 2 + 2, state },
    ...(at ? { at } : {}),
  })),
});

test("it grows until a whole film was shown, and only in its own step", () => {
  const growing = grows("1", ["sketch"]);
  const film = (stage: string, submission?: object, earlier?: object[]) =>
    ({
      stage,
      work: { helpers: [], growing },
      gates: [{ gate: { stage: "cut" }, submission, earlier }],
    }) as unknown as RoomFilmResponse;
  const shown = { shown: { round: 1, media: [] } };
  expect(growingOf(film("cut"))).toBe(growing);
  expect(growingOf(film("moment"))).toBeUndefined();
  expect(growingOf(film("cut", shown))).toBeUndefined();
  expect(growingOf(film("cut", undefined, [shown]))).toBeUndefined();
});

test("a scene is ready to him once the video on screen has it", () => {
  const was = grows("1", ["making"], ["again", early], ["sketch"]);
  const now = grows("2", ["ready", late], ["ready", late], ["making"]);
  expect(seenOf(now, was).map(({ state }) => state)).toEqual(["making", "again", "making"]);
  expect(seenOf(now, now).map(({ state }) => state)).toEqual(["ready", "ready", "making"]);
  expect(cameWith(now, was)).toEqual(["scene-1", "scene-2"]);
  expect(cameWith(now, now)).toEqual([]);
  expect(toldOf(cameWith(now, was), now)).toBe("“S1” and “S2” are ready. 2 of 3 ready.");
  expect(toldOf([], now)).toBe("");
});

test("one that is changed is not ready until it comes again", () => {
  expect(readyWords(grows("1", ["ready", early], ["again", early]))).toBe("1 of 2 ready");
});

test("a comment is done once its scene came after it, and not before", () => {
  const state = (growing: Growing, more: Partial<Note["where"]> = { time: 3 }) => {
    const note = {
      ...{ id: "n", kind: "text", text: "slower", state: "open", to: "team", sent, message: "m" },
      where: { at: { step: "cut" }, ...more },
    } as Note;
    const detail = {
      ...{ film: "dot", stage: "cut", decisions: [], notes: [note], talk: [] },
      ...{ work: { helpers: [], growing }, gates: [] },
    } as unknown as RoomFilmResponse;
    return threadOf({ detail, step: "cut" }).flatMap(({ comments }) => comments)[0];
  };
  expect(state(grows("1", ["ready", late], ["making"]))?.state).toBe("sent");
  expect(state(grows("1", ["ready", late], ["ready", early]))?.state).toBe("sent");
  expect(state(grows("1", ["sketch"], ["again", late]))?.state).toBe("sent");
  expect(state(grows("2", ["sketch"], ["ready", late]))).toMatchObject({
    ...{ state: "done", what: "The new “S2” is in your film.", at: { time: 3 } },
  });
  expect(state(grows("2", ["sketch"], ["ready", late]), { range: [2.5, 3] })).toMatchObject({
    ...{ state: "done", at: { time: 2 } },
  });
  // On the whole film: no one scene answers it.
  expect(state(grows("2", ["ready", late]), {})?.state).toBe("sent");
});
