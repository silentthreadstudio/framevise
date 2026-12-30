import { describe, expect, test } from "bun:test";
import type { RoomDecideRequest, RoomFilmResponse, SheetAnswer } from "@framevise/spec";
import { secondsOf } from "../../../src/renderer/features/steps/look/frames.tsx";
import { goesInto, mixSays, mixWords } from "../../../src/renderer/features/steps/mix.ts";
import { pickOf, yesWords } from "../../../src/renderer/features/steps/model.ts";
import { beside } from "../../../src/renderer/features/steps/watch/beside.ts";
import type { RoomClient } from "../../../src/renderer/shared/engine/index.ts";
import { type Draft, moveAside, stampOf } from "../../../src/renderer/shared/review/draft.ts";
import { send } from "../../../src/renderer/shared/review/send.ts";

const answers: SheetAnswer[] = [
  { id: "paper", title: "Cut paper", file: "a.mp4" },
  { id: "ink", title: "Ink pop", file: "b.mp4" },
  { id: "chalk", title: "Chalk", file: "c.mp4" },
];
const sheet = { say: "", answers };
const draft: Draft = { on: "", note: "", notes: [], earlier: [] };

describe("a mix of looks", () => {
  test("is said on the button, on the page and on the video it comes from", () => {
    const mix = { movement: "ink" };
    expect(mixWords(answers, "paper", mix)).toBe("A with B’s movement");
    expect(mixSays(answers, "paper", mix)).toBe("Cut paper, that moves like Ink pop");
    expect(goesInto(answers, "paper", mix, 1)).toBe("Its movement goes into A");
    const more = { movement: "ink", letters: "chalk", colours: "chalk" };
    expect(mixWords(answers, "paper", more)).toBe(
      "A with B’s movement and C’s letters and colours",
    );
    expect(goesInto(answers, "paper", more, 2)).toBe("Its letters and colours go into A");
  });

  test("is nothing without a pick, or with parts of the picked one alone", () => {
    expect(mixWords(answers, undefined, { movement: "ink" })).toBeUndefined();
    expect(mixWords(answers, "ink", { movement: "ink" })).toBeUndefined();
    expect(mixSays(answers, "paper", { letters: "gone" })).toBeUndefined();
  });

  test("is on the yes, also beside notes, and a note alone picks nothing", () => {
    const note = { key: "n", at: { step: "looks" as const, answer: "ink" }, text: "Brighter." };
    const noted = { ...draft, marks: [note] };
    expect(pickOf("looks", sheet, noted)).toBeUndefined();
    const mixed = { ...noted, pick: "paper", mix: { movement: "ink" } };
    expect(yesWords("looks", sheet, mixed)).toBe("Yes, A with B’s movement");
    expect(moveAside(mixed, "another").mix).toBeUndefined();
  });

  test("travels with the answer, only what comes from another offered one", async () => {
    const detail: RoomFilmResponse = {
      film: "f",
      mode: "film",
      stage: "looks",
      gates: [
        {
          gate: { gate_id: "f.looks", stage: "looks", status: "pending" },
          options: answers.map(({ id, title }) => ({ id, line: title })),
        },
      ],
      decisions: [],
      notes: [],
      jobs: [],
    };
    const sent: RoomDecideRequest[] = [];
    const client = {
      film: async () => detail,
      decide: async (_: string, request: RoomDecideRequest) => sent.push(request),
    } as unknown as RoomClient;
    await send({
      ...{ client, film: "f", gateId: "f.looks", verdict: "approve", sent: () => {} },
      draft: {
        ...draft,
        on: stampOf(detail, "f.looks"),
        pick: "paper",
        mix: { movement: "ink", letters: "paper", colours: "gone" },
      },
    });
    expect(sent).toEqual([{ verdict: "approve", pick: "paper", mix: { movement: "ink" } }]);
  });
});

test("four seconds of a video, the last one just before its end", () => {
  expect(secondsOf(4)).toEqual([
    { second: 1, said: "0:01" },
    { second: 2, said: "0:02" },
    { second: 3, said: "0:03" },
    { second: 3.9, said: "0:04" },
  ]);
  expect(secondsOf(2).map(({ said }) => said)).toEqual(["0.5 s", "1.0 s", "1.5 s", "2.0 s"]);
});

test("two marks on one second lie beside each other, and the last stays on the line", () => {
  expect(beside([2, 2, 12], 12)).toEqual([
    `min(${(2 / 12) * 100}%, 100% - 64px)`,
    `min(max(${(2 / 12) * 100}%, ${(2 / 12) * 100}% + 32px), 100% - 32px)`,
    `min(max(100%, max(${(2 / 12) * 100}%, ${(2 / 12) * 100}% + 32px) + 32px), 100%)`,
  ]);
});
