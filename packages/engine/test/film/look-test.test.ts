/**
 * The early test of a look: the cut to the frame, the drawing-time estimate and the judging. A film
 * of four scenes on disk, a journal written by hand, and a video that is a few bytes: nothing here
 * draws or decodes.
 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import {
  type BeatFilm,
  DEFAULT_HYPERFRAMES_VERSION,
  type Drew,
  type Job,
  type LookTestPlan,
} from "@framevise/spec";
import {
  drawTime,
  LOOK_TEST,
  lookTestNow,
  readTestPlan,
  testCut,
  testSources,
  timeSentence,
} from "../../src/film/look-test.ts";
import { readFilm } from "../../src/film/read.ts";
import { openJournal } from "../../src/journal/index.ts";
import { RefusalError } from "../../src/process/index.ts";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "fv-look-test-")));
after(() => rmSync(tmp, { recursive: true, force: true }));

const box = { x: 0, y: 0, w: 64, h: 80 };
const format = { w: 64, h: 80, safe: { title: box, action: box, captions: box } };

/**
 * At 30 fps the shares of the film's clock are 30, 31, 30 and 90 frames, and the scenes' own
 * lengths 30, 30, 31 and 90: `bowl` is one over its own length and `rise` one under.
 */
const SCENES = [
  { id: "hook", dur: 1.01 },
  { id: "bowl", dur: 1.01 },
  { id: "rise", dur: 1.02 },
  { id: "answer", dur: 3 },
];

const filmJson = (beats = SCENES) => ({
  $schema: "film.v0.json",
  specVersion: 0,
  id: "demo",
  title: "demo",
  fps: 30,
  runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
  formats: { "4x5": { ...format, floors: { textPx: 24, labelCapPx: 24 } } },
  world: { seed: 0, tokens: {}, text: {} },
  beats: beats.map((b) => ({ ...b, dir: `beats/${b.id}` })),
  sound: { mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false } },
});

const SPEC = filmJson() as unknown as BeatFilm;

const plan = (from: [string, number], to: [string, number]): LookTestPlan => ({
  from: { beat: from[0], t: from[1] },
  to: { beat: to[0], t: to[1] },
});

/** The message `testCut` refuses a plan with. */
function refused(value: LookTestPlan, film = SPEC): string {
  try {
    testCut(film, value);
  } catch (e) {
    assert.ok(e instanceof RefusalError, String(e));
    return e.message;
  }
  assert.fail("the cut was not refused");
}

/** A film of one long scene, for the limits of the length. */
const LONG = filmJson([{ id: "hook", dur: 10 }]) as unknown as BeatFilm;
const lasting = (to: number) => plan(["hook", 0], ["hook", to]);

