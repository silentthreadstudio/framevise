/** The strip of steps: whose turn the open one is, also while the team works on his comments. */
import { expect, test } from "bun:test";
import type { RoomFilmResponse, RoomFilmSummary } from "@framevise/spec";
import { renderToStaticMarkup } from "react-dom/server";
import { StepsBar } from "../../../src/renderer/app/StepsBar.tsx";

const turn = (state: "working" | "yours" | undefined, online = true) => {
  const film: RoomFilmSummary = {
    ...{ film: "lio", title: "Lío", mode: "film", stage: "looks", job: null, steps: true },
    gate: { gate_id: "lio.looks", stage: "looks", status: "pending" },
    approvals: { done: 0, of: 6, now: "looks", steps: [{ id: "looks", approved: false }] },
    ...(state ? { who: { state, since: "2026-12-30T10:00:00.000Z" } } : {}),
  };
  const html = renderToStaticMarkup(
    <StepsBar
      {...{ film, detail: undefined, here: "looks", online, waiting: 0 }}
      onFilms={() => {}}
      onOpen={() => {}}
    />,
  );
  expect(html).toContain('data-gate="lio.looks"');
  return /class="step-turn"[^>]*>([^<]*)</.exec(html)?.[1];
};

test("a step he wrote about is at work until it is shown again, and stays open to press", () => {
  expect(turn("yours")).toBe("Your turn");
  expect(turn("working")).toBe("At work");
  // Nothing says who works: a step that waits is his.
  expect(turn(undefined)).toBe("Your turn");
  expect(turn("working", false)).toBe("Your turn");
});

test("while the film grows its step counts the scenes that are ready, also where a gate waits", () => {
  const scene = { title: "a", from: 0, to: 1 };
  const html = (status: "pending" | "decided", shown = false) =>
    renderToStaticMarkup(
      <StepsBar
        film={{
          ...{ film: "lio", title: "Lío", mode: "film", stage: "cut", job: null, steps: true },
          gate: status === "pending" ? { gate_id: "lio.cut", stage: "cut", status } : null,
          approvals: { done: 5, of: 6, now: "cut", steps: [{ id: "cut", approved: false }] },
          who: { state: "working", since: "2026-12-30T10:00:00.000Z" },
        }}
        detail={
          {
            ...{ film: "lio", stage: "cut", notes: [], talk: [], decisions: [] },
            gates: [
              {
                gate: { gate_id: "lio.cut", stage: "cut", status },
                ...(shown ? { submission: { shown: { round: 1, media: [], sheet: {} } } } : {}),
              },
            ],
            work: {
              helpers: [],
              growing: {
                ...{ path: "g/1.mp4", seconds: 2 },
                scenes: [
                  { ...scene, state: "ready" },
                  { ...scene, state: "again" },
                  { ...scene, state: "sketch" },
                ],
              },
            },
          } as unknown as RoomFilmResponse
        }
        {...{ here: "cut", online: true, waiting: 0 }}
        onFilms={() => {}}
        onOpen={() => {}}
      />,
    );
  for (const status of ["pending", "decided"] as const) {
    expect(html(status)).toContain(">1 of 3 ready<");
    expect(html(status)).toContain(", with the team, 1 of 3 ready");
    expect(html(status)).not.toContain("Your turn");
  }
  expect(html("pending", true)).not.toContain("of 3 ready");
});
