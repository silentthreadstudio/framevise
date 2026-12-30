/** The talk: messages, answers with ideas, and what a sheet says of its sound, scenes and takes. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  Idea,
  IdeasFile,
  Note,
  RoomMessageRequest,
  RoomNoteRequest,
  Sheet,
  TeamAnswer,
} from "../../src/index.ts";

const ok = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

test("a message holds one or several notes, with words or with a version he takes", () => {
  const sent = (...notes: object[]) => ok(RoomMessageRequest, { film: "lio", id: "s-1", notes });
  const at = { step: "cut", idea: "a-1-b" };
  assert.ok(sent({ text: "Slower" }, { text: "Louder", range: [1, 2], part: "music" }));
  assert.ok(sent({ at: { ...at, use: true } }));
  assert.ok(sent({ text: "Same here", time: 1, also: [{ time: 4 }] }));
  assert.equal(sent(), false);
  assert.equal(sent({ text: " " }), false);
  assert.equal(sent({ at }), false, "a version without a word says nothing");
  assert.equal(sent({ text: "Louder", part: "music" }), false, "a sound needs its place");
  assert.ok(
    sent({ text: "Louder", time: 3, part: "voice" }, { text: "x", time: 3, part: "picture" }),
  );
  assert.equal(sent({ text: "Same", also: [{ time: 4 }] }), false, "no first place");
  const region = { x: 1, y: 1, w: 9, h: 9 };
  const bare = RoomMessageRequest.safeParse({
    ...{ film: "lio", id: "s-1", notes: [{ text: "Here", time: 1, region }] },
  });
  assert.match(bare.error?.issues[0]?.message ?? "", /what it is on: "at", such as/);
  const picture = { time: 4, picture: "a.jpg" };
  assert.equal(sent({ text: "Same", time: 1, also: [picture] }), false, "the engine makes it");
  assert.equal(ok(RoomNoteRequest, { film: "lio", text: "x", part: "music" }), false);
});

test("ideas come in twos or threes, and say both ends of their stretch or none", () => {
  const idea = (id: string, more = {}) => ({ id, title: "Thin bones", file: "a.mp4", ...more });
  assert.ok(ok(IdeasFile, [idea("a", { from: 11, to: 16 }), idea("b", { suggested: true })]));
  assert.equal(ok(IdeasFile, [idea("a")]), false);
  assert.equal(
    ok(
      IdeasFile,
      ["a", "b", "c", "d"].map((id) => idea(id)),
    ),
    false,
  );
  assert.equal(ok(IdeasFile, [idea("a", { from: 11 }), idea("b")]), false);
  assert.equal(ok(IdeasFile, [idea("a", { from: 16, to: 11 }), idea("b")]), false);
  assert.ok(ok(Idea, { ...idea("a-1-a"), w: 720, h: 1280, seconds: 5, sound: false }));
});

test("an answer has words", () => {
  const said = { id: "a-1", step: "cut", at: "2026-12-29T10:00:00Z", by: "fv-director" };
  assert.ok(ok(TeamAnswer, { ...said, words: "Yes.", note: "n-1", round: 2, now: true }));
  assert.equal(ok(TeamAnswer, { ...said, words: " " }), false);
});

test("a sheet takes the parts of its sound, scenes of two words, and takes to choose from", () => {
  const sheet = (more: object) => ok(Sheet, { say: "x", ...more });
  assert.ok(sheet({ sounds: { voice: "film/voice.wav" } }));
  assert.equal(sheet({ sounds: { song: "film/song.wav" } }), false);
  assert.ok(sheet({ scenes: [{ title: "Old gang", from: 0, to: 6 }] }));
  assert.equal(sheet({ scenes: [{ title: "The old gang", from: 0, to: 6 }] }), false);
  assert.equal(sheet({ scenes: [{ title: "Gang", from: 6, to: 6 }] }), false);
  const take = (id: string) => ({ id, title: "Deep", file: `${id}.wav`, part: "voice" });
  const lines = [{ text: "A rat.", from: 0, to: 1.2 }];
  assert.ok(sheet({ takes: [{ ...take("a"), lines }, take("b")] }));
  assert.equal(sheet({ takes: [take("a")] }), false);
});

test("a note from before the messages still reads", () => {
  const old = {
    ...{ id: "n-1", kind: "range", text: "Louder", state: "ready", to: "team" },
    where: { range: [1, 2], part: "music", at: { step: "cut", round: 1 } },
    ...{ reply: "Louder now.", read: "2026-12-01T10:00:00Z" },
  };
  assert.deepEqual(Note.parse(old), old);
});
