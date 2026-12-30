/** When he is told that a film waits for him, and when not. */
import { describe, expect, test } from "bun:test";
import type { RoomEvent, RoomFilmSummary, RoomTalk } from "@framevise/spec";
import type { Turn } from "../../src/preload/bridge.ts";
import { asks, waitsLine, watchTurns } from "../../src/renderer/app/turns.ts";
import type { ConnectionState, RoomClient } from "../../src/renderer/shared/engine/index.ts";

const OPENED = Date.parse("2026-01-01T12:00:00Z");
/** So many minutes after the window opened. */
const at = (minutes: number) => new Date(OPENED + minutes * 60_000).toISOString();

const shown = (step: "looks" | "cut", round: number, minutes: number): RoomTalk => ({
  ...{ what: "shown", step, round, at: at(minutes), say: "Look." },
});
const answer = (id: string, words: string, minutes: number, more = {}): RoomTalk => ({
  what: "answer",
  answer: { id, step: "looks", at: at(minutes), by: "fv-director", words, ...more },
});

/** An engine with one film, "Tide", as the window hears of it. */
function room(steps = true) {
  let state: ConnectionState = { status: "looking" };
  let epoch = 0;
  let changed = () => {};
  let hear: (event: RoomEvent) => void = () => {};
  const film = { gate: null as string | null, talk: [] as RoomTalk[] };
  const told: (Turn | null)[] = [];
  const client = {
    films: async () => [
      {
        ...{ film: "tide", title: "Tide", stage: "looks" },
        ...(steps ? { steps: true } : {}),
        gate: film.gate && { gate_id: `tide.${film.gate}`, stage: film.gate, status: "pending" },
      } as RoomFilmSummary,
    ],
    film: async () => ({ talk: film.talk }),
  } as unknown as RoomClient;
  const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
  watchTurns(
    {
      current: () => state,
      subscribe: (listener) => {
        changed = listener;
        return () => {};
      },
      onEvent: (listener) => {
        hear = listener;
        return () => {};
      },
    },
    (turn) => told.push(turn),
    OPENED,
  );
  return {
    film,
    /** The notifications, without the question of macOS. */
    told: () => told.flatMap((turn) => (turn ? [turn] : [])),
    asked: () => told.filter((turn) => turn === null).length,
    connect: async () => {
      state = { status: "online", client, epoch: ++epoch };
      changed();
      await settled();
    },
    lose: () => {
      state = { status: "offline", client };
      changed();
    },
    gate: async (status: "pending" | "decided" = "pending") => {
      const gate = { gate_id: `tide.${film.gate ?? "looks"}`, stage: film.gate ?? "looks", status };
      hear({ type: "gate", film: "tide", seq: 1, gate } as RoomEvent);
      await settled();
    },
    talk: async () => {
      const last = film.talk.at(-1);
      if (last?.what !== "answer") throw new Error("nothing was said");
      hear({ type: "talk", film: "tide", seq: 1, answer: last.answer });
      await settled();
    },
  };
}

const LOOK = {
  gateId: "tide.looks",
  title: "Tide",
  body: "The Look is ready. It’s your turn.",
};
const QUESTION = { ...LOOK, body: "The Director has a question. It’s your turn." };

describe("he is told", () => {
  test("of each round once, however often it is heard of", async () => {
    const { film, connect, gate, told } = room();
    await connect();
    film.gate = "looks";
    film.talk = [shown("looks", 1, 1)];
    await Promise.all([gate(), gate()]);
    expect(told()).toEqual([LOOK]);
    film.talk = [...film.talk, shown("looks", 2, 9)];
    await gate();
    await gate();
    expect(told()).toEqual([LOOK, LOOK]);
  });

  test("of a question, and not of what the Director only says", async () => {
    const { film, connect, talk, told } = room();
    await connect();
    film.talk = [answer("a-1", "The song comes next.", 1)];
    await talk();
    film.talk = [answer("a-2", "Brighter? I do it now.", 2, { now: true })];
    await talk();
    expect(told()).toEqual([]);
    film.talk = [answer("a-3", "Shall it be night?", 3)];
    await talk();
    await talk();
    expect(told()).toEqual([QUESTION]);
  });

  test("of what came while no engine answered", async () => {
    const { film, connect, lose, told } = room();
    await connect();
    lose();
    film.talk = [answer("a-1", "Shall it be night?", 3)];
    await connect();
    await connect();
    expect(told()).toEqual([QUESTION]);
  });

  test("of an earlier film's step in the words it has there", async () => {
    const { film, connect, gate, told } = room(false);
    await connect();
    film.gate = "styleframes";
    await gate();
    await gate();
    const line = { gateId: "tide.styleframes", title: "Tide" };
    const first = { ...line, body: "Approve the style frames. It’s your turn." };
    expect(told()).toEqual([first]);
    film.gate = null;
    await gate("decided");
    film.gate = "styleframes";
    await gate();
    expect(told()).toEqual([first, first]);
  });
});

describe("he is not told", () => {
  for (const steps of [true, false]) {
    test(`of what waited when the window opened${steps ? "" : ", in an earlier film"}`, async () => {
      const { film, connect, gate, told } = room(steps);
      film.gate = "looks";
      film.talk = [shown("looks", 1, -30)];
      await connect();
      await gate();
      expect(told()).toEqual([]);
    });
  }

  test("of a round that he opens again himself", async () => {
    const { film, connect, gate, told } = room();
    film.talk = [shown("looks", 1, -30)];
    await connect();
    film.gate = "looks";
    await gate();
    expect(told()).toEqual([]);
  });

  test("of a round that has its answer by the time it is read", async () => {
    const { film, connect, gate, told } = room();
    await connect();
    film.talk = [shown("looks", 1, 1)];
    await gate();
    film.gate = "looks";
    await gate();
    expect(told()).toEqual([]);
  });
});

test("macOS asks once whether the app may, before anything waits", async () => {
  const { asked, connect, told } = room();
  await connect();
  await connect();
  expect(asked()).toBe(1);
  expect(told()).toEqual([]);
});

test("the words name the step as the app does", () => {
  expect(waitsLine("intent")).toBe("Intent is ready. It’s your turn.");
  expect(waitsLine("moment")).toBe("The Big moment is ready. It’s your turn.");
  expect(waitsLine("cut")).toBe("The Film is ready. It’s your turn.");
  const ideas = [{ id: "a", title: "One", file: "a.png" }];
  expect(asks({ words: "Two ways to do it.", ideas })).toBe(true);
});