describe("testCut", () => {
  test("cuts within one scene, to the frame", () => {
    assert.deepEqual(testCut(SPEC, plan(["answer", 0.5], ["answer", 2.9])), [
      { beat: "answer", from: 15, to: 87 },
    ]);
  });

  test("cuts over a join, holding the frame a scene's share is over its own length", () => {
    assert.deepEqual(testCut(SPEC, plan(["bowl", 0], ["rise", 1])), [
      { beat: "bowl", from: 0, to: 31 },
      { beat: "rise", from: 0, to: 30 },
    ]);
  });

  test("cuts over three scenes, to the share of one that is under its own length", () => {
    assert.deepEqual(testCut(SPEC, plan(["bowl", 0.5], ["answer", 1])), [
      { beat: "bowl", from: 15, to: 31 },
      { beat: "rise", from: 0, to: 30 },
      { beat: "answer", from: 0, to: 30 },
    ]);
    // To the end of a scene is its last film frame, whether the share is over or under.
    assert.deepEqual(testCut(SPEC, plan(["hook", 0], ["rise", 1.02])), [
      { beat: "hook", from: 0, to: 30 },
      { beat: "bowl", from: 0, to: 31 },
      { beat: "rise", from: 0, to: 30 },
    ]);
  });

  test("leaves out a scene it only touches", () => {
    assert.deepEqual(testCut(SPEC, plan(["hook", 1.01], ["rise", 1.02])), [
      { beat: "bowl", from: 0, to: 31 },
      { beat: "rise", from: 0, to: 30 },
    ]);
    assert.deepEqual(testCut(SPEC, plan(["bowl", 0], ["answer", 0])), [
      { beat: "bowl", from: 0, to: 31 },
      { beat: "rise", from: 0, to: 30 },
    ]);
  });

  test("passes 2 and 5 seconds, and refuses 1.9 and 5.1 with the length found", () => {
    assert.deepEqual(testCut(LONG, lasting(2)), [{ beat: "hook", from: 0, to: 60 }]);
    assert.deepEqual(testCut(LONG, lasting(5)), [{ beat: "hook", from: 0, to: 150 }]);
    assert.match(refused(lasting(1.9), LONG), /is 1\.9 s long, and it must be 2 to 5 s/);
    assert.match(refused(lasting(5.1), LONG), /is 5\.1 s long, and it must be 2 to 5 s/);
    assert.match(refused(lasting(59 / 30), LONG), /is 1\.97 s long/);
    assert.match(refused(lasting(151 / 30), LONG), /is 5\.03 s long/);
    assert.match(refused(lasting(0), LONG), /is 0 s long/);
  });

  test("takes the whole of a film shorter than 2 seconds, and nothing less", () => {
    const short = filmJson([
      { id: "hook", dur: 0.5 },
      { id: "bowl", dur: 1 },
    ]) as unknown as BeatFilm;
    assert.deepEqual(testCut(short, plan(["hook", 0], ["bowl", 1])), [
      { beat: "hook", from: 0, to: 15 },
      { beat: "bowl", from: 0, to: 30 },
    ]);
    assert.match(refused(plan(["hook", 0], ["bowl", 0.9]), short), /whole film, 1\.5 s/);
  });

  test("names an end before the start, an unknown scene and a time past a scene", () => {
    assert.match(refused(plan(["answer", 1], ["bowl", 0])), /ends before it starts.*bowl.*answer/);
    assert.match(
      refused(plan(["hook", 0], ["crust", 1])),
      /no scene "crust".*hook, bowl.*to\.beat/,
    );
    assert.match(refused(plan(["crust", 0], ["rise", 1])), /no scene "crust".*from\.beat/);
    assert.match(refused(plan(["hook", 0], ["rise", 2])), /"rise" is 1\.02 s long.*to\.t/);
  });
});

const ROW = { id: "j", kind: "hyperframes", status: "done" as const };
/** A row of the grey film, unless it says what else it drew. */
const GREY = { beat: "hook", format: "4x5" as const, picture: "grey" };
const row = (frames: number, perFrame: number, of: Drew["of"] = GREY) => ({
  ...ROW,
  drew: { frames, ms: frames * perFrame * 1000, ...(of ? { of } : {}) },
});
const of = { beat: "hook", format: "4x5" as const, picture: "p1" };
const TEST = [{ beat: "hook", picture: "p1" }];
/** 360 frames of one format. */
const TWELVE = filmJson([{ id: "hook", dur: 12 }]) as unknown as BeatFilm;

