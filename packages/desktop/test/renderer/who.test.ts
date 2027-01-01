/** The two short lines at the top right: who works on a film, and never more than is known. */
import { describe, expect, test } from "bun:test";
import type { RoomFilmResponse, RoomHelper, RoomWork } from "@framevise/spec";
import {
  framesOf,
  phraseOf,
  type Small,
  smallOf,
} from "../../src/renderer/features/steps/team/moves.ts";
import { TEAM } from "../../src/renderer/features/steps/team/team.ts";
import { nobodyWorks, whoLines, whoOf } from "../../src/renderer/features/steps/who.ts";

const NOW = Date.parse("2026-12-20T20:00:00.000Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const film = { stage: "looks", gate: null, job: null };
const helper = (agent: string, task: string, minutes: number): RoomHelper => ({
  ...{ id: agent, agent, task, since: ago(minutes), state: "working" },
});
const work = (helpers: RoomHelper[], director: RoomWork["director"] = "away") =>
  ({ gates: [], work: { director, helpers, files: [] } }) as unknown as RoomFilmResponse;

describe("who works", () => {
  const minutes = 60_000;

  test("one is named with his task, and with his minutes once they are worth a word", () => {
    const one = work([helper("fv-animator", "The peck", 23)]);
    expect(whoLines(film, one, NOW)).toEqual({
      state: "working",
      bold: "The Animator works on the Look",
      line: "The peck",
      time: ", for 23 minutes",
    });
    expect(whoLines(film, one, NOW - 19 * minutes).time).toBeUndefined();
  });

  test("several are named, each in the place he came to, and none that is back", () => {
    // The engine lists the last one called first.
    const all = work([
      helper("fv-sound-maker", "The peck", 2),
      { ...helper("fv-viewer", "Old", 20), state: "back" },
      helper("fv-animator", "Look one", 12),
    ]);
    const said = whoLines(film, all, NOW);
    expect(said.bold).toBe("The Animator and the Sound maker work on the Look");
    expect(said.line).toBe("Look one, The peck");
    const two = work([helper("fv-animator", "Two", 1), helper("fv-animator", "One", 2)]);
    expect(whoLines(film, two, NOW).bold).toBe("Two Animators work on the Look");
  });

  test("with no name known it is the Director", () => {
    const said = whoLines(film, work([], "working"), NOW);
    expect([said.bold, said.line, said.time]).toEqual([
      "The Director works on the Look",
      "Makes the looks",
      undefined,
    ]);
    const other = whoOf(film, work([helper("general-purpose", "Reads", 1)]).work);
    expect(other?.workers.map(({ name, task }) => [name, task])).toEqual([["Director", "Reads"]]);
  });

  test("it is his turn, nobody works, or nothing is known", () => {
    const gate = { gate_id: "a.looks", stage: "looks", status: "pending" } as const;
    expect(whoLines({ ...film, gate }, undefined, NOW).bold).toBe("Your turn");
    expect(whoLines({ ...film, away: true }, undefined, NOW)).toMatchObject({
      ...{ bold: "Nobody works on it now", line: "Write “go on” in Claude Code" },
    });
    const who = { state: "unheard", since: ago(0), host: "opencode", stopped: "Limit." } as const;
    expect(whoLines({ ...film, away: true, who }, undefined, NOW)).toMatchObject({
      ...{ bold: "The Director had to stop", line: "Write “go on” in OpenCode" },
    });
    expect(nobodyWorks(who)).toBe(
      "The Director had to stop. OpenCode says: “Limit.” Once that is solved, write “go on” there.",
    );
    expect(whoLines(film, undefined, NOW)).toMatchObject({
      ...{ state: "unknown", bold: "The team has it", line: "Makes the looks" },
    });
    expect(whoLines({ ...film, stage: null }, undefined, NOW).bold).toBe("Your film is done");
  });

  test("an engine that tells it is believed, and a silence is no alarm", () => {
    const who = { state: "unheard", since: ago(9) } as const;
    const helps = work([helper("fv-animator", "The peck", 23)]);
    expect(whoOf({ ...film, who }, helps.work)?.state).toBe("unheard");
    const unknown = (n: number) => ({ ...film, who: { state: "unknown", since: ago(n) } as const });
    expect(whoLines(unknown(4), undefined, NOW).bold).toBe("The team has it");
    expect(whoLines(unknown(9), undefined, NOW).bold).toBe("Nobody works on it now");
    // Somebody is known to work: that is said, whatever was last heard of the Director.
    expect(whoLines(unknown(9), helps, NOW).bold).toBe("The Animator works on the Look");
  });
});

describe("how they move", () => {
  test("a phrase begins and ends at rest, in order, by transform and opacity alone", () => {
    const small: Small[] = ["blink", "look", "stroke"];
    const all = TEAM.flatMap(({ id }) =>
      [phraseOf(id), ...small.map((one) => smallOf(id, one))].map((phrase) => ({ id, phrase })),
    );
    for (const { id } of TEAM) expect(phraseOf(id).rest).toBeGreaterThan(1.5);
    for (const { id, phrase } of all) {
      const { seconds, tracks } = phrase;
      for (const track of tracks) {
        const frames = framesOf(track, id, seconds);
        const offsets = frames.map(({ offset }) => offset ?? -1);
        expect([id, track[0], offsets]).toEqual([id, track[0], offsets.toSorted((a, b) => a - b)]);
        expect(offsets.at(0)).toBe(0);
        expect(offsets.at(-1)).toBe(1);
        // The large phrase brings strokes and sounds that go by themselves.
        if (phrase !== phraseOf(id)) expect(frames.at(-1)?.transform).toBe(frames[0]?.transform);
        const [last] = track.slice(-1) as [[number, unknown]];
        expect(last[0]).toBeLessThanOrEqual(seconds);
        for (const frame of frames) {
          const moved = Object.keys(frame).filter((key) => key !== "offset" && key !== "easing");
          expect(["transform", "opacity"]).toContain(moved.join());
        }
      }
    }
  });
});
