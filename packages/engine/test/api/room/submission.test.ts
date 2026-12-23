/** What a gate's board is given: today's files under the stage's `expects`, and the moments. */
import assert from "node:assert/strict";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { opendir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RoomSubmission, type Stage, SUBMISSION_FILES_MAX } from "@framevise/spec";
import {
  CONCEPT_ENTRIES_MAX,
  type Limits,
  MOMENTS_MAX,
  readSubmission,
  readSubmissions,
} from "../../../src/api/room/submission.ts";
import { stageGraph } from "../../../src/film/stages.ts";
import { test } from "../../helpers/spawning.ts";
import { makePipe, neverWaits } from "./pipe.ts";

const stage = (id: string, ...expects: string[]): Stage => ({
  id,
  agent: "a",
  skill: "s",
  refs: [],
  expects,
  allowedJobs: [],
});

/** Reads on a clock that stands still, so no busy machine cuts anything, unless a test gives one. */
const read = (film: string, of: Stage, limits: Limits = { now: () => 0 }) =>
  readSubmission(film, of, limits);

/** Runs `fn` with a film folder, given by its real path, and a file outside it. */
async function withFolder(fn: (film: string, root: string) => void | Promise<void>): Promise<void> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fv-submission-")));
  const film = join(root, "film");
  mkdirSync(film);
  writeFileSync(join(root, "secret.txt"), "outside");
  try {
    await fn(film, root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function put(film: string, path: string, data: string | Buffer = "x") {
  mkdirSync(join(film, path, ".."), { recursive: true });
  writeFileSync(join(film, path), data);
}

/** The head of a PNG: its signature and IHDR's length, name and size. */
function png(width: number, height: number): Buffer {
  const head = Buffer.alloc(24);
  head.write("\x89PNG\r\n\x1a\n", "latin1");
  head.writeUInt32BE(13, 8);
  head.write("IHDR", 12);
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  return head;
}

test("lists the expected files and folders, sorted, and nothing the media route refuses", () =>
  withFolder(async (film, root) => {
    put(film, "concepts.md", "four");
    put(film, "boards/b/2.png");
    put(film, "boards/a.wav");
    put(film, "boards/b.mp4");
    put(film, "boards/c.bin");
    put(film, "elsewhere/kept.txt");
    symlinkSync(join(film, "elsewhere"), join(film, "boards/near"));
    symlinkSync(join(root, "secret.txt"), join(film, "boards/out.txt"));
    symlinkSync(root, join(film, "boards/outside"));
    symlinkSync(join(film, "boards"), join(film, "boards/loop"));
    linkSync(join(root, "secret.txt"), join(film, "boards/hard.txt"));

    const got = RoomSubmission.parse(
      await read(film, stage("concept", "concepts.md", "boards/", "missing.md")),
    );
    assert.deepEqual(got, {
      files: [
        { path: "boards/a.wav", kind: "audio", bytes: 1 },
        { path: "boards/b.mp4", kind: "video", bytes: 1 },
        { path: "boards/b/2.png", kind: "image", bytes: 1 },
        { path: "boards/c.bin", kind: "other", bytes: 1 },
        { path: "boards/near/kept.txt", kind: "document", bytes: 1 },
        { path: "concepts.md", kind: "document", bytes: 4 },
      ],
      truncated: false,
    });
  }));

test("lists at most the cap, and says when that is not all", () =>
  withFolder(async (film) => {
    const name = (i: number) => `many/${String(i).padStart(4, "0")}.txt`;
    for (let i = 0; i < SUBMISSION_FILES_MAX; i++) put(film, name(i));
    const whole = await read(film, stage("concept", "many/"));
    assert.deepEqual([whole.files.length, whole.truncated], [SUBMISSION_FILES_MAX, false]);
    put(film, name(SUBMISSION_FILES_MAX));
    const cut = RoomSubmission.parse(await read(film, stage("concept", "many/")));
    assert.deepEqual([cut.files.length, cut.truncated], [SUBMISSION_FILES_MAX, true]);
    assert.equal(cut.files.at(-1)?.path, name(SUBMISSION_FILES_MAX - 1));
  }));

test("gives the styleframes' moments, each with the stills it has", () =>
  withFolder(async (film) => {
    const moments = [
      { id: "open", beat: "b1", t: 0, why: "the start" },
      { id: "turn", beat: "b1", t: 1.5, why: "the turn" },
    ];
    put(film, "styleframes/plan.json", JSON.stringify({ moments }));
    put(film, "styleframes/open/9x16.png", png(1080, 1920));
    put(film, "styleframes/open/16x9.png", "not a png");
    const got = RoomSubmission.parse(await read(film, stage("styleframes", "styleframes/")));
    const still = { format: "9x16", path: "styleframes/open/9x16.png" };
    assert.deepEqual(got.moments, [
      { ...moments[0], stills: [{ ...still, width: 1080, height: 1920 }] },
      { ...moments[1], stills: [] },
    ]);
    assert.equal((await read(film, stage("look", "styleframes/"))).moments, undefined);
    put(film, "styleframes/plan.json", "broken");
    assert.equal((await read(film, stage("styleframes", "styleframes/"))).moments, undefined);
  }));

test("gives what concept.json says of each option, where the stage expects it", () =>
  withFolder(async (film) => {
    const concept = stage("concept", "concepts.md", "concept.json");
    const failed = [{ question: "tension", why: "both can be had" }];
    const said = { by: "critic", failed };
    const fields = "sentence tension carrier grammar music technique medium bar limits drivenBy";
    const option = Object.fromEntries(fields.split(" ").map((f) => [f, "x"]));
    const write = (...options: object[]) => put(film, "concept.json", JSON.stringify({ options }));
    const old = { ...option, id: "old", material: [] };

    write({ ...old, id: "new", critic: said }, old);
    assert.deepEqual(RoomSubmission.parse(await read(film, concept)).critics, [
      { id: "new", ...said },
    ]);
    assert.equal((await read(film, stage("look", "stylesheet.md"))).critics, undefined);
    write(old);
    const unjudged = await read(film, concept);
    assert.equal("critics" in unjudged || "criticsUnreadable" in unjudged, false);
    for (const broken of ["{ broken", '{"options": []}', undefined]) {
      if (broken === undefined) rmSync(join(film, "concept.json"));
      else put(film, "concept.json", broken);
      assert.equal(RoomSubmission.parse(await read(film, concept)).criticsUnreadable, true);
    }
  }));

/** `concept.json` with `options` judged options, and the ids `o0` up. */
function judgedConcept(options: number, material = 0): string {
  const fields = "sentence tension carrier grammar music technique medium bar limits drivenBy";
  const option = Object.fromEntries(fields.split(" ").map((f) => [f, "x"]));
  return JSON.stringify({
    options: Array.from({ length: options }, (_, i) => ({
      ...option,
      id: `o${i}`,
      material: Array(material).fill({ what: "w", path: "a.png" }),
      critic: { by: "critic", failed: [] },
    })),
  });
}

test("reads a concept.json of 1 MiB and no more", () =>
  withFolder(async (film) => {
    const of = stage("concept", "concept.json");
    const text = judgedConcept(1);
    put(film, "concept.json", text.padEnd(1024 * 1024));
    assert.equal((await read(film, of)).critics?.length, 1);
    put(film, "concept.json", text.padEnd(1024 * 1024 + 1));
    const over = await read(film, of);
    assert.deepEqual([over.critics, over.criticsUnreadable], [undefined, true]);
  }));

test("takes as many concept entries as the cap, its lists' entries counted, and no more", () =>
  withFolder(async (film) => {
    const of = stage("concept", "concept.json");
    put(film, "concept.json", judgedConcept(CONCEPT_ENTRIES_MAX));
    assert.equal((await read(film, of)).critics?.length, CONCEPT_ENTRIES_MAX);
    for (const over of [
      judgedConcept(CONCEPT_ENTRIES_MAX + 1),
      judgedConcept(1, CONCEPT_ENTRIES_MAX),
    ]) {
      put(film, "concept.json", over);
      assert.equal((await read(film, of)).criticsUnreadable, true);
    }
  }));

test("says nothing of another folder's concept.json when the film's becomes a link to it", () =>
  withFolder(async (film, root) => {
    const other = join(root, "other");
    for (const dir of [film, other]) {
      mkdirSync(join(dir, "boards"), { recursive: true });
      writeFileSync(join(dir, "concept.json"), judgedConcept(1));
    }
    // The swap is made as the walk opens a folder, which is before the concept is read.
    const openFolder = async (path: string) => {
      const dir = await opendir(path);
      renameSync(film, join(root, "was"));
      symlinkSync(other, film);
      return dir;
    };
    const of = stage("concept", "boards/", "concept.json");
    const got = await read(film, of, { now: () => 0, openFolder });
    assert.deepEqual(got, { files: [], truncated: false });
  }));

test("lists nothing of a film folder that has become a link", () =>
  withFolder(async (film, root) => {
    put(film, "concepts.md");
    renameSync(film, join(root, "moved"));
    symlinkSync(join(root, "moved"), film);
    assert.deepEqual((await read(film, stage("concept", "concepts.md"))).files, []);
  }));

const board = stage("styleframes", "styleframes/");
const plan = (moments: unknown[]) => JSON.stringify({ moments });
const moment = (i: number) => ({ id: `m${i}`, beat: "b1", t: 0, why: "w" });

/** A clock that moves a millisecond each time it is read. */
const ticking = () => {
  let t = 0;
  return () => t++;
};

test("stops the walk when its time is up, and says the list is cut", () =>
  withFolder(async (film) => {
    for (let i = 0; i < 20; i++) put(film, `many/${String(i).padStart(2, "0")}.txt`);
    const of = stage("concept", "many/");
    const cut = await read(film, of, { answerMs: 40, now: ticking() });
    assert.equal(cut.truncated, true);
    assert.ok(cut.files.length < 20, `${cut.files.length} files`);
    const whole = await read(film, of, { answerMs: 1_000, now: ticking() });
    assert.deepEqual([whole.files.length, whole.truncated], [20, false]);
  }));

test("shares one deadline among the gates of an answer, the first ones served first", () =>
  withFolder(async (film) => {
    const stages = Array.from({ length: 5 }, (_, gate) => {
      for (let i = 0; i < 20; i++) put(film, `g${gate}/${i}.txt`);
      return stage(`s${gate}`, `g${gate}/`);
    });
    const got = await readSubmissions(film, stages, { answerMs: 150, now: ticking() });
    const [first, ...rest] = stages.map(({ id }) => got.get(id));
    assert.deepEqual([first?.files.length, first?.truncated], [20, false]);
    assert.deepEqual(rest.at(-1), { files: [], truncated: true });
    const total = [first, ...rest].reduce((n, s) => n + (s?.files.length ?? 0), 0);
    assert.ok(total < 40, `${total} files in all`);
  }));

test("gives way between slices, so what else waits runs", () =>
  withFolder(async (film) => {
    // Files named one by one: nothing here reads a folder, so only the walk itself gives way.
    const files = Array.from({ length: 20 }, (_, i) => `f${i}.txt`);
    for (const file of files) put(film, file);
    let done = false;
    let ran = false;
    const reading = readSubmissions(film, [stage("concept", ...files)], {
      sliceMs: 5,
      now: ticking(),
    }).then(() => {
      done = true;
    });
    setTimeout(() => {
      ran = !done;
    }, 0);
    await reading;
    assert.ok(ran, "a timer ran before the read ended");
  }));

test("reads a film's stages once for the requests that come meanwhile", () =>
  withFolder(async (film) => {
    put(film, "concepts.md");
    const stages = [stage("concept", "concepts.md")];
    const still = { now: () => 0 };
    const first = readSubmissions(film, stages, still);
    assert.equal(readSubmissions(film, stages, still), first);
    await first;
    put(film, "concepts.md", "rewritten");
    const later = await readSubmissions(film, stages, still);
    assert.equal(later.get("concept")?.files[0]?.bytes, 9);
  }));

test("stops looking for stills when their time is up, and says it is cut", () =>
  withFolder(async (film) => {
    put(film, "styleframes/plan.json", plan([moment(0), moment(1)]));
    put(film, "styleframes/m1/16x9.png", png(16, 9));
    const got = await read(film, stage("styleframes"), { answerMs: 3, now: ticking() });
    assert.equal(got.truncated, true);
    assert.equal(got.moments?.length, 2);
    assert.deepEqual(got.moments?.[1]?.stills, []);
  }));

test("lists none of the metadata files macOS leaves on a disk", () =>
  withFolder(async (film) => {
    put(film, "boards/a.png");
    put(film, "boards/._a.png");
    put(film, "boards/._hidden/b.png");
    put(film, "._concepts.md");
    const got = await read(film, stage("concept", "boards/", "._concepts.md"));
    assert.deepEqual(
      got.files.map((f) => f.path),
      ["boards/a.png"],
    );
  }));

test("tells no plan from a plan that cannot be read", () =>
  withFolder(async (film, root) => {
    const shown = async () => RoomSubmission.parse(await read(film, board));
    mkdirSync(join(film, "styleframes"));
    assert.deepEqual(await shown(), { files: [], truncated: false });
    const path = join(film, "styleframes/plan.json");
    const error = async (why: RegExp) => {
      const got = await shown();
      assert.equal(got.moments, undefined);
      assert.match(got.planError ?? "", /^the plan could not be read: /);
      assert.match(got.planError ?? "", why);
      assert.ok(!got.planError?.includes(root), got.planError);
      rmSync(path, { recursive: true, force: true });
    };
    writeFileSync(path, "broken");
    await error(/plan\.json is not JSON/);
    writeFileSync(path, plan([{ ...moment(0), t: -1 }]));
    await error(/plan\.json moments\.0\.t: /);
    writeFileSync(path, " ".repeat(1024 * 1024 + 1));
    await error(/is larger than 1 MiB/);
    symlinkSync("nowhere", path);
    await error(/plan\.json is a link that leads nowhere/);
    symlinkSync(join(root, "secret.txt"), path);
    await error(/resolves outside the film folder; replace the link/);
    mkdirSync(path);
    await error(/is not a file but a folder/);
    linkSync(join(root, "secret.txt"), path);
    await error(/replace it with a copy/);
  }));

test("says a plan that is a named pipe cannot be read, without waiting", () =>
  withFolder(async (film) => {
    mkdirSync(join(film, "styleframes"));
    const path = join(film, "styleframes/plan.json");
    makePipe(path);
    const got = await neverWaits(path, () => read(film, board));
    assert.match(got.planError ?? "", /is not a file but a named pipe/);
  }));

test("takes as many moments as the cap and refuses one more before the schema", () =>
  withFolder(async (film) => {
    const moments = Array.from({ length: MOMENTS_MAX }, (_, i) => moment(i));
    put(film, "styleframes/plan.json", plan(moments));
    assert.equal((await read(film, board)).moments?.length, MOMENTS_MAX);
    // Every id the same: the schema would say so, had it run.
    put(film, "styleframes/plan.json", plan(Array(MOMENTS_MAX + 1).fill(moment(0))));
    const over = await read(film, board);
    assert.match(over.planError ?? "", /has 1001 moments, more than the 1000 the board takes/);
  }));

test("gives an answer half a second: 300 ms in it is whole, past 500 it is cut", () =>
  withFolder(async (film) => {
    put(film, "concepts.md");
    const of = stage("concept", "concepts.md");
    /** A clock that reads 0 as the request is made and its read starts, `later` ever after. */
    const jumping = (later: number) => {
      let calls = 0;
      return () => (++calls > 2 ? later : 0);
    };
    assert.equal((await read(film, of, { now: jumping(300) })).truncated, false);
    assert.equal((await read(film, of, { now: jumping(501) })).truncated, true);
  }));

test("does not hand a read that has begun to a later request", () =>
  withFolder(async (film) => {
    put(film, "a.md", "before");
    const names = Array.from({ length: 20 }, (_, i) => `z${i}.md`);
    for (const name of names) put(film, name);
    const stages = [stage("concept", "a.md", ...names)];
    let calls = 0;
    let later: ReturnType<typeof readSubmissions> | undefined;
    let joined: ReturnType<typeof readSubmissions> | undefined;
    // The clock is read all along the walk: by the thirtieth time, a.md is behind it.
    const now = () => {
      if (++calls === 30) {
        put(film, "a.md", "written while it ran");
        later = readSubmissions(film, stages, { now: () => 0 });
        joined = readSubmissions(film, stages, { now: () => 0 });
      }
      return 0;
    };
    const first = readSubmissions(film, stages, { now });
    const bytes = async (of: typeof later) => (await of)?.get("concept")?.files[0]?.bytes;
    assert.equal(await bytes(first), 6);
    assert.equal(await bytes(later), 20);
    assert.equal(joined, later, "two that wait share the one read");
  }));

test("counts skipped names against the deadline and gives way between them", () =>
  withFolder(async (film) => {
    mkdirSync(join(film, "boards"));
    let done = false;
    let ran = false;
    // Names that come with no wait on the disk, so only the walk itself can give way.
    const sidecars = async () =>
      (async function* () {
        for (let i = 0; i < 30; i++) yield { name: `._${i}`, isDirectory: () => false };
      })();
    const of = stage("concept", "boards/");
    const limits = { sliceMs: 3, openFolder: sidecars };
    const reading = read(film, of, { ...limits, answerMs: 1_000, now: ticking() });
    setTimeout(() => {
      ran = !done;
    }, 0);
    assert.equal((await reading).truncated, false);
    done = true;
    assert.ok(ran, "a timer ran before the read ended");
    assert.equal(
      (await read(film, of, { ...limits, answerMs: 15, now: ticking() })).truncated,
      true,
    );
  }));

/** Opens real folders whose names are held back until `release`, and fail then if `fail`. */
function held(fail = false) {
  let release = () => {};
  const gate = new Promise<void>((open, shut) => {
    release = () => (fail ? shut(new Error("the disk is gone")) : open());
  });
  gate.catch(() => {});
  const opened: Awaited<ReturnType<typeof opendir>>[] = [];
  /** Resolves once a read of the names has ended, which closes its folder. */
  let end = () => {};
  const closed = new Promise<void>((resolve) => {
    end = resolve;
  });
  const openFolder = async (path: string) => {
    const dir = await opendir(path);
    opened.push(dir);
    return (async function* () {
      try {
        try {
          await gate;
        } catch (e) {
          await dir.close();
          throw e;
        }
        yield* dir;
      } finally {
        end();
      }
    })();
  };
  return { openFolder, opened, closed, release: () => release() };
}

for (const fail of [false, true]) {
  const how = fail ? "fails" : "comes";
  test(`stops waiting for a folder's names at the deadline; what ${how} later harms nothing`, () =>
    withFolder(async (film) => {
      for (const name of ["a", "b", "c"]) put(film, `boards/${name}.png`);
      const slow = held(fail);
      const unhandled: unknown[] = [];
      const note = (e: unknown) => unhandled.push(e);
      process.on("unhandledRejection", note);
      try {
        const got = await read(film, stage("concept", "boards/"), {
          answerMs: 20,
          now: ticking(),
          openFolder: slow.openFolder,
        });
        assert.deepEqual(got, { files: [], truncated: true });
        slow.release();
        await slow.closed;
        // A rejection nobody handled is told of on a later turn of the loop.
        await new Promise((resolve) => setTimeout(resolve, 0));
        assert.deepEqual(unhandled, []);
        assert.equal(slow.opened.length, 1);
        await assert.rejects(async () => slow.opened[0]?.read(), { code: "ERR_DIR_CLOSED" });
      } finally {
        process.off("unhandledRejection", note);
      }
    }));
}

test("takes the time a read waited its turn from its deadline", () =>
  withFolder(async (film) => {
    mkdirSync(join(film, "boards"));
    let t = 0;
    // Ten names, 40 ms apart: inside half a second, and past what is left after 600 ms of waiting.
    const openFolder = async () =>
      (async function* () {
        for (let i = 0; i < 10; i++) {
          t += 40;
          yield { name: `n${i}`, isDirectory: () => false };
        }
      })();
    const of = stage("concept", "boards/");
    const limits = { now: () => t, openFolder };
    assert.equal((await read(film, of, limits)).truncated, false);
    const queued = read(film, of, limits);
    t += 600;
    assert.equal((await queued).truncated, true);
  }));

test("every gate of a new film shows files, and none lists the sound's parts", () =>
  withFolder(async (film) => {
    for (const path of [
      "research/inspiration.md",
      "research/subject.md",
      "research/audience.md",
      "research/measurements/README.md",
      "concepts.md",
      "concept.json",
      "script.md",
      "film.json",
      "beats/b1/beat.json",
      "film/animatic/demo-9x16.mp4",
      ".fv/sound/film/animatic/demo-9x16/voice.wav",
      "stylesheet.md",
      "styleframes/m1/9x16.png",
      "film/renders/demo-9x16.mp4",
      ".fv/sound/film/renders/demo-9x16/mix.wav",
    ]) {
      put(film, path);
    }
    for (const of of stageGraph().stages.filter((s) => s.gate)) {
      const { files } = await read(film, of);
      assert.ok(files.length > 0, `${of.gate} shows nothing`);
      assert.deepEqual(
        files.filter((f) => f.path.startsWith(".fv/") || f.path.endsWith(".wav")),
        [],
        of.gate,
      );
    }
    const shown = async (id: string) =>
      (await read(film, stageGraph().stages.find((s) => s.id === id) as Stage)).files.map(
        (f) => f.path,
      );
    assert.ok((await shown("script")).includes("film/animatic/demo-9x16.mp4"));
    assert.deepEqual(await shown("film"), ["film/renders/demo-9x16.mp4"]);
  }));

const LEFTOVER = ".demo-9x16.01234567-89ab-cdef-0123-456789abcdef.tmp.mp4";

/** A film of one beat with what a render leaves in its folder and what a person keeps there. */
function beatFolder(film: string) {
  put(film, "film.json", JSON.stringify({ beats: [{ id: "b1", dur: 1, dir: "beats/b1" }] }));
  for (const path of [
    "beats/b1/beat.json",
    "beats/b1/notes.md",
    "beats/b1/renders/b1-9x16.mp4",
    "beats/b1/index.html",
    "beats/b1/preview.mp4",
    "beats/b1/assets/renders/phone.mp4",
    "beats/b1/assets/lottie.json",
    "beats/b1/.hyperframes/video-state.json.bak",
    "beats/b1/.hyperframes/studio-motion.json",
  ]) {
    put(film, path, "1234");
  }
}

test("under beats/ lists the made films and the documents, not the material", () =>
  withFolder(async (film) => {
    beatFolder(film);
    const { files } = await read(film, stage("beat", "beats/"));
    assert.deepEqual(
      files.map((f) => f.path),
      ["beats/b1/beat.json", "beats/b1/notes.md", "beats/b1/renders/b1-9x16.mp4"],
    );
  }));

test("counts what it does not list in a digest, so a change there is noticed", () =>
  withFolder(async (film) => {
    beatFolder(film);
    const of = stage("beat", "beats/");
    const digest = async () => RoomSubmission.parse(await read(film, of)).material;
    const first = await digest();
    assert.ok(first);
    assert.equal(await digest(), first);
    const seen: (string | undefined)[] = [first];
    // The same size, written again.
    put(film, "beats/b1/assets/renders/phone.mp4", "4321");
    seen.push(await digest());
    put(film, "beats/b1/assets/new.png");
    seen.push(await digest());
    rmSync(join(film, "beats/b1/.hyperframes"), { recursive: true });
    seen.push(await digest());
    assert.equal(new Set(seen).size, seen.length);
    assert.equal((await read(film, stage("look", "film.json"))).material, undefined);
  }));

test("lists a beat's renders when film.json cannot be read", () =>
  withFolder(async (film) => {
    beatFolder(film);
    put(film, "film.json", "{");
    const { files } = await read(film, stage("beat", "beats/"));
    assert.ok(files.some((f) => f.path === "beats/b1/renders/b1-9x16.mp4"));
    assert.ok(!files.some((f) => f.path === "beats/b1/assets/renders/phone.mp4"));
  }));

test("never lists or counts a video named as assemble's temporary file", () =>
  withFolder(async (film) => {
    put(film, "film/animatic/demo-9x16.mp4");
    put(film, `film/animatic/${LEFTOVER}`);
    const of = stage("script", "film/animatic/");
    const { files, material } = await read(film, of);
    assert.deepEqual(
      files.map((f) => f.path),
      ["film/animatic/demo-9x16.mp4"],
    );
    assert.equal(material, undefined);
  }));

test("what the system writes by itself neither counts nor shows", () =>
  withFolder(async (film) => {
    beatFolder(film);
    const of = stage("beat", "beats/");
    const first = await read(film, of);
    for (const path of ["beats/.DS_Store", "beats/b1/assets/.DS_Store", "beats/b1/._x"]) {
      put(film, path);
    }
    const second = await read(film, of);
    assert.equal(second.material, first.material);
    assert.deepEqual(second.files, first.files);
  }));
