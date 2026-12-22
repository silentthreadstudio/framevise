import { describe, expect, test } from "bun:test";
import { RoomNoteRequest, type RoomSubmission } from "@framevise/spec";
import { noteRequest } from "../../../src/renderer/features/gate-board/draft.ts";
import { readFilmShape } from "../../../src/renderer/features/gate-board/film-json.ts";
import {
  boxProblem,
  filesToRead,
  formatsOf,
  holding,
  type Load,
  type Material,
  named,
  readiness,
  regionWords,
  setAside,
  stillRetried,
  tickKey,
  toLookAt,
  toSource,
} from "../../../src/renderer/features/gate-board/model.ts";

const film = JSON.stringify({
  formats: { "16x9": { w: 1920, h: 1080 }, "9x16": { w: 1080, h: 1920 } },
  beats: [
    { id: "b1", dur: 6.5 },
    { id: "b2", dur: 8 },
  ],
});
const still = (format: "16x9" | "9x16") => ({
  format,
  path: `styleframes/a/${format}.png`,
  width: 1920,
  height: 1080,
});
const submission: RoomSubmission = {
  files: [
    { path: "styleframes/a/16x9.png", kind: "image", bytes: 1 },
    { path: "styleframes/a/9x16.png", kind: "image", bytes: 1 },
    { path: "styleframes/plan.json", kind: "document", bytes: 1 },
  ],
  truncated: false,
  moments: [{ id: "a", beat: "b2", t: 1, why: "why", stills: [still("16x9"), still("9x16")] }],
};
const loaded = new Map<string, Load>(submission.files.map((f) => [f.path, "ready"]));
const material: Material = {
  online: true,
  submission,
  styleframes: true,
  loads: loaded,
  shape: readFilmShape(film),
  seenOutside: false,
};

describe("film.json as the room reads it", () => {
  test("gives each format's size and where each beat starts", () => {
    expect(readFilmShape(film).starts).toEqual({ b1: 0, b2: 6.5 });
    expect(readFilmShape(film).formats["9x16"]).toEqual({ w: 1080, h: 1920 });
  });

  test("takes a window's own start", () => {
    const windowed = JSON.stringify({
      formats: { "1x1": { w: 1080, h: 1080 } },
      composition: { windows: [{ id: "w2", from: 4, to: 9 }] },
    });
    expect(readFilmShape(windowed).starts).toEqual({ w2: 4 });
  });

  test("refuses a file with no format", () => {
    expect(() => readFilmShape("{}")).toThrow("no format");
  });
});

describe("when the owner may decide", () => {
  test("once everything submitted is on screen", () => {
    expect(readiness(material)).toEqual({});
  });

  test("not at all while a file is loading, or with no engine", () => {
    const loads = new Map(loaded).set("styleframes/a/9x16.png", "loading");
    expect(readiness({ ...material, loads }).all).toBeDefined();
    expect(readiness({ ...material, online: false }).all).toBeDefined();
  });

  test("never approves what is broken, cut or missing, and can always send it back", () => {
    for (const load of ["failed", "cut", "short"] as const) {
      const loads = new Map(loaded).set("styleframes/a/9x16.png", load);
      expect(readiness({ ...material, loads })).toEqual({ approve: expect.any(String) });
    }
    const short = { ...submission, truncated: true };
    expect(readiness({ ...material, submission: short })).toEqual({ approve: expect.any(String) });
  });

  test("not before the owner has seen what the room cannot show", () => {
    const files = [{ path: "x.bin", kind: "other" as const, bytes: 1 }];
    const with_ = { ...material, styleframes: false, submission: { files, truncated: false } };
    expect(readiness(with_).all).toContain("cannot be checked or shown");
    expect(readiness({ ...with_, seenOutside: true })).toEqual({});
  });

  test("never approves what is not there", () => {
    expect(readiness({ ...material, submission: undefined }).approve).toBeDefined();
    const one = { ...submission.moments?.[0], stills: [still("16x9")] };
    const missing = { ...submission, moments: [one] } as RoomSubmission;
    expect(readiness({ ...material, submission: missing }).approve).toContain(
      "1 planned still was not submitted",
    );
    expect(readiness({ ...material, shape: "unreadable" }).approve).toBeDefined();
  });

  test("shows every format of the film, made or not", () => {
    const none = { ...submission, moments: [] };
    expect(formatsOf(none, readFilmShape(film))).toEqual(["16x9", "9x16"]);
  });

  test("approves the planned stills only, whatever else is in the folder", () => {
    const extras = ["styleframes/a/9x16 copy.png", "styleframes/old/hook/9x16.png"].map((path) => ({
      path,
      kind: "image" as const,
      bytes: 1,
    }));
    const more = { ...submission, files: [...submission.files, ...extras] };
    expect(filesToRead(more)).toEqual([]);
    // The plan's words are on screen above each moment, so it is not one of them.
    expect(setAside(more).map((f) => f.path)).toEqual(extras.map((f) => f.path));
    // None of them has to load.
    expect(readiness({ ...material, submission: more })).toEqual({});
  });

  test("lets no copy or older take stand in for a planned still", () => {
    const one = { ...submission.moments?.[0], stills: [still("16x9")] };
    const files = [
      { path: "styleframes/a/16x9.png", kind: "image" as const, bytes: 1 },
      { path: "styleframes/a/9x16 copy.png", kind: "image" as const, bytes: 1 },
    ];
    const short = { files, truncated: false, moments: [one] } as RoomSubmission;
    expect(readiness({ ...material, submission: short }).approve).toContain(
      "1 planned still was not submitted",
    );
  });

  test("shows every file when there is no plan to read", () => {
    const { moments: _, ...unplanned } = submission;
    expect(filesToRead(unplanned)).toHaveLength(3);
    expect(setAside(unplanned)).toEqual([]);
  });
});

