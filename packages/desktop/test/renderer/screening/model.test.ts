import { describe, expect, test } from "bun:test";
import type { RoomFile, RoomSubmission } from "@framevise/spec";
import { command } from "../../../src/renderer/features/screening/keys.ts";
import { readScreening } from "../../../src/renderer/features/screening/load.ts";
import {
  type Film,
  holding,
  type Material,
  programme,
  readiness,
  screenedGate,
  timecode,
  toLookAt,
  watched,
} from "../../../src/renderer/features/screening/model.ts";
import { NO_ANSWER, type RoomClient } from "../../../src/renderer/shared/engine/index.ts";
import { fileSize } from "../../../src/renderer/shared/engine/size.ts";
import type { Load } from "../../../src/renderer/shared/review/model.ts";

const film: Film = {
  fps: 30,
  formats: { "16x9": { w: 1920, h: 1080 }, "9x16": { w: 1080, h: 1920 } },
};
const formats = ["16x9", "9x16"] as const;
const video = (path: string): RoomFile => ({ path, kind: "video", bytes: 10 });
const submission = (...files: RoomFile[]): RoomSubmission => ({ files, truncated: false });
const takes = [
  { id: "paper", line: "Slow." },
  { id: "take-paper", line: "Quick." },
];

test("the rough-cut, beat and film gates are watched, and no other", () => {
  expect(["a.animatic", "a.beat", "a.film"].map(screenedGate)).toEqual([
    "animatic",
    "beat",
    "film",
  ]);
  expect(["a.styleframes", "a.voice", "a.package", "beat.concept"].map(screenedGate)).toEqual(
    Array(4).fill(undefined),
  );
});

describe("what is watched", () => {
  test("a beat's renders, by beat; other pictures are named apart", () => {
    const p = programme(
      "beat",
      "tide",
      submission(
        video("beats/b1/renders/b1-16x9.mp4"),
        video("beats/b1/renders/b1-9x16.mp4"),
        video("beats/b1/renders/old-16x9.mp4"),
        video("beats/b1/footage.mp4"),
        { path: "beats/b1/beat.json", kind: "document", bytes: 2 },
      ),
      formats,
    );
    expect(p.parts.map((x) => [x.id, Object.keys(x.files)])).toEqual([["b1", ["16x9", "9x16"]]]);
    expect(p.aside.map((f) => f.path)).toEqual([
      "beats/b1/renders/old-16x9.mp4",
      "beats/b1/footage.mp4",
    ]);
  });

  test("the film gate plays the film's own renders only", () => {
    const p = programme(
      "film",
      "tide",
      submission(video("film/renders/tide-9x16.mp4"), video("film/renders/draft-16x9.mp4")),
      formats,
    );
    expect(p.parts.map((x) => Object.keys(x.files))).toEqual([["9x16"]]);
    expect(p.aside).toHaveLength(1);
  });

  test("a take is matched by its name, the longest id first", () => {
    const p = programme(
      "animatic",
      "tide",
      submission(
        video("film/animatic/tide-paper-16x9.mp4"),
        video("film/animatic/take-paper/9x16.mp4"),
      ),
      formats,
      takes,
    );
    expect(p.parts.map((x) => [x.option, Object.keys(x.files)])).toEqual([
      ["paper", ["16x9"]],
      ["take-paper", ["9x16"]],
    ]);
    expect(p.unmatched).toEqual([]);
  });

  test("takes that are sound alone sit beside the one cut; a take with nothing is named", () => {
    const p = programme(
      "animatic",
      "tide",
      submission(video("film/animatic/tide-16x9.mp4"), {
        path: "film/animatic/paper.wav",
        kind: "audio",
        bytes: 3,
      }),
      formats,
      takes,
    );
    expect(p.parts.map((x) => x.label)).toEqual(["Rough cut"]);
    expect(p.sounds.map((s) => s.option)).toEqual(["paper"]);
    expect(p.unmatched).toEqual(["take-paper"]);
  });
});

