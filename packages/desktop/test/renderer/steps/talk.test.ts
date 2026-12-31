import { expect, test } from "bun:test";
import type { Note, RoomFilmResponse, RoomTalk, TeamAnswer } from "@framevise/spec";
import { threadOf } from "../../../src/renderer/features/steps/comments.ts";
import { openOf, picksWait, takenOf, talkOf } from "../../../src/renderer/features/steps/talk.ts";

const at = "2026-01-01T10:00:00.000Z";
const note = (id: string, more: Partial<Note> = {}): Note =>
  ({
    ...{
      id,
      kind: "text",
      text: `words of ${id}`,
      state: "open",
      to: "team",
      sent: at,
      message: "s",
    },
    where: { at: { step: "cut", round: 1 } },
    ...more,
  }) as Note;
const answer = (id: string, more: Partial<TeamAnswer> = {}): RoomTalk => ({
  what: "answer",
  answer: { id, step: "cut", round: 1, at, by: "fv-director", words: `answer ${id}`, ...more },
});
const ideas = ["one", "two"].map((id) => ({ id, title: id, file: `${id}.mp4` }));

function film(notes: Note[], talk: RoomTalk[], came: unknown[] = [], round = 1) {
  const shown = (n: number) => ({
    shown: { round: n, media: [], sheet: { say: `round ${n}`, ...(n === round ? { came } : {}) } },
  });
  const detail = {
    film: "dot",
    stage: "cut",
    decisions: [],
    notes,
    talk,
    gates: [
      {
        gate: { gate_id: "dot.cut", stage: "cut", status: "pending" },
        submission: shown(round),
        earlier: Array.from({ length: round - 1 }, (_, i) => shown(i + 1)),
      },
    ],
  } as unknown as RoomFilmResponse;
  return talkOf({ detail, step: "cut", rounds: threadOf({ detail, step: "cut" }) });
}
const first: RoomTalk = { what: "shown", step: "cut", round: 1, say: "round 1", ask: "Good?" };

test("all of it stands in the order of time, and the question of the last round waits for him", () => {
  const said = film(
    [note("n-a", { read: at }), note("n-b")],
    [
      first,
      { what: "note", note: "n-a" },
      { what: "note", note: "n-b" },
      answer("a-1", { note: "n-a" }),
    ],
  );
  expect(said.map(({ key }) => key)).toEqual(["round-1", "n-a", "n-b", "a-1"]);
  expect(said[0]).toMatchObject({ last: true, shown: { ask: "Good?" } });
  expect(said[1]).toMatchObject({ comment: { state: "answered" }, tells: false });
  expect(said[2]).toMatchObject({ comment: { state: "sent" } });
  // Not right under its message, so it says which.
  expect(said[3]).toMatchObject({ to: 1, promised: undefined });
  expect(openOf(said)).toBe(1);
});

test("a promise is open until the round with what came of it, and says where it is seen", () => {
  const talk = [
    first,
    { what: "note", note: "n-a" } as const,
    answer("a-1", { note: "n-a", now: true }),
  ];
  const now = film([note("n-a", { read: at })], talk);
  expect(now.at(-1)).toMatchObject({ promised: { state: "now" }, to: undefined });
  expect(openOf(now)).toBe(1);
  const came = [{ note: "n-a", done: true, what: "Lower.", at: { time: 3 } }];
  const second: RoomTalk = { what: "shown", step: "cut", round: 2, say: "round 2" };
  const done = film([note("n-a", { read: at })], [...talk, second], came, 2);
  expect(done.find(({ key }) => key === "a-1")).toMatchObject({
    promised: { state: "done", what: "Lower.", at: { time: 3 } },
  });
  expect(openOf(done)).toBe(0);
  expect(done.filter((one) => one.kind === "shown").map(({ last }) => last)).toEqual([false, true]);
});

test("ideas are what was promised, and the one he took last is his", () => {
  const talk = [
    first,
    { what: "note", note: "n-a" } as const,
    answer("a-1", { note: "n-a", now: true }),
    answer("a-2", { note: "n-a", ideas }),
  ];
  const before = film([note("n-a", { read: at })], talk);
  expect(before.find(({ key }) => key === "a-1")).toMatchObject({ promised: undefined });
  expect(openOf(before)).toBe(0);
  expect(takenOf(ideas, before)).toBeUndefined();
  expect(picksWait(before)).toBe(true);
  const take = note("n-t", { where: { at: { step: "cut", round: 1, idea: "two", use: true } } });
  const after = film([note("n-a"), take], [...talk, { what: "note", note: "n-t" }]);
  expect(takenOf(ideas, after)).toBe("two");
  expect(picksWait(after)).toBe(false);
  expect(after.at(-1)).toMatchObject({ kind: "mine", idea: { title: "two" } });
});

test("an engine that keeps no talk still has what was said with each round", () => {
  const said = film([note("n-a", { reply: "It stays." })], [], [], 2);
  expect(said.map(({ key }) => key)).toEqual(["round-1", "n-a", "round-2"]);
  expect(said[1]).toMatchObject({ tells: true, comment: { what: "It stays." } });
});

test("a clip that tries several moments is asked about as a whole, unless the Director asks", () => {
  const asked = (scene: object, ask?: string) => {
    const sheet = { say: "", scenes: [{ title: "The dot", from: 0, to: 2, ...scene }] };
    const detail = {
      gates: [{ gate: { stage: "moment" }, submission: { shown: { round: 1, media: [], sheet } } }],
      talk: [{ what: "shown", step: "moment", round: 1, say: "", ...(ask ? { ask } : {}) }],
    } as unknown as RoomFilmResponse;
    const [one] = talkOf({ detail, step: "moment", rounds: [] });
    return one?.kind === "shown" ? one.shown.ask : "nothing shown";
  };
  expect(asked({ moment: 3 })).toBe("Do these moments work?");
  expect(asked({ moment: 3 }, "Do these three carry the film?")).toBe(
    "Do these three carry the film?",
  );
  expect(asked({})).toBeUndefined();
});
