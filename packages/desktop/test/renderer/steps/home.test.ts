/** How the films and the tools stand on their screens: what is first, what is said, what is found. */
import { describe, expect, test } from "bun:test";
import type { RoomFilmResponse, RoomFilmSummary, Tool } from "@framevise/spec";
import { questionFor } from "../../../src/renderer/features/steps/explore/regions.ts";
import { faceOf } from "../../../src/renderer/features/steps/home/face.ts";
import { found, listed, says, waitsFor } from "../../../src/renderer/features/steps/home/listed.ts";
import { memberOf } from "../../../src/renderer/features/steps/team/team.ts";
import {
  missingNeeded,
  partName,
  partState,
  siteOf,
  sizeOf,
  toneOf,
  says as toolSays,
  tryNext,
} from "../../../src/renderer/features/steps/tools/model.ts";
import { createRoomClient } from "../../../src/renderer/shared/engine/index.ts";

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

  test("one whose comment is being worked on is with the team until it is shown again", () => {
    const one = (state: "working" | "yours") =>
      listed([
        film("lio", {
          gate: gate("lio", "looks"),
          who: { state, since: "2026-12-30T10:00:00.000Z" },
        }),
      ]).map((it) => [says(it), it.gateId]);
    expect(one("working")).toEqual([["At work, Look", "lio.looks"]]);
    expect(one("yours")).toEqual([["Your turn, Look", "lio.looks"]]);
  });

  test("stand as waiting for him, then being made, then done, then what cannot be opened", () => {
    expect(all.map((one) => `${one.title}: ${says(one)}`)).toEqual([
      "Lío: Your turn, Film",
      "deep: At work, Look",
      "quiet: At work, Look",
      "still: Stopped, Look",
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

  test("a film without a title is called by its folder, as a name", async () => {
    const films = [
      film("popcorn", { stage: null }),
      film("popcorn-2", { after: "popcorn" }),
      film("lio", { title: "lío" }),
    ];
    const client = createRoomClient({ origin: "http://127.0.0.1:1", token: "t" }, () =>
      Promise.resolve(Response.json({ films })),
    );
    const named = await client.films();
    expect(named.map(({ title }) => title)).toEqual(["Popcorn", "Popcorn 2", "lío"]);
    expect(listed(named).map(({ title }) => title)).toContain("Version 2 of Popcorn");
  });

  test("are found by the words of their name, whatever their marks", () => {
    expect(found(all, "lio").map(({ title }) => title)).toEqual(["Lío"]);
    expect(found(all, "a film about ice")).toEqual([]);
    expect(found(all, "  ")).toHaveLength(6);
  });

  test("the one that waits says what for, and how many there are to choose from", () => {
    const [first, second] = all;
    if (!first || !second) throw new Error("no films");
    expect(waitsFor(first)).toBe("Film is ready for you to look at.");
    expect(waitsFor(first, 2)).toBe("Film is ready. There are two to choose from.");
    expect(waitsFor(second, 2)).toStartWith("The team is on the step Look.");
  });

  test("who works is drawn as who it is, and nobody is made up", () => {
    expect(memberOf("fv-sound-maker").id).toBe("sound");
    expect(memberOf("fv-art-director").id).toBe("art");
    expect(memberOf("fv-director").id).toBe("director");
    expect(memberOf(undefined).id).toBe("director");
    expect(memberOf("somebody").id).toBe("director");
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
    });
  });

  test("what he chose stands for a film, not what the team suggested", () => {
    const answers = [
      { id: "a", title: "A", file: "a.mp4", suggested: true },
      { id: "b", title: "B", file: "b.mp4" },
    ];
    const media = [
      { path: "a.mp4", w: 90, h: 160, seconds: 4 },
      { path: "b.mp4", w: 90, h: 160, seconds: 4 },
    ];
    const at = (status: object) =>
      faceOf(
        {
          gates: [
            {
              gate: { ...gate("lio", "looks"), ...status },
              submission: {
                files: [],
                truncated: false,
                shown: { round: 1, media, sheet: { say: "", answers } },
              },
            },
          ],
        } as unknown as RoomFilmResponse,
        (path) => path,
      );
    const decision = { verdict: "approve", pick: "b" };
    expect(at({ status: "decided", decision })).toEqual({
      src: "b.mp4",
      clip: true,
      ratio: 90 / 160,
    });
    expect(at({})).toEqual({ src: "a.mp4", clip: true, ratio: 90 / 160, choices: 2 });
  });
});

describe("the tools", () => {
  const tool = (id: Tool["id"], over: Partial<Tool> = {}): Tool => ({
    ...{ id, name: id, does: "It does.", need: "needed", licence: "MIT" },
    ...{ site: "https://example.org/", state: "ready" },
    ...over,
  });

  const part = (name: string, state?: "ready" | "missing" | "other") => ({
    ...{ name, version: "1.0.0", licence: "MIT", site: "https://example.org/" },
    ...(state ? { state } : {}),
  });
  const libraries = (...states: ("ready" | "missing" | "other")[]) =>
    tool("film-tools", {
      need: "used",
      state: "missing",
      parts: states.map((state, i) => part(`p${i}`, state)),
    });

  test("count as missing what every film needs, and libraries that are there in part", () => {
    const all = [
      tool("ffmpeg", { state: "missing" }),
      tool("voices", { need: "voice", state: "missing" }),
      tool("uv"),
      libraries("ready", "missing", "other"),
      tool("blender", { state: "failed", need: "used" }),
    ];
    expect(all.map(toolSays)).toEqual([
      "Missing",
      "Missing, optional",
      "Ready",
      "2 of 3 missing",
      "Did not install",
    ]);
    expect(all.map(toneOf)).toEqual(["yours", "idle", "done", "yours", "yours"]);
    expect(missingNeeded(all)).toBe(2);
    // None of them there: he has not asked for them yet.
    const none = libraries("missing", "missing");
    expect(missingNeeded([none])).toBe(0);
    expect([toolSays(none), toneOf(none)]).toEqual(["2 of 2 missing, optional", "idle"]);
  });

  test("an engine that says nothing of a single library is not made to", () => {
    const old = part("three");
    const as = (over: Partial<Tool>) => tool("film-tools", { parts: [old], ...over });
    expect(partState(old, as({ state: "ready" }))).toBe("ready");
    expect(partState(old, as({ state: "missing" }))).toBe("missing");
    expect(partState(old, as({ state: "missing", why: "x is not there." }))).toBeUndefined();
    expect(toolSays(as({ state: "missing", why: "x is not there.", need: "used" }))).toBe(
      "Missing, optional",
    );
  });

  test("have short names, sizes and addresses", () => {
    expect(partName(part("@dimforge/rapier2d-deterministic-compat"))).toBe("rapier2d");
    expect(partName(part("new-one"))).toBe("new-one");
    expect(sizeOf(tool("voices", { size: "About 1.8 GB: two models (342 MB)." }))).toBe("1.8 GB");
    expect(siteOf("https://www.blender.org/")).toBe("blender.org");
    expect(siteOf("https://huggingface.co/hexgrad/Kokoro-82M")).toBe(
      "huggingface.co/hexgrad/Kokoro-82M",
    );
  });

  test("say what to try, read from what went wrong", () => {
    const failed = (line: string) => tryNext(tool("ffmpeg", { state: "failed", output: [line] }));
    expect(failed("curl: (6) Could not resolve host: ghcr.io")).toContain("internet");
    expect(failed("npm error ENOSPC")).toContain("disk is full");
    expect(failed("Error: Permission denied @ dir")).toContain("did not allow");
    expect(failed("exit 1")).toStartWith("Try again.");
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
