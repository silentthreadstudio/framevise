/** A decision goes out only on what is still offered. */
import { describe, expect, test } from "bun:test";
import type { RoomDecideRequest, RoomFilmResponse, RoomNoteRequest } from "@framevise/spec";
import { type Draft, stampOf } from "../../../src/renderer/features/gate-board/draft.ts";
import { Changed, send } from "../../../src/renderer/features/gate-board/send.ts";
import type { RoomClient } from "../../../src/renderer/shared/engine/index.ts";

const detail: RoomFilmResponse = {
  film: "f",
  mode: "film",
  stage: "concept",
  gates: [
    {
      gate: { gate_id: "f.concept", stage: "concept", status: "pending" },
      options: [{ id: "paper", line: "Paper" }],
      submission: { files: [{ path: "c.md", kind: "document", bytes: 1 }], truncated: false },
    },
  ],
  decisions: [],
  notes: [],
  jobs: [],
};
const draft: Draft = {
  on: stampOf(detail, "f.concept"),
  note: " Go. ",
  pick: "paper",
  notes: [{ key: "k", moment: "a", format: "16x9", text: "small" }],
  earlier: [{ key: "e", text: "never sent" }],
};

async function sendWith(change: Partial<Draft>) {
  const sent: (RoomNoteRequest | RoomDecideRequest | string)[] = [];
  const client = {
    film: async () => detail,
    note: async (request: RoomNoteRequest) => sent.push(request),
    decide: async (_: string, request: RoomDecideRequest) => sent.push(request),
  } as unknown as RoomClient;
  const done = send({
    client,
    film: "f",
    gateId: "f.concept",
    verdict: "approve",
    draft: { ...draft, ...change },
    sent: (key) => sent.push(key),
  });
  return { sent, done };
}

describe("sending a decision", () => {
  test("pins the still notes, then decides with the note and pick", async () => {
    const { sent, done } = await sendWith({});
    await done;
    expect(sent).toEqual([
      { film: "f", text: "a: small", format: "16x9" },
      "k",
      { verdict: "approve", note: "Go.", pick: "paper" },
    ]);
  });

  test("sends nothing when the offer changed since it was shown", async () => {
    const { sent, done } = await sendWith({ on: "an earlier one" });
    await expect(done).rejects.toThrow(Changed);
    expect(sent).toEqual([]);
  });

  test("sends nothing while a still note is open", async () => {
    const fields = { x: "", y: "", w: "", h: "" };
    const { sent, done } = await sendWith({
      open: { moment: "a", format: "16x9", text: "No!", fields },
    });
    await expect(done).rejects.toThrow("open");
    expect(sent).toEqual([]);
  });
});