describe("a region note", () => {
  test("is held in the format's source pixels however small the still is shown", () => {
    const box = toSource(
      { x: 480, y: 270 },
      { x: 240, y: 135 },
      { w: 960, h: 540 },
      { w: 1920, h: 1080 },
    );
    expect(box).toEqual({ x: 480, y: 270, w: 480, h: 270 });
  });

  test("stays inside the format when the drag leaves the still", () => {
    const box = toSource(
      { x: -20, y: 530 },
      { x: 2000, y: 900 },
      { w: 960, h: 540 },
      {
        w: 1920,
        h: 1080,
      },
    );
    expect(box).toEqual({ x: 0, y: 1060, w: 1920, h: 20 });
  });

  test("typed outside the format is refused before it is sent", () => {
    const size = { w: 1920, h: 1080 };
    expect(boxProblem({ x: 0, y: 0, w: 1921, h: 10 }, size)).toContain("inside");
    expect(boxProblem({ x: 0, y: 0, w: Number.NaN, h: 1 }, size)).toContain("four");
    expect(boxProblem({ x: 0, y: 0, w: 10, h: 10 }, size)).toBeUndefined();
  });

  test("goes to the engine with its moment's time in the film", () => {
    const region = { x: 1, y: 2, w: 3, h: 4 };
    const sent = noteRequest("f", {
      key: "k",
      moment: "a",
      format: "16x9",
      time: 7.5,
      region,
      text: "too small",
    });
    expect(RoomNoteRequest.parse(sent)).toEqual({
      film: "f",
      text: "a: too small",
      format: "16x9",
      time: 7.5,
      region,
    });
  });
});

describe("a file's name", () => {
  test("spells out a character that would reorder it", () => {
    expect(named("research/\u202Egnp.md")).toBe("research/[U+202E]gnp.md");
  });
});

describe("a file that cannot be checked here", () => {
  const loads = new Map(loaded).set("styleframes/a/9x16.png", "unchecked");

  test("is approved only once the owner says they looked, and can be sent back before", () => {
    expect(readiness({ ...material, loads })).toEqual({ approve: expect.any(String) });
    expect(readiness({ ...material, loads, seenOutside: true })).toEqual({});
    expect(toLookAt(submission, loads)).toEqual(["styleframes/a/9x16.png"]);
  });

  test("does not let a tick cover what is short", () => {
    const both = new Map(loads).set("styleframes/a/16x9.png", "short");
    expect(readiness({ ...material, loads: both, seenOutside: true }).approve).toBeDefined();
  });

  test("is ticked for that version and that list only", () => {
    const loading = new Map(loads).set("styleframes/a/16x9.png", "loading");
    expect(toLookAt(submission, loading)).toEqual([]);
    const ticked = tickKey("1", ["a"]);
    expect(tickKey("2", ["a"])).not.toBe(ticked);
    expect(tickKey("1", ["a", "b"])).not.toBe(ticked);
  });
});

