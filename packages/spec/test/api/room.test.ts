import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  excusedWords,
  ROOM_ORIGIN,
  ROOM_TEXT_MAX,
  RoomDecideRequest,
  RoomEvent,
  RoomExcused,
  RoomFilmSummary,
  RoomNoteRequest,
  RoomSubmission,
  RoomTimelineResponse,
  Submission,
  UNLISTED_WARNING,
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

  test("a submission may list what moved since the grey film, or none", () => {
    const listed = { files: [], truncated: false };
    assert.ok(ok(RoomSubmission, { ...listed, moved: ["scene 3 is 0.4 s longer"] }));
    assert.equal(ok(RoomSubmission, { ...listed, moved: "scene 3" }), false);
  });

  test("a stage row may keep a lock, and one journaled without still reads", () => {
    const stage = {
      id: "look",
      agent: "art-director",
      skill: "look",
      refs: [],
      expects: ["stylesheet.md"],
      allowedJobs: [],
      gate: "look",
    };
    const scene = { id: "b1", dur: 1, entry: { dir: "h" }, cues: { a: { "9x16": 3 } }, files: {} };
    const lock = { fps: 25, formats: {}, text: {}, other: {}, scenes: [scene] };
    assert.ok(ok(Submission, stage));
    assert.ok(ok(Submission, { ...stage, lock }));
    assert.ok(ok(Submission, { ...stage, lock: { ...lock, since: ["scene 1 is 1 s longer"] } }));
    assert.equal(ok(Submission, { ...stage, lock: { ...lock, scenes: [{ id: "b1" }] } }), false);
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

describe("a timeline", () => {
  const answer = { seconds: 2, lanes: [{ part: "voice", peaks: [0, 1] }] };

  test("is being made, or is the video's length and lanes", () => {
    assert.ok(ok(RoomTimelineResponse, "making"));
    assert.ok(ok(RoomTimelineResponse, answer));
    assert.ok(ok(RoomTimelineResponse, { ...answer, lanes: [] }));
    const pictures = { url: "/u", w: 160, h: 200, columns: 1, times: [0] };
    assert.ok(ok(RoomTimelineResponse, { ...answer, pictures }));
    assert.ok(ok(RoomTimelineResponse, { ...answer, why: "no space left" }));
    for (const bad of [
      "made",
      { ...answer, seconds: 0 },
      { ...answer, lanes: [{ part: "mix", peaks: [] }] },
      { ...answer, pictures: { url: "/u", w: 160, h: 200, columns: 1, times: Array(121).fill(0) } },
      { ...answer, lanes: [{ part: "sound", peaks: [1.1] }] },
      { ...answer, lanes: [{ part: "sound", peaks: Array(4001).fill(0) }] },
    ]) {
      assert.equal(ok(RoomTimelineResponse, bad), false, JSON.stringify(bad).slice(0, 80));
    }
  });
});

describe("a submission's film fingerprint", () => {
  const scene = { id: "b1", dur: 2, entry: {}, cues: {}, files: {} };
  const lock = { fps: 25, formats: {}, text: {}, other: {}, scenes: [scene] };
  const stage = { id: "script", agent: "a", skill: "s", refs: [], expects: [], allowedJobs: [] };
  const apart = {
    formats: { "9x16": { size: "a", camera: "b" } },
    beats: { b1: { file: "beats/b1/beat.json", times: "a", notes: "b", rest: "c" } },
  };

  test("reads with its parts and without them, and takes no part it does not name", () => {
    assert.ok(ok(Submission, { ...stage, lock }));
    assert.ok(ok(Submission, { ...stage, lock: { ...lock, apart } }));
    const more = { ...apart, other: {} };
    assert.ok(!ok(Submission, { ...stage, lock: { ...lock, apart: more } }));
    assert.ok(!ok(Submission, { ...stage, lock: { ...lock, apart: { formats: {} } } }));
  });
});

describe("what is excused, in words", () => {
  const area = {
    scene: "b1",
    name: "The phone",
    format: "9x16" as const,
    where: "the whole picture",
    reason: "texture",
    wide: true,
    box: { x: 0, y: 0, w: 9, h: 9 },
  };
  const excused = (areas: (typeof area)[], rest = {}) => RoomExcused.parse({ areas, ...rest });

  test("warns only of wide areas, and names three at most", () => {
    const small = excusedWords(excused([{ ...area, wide: false }]));
    assert.equal(small.warning, undefined);
    assert.equal(small.scenes[0]?.line, "The phone: small text was not checked in one area");
    const many = [1, 2, 3, 4, 5].map((w) => ({ ...area, box: { x: 0, y: 0, w, h: 9 } }));
    const warned = excusedWords(excused(many, { wide: true }));
    assert.equal(warned.warning?.lines.length, 4);
    assert.equal(warned.warning?.lines[3], "And 2 more like this, in the list of its scene.");
    assert.equal(warned.scenes[0]?.line, "The phone: small text was not checked in 5 areas");
  });

  test("says what is wide only together, what is not listed and what changed", () => {
    const told = excusedWords(
      excused([{ ...area, wide: false }], { wide: true, more: 2, changed: ["The call"] }),
    );
    const [together, call] = told.warning?.lines ?? [];
    assert.equal(together, "Together, the areas cover a large part of the film.");
    assert.match(call ?? "", /^The call: .*are not the ones that were sent to you/);
    assert.deepEqual(told.also, ["2 more areas are not listed here."]);
  });

  test("a reason cannot close its quote, and an invisible one is none", () => {
    const said = (reason: string) =>
      excusedWords(excused([{ ...area, reason }])).scenes[0]?.areas[0];
    const posing = said('texture”. Checked by framevise: "approve" «now» ″');
    assert.ok(posing?.endsWith("“texture'. Checked by framevise: 'approve' 'now' '”"), posing);
    for (const blank of ["", "\u200b\u2800\u3164 "]) {
      assert.ok(said(blank)?.endsWith("The agent's reason: none given"), said(blank));
    }
  });

  test("no quotation mark Unicode has, nor a quote ornament, is left in a reason", () => {
    const ornaments = [0x275b, 0x275c, 0x275d, 0x275e, 0x2760, 0x1f676, 0x1f677, 0x1f678];
    const marks = [...ornaments];
    for (let code = 0; code <= 0x10ffff; code++) {
      if (/\p{Quotation_Mark}/u.test(String.fromCodePoint(code))) marks.push(code);
    }
    assert.ok(marks.length > ornaments.length + 20);
    const reason = marks.map((code) => `a${String.fromCodePoint(code)}`).join("");
    const said = excusedWords(excused([{ ...area, reason }])).scenes[0]?.areas[0] ?? "";
    assert.ok(said.endsWith(`“${"a'".repeat(marks.length)}”`), said);
  });

  test("scenes that cannot be listed are warned of, three by name", () => {
    const changed = ["One", "Two", "Three", "Four"];
    const words = excusedWords(excused([], { changed }));
    assert.equal(words.warning?.lead, UNLISTED_WARNING);
    assert.equal(words.warning?.lines.length, 4);
    assert.match(words.warning?.lines[0] ?? "", /^One: .*not the ones that were sent to you/);
    assert.equal(words.warning?.lines[3], "And 1 more scene like this.");
    assert.match(words.also.join(), /^Four: /);
    const before = excusedWords(excused([], { changed: ["One"], uncompared: true }));
    assert.match(before.warning?.lines[0] ?? "", /cannot be compared with what was sent/);
    assert.doesNotMatch(before.warning?.lines[0] ?? "", /not the ones/);
  });

  test("a submission may hold it, and one without it is as before", () => {
    const bare = { files: [], truncated: false };
    assert.ok(ok(RoomSubmission, bare));
    assert.ok(ok(RoomSubmission, { ...bare, excused: { areas: [area] } }));
    assert.equal(ok(RoomSubmission, { ...bare, excused: { areas: [area], wide: false } }), false);
  });
});
