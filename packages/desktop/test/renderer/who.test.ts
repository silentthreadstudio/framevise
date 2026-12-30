/** The two short lines at the top right: who works on a film, and never more than is known. */
import { describe, expect, test } from "bun:test";
import type { RoomFilmResponse, RoomHelper, RoomWork } from "@framevise/spec";
import { whoLines, whoOf } from "../../src/renderer/features/steps/who.ts";

const NOW = Date.parse("2026-12-20T20:00:00.000Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const film = { stage: "looks", gate: null, job: null };
const helper = (agent: string, task: string, minutes: number): RoomHelper => ({
  ...{ agent, task, since: ago(minutes), state: "working" },
});
const work = (helpers: RoomHelper[], director: RoomWork["director"] = "away") =>
  ({ gates: [], work: { director, helpers, files: [] } }) as unknown as RoomFilmResponse;

describe("who works", () => {
  test("a helper is named with his task and his minutes, the others are counted", () => {
    const both = work([helper("fv-tester", "Look one", 30), helper("fv-animator", "The peck", 12)]);
    expect(whoLines(film, both, NOW)).toEqual({
      state: "working",
      bold: "At work: the animator and 1 more",
      line: "The peck",
      time: ", 12 minutes so far",
    });
  });

  test("the Director alone, and what the step is about", () => {
    const said = whoLines(film, work([], "working"), NOW);
    expect([said.bold, said.line, said.time]).toEqual([
      "At work: the Director",
      "Makes the looks",
      undefined,
    ]);
  });

  test("it is his turn, nobody listens, or nothing is known", () => {
    const gate = { gate_id: "a.looks", stage: "looks", status: "pending" } as const;
    expect(whoLines({ ...film, gate }, undefined, NOW).bold).toBe("Your turn");
    expect(whoLines({ ...film, away: true }, undefined, NOW)).toMatchObject({
      ...{ state: "unheard", bold: "Nobody is listening", line: "Write “go on” in the chat" },
    });
    expect(whoLines(film, undefined, NOW)).toMatchObject({
      ...{ state: "unknown", bold: "The team has it", line: "Nothing says who works now" },
    });
    expect(whoLines({ ...film, stage: null }, undefined, NOW).bold).toBe("Your film is done");
  });

  test("an engine that tells it is believed over what is read from the rest", () => {
    const who = { state: "unheard", since: ago(9) } as const;
    expect(whoOf({ ...film, who }, work([helper("fv-animator", "x", 1)]).work)?.state).toBe(
      "unheard",
    );
    const unknown = { state: "unknown", since: ago(9) } as const;
    expect(whoLines({ ...film, who: unknown }, undefined, NOW).line).toBe(
      "Last heard of 9 minutes ago",
    );
  });
});