describe("when it cannot be said which file is meant", () => {
  const why = (p: ReturnType<typeof programme>) =>
    readiness({
      online: true,
      film,
      truncated: false,
      programme: p,
      loads: new Map(watched(p).map((f) => [f.path, "ready" as Load])),
      seen: new Map(),
      seenOutside: false,
      unpicked: false,
    }).approve ?? "";
  const loadedWhy = (p: ReturnType<typeof programme>) => p.doubts.join(" ");

  test("two files for one take and format are named", () => {
    const p = programme(
      "animatic",
      "tide",
      submission(video("film/animatic/paper-16x9.mp4"), video("film/animatic/v2-paper-16x9.mp4")),
      formats,
      [{ id: "paper", line: "Slow." }],
    );
    expect(loadedWhy(p)).toBe(
      "Two files for paper 16:9: film/animatic/paper-16x9.mp4 and film/animatic/v2-paper-16x9.mp4.",
    );
    expect(why(p)).toBe(loadedWhy(p));
  });

  test("two sounds for one take are named", () => {
    const sound = (path: string): RoomFile => ({ path, kind: "audio", bytes: 3 });
    const p = programme(
      "animatic",
      "tide",
      submission(sound("film/animatic/paper.wav"), sound("film/animatic/paper.mp3")),
      formats,
      [{ id: "paper", line: "Slow." }],
    );
    expect(loadedWhy(p)).toBe(
      "Two files for the sound of paper: film/animatic/paper.wav and film/animatic/paper.mp3.",
    );
  });

  test("a beat's render with no format in its name is named", () => {
    const p = programme(
      "beat",
      "tide",
      submission(
        video("beats/b1/renders/b1-16x9.mp4"),
        video("beats/b1/renders/b1-9x16.mp4"),
        video("beats/b2/renders/b2.mp4"),
      ),
      formats,
    );
    expect(loadedWhy(p)).toBe(
      "The format of beats/b2/renders/b2.mp4 cannot be told from its name.",
    );
    expect(why(p)).toBe(loadedWhy(p));
  });
});

describe("when Approve is possible", () => {
  const files = formats.map((f) => video(`film/renders/tide-${f}.mp4`));
  const facts = { frames: 90, rate: 30, sound: true, exact: true, variable: false };
  const whole = (path: string) => ({
    size: path.includes("16x9") ? { w: 640, h: 360 } : { w: 360, h: 640 },
    facts,
  });
  const material = (change: Partial<Material> = {}): Material => ({
    online: true,
    film,
    truncated: false,
    programme: programme("film", "tide", submission(...files), formats),
    loads: new Map(files.map((f) => [f.path, "ready" as Load])),
    seen: new Map(files.map((f) => [f.path, whole(f.path)])),
    seenOutside: false,
    unpicked: false,
    ...change,
  });
  const second = files[1]?.path ?? "";
  const with_ = (load: Load) => material({ loads: new Map([...material().loads, [second, load]]) });

  test("once every declared format has loaded, and not before", () => {
    expect(readiness(material())).toEqual({});
    expect(readiness(with_("loading"))).toEqual({ all: "Loading 1 submitted file." });
    for (const load of ["short", "failed", "unread", "unshown", "unchecked"] as const) {
      expect(readiness(with_(load)).approve).toBeDefined();
    }
  });

  test("a format with no file, a list cut short and no file at all hold it up", () => {
    const one = programme("film", "tide", submission(files[0] as RoomFile), formats);
    expect(readiness(material({ programme: one })).approve).toBe("No file for 9:16.");
    expect(readiness(material({ truncated: true })).approve).toContain("the whole list of files");
    const none = programme("film", "tide", submission(), formats);
    expect(readiness(material({ programme: none })).approve).toContain("no film to watch");
    expect(readiness(material({ film: "unreadable" })).approve).toContain("film.json");
  });

  test("a file of another rate or shape than film.json's holds it up", () => {
    const seen = (part: object) =>
      material({ seen: new Map([...material().seen, [second, part]]) });
    expect(readiness(seen({ facts: { ...facts, rate: 25 } })).approve).toContain("25 fps");
    expect(readiness(seen({ size: { w: 1920, h: 1080 } })).approve).toContain("shape");
    expect(readiness(seen(whole(second)))).toEqual({});
  });

  test("a file that is not stepped exactly, or was never read, holds it up", () => {
    const seen = (part: object) =>
      readiness(material({ seen: new Map([...material().seen, [second, part]]) }));
    const size = whole(second).size;
    expect(seen({ size, facts: { ...facts, exact: false } }).approve).toContain("framevise");
    expect(seen({ size }).approve).toContain("could not be read");
    expect(seen({ facts }).approve).toContain("could not be read");
    expect(seen({ size, facts: { ...facts, variable: true } })).toEqual({});
  });

  test("what holds it back is said as the board says it, and the room's own with it", () => {
    const says = (m: Material, pending = true) => holding({ ...m, pending }).map((h) => h.say);
    expect(says(material())).toEqual([]);
    expect(says(with_("unread"))).toEqual(["Shows here, but could not be checked in full:"]);
    const one = programme("film", "tide", submission(files[0] as RoomFile), formats);
    expect(says(material({ programme: one }))).toEqual(["No file for 9:16."]);
    expect(says(material({ programme: one }), false)).toEqual([]);
    expect(says(material({ film: "unreadable", silent: true }))).toEqual([
      "The engine did not answer when film.json was read.",
    ]);
    const stuck = { ...with_("unshown"), retried: new Set([second]) };
    expect(says(stuck)).toEqual(["1 file still did not show after loading again."]);
  });

  test("a video whose frames were not read gets no tick, and is said to be made again", () => {
    const change = { seen: new Map([[files[0]?.path ?? "", whole(files[0]?.path ?? "")]]) };
    const unframed = { ...with_("unchecked"), ...change };
    expect(toLookAt(files, unframed.loads, new Set(), unframed.seen)).toEqual([]);
    for (const seenOutside of [false, true]) {
      expect(readiness({ ...unframed, seenOutside }).approve).toContain("Make it again");
      const held = holding({ ...unframed, seenOutside, pending: true }).map((h) => h.say);
      expect(held.join(" ")).toContain("Make it again");
      expect(held.join(" ")).not.toContain("tick");
    }
    // One whose frames were read and whose end cannot be checked may still be ticked.
    const framed = with_("unchecked");
    expect(toLookAt(files, framed.loads, new Set(), framed.seen)).toEqual([second]);
    expect(readiness({ ...framed, seenOutside: true })).toEqual({});
  });

  test("a read that got no answer holds Approve until a fresh one", () => {
    expect(readiness(material({ stale: true })).approve).toContain("Approve waits");
    expect(readiness(material({ stale: false }))).toEqual({});
  });

  test("unshown after Load again may be ticked; a pick is owed", () => {
    const unshown = with_("unshown");
    const retried = new Set([second]);
    expect(readiness({ ...unshown, retried }).approve).toContain("tick the box");
    expect(readiness({ ...unshown, retried, seenOutside: true })).toEqual({});
    expect(readiness(material({ unpicked: true })).approve).toBe("Pick a take to approve.");
  });
});