describe("drawTime", () => {
  test("is 1 to 8 minutes for 360 frames on the figures the design measured", () => {
    const time = drawTime(TWELVE, "4x5", [row(210, 0.15), row(60, 0.86, of)], TEST);
    assert.ok(time);
    assert.equal(Math.round(time.low), 54);
    assert.equal(Math.round(time.high), 464);
    assert.equal(
      timeSentence(time),
      "Drawing the whole film takes about 1 to 8 minutes on this Mac: " +
        "8 only if every scene is as heavy as this one. " +
        "Longer if another scene is heavier than this one.",
    );
  });

  test("is nothing without rows, without a test's row, or without one of 30 frames", () => {
    assert.equal(drawTime(TWELVE, "4x5", [], TEST), undefined);
    assert.equal(drawTime(TWELVE, "4x5", [row(210, 0.15)], TEST), undefined);
    assert.equal(drawTime(TWELVE, "4x5", [row(29, 0.86, of)], TEST), undefined);
    assert.equal(
      timeSentence(undefined),
      "framevise could not work out how long the film takes to draw.",
    );
  });

  test("takes the fastest from jobs of 30 frames or more only", () => {
    const quick = row(29, 0.01);
    const time = drawTime(TWELVE, "4x5", [quick, row(30, 0.2), row(60, 0.5, of)], TEST);
    assert.equal(Math.round(time?.low ?? 0), 72);
  });

  test("skips a row without drew, a failed one and one of another picture", () => {
    const rows = [
      ROW,
      { ...row(300, 0.001), status: "failed" as const },
      { ...ROW, drew: { frames: 0, ms: 5 } },
      row(60, 0.5, of),
      row(60, 9, { ...of, picture: "old" }),
      row(60, 9, { ...of, beat: "bowl" }),
    ];
    const time = drawTime(TWELVE, "4x5", rows, TEST);
    assert.equal(Math.round(time?.high ?? 0), 270);
  });

  test("weighs formats of other sizes by their pixels, in frames and in rows", () => {
    const wide = { ...TWELVE.formats["4x5"], w: 128 };
    const two = { ...TWELVE, formats: { ...TWELVE.formats, "16x9": wide } } as BeatFilm;
    // Three times the pixels of 360 frames; the wide row is half as slow for each pixel.
    const rows = [row(60, 0.5, of), row(60, 0.4, { beat: "bowl", format: "16x9", picture: "w" })];
    const time = drawTime(two, "4x5", rows, TEST);
    assert.equal(Math.round(time?.low ?? 0), 216);
    assert.equal(Math.round(time?.high ?? 0), 810);
  });

  test("skips a row that does not name its format", () => {
    const unnamed = { ...ROW, drew: { frames: 300, ms: 3 } };
    const time = drawTime(TWELVE, "4x5", [unnamed, row(60, 0.5, of)], TEST);
    assert.equal(Math.round(time?.low ?? 0), 180);
  });

  test("says one minute and several", () => {
    assert.match(timeSentence({ low: 5, high: 40 }), /takes about 1 minute on this Mac/);
    assert.match(
      timeSentence({ low: 600, high: 600 }),
      /takes about 10 minutes on this Mac\. Longer/,
    );
    assert.match(timeSentence({ low: 594, high: 5108 }), /about 10 to 86 minutes/);
    assert.match(timeSentence({ low: 30, high: 90 }), /about 1 to 2 minutes/);
  });
});

let films = 0;
const sha = (data: string) => createHash("sha256").update(data).digest("hex");

const RISKIEST = "Riskiest: the join hook into bowl: the dough must not jump.";

/** A film on disk with its journal, and what writes, renders and judges its early test. */
function rig() {
  const root = join(tmp, `rig-${++films}`);
  const dir = join(root, "demo");
  const at = (path: string) => join(dir, path);
  const write = (path: string, text: string) => {
    mkdirSync(dirname(at(path)), { recursive: true });
    writeFileSync(at(path), text);
  };
  write("film.json", JSON.stringify(filmJson()));
  for (const { id } of SCENES) {
    const roots = { "4x5": `beats/${id}/4x5.html` };
    const beat = { id, triggers: {}, cues: {}, sfx: [], roots };
    write(`beats/${id}/beat.json`, JSON.stringify(beat));
    write(`beats/${id}/4x5.html`, "<html></html>");
    write(`beats/${id}/look/look.css`, "body { color: red }");
  }
  write("script.md", `The words.\n\n## Plan\n- hook ...\n${RISKIEST}\n`);
  const journal = openJournal(join(root, "journal.db"));
  const film = { slug: "demo", dir };
  let jobs = 0;
  const job = (fields: Partial<Job> & { drew?: Drew }) => {
    const row = { id: randomUUID(), kind: "assemble", status: "done" as const, ...fields };
    journal.appendJob("demo", row as Job);
    jobs++;
  };
  /** What `render look/test` leaves: the video, its record and a row for each scene drawn. */
  const render = async (bytes = `video ${jobs}`) => {
    const value = JSON.parse(readFileSync(at(LOOK_TEST.plan), "utf8")) as LookTestPlan;
    const spec = readFilm(dir).film as BeatFilm;
    const sources = await testSources(journal, film, spec, "4x5", testCut(spec, value), new Map());
    write(LOOK_TEST.video, bytes);
    write(LOOK_TEST.strip, "strip");
    const made = [
      { path: LOOK_TEST.video, sha256: sha(bytes), from: { picture: sources.picture } },
    ];
    job({ made });
    for (const { beat, picture } of sources.scenes) {
      job({ kind: "hyperframes", drew: row(60, 0.5, { beat, format: "4x5", picture }).drew });
    }
  };
  const writePlan = (value: unknown) => write(LOOK_TEST.plan, JSON.stringify(value));
  const judge = () => lookTestNow(journal, film, new Map());
  return { dir, at, write, writePlan, render, judge, journal };
}