describe("a file that did not show", () => {
  const path = "styleframes/a/9x16.png";
  const loads = new Map(loaded).set(path, "unshown");

  test("is never approved by a tick, nor offered for one, and can be sent back", () => {
    const answer = readiness({ ...material, loads, seenOutside: true });
    expect(answer).toEqual({ approve: "1 submitted file did not show." });
    expect(toLookAt(submission, loads)).toEqual([]);
  });

  test("may be ticked for once it has not shown after Load again", () => {
    const retried = new Set([path]);
    expect(toLookAt(submission, loads, retried)).toEqual([path]);
    expect(readiness({ ...material, loads, retried }).approve).toContain("tick");
    expect(readiness({ ...material, loads, retried, seenOutside: true })).toEqual({});
  });

  test("gets no tick because another file was loaded again", () => {
    const retried = new Set(["styleframes/a/16x9.png"]);
    expect(toLookAt(submission, loads, retried)).toEqual([]);
    expect(readiness({ ...material, loads, retried, seenOutside: true }).approve).toBeDefined();
  });

  test("starts over once it shows again, checked in full or not", () => {
    const retried = new Set([path]);
    for (const load of ["ready", "unchecked", "unread"] as const) {
      expect([...stillRetried(retried, new Map(loaded).set(path, load))]).toEqual([]);
    }
    for (const load of ["loading", "unshown", "failed", "short"] as const) {
      expect([...stillRetried(retried, new Map(loaded).set(path, load))]).toEqual([path]);
    }
    expect([...stillRetried(retried, new Map())]).toEqual([path]);
  });

  test("leaves short and failed files untickable after any number of tries", () => {
    const retried = new Set([path]);
    for (const load of ["short", "failed"] as const) {
      const broken = new Map(loaded).set(path, load);
      expect(toLookAt(submission, broken, retried)).toEqual([]);
      const answer = readiness({ ...material, loads: broken, retried, seenOutside: true });
      expect(answer.approve).toBeDefined();
    }
  });
});

describe("what holds the approval back", () => {
  const files = ["x.bin", "plate.png", "take.wav"].map((path) => ({
    path,
    kind: path.endsWith("bin") ? ("other" as const) : ("image" as const),
    bytes: 1,
  }));
  const base = {
    ...material,
    styleframes: false,
    pending: true,
    submission: { files, truncated: false },
  };
  const loads = new Map<string, Load>([
    ["plate.png", "unshown"],
    ["take.wav", "unread"],
  ]);
  const named = (holds: ReturnType<typeof holding>) => holds.flatMap((h) => h.files).sort();

  test("is every file, each named once: in the tick or in the box", () => {
    const holds = holding({ ...base, loads });
    expect(holds.map((h) => h.say)).toEqual([
      "Shows here, but could not be checked in full:",
      "Did not show:",
    ]);
    expect(named(holds)).toEqual(["plate.png", "take.wav"]);
    expect(toLookAt(base.submission, loads)).toEqual(["x.bin"]);
  });

  test("says that loading again did not help, and leaves the name to the tick", () => {
    const retried = new Set(["plate.png"]);
    const holds = holding({ ...base, loads, retried });
    expect(holds.at(-1)).toEqual({
      say: "1 file still did not show after loading again.",
      files: [],
    });
    expect(named(holds)).toEqual(["take.wav"]);
    expect(toLookAt(base.submission, loads, retried)).toContain("plate.png");
    const ticked = holding({ ...base, loads, retried, seenOutside: true });
    expect(JSON.stringify(ticked)).not.toContain("still did not show");
  });

  test("says of a decided gate only what is wrong, with no tick to point at", () => {
    const holds = holding({ ...base, loads, pending: false, retried: new Set(["plate.png"]) });
    expect(named(holds)).toEqual(["plate.png", "take.wav"]);
    expect(JSON.stringify(holds)).not.toContain("tick");
  });

  test("waits for every load, and says nothing with no engine", () => {
    expect(holding({ ...base, loads: new Map() })).toEqual([]);
    expect(holding({ ...base, loads, online: false })).toEqual([]);
  });
});

describe("a region in words", () => {
  test("says which part of the still and how much of it", () => {
    const size = { w: 1000, h: 500 };
    expect(regionWords({ x: 20, y: 10, w: 300, h: 100 }, size)).toBe(
      "top left, 30% wide, 20% tall",
    );
    expect(regionWords({ x: 400, y: 200, w: 200, h: 100 }, size)).toBe(
      "centre, 20% wide, 20% tall",
    );
    expect(regionWords({ x: 990, y: 490, w: 1, h: 1 }, size)).toBe(
      "bottom right, 1% wide, 1% tall",
    );
  });
});
