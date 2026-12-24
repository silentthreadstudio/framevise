import { describe, expect, test } from "bun:test";
import type { RoomFile } from "@framevise/spec";
import {
  boardSubmission,
  playTogether,
  summary,
} from "../../../src/renderer/features/gate-board/Sketches.tsx";

const file = (path: string): RoomFile => ({ path, kind: "document", bytes: 1 });

describe("the files of the sketches", () => {
  test("of each idea's folder the board takes the video and the record", () => {
    const paths = [
      "concept.json",
      "sketches/paper.png",
      "sketches/paper/16x9.html",
      "sketches/paper/sketch.mp4",
      "sketches/paper/sketch.json",
      "sketches/paper/strip.png",
      "sketches/paper/.hyperframes/memory/brief.md",
      "sketches/gone/sketch.mp4",
    ];
    const submission = { files: paths.map(file), truncated: false };
    expect(boardSubmission(submission, ["paper"]).files.map((f) => f.path)).toEqual([
      "concept.json",
      "sketches/paper.png",
      "sketches/paper/sketch.mp4",
      "sketches/paper/sketch.json",
    ]);
  });

  test("the lengths are said only when every sketch has the one length", () => {
    expect(summary(3, [7, 7.04, 6.98])).toBe("Three sketches, seven seconds each, silent.");
    expect(summary(3, [5, 7, 7])).toBe("Three sketches, silent.");
    expect(summary(2, [6])).toBe("Two sketches, silent.");
  });
});

describe("playing all together", () => {
  test("starts none until every one stands on its first frame", async () => {
    const log: string[] = [];
    let settle = () => {};
    const video = (name: string, at: number) => {
      let time = at;
      return {
        seeking: false,
        get currentTime() {
          return time;
        },
        set currentTime(to: number) {
          time = to;
          log.push(`wind ${name}`);
        },
        pause: () => log.push(`pause ${name}`),
        play: () => Promise.resolve(void log.push(`play ${name}`)),
        addEventListener: (_: string, done: () => void) => {
          settle = done;
        },
      } as unknown as HTMLVideoElement;
    };
    const together = playTogether([video("a", 0), video("b", 3)]);
    await Promise.resolve();
    expect(log).toEqual(["pause a", "pause b", "wind b"]);
    settle();
    await together;
    expect(log.slice(3)).toEqual(["play a", "play b"]);
  });
});
