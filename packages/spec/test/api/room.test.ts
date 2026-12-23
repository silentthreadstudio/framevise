import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  ROOM_ORIGIN,
  ROOM_TEXT_MAX,
  RoomDecideRequest,
  RoomEvent,
  RoomFilmSummary,
  RoomNoteRequest,
  RoomSubmission,
} from "../../src/index.ts";

const ok = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

describe("room API", () => {
  test("the room's origin is its app scheme", () => {
    assert.equal(ROOM_ORIGIN, "framevise-room://app");
  });

  test("a note names its film and has text to read; the engine gives the id and kind", () => {
    const note = { film: "toy", text: "two\nlines" };
    assert.ok(ok(RoomNoteRequest, note));
    assert.ok(ok(RoomNoteRequest, { ...note, time: 0, range: [2, 2], format: "9x16" }));
    for (const bad of [
      { text: "t" },
      { film: "toy" },
      { ...note, text: " \n" },
      { ...note, time: -1 },
      { ...note, range: [2, 1] },
      { ...note, format: "4x3" },
      { ...note, id: "n1" },
      { ...note, kind: "text" },
      { ...note, text: "a".repeat(ROOM_TEXT_MAX + 1) },
      { ...note, region: { x: 0, y: 0, w: 1, h: 1 } },
    ]) {
      assert.equal(ok(RoomNoteRequest, bad), false, JSON.stringify(bad));
    }
  });

  test("a decision is named by its URL, so its body holds no gate id", () => {
    assert.ok(ok(RoomDecideRequest, { verdict: "changes", note: "no", pick: "a" }));
    assert.equal(ok(RoomDecideRequest, { gate_id: "toy.look", verdict: "approve" }), false);
  });

  test("a submission may carry a digest of what it does not list, or none", () => {
    const listed = { files: [], truncated: false };
    assert.ok(ok(RoomSubmission, listed));
    assert.ok(ok(RoomSubmission, { ...listed, material: "a1" }));
    assert.equal(ok(RoomSubmission, { ...listed, material: 1 }), false);
  });

  test("an event names its film", () => {
    const job = { id: "j", kind: "render", status: "done" };
    assert.ok(ok(RoomEvent, { type: "job", seq: 1, film: "toy", job }));
    assert.equal(ok(RoomEvent, { type: "job", seq: 1, job }), false);
  });
});

describe("a listed film", () => {
  const film = {
    film: "toy",
    title: "The toy",
    mode: "film",
    stage: "research",
    gate: null,
    job: null,
    approvals: { done: 0, of: 1, now: "research", steps: [{ id: "research", approved: false }] },
  };

  test("says its title and its approvals", () => {
    assert.ok(ok(RoomFilmSummary, film));
    assert.ok(
      ok(RoomFilmSummary, { ...film, approvals: { done: 0, of: 0, now: null, steps: [] } }),
    );
    for (const bad of [
      { ...film, title: "" },
      { ...film, title: undefined },
      { ...film, approvals: undefined },
      { ...film, approvals: { ...film.approvals, done: -1 } },
      { ...film, approvals: { ...film.approvals, of: 1.5 } },
      { ...film, approvals: { ...film.approvals, now: "Not A Slug" } },
    ]) {
      assert.equal(ok(RoomFilmSummary, bad), false, JSON.stringify(bad));
    }
  });
});