test("timecode counts hours, minutes, seconds and frames", () => {
  expect(timecode(0, 30)).toBe("00:00:00:00");
  expect(timecode(137, 30)).toBe("00:00:04:17");
  expect(timecode(25 * 3661 + 3, 25)).toBe("01:01:01:03");
});

test("keys are the player's unless the focused control needs them", () => {
  const press = (key: string, tag = "body", type?: string, shift = false) =>
    command({ key, shift, chord: false, tag, ...(type ? { type } : {}) });
  expect(press(" ")).toEqual({ do: "toggle" });
  expect(press("ArrowLeft", "input", "range", true)).toEqual({ do: "step", by: -1, second: true });
  expect(press(" ", "button")).toBeUndefined();
  expect(press("ArrowLeft", "input", "radio")).toBeUndefined();
  for (const key of [" ", "ArrowLeft", "m", "f"]) expect(press(key, "textarea")).toBeUndefined();
  expect(command({ key: "f", shift: false, chord: true, tag: "body" })).toBeUndefined();
});

test("a file's size is asked with one byte, and a missing file has none", async () => {
  const answer = (status: number, range?: string) => async () =>
    new Response("x", { status, headers: range ? { "content-range": range } : {} });
  expect(await fileSize("u", answer(206, "bytes 0-0/1234"))).toBe(1234);
  expect(await fileSize("u", answer(416, "bytes */0"))).toBe(0);
  expect(await fileSize("u", answer(404))).toBeUndefined();
  await expect(fileSize("u", answer(500))).rejects.toThrow("500");
});

test("a silent film.json is no answer where the film was already read", async () => {
  const silent = {
    film: async () => ({ film: "tide", mode: "film", gates: [], decisions: [] }),
    text: async () => {
      throw new Error(NO_ANSWER);
    },
  } as unknown as RoomClient;
  const read = (kept: boolean) =>
    readScreening(silent, "tide", "tide.beat", "beat", fileSize, kept);
  expect(await read(false)).toMatchObject({ film: "unreadable", silent: true });
  await expect(read(true)).rejects.toThrow(NO_ANSWER);
});

test("the film gate reads its renders from the declared formats", async () => {
  const gate = { gate_id: "tide.film", stage: "film", status: "pending" as const };
  const client = {
    film: async () => ({
      film: "tide",
      mode: "film" as const,
      stage: "film",
      gates: [{ gate, submission: { files: [], truncated: false } }],
      decisions: [],
      notes: [],
      jobs: [],
    }),
    text: async () => ({ text: JSON.stringify({ fps: 25, formats: film.formats }), cut: false }),
    mediaUrl: (_: string, path: string) => path,
  } as unknown as RoomClient;
  const size = async (url: string) => (url.includes("16x9") ? 7 : undefined);
  const read = await readScreening(client, "tide", "tide.film", "film", size);
  expect(read.film).toMatchObject({ fps: 25 });
  // The stamp compares bytes, so film.json's stand for its text: the same length, another hash.
  const json = async (fps: number) => {
    const text = JSON.stringify({ fps, formats: film.formats });
    const other = { ...client, text: async () => ({ text, cut: false }) } as RoomClient;
    const r = await readScreening(other, "tide", "tide.film", "film", size);
    return r.detail.gates[0]?.submission?.files.find((f) => f.path === "film.json")?.bytes;
  };
  expect(await json(25)).toBe(await json(25));
  expect(await json(25)).not.toBe(await json(24));
  expect(read.detail.gates[0]?.submission?.files.map((f) => f.path)).toEqual([
    "film.json",
    "film/renders/tide-16x9.mp4",
  ]);
});