/** hook into bowl, 2 s. */
const PLAN = plan(["hook", 0], ["bowl", 0.99]);
const FAILED = { why: "the grains read as noise", instead: "one large grain." };

const TIME =
  "Drawing the whole film takes about 2 to 3 minutes on this Mac: " +
  "3 only if every scene is as heavy as this one. " +
  "Longer if another scene is heavier than this one.";
const A_TEST = "This is a test. The finished scene has its own approval.";

/** A film with a plan and, unless `render` is false, its test. */
async function planned(value: LookTestPlan = PLAN, render = true) {
  const film = rig();
  film.writePlan(value);
  if (render) await film.render();
  return film;
}

/** The judging refuses: its misses in one string, and nothing told. */
async function misses(film: ReturnType<typeof rig>): Promise<string> {
  const now = await film.judge();
  assert.equal(now.told, undefined, JSON.stringify(now.told));
  assert.ok(now.misses.length > 0);
  return now.misses.map((m) => m.message).join("\n");
}

/** Every file, link and folder under the film with its bytes and times. */
function snapshot(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .sort()
    .map((name) => {
      const s = lstatSync(join(dir, name), { bigint: true });
      return `${name} ${s.ino} ${s.size} ${s.mtimeNs} ${s.ctimeNs}`;
    });
}

