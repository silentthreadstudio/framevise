/** One rule: what the person did belongs to what was on screen when they did it. */
import { describe, expect, test } from "bun:test";
import type { RoomFilmResponse } from "@framevise/spec";
import {
  type Draft,
  moveAside,
  putBack,
  settle,
  stampOf,
} from "../../../src/renderer/shared/review/draft.ts";

const gate = (lines: string, bytes = 1, decisions = 0): RoomFilmResponse => ({
  film: "f",
  mode: "film",
  stage: "concept",
  gates: [
    {
      gate: { gate_id: "f.concept", stage: "concept", status: "pending" },
      options: [{ id: "paper", line: lines }],
      submission: {
        files: [{ path: "concepts.md", kind: "document", bytes }],
        truncated: false,
      },
    },
  ],
  decisions: Array.from({ length: decisions }, () => ({
    gate_id: "f.concept",
    decision: { verdict: "changes" as const, at: "2026-01-01T00:00:00.000Z" },
  })),
  notes: [],
  jobs: [],
});

const first = stampOf(gate("Cut paper"), "f.concept");
const written: Draft = {
  on: first,
  pick: "paper",
  note: "Ship the paper one.",
  notes: [
    {
      key: "k",
      moment: "a",
      format: "16x9",
      time: 2,
      region: { x: 1, y: 2, w: 3, h: 4 },
      text: "The horizon is wrong.",
    },
  ],
  open: {
    moment: "a",
    format: "9x16",
    text: "Half a thought",
    fields: { x: "", y: "", w: "", h: "" },
  },
  earlier: [],
};

describe("the stamp of what is on screen", () => {
  test("changes with the round, an option and a file", () => {
    const others = [gate("Cut paper", 1, 1), gate("Photoreal"), gate("Cut paper", 2)];
    for (const other of others) expect(stampOf(other, "f.concept")).not.toBe(first);
    expect(stampOf(gate("Cut paper"), "f.concept")).toBe(first);
  });

  test("changes with what counts behind the pictures, and reads as before without it", () => {
    const behind = (material: string) => {
      const detail = gate("Cut paper");
      const submission = detail.gates[0]?.submission;
      if (submission) submission.material = material;
      return stampOf(detail, "f.concept");
    };
    expect(new Set([first, behind("a"), behind("b")]).size).toBe(3);
  });

  test("changes with what the critic said, at the same file size", () => {
    const said = (by: "author" | "critic", why: string) => {
      const detail = gate("Cut paper");
      const submission = detail.gates[0]?.submission;
      if (!submission) throw new Error("no fixture");
      submission.critics = [{ id: "paper", by, failed: [{ question: "real", why }] }];
      return stampOf(detail, "f.concept");
    };
    const unread = gate("Cut paper");
    if (unread.gates[0]?.submission) unread.gates[0].submission.criticsUnreadable = true;
    const stamps = [first, said("author", "aaa"), said("critic", "aaa"), said("author", "bbb")];
    expect(new Set([...stamps, stampOf(unread, "f.concept")]).size).toBe(5);
  });
});

describe("a draft", () => {
  test("stays as it was left while the same version is on screen", () => {
    expect(settle(written, first)).toEqual({ ...written, next: 0 });
  });

  test("loses the pick and sends none of an earlier version's words", () => {
    const next = settle(written, "next");
    expect(next).toMatchObject({ on: "next", note: "", notes: [] });
    expect(next.pick).toBeUndefined();
    expect(next.open).toBeUndefined();
    expect(next.earlier.map((e) => e.text)).toEqual([
      "Ship the paper one.",
      "The horizon is wrong.",
      "Half a thought",
    ]);
    // A kept note holds its key, so one on its way is still found.
    expect(next.earlier[1]?.key).toBe("k");
  });

  test("takes words back only when the person puts them, without the old region", () => {
    const next = settle(written, "next");
    const [note, still] = next.earlier;
    expect(putBack(next, note?.key ?? "").note).toBe("Ship the paper one.");
    expect(putBack(next, still?.key ?? "", 7).notes).toEqual([
      { key: "k", moment: "a", format: "16x9", time: 7, text: "The horizon is wrong." },
    ]);
  });

  test("keeps earlier words through further versions", () => {
    expect(moveAside(settle(written, "next"), "next").earlier).toHaveLength(3);
    expect(settle(settle(written, "next"), "third").earlier).toHaveLength(3);
  });

  test("never gives two earlier words one id", () => {
    const say = (draft: Draft, note: string) => moveAside({ ...draft, note }, draft.on);
    const two = say(say(settle(null, "a"), "first"), "second");
    const kept = { ...two, earlier: two.earlier.slice(1) };
    const ids = say(kept, "third").earlier.map((e) => e.key);
    expect(new Set(ids).size).toBe(2);
  });

  test("stored before versions were stamped is earlier words too", () => {
    const old = { note: "Old words", pick: "paper", notes: [] };
    expect(settle(old, first)).toMatchObject({ note: "", earlier: [{ text: "Old words" }] });
    expect(settle(null, first)).toEqual({ on: first, note: "", notes: [], earlier: [], next: 0 });
  });
});
