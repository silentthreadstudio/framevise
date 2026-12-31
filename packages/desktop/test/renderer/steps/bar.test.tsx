/** The strip of steps: whose turn the open one is, also while the team works on his comments. */
import { expect, test } from "bun:test";
import type { RoomFilmSummary } from "@framevise/spec";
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