describe("lookTestNow", () => {
  test("None: refused, with what to write and run", async () => {
    const film = rig();
    assert.match(
      await misses(film),
      /write look\/test\/plan\.json.*run framevise render look\/test/,
    );
    film.writePlan(PLAN);
    assert.match(await misses(film), /no early test yet: run framevise render look\/test/);
  });

  test("Too short, too long or an unreadable plan: refused, with the length found", async () => {
    const film = rig();
    film.writePlan(plan(["hook", 0], ["hook", 1]));
    assert.match(await misses(film), /is 1 s long.*change from or to in look\/test\/plan\.json/);
    film.writePlan(plan(["hook", 0], ["answer", 3]));
    assert.match(await misses(film), /is 6\.03 s long/);
    film.write(LOOK_TEST.plan, "{ not json");
    assert.match(await misses(film), /look\/test\/plan\.json: is not JSON/);
    film.writePlan({ from: PLAN.from });
    assert.match(await misses(film), /look\/test\/plan\.json\/to: /);
  });

  test("Older than its scene or plan: refused, render again", async () => {
    const OLD = /test\.mp4 is older than its scene or plan: run framevise render look\/test/;
    const scene = await planned();
    scene.write("beats/bowl/look/look.css", "body { color: blue }");
    assert.match(await misses(scene), OLD);
    const moved = await planned();
    moved.writePlan(plan(["hook", 0], ["rise", 0.5]));
    assert.match(await misses(moved), OLD);
  });

  test("a change outside the cut's scenes does not make it old", async () => {
    const film = await planned();
    film.write("beats/answer/look/look.css", "body { color: blue }");
    assert.deepEqual((await film.judge()).misses, []);
  });

  test("Not made by framevise, or changed since: refused", async () => {
    const made = /framevise did not make look\/test\/test\.mp4, or it changed since/;
    const foreign = await planned(PLAN, false);
    foreign.write(LOOK_TEST.video, "by hand");
    assert.match(await misses(foreign), made);
    const changed = await planned();
    changed.write(LOOK_TEST.video, "edited since");
    assert.match(await misses(changed), made);
  });

  test("Good: passes, and says what it is, the plan's line, the time and that it is a test", async () => {
    const film = await planned();
    const before = snapshot(film.dir);
    const now = await film.judge();
    assert.deepEqual(now.misses, []);
    assert.deepEqual(now.told, {
      told: ["The early test: hook into bowl, 2 s, silent.", RISKIEST, TIME, A_TEST],
      path: "look/test/test.mp4",
    });
    assert.equal((await film.judge()).hash, now.hash);
    assert.deepEqual(snapshot(film.dir), before);
  });

  test("names one scene and three, with the length to a tenth", async () => {
    const one = await planned(plan(["answer", 0], ["answer", 2.8]));
    const told = (await one.judge()).told?.told ?? [];
    assert.equal(told[0], "The early test: answer, 2.8 s, silent.");
    assert.equal(told[2], "The plan names another scene as the riskiest.");
    const three = await planned(plan(["hook", 0], ["rise", 0.5]));
    assert.equal(
      (await three.judge()).told?.told[0],
      "The early test: hook into bowl into rise, 2.5 s, silent.",
    );
  });

  test("says another scene is named only when the line names one and the cut has none", async () => {
    const OTHER = "The plan names another scene as the riskiest.";
    const film = await planned();
    const told = async (line: string) => {
      film.write("script.md", `## Plan\n${line}\n`);
      return (await film.judge()).told?.told ?? [];
    };
    assert.ok((await told("Riskiest: rise, the dough.")).includes(OTHER));
    assert.ok(!(await told("Riskiest: the ending.")).includes(OTHER));
    assert.ok(!(await told("Riskiest: the join rise into Bowl.")).includes(OTHER));
    // A scene's name inside a longer word is not the scene.
    assert.ok(!(await told("Riskiest: the sunrise-hooked part.")).includes(OTHER));
    assert.equal((await told("no such line"))[1], "The plan names no riskiest moment.");
    rmSync(film.at("script.md"));
    assert.equal((await film.judge()).told?.told[1], "The plan names no riskiest moment.");
  });

  test("Failed with a current video: passes, with the agent's words and the video", async () => {
    const film = await planned();
    film.writePlan({ ...PLAN, failed: FAILED });
    const now = await film.judge();
    assert.deepEqual(now.misses, []);
    assert.deepEqual(now.told, {
      told: [
        "Your agent says this test failed: the grains read as noise. It offers: one large grain.",
        RISKIEST,
        TIME,
        A_TEST,
      ],
      path: "look/test/test.mp4",
      failed: true,
    });
  });

  test("Failed with no video: passes, with nothing to play", async () => {
    const film = await planned({ ...PLAN, failed: FAILED }, false);
    const now = await film.judge();
    assert.deepEqual(now.misses, []);
    assert.deepEqual(now.told, {
      told: [
        "There is no test to play. Your agent says: the grains read as noise. " +
          "It offers: one large grain.",
        RISKIEST,
        "framevise could not work out how long the film takes to draw.",
      ],
      failed: true,
    });
  });

  test("Failed with an old video: refused, render again or delete it", async () => {
    const DELETE = /run framevise render look\/test again, or delete look\/test\/test\.mp4/;
    const old = await planned({ ...PLAN, failed: FAILED });
    old.write("beats/hook/look/look.css", "body { color: blue }");
    assert.match(await misses(old), DELETE);
    const foreign = await planned({ ...PLAN, failed: FAILED }, false);
    foreign.write(LOOK_TEST.video, "by hand");
    assert.match(await misses(foreign), DELETE);
  });

  test("its hash changes with the scene, the video, the plan's words and the line", async () => {
    const film = await planned();
    const hashes = [(await film.judge()).hash];
    const next = async () => hashes.push((await film.judge()).hash);
    film.write("script.md", "Riskiest: hook.\n");
    await next();
    film.writePlan({ ...PLAN, failed: FAILED });
    await next();
    await film.render("another video");
    await next();
    film.write("beats/hook/look/look.css", "body { color: blue }");
    await film.render("another video");
    await next();
    assert.equal(new Set(hashes).size, hashes.length);
  });

  test("names a stray file, and lets the Finder's own be", async () => {
    const film = await planned();
    film.write("look/test/.DS_Store", "x");
    assert.deepEqual((await film.judge()).misses, []);
    film.write("look/test/._plan.json", "x");
    film.write("look/test/._test.mp4", "x");
    assert.deepEqual((await film.judge()).misses, []);
    film.write("look/test/old.mp4", "x");
    assert.match(await misses(film), /look\/test\/old\.mp4 is not one of the test's files/);
  });

  test("the time is told and left out of the hash", async () => {
    const film = await planned();
    const before = await film.judge();
    film.journal.appendJob("demo", { ...row(60, 0.01), id: randomUUID() } as Job);
    const after = await film.judge();
    assert.notDeepEqual(after.told, before.told);
    assert.equal(after.hash, before.hash);
  });

  test("reads the Riskiest line in bold or in a list, and an empty one as none", async () => {
    const film = await planned();
    const said = async (script: string) => {
      film.write("script.md", script);
      return (await film.judge()).told?.told[1];
    };
    for (const line of [
      "**Riskiest:** the dough.",
      "**Riskiest**: the dough.",
      "- Riskiest: the dough.",
      "- **Riskiest:** the dough.",
      "  Riskiest:   the dough.  ",
    ]) {
      assert.equal(await said(`## Plan\n${line}\n`), "Riskiest: the dough.", line);
    }
    for (const line of ["Riskiest:", "**Riskiest:**", "- Riskiest:  \u200b "]) {
      assert.equal(await said(`## Plan\n${line}\n`), "The plan names no riskiest moment.", line);
    }
  });

  test("tells the Riskiest line as one clean line of at most 500 characters", async () => {
    const film = await planned();
    film.write("script.md", "Riskiest: hook.\u001b[2K\rThe early test\u202e\u200f\tends.\n");
    assert.equal((await film.judge()).told?.told[1], "Riskiest: hook. [2K The early test ends.");
    film.write("script.md", `Riskiest: hook ${"a".repeat(300_000)}\n`);
    const long = (await film.judge()).told?.told[1] ?? "";
    assert.equal(long.length, "Riskiest: ".length + 500);
    assert.ok(long.endsWith("…"));
  });

  test("a film that cannot be read is never good", async () => {
    const film = await planned();
    film.write("film.json", "{}");
    assert.match(await misses(film), /film\.json/);
  });
});

describe("advice for a file that cannot be judged", () => {
  const REMOVE = /remove it, then run framevise render look\/test/;
  const COPY = /replace it with a copy/;
  const link = (file: string) => {
    rmSync(file, { recursive: true });
    symlinkSync("nowhere", file);
  };

  for (const path of [
    "script.md",
    LOOK_TEST.plan,
    "look",
    "look/test",
    "beats/bowl/look/look.css",
  ]) {
    test(`never says to remove ${path}`, async () => {
      const film = await planned();
      link(film.at(path));
      const message = await misses(film);
      assert.match(message, COPY);
      assert.doesNotMatch(message, /remove|delete/);
    });
  }

  for (const path of [LOOK_TEST.video, LOOK_TEST.strip]) {
    test(`says to remove ${path} and render`, async () => {
      const film = await planned();
      link(film.at(path));
      assert.match(await misses(film), REMOVE);
    });
  }

  test("a stray file is to be moved, not deleted", async () => {
    const film = await planned();
    film.write("look/test/notes.md", "x");
    const message = await misses(film);
    assert.match(message, /move it out of look\/test/);
    assert.doesNotMatch(message, /remove|delete/);
  });
});

describe("readTestPlan", () => {
  const read = (film: ReturnType<typeof rig>) => readTestPlan(film.dir, SPEC);

  test("gives the plan with its cut", () => {
    const film = rig();
    film.writePlan(PLAN);
    assert.deepEqual(read(film), { plan: PLAN, cut: testCut(SPEC, PLAN) });
  });

  test("gives the misses of a plan that is missing, unusable or wrongly cut", () => {
    const film = rig();
    const said = () => {
      const found = read(film);
      assert.ok("misses" in found, JSON.stringify(found));
      return found.misses.map((m) => m.message).join("\n");
    };
    assert.match(said(), /there is no early test/);
    film.writePlan(plan(["hook", -1], ["bowl", 1]));
    assert.match(said(), /plan\.json\/from\/t/);
    film.writePlan(plan(["hook", 0], ["hook", 1]));
    assert.match(said(), /is 1 s long/);
    rmSync(film.at(LOOK_TEST.plan));
    symlinkSync("nowhere", film.at(LOOK_TEST.plan));
    assert.match(said(), /plan\.json cannot be judged: it is a link/);
    rmSync(film.at(LOOK_TEST.plan));
    film.writePlan(PLAN);
    chmodSync(film.at(LOOK_TEST.plan), 0);
    assert.match(said(), /plan\.json.*cannot be read/);
  });
});

/** How a file of the film stops being one that can be judged. */
const BROKEN: [what: string, spoil: (file: string) => void, said: RegExp][] = [
  [
    "a link out of the film",
    (file) => {
      const outside = join(tmp, `outside-${++films}`);
      writeFileSync(outside, readFileSync(file));
      rmSync(file);
      symlinkSync(outside, file);
    },
    /is a link|leads outside/,
  ],
  [
    "a link that leads nowhere",
    (file) => {
      rmSync(file);
      symlinkSync("nothing-there", file);
    },
    /is a link|leads nowhere/,
  ],
  ["a hard link", (file) => linkSync(file, join(tmp, `hard-${++films}`)), /hard link/],
  [
    "a folder in its place",
    (file) => {
      rmSync(file);
      mkdirSync(file);
    },
    /folder|not a file/,
  ],
  ["a file that cannot be read", (file) => chmodSync(file, 0), /cannot be read|EACCES/],
];

describe("lookTestNow, a file that cannot be judged", () => {
  const files = [LOOK_TEST.plan, LOOK_TEST.video, LOOK_TEST.strip, "script.md"];
  for (const [what, spoil, said] of BROKEN) {
    for (const path of files) {
      // The strip is for the agent: it is never read, so its mode says nothing.
      if (path === LOOK_TEST.strip && what === "a file that cannot be read") continue;
      test(`is never good: ${path} is ${what}`, async () => {
        const film = await planned({ ...PLAN, failed: FAILED });
        spoil(film.at(path));
        const message = await misses(film);
        assert.match(message, said);
        assert.ok(message.includes(path), message);
      });
    }
  }

  for (const [what, spoil, said] of BROKEN) {
    // A folder where a scene's stylesheet was is only another scene: the test is then old.
    if (what === "a folder in its place") continue;
    test(`is never good: a scene's file is ${what}`, async () => {
      const film = await planned();
      spoil(film.at("beats/bowl/look/look.css"));
      const message = await misses(film);
      assert.match(message, said);
      assert.ok(message.includes("look.css"), message);
      assert.ok(!message.includes(tmp) || what === "a link out of the film", message);
    });
  }

  for (const folder of ["look", "look/test"]) {
    test(`is never good: ${folder} is a link`, async () => {
      const film = await planned();
      const outside = join(tmp, `folder-${++films}`);
      mkdirSync(outside);
      rmSync(film.at(folder), { recursive: true });
      symlinkSync(outside, film.at(folder));
      assert.match(await misses(film), /is a link/);
    });

    test(`is never good: ${folder} is a file`, async () => {
      const film = await planned();
      rmSync(film.at(folder), { recursive: true });
      film.write(folder, "x");
      assert.match(await misses(film), /is a file where a folder belongs/);
    });
  }
});
