/** How the films and the tools stand on their screens: what is first, what is said, what is found. */
import { describe, expect, test } from "bun:test";
import type { RoomFilmResponse, RoomFilmSummary, Tool } from "@framevise/spec";
import { questionFor } from "../../../src/renderer/features/steps/explore/regions.ts";
import { faceOf, plainly } from "../../../src/renderer/features/steps/home/face.ts";
import { readyLine } from "../../../src/renderer/features/steps/home/host.ts";
import { found, listed, says } from "../../../src/renderer/features/steps/home/listed.ts";
import {
  cutInTwo,
  firstOf,
  missingNeeded,
  shownTools,
  says as toolSays,
} from "../../../src/renderer/features/steps/tools/model.ts";

const film = (slug: string, over: Partial<RoomFilmSummary> = {}): RoomFilmSummary => ({
  ...{ film: slug, title: slug, mode: "film", stage: "looks", gate: null, job: null },
  approvals: { done: 0, of: 6, now: "looks", steps: [] },
  steps: true,
  ...over,
});
const gate = (slug: string, stage: string) => ({
  gate_id: `${slug}.${stage}`,
  stage,
  status: "pending" as const,
});

describe("all films", () => {
  const all = listed(
    [
      film("medio", { stage: null }),
      film("deep", { job: { id: "j", kind: "page-film", status: "running" } }),
      film("lio", { title: "Lío", stage: "cut", gate: gate("lio", "cut") }),
      film("still", { away: true }),
      film("quiet"),
    ],
    [{ name: "lost", why: "Its folder is gone." }],
  );

  test("stand as waiting for him, then being made, then done, then what cannot be opened", () => {
    expect(all.map((one) => `${one.title}: ${says(one)}`)).toEqual([
      "Lío: Your turn: Film",
      "deep: Being made: Look",
      "quiet: With the team: Look",
      "still: Stopped: Look",
      "medio: Done",
      "lost: Cannot be opened",
    ]);
    expect(all.map((one) => one.gateId)).toEqual([
      "lio.cut",
      "deep.looks",
      "quiet.looks",
      "still.looks",
      "medio.cut",
      undefined,
    ]);
  });

  test("an older film is opened at its gate alone", () => {
    const [old] = listed([film("boats", { steps: undefined, stage: "concept" })]);
    expect(old?.gateId).toBeUndefined();
  });

  test("a later version is called by its number", () => {
    const two = listed([
      film("bread", { title: "Bread", stage: null }),
      film("bread-2", { after: "bread" }),
    ]);
    expect(two.map(({ title }) => title)).toContain("Version 2 of Bread");
  });

  test("are found by the words of their name, whatever their marks", () => {
    expect(found(all, "lio").map(({ title }) => title)).toEqual(["Lío"]);
    expect(found(all, "a film about ice")).toEqual([]);
    expect(found(all, "  ")).toHaveLength(6);
  });

  test("the line for the chat is one line", () => {
    expect(readyLine(" why ice\n floats ")).toBe("Make a video with framevise: why ice floats");
  });

  test("a film's face is the newest thing shown that is there", () => {
    const detail = {
      film: "lio",
      mode: "film",
      stage: "cut",
      decisions: [],
      notes: [],
      jobs: [],
      gates: [
        {
          gate: gate("lio", "intent"),
          submission: {
            files: [],
            truncated: false,
            shown: {
              round: 1,
              media: [{ path: "a.svg", w: 160, h: 90 }],
              sheet: {
                say: "A website builder that starts from your **mess**.",
                format: "9x16",
                rows: [{ name: "Length", value: "42 seconds" }],
                pictures: [{ title: "One", file: "a.svg" }],
              },
            },
          },
        },
        {
          gate: gate("lio", "looks"),
          submission: {
            files: [],
            truncated: false,
            shown: {
              round: 2,
              // The clip of the look is not made yet.
              media: [],
              sheet: { say: "", answers: [{ id: "a", title: "A", file: "a.mp4" }] },
            },
          },
        },
      ],
    } as unknown as RoomFilmResponse;
    expect(faceOf(detail, (path, rev) => `${path}?${rev}`)).toEqual({
      src: "a.svg?1",
      ratio: 160 / 90,
      say: "A website builder that starts from your mess.",
      shape: "42 seconds, for phones.",
    });
  });

  test("long words are cut after a sentence", () => {
    const long = `${"A sentence that says enough about it. ".repeat(3)}And ${"more ".repeat(30)}.`;
    expect(plainly(long).length).toBeLessThanOrEqual(150);
    expect(plainly(long)).toEndWith(".");
  });
});

describe("the tools", () => {
  const tool = (id: Tool["id"], over: Partial<Tool> = {}): Tool => ({
    ...{ id, name: id, does: "It does.", need: "needed", licence: "MIT" },
    ...{ site: "https://example.org/", state: "ready" },
    ...over,
  });

  test("hide those that are shown only while missing, and begin where something is wrong", () => {
    const all = [
      tool("ffmpeg", { state: "missing" }),
      tool("voices", { need: "voice", state: "missing" }),
      tool("uv", { onlyWhenMissing: true }),
    ];
    expect(shownTools(all).map(({ id }) => id)).toEqual(["ffmpeg", "voices"]);
    expect(missingNeeded(all)).toBe(1);
    expect(firstOf([tool("uv"), all[0] as Tool])?.id).toBe("ffmpeg");
    expect(all.map(toolSays)).toEqual(["Missing", "If you want a voice", "Ready"]);
  });

  test("a long command is cut in the middle and loses nothing", () => {
    const long = `npm install ${"library@1.0.0 ".repeat(12)}`;
    expect(cutInTwo(long).join("")).toBe(long);
    expect(cutInTwo(long)[1]).toHaveLength(18);
    expect(cutInTwo("brew install ffmpeg")).toEqual(["brew install ffmpeg", ""]);
  });
});

describe("a helper sent for a question", () => {
  const questions = [
    { question: "Why does ice float?", answer: "", finds: ["a"] },
    { question: "Who saw it first?", answer: "", finds: ["b"] },
  ];

  test("is shown on its own question, whatever its words point at", () => {
    const helper = { from: "a", task: "why does ice float", brings: undefined };
    expect(questionFor({ ...helper, question: "Who saw it first?" }, questions, [])).toBe(
      "Who saw it first?",
    );
    // Without one, or with one that is not on the page, it is as before.
    expect(questionFor(helper, questions, [])).toBe("Why does ice float?");
  });
});
