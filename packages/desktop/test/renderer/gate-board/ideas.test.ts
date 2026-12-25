import { describe, expect, test } from "bun:test";
import type { RoomFile } from "@framevise/spec";
import { ideaPictures, readIdeas } from "../../../src/renderer/shared/review/ideas.ts";
import {
  clock,
  doubt,
  fileTitle,
  formatName,
  ideaTitle,
  stepName,
  stepTitle,
} from "../../../src/renderer/shared/words.ts";

const option = {
  id: "paper",
  sentence: "Cut paper layers.",
  tension: "t",
  carrier: "c",
  grammar: "g",
  music: "m",
  material: [],
  technique: "t",
  medium: "m",
  bar: "b",
  limits: "l",
  drivenBy: "d",
};

describe("concept.json as the room reads it", () => {
  test("gives its ideas, one approved before feelings were asked for too", () => {
    expect(readIdeas(JSON.stringify({ options: [option] }))).toEqual([option]);
  });

  test.each(["{", "[]", '{"options":[]}', '{"options":[{"id":"paper"}]}'])("refuses %s", (text) => {
    expect(readIdeas(text)).toBeUndefined();
  });
});

describe("the pictures of an idea", () => {
  const file = (path: string, kind: RoomFile["kind"] = "image") => ({ path, kind, bytes: 1 });

  test("are those named for it, videos first", () => {
    const files = [
      file("sketches/paper.png"),
      file("sketches/paper-9x16.mp4", "video"),
      file("sketches/paper/strip.png"),
      file("sketches/paperboat.png"),
      file("sketches/ledger.png"),
      file("sketches/paper.md", "document"),
    ];
    expect(ideaPictures(files, "paper").map((f) => f.path)).toEqual([
      "sketches/paper-9x16.mp4",
      "sketches/paper.png",
      "sketches/paper/strip.png",
    ]);
  });
});

describe("the names the owner reads", () => {
  test("follow the seven approvals", () => {
    const steps = ["research", "concept", "animatic", "look", "styleframes", "beat", "film"];
    expect(steps.map(stepName)).toEqual([
      "Research",
      "Storyboard",
      "Animatic",
      "Look",
      "Style frames",
      "Motion test",
      "Film",
    ]);
    expect(stepTitle("animatic")).toBe("Approve the animatic");
    expect(stepTitle("colour-pass")).toBe("Approve: Colour pass");
  });

  test("give an id that only counts its number, and any other its words", () => {
    expect(["a", "2", "idea-3", "option-b"].map((id) => ideaTitle(id, 2))).toEqual(
      Array(4).fill("Idea 2"),
    );
    expect(ideaTitle("two-windows", 1)).toBe("Two windows");
  });

  test("name files, stills, formats, doubts and times without ids", () => {
    expect(fileTitle("concept.json")).toBe("The details as written");
    expect(fileTitle("styleframes/quay/4x5.png")).toBe("Quay, Upright 4:5");
    expect(fileTitle("research/tide-table.pdf")).toBe("Tide table");
    expect(formatName("1x1")).toBe("Square 1:1");
    expect(doubt("tension")).toBe("The critic doubts the tension");
    expect(clock(67.4)).toBe("1:07");
  });
});
