/**
 * What a submit judges of the videos a step shows: made by framevise, of the film as it is now,
 * in every format. The videos here are small files with a journaled record, as `assemble` leaves.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe } from "node:test";
import {
  DEFAULT_HYPERFRAMES_VERSION,
  type Miss,
  type ProcessMode,
  SubmitResponse,
} from "@framevise/spec";
import { createChecks } from "../../src/api/checks.ts";
import { openFilms } from "../../src/api/films.ts";
import { createPage } from "../../src/api/page.ts";
import { JUDGEMENT_MAX_BYTES, names } from "../../src/api/process.ts";
import { publishing } from "../../src/api/room/events.ts";
import { createRoom } from "../../src/api/room/index.ts";
import { readSubmission } from "../../src/api/room/submission.ts";
import { createApi } from "../../src/api/server.ts";
import { judgesMade } from "../../src/api/submitted.ts";
import { writeRegistry } from "../../src/client/index.ts";
import { fileDigest } from "../../src/film/fingerprint.ts";
import { pictureOf } from "../../src/film/made.ts";
import {
  beatRoots,
  contentHash,
  countingBeatWhole,
  engineWritten,
  parts,
  pictureInputs,
} from "../../src/film/picture.ts";
import { readFilm } from "../../src/film/read.ts";
import { importedDefinition, stageGraph } from "../../src/film/stages.ts";
import { openJournal } from "../../src/journal/index.ts";
import { appendAssets } from "../../src/manifest/index.ts";
import { SOUND_FILES, soundFolder, soundOf } from "../../src/media/sound.ts";
import { approvalInputs } from "../../src/process/hashes.ts";
import { RefusalError } from "../../src/process/index.ts";
import { recordedInputs } from "../../src/process/inputs.ts";
import { test } from "../helpers/deadline.ts";
import { keepFrames } from "../helpers/frames.ts";
import { polish } from "../helpers/rounds.ts";
import { earlierGraph } from "../process/earlier.ts";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "fv-submitted-")));
after(() => rmSync(tmp, { recursive: true, force: true }));

const FORMATS = { "9x16": [64, 96], "16x9": [96, 64] } as const;
type Format = keyof typeof FORMATS;

/** A tiny mp4 of one color, made once per size, rate and color. */
function video(w: number, h: number, fps = 25, color = "red"): string {
  const file = join(tmp, `${w}x${h}-${fps}-${color}.mp4`);
  execFileSync("ffmpeg", [
    ...["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=${color}:s=${w}x${h}:r=${fps}`],
    ...["-frames:v", "5", "-pix_fmt", "yuv420p", file],
  ]);
  return file;
}

const json = (file: string, value: unknown) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
};

interface Options {
  at?: string;
  mode?: ProcessMode;
  onRead?: () => void;
  /** The film was made in the order before today's, whose research has a gate. */
  earlier?: boolean;
}

let films = 0;

/** A registered film of beats b1 and b2 at step `at`, whose videos the test makes. */
async function rig({ at = "film", mode = "film", onRead, earlier = false }: Options = {}) {
  const graph = earlier ? earlierGraph() : stageGraph();
  const root = join(tmp, `rig-${++films}`);
  const dir = join(root, "demo");
  const home = join(root, "home");
  const format = ([w, h]: readonly [number, number]) => {
    const box = { x: 0, y: 0, w, h };
    const floors = { textPx: 24, labelCapPx: 24 };
    return { w, h, safe: { title: box, action: box, captions: box }, floors };
  };
  json(join(dir, "film.json"), {
    $schema: "film.v0.json",
    specVersion: 0,
    id: "demo",
    title: "demo",
    fps: 25,
    runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
    formats: { "9x16": format(FORMATS["9x16"]), "16x9": format(FORMATS["16x9"]) },
    world: { seed: 0, tokens: {}, text: {} },
    beats: ["b1", "b2"].map((id) => ({ id, dur: 0.4, dir: `beats/${id}` })),
    sound: { mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false } },
  });
  for (const beat of ["b1", "b2"]) {
    const roots = { "9x16": `beats/${beat}/9x16.html`, "16x9": `beats/${beat}/16x9.html` };
    json(join(dir, `beats/${beat}/beat.json`), {
      id: beat,
      triggers: {},
      cues: {},
      sfx: [],
      roots,
    });
    for (const file of Object.values(roots)) writeFileSync(join(dir, file), "<html></html>");
  }
  writeFileSync(join(dir, "idea.md"), "a film");
  writeFileSync(join(dir, "script.md"), "One line.\n");
  writeRegistry([{ dir, definition: { ...graph, mode } }], home);
  const journal = openJournal(join(root, "journal.db"));
  for (const stage of graph.stages) {
    if (stage.id === at) break;
    journal.appendStage("demo", stage);
    if (!stage.gate) continue;
    const decision = { verdict: "approve" as const, at: "2026-12-21T10:00:00Z" };
    const gate = { gate_id: `demo.${stage.gate}`, stage: stage.id };
    journal.appendGate("demo", { ...gate, status: "decided", decision });
  }
  const opened = openFilms({
    journal,
    registry: join(home, "films.json"),
    onProjectionError: (e) => assert.fail(String(e)),
    log: (m) => assert.fail(m),
    ...(onRead ? { onStillRead: onRead } : {}),
  });
  const film = opened.byDir(dir);

  let jobs = 0;
  /** Puts `from` at `path` and journals it as a job's own, of the film as it is now. */
  const make = async (path: string, from = videoFor(path), beat?: string, sound = "silent") => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    copyFileSync(from, join(dir, path));
    const format = path.includes("16x9") ? "16x9" : "9x16";
    const spec = readFilm(dir).film;
    const picture = await pictureOf(journal, film, spec, format, beat, new Map());
    const made = [{ path, sha256: await fileDigest(join(dir, path)), from: { picture, sound } }];
    journal.appendJob("demo", { id: `j${++jobs}`, kind: "assemble", status: "done", made });
  };
  const deliverables = async (place = "film/renders") => {
    for (const format of Object.keys(FORMATS)) await make(`${place}/demo-${format}.mp4`);
  };
  /** Polished in rounds first, where the step asks for them. */
  const submit = async (step = at): Promise<SubmitResponse> => {
    if (mode === "film" && !earlier) polish(journal, film, step);
    return film.process.submit(step);
  };
  const misses = async (step = at): Promise<Miss[]> => {
    const answer = await submit(step);
    return answer.ok ? [] : answer.misses;
  };
  const said = async (step = at) => (await misses(step)).map((m) => m.message).join("\n");
  const submitted = () => journal.submissions("demo").filter((s) => s.stage.id === at).length;
  return {
    dir,
    home,
    journal,
    films: opened,
    film,
    make,
    deliverables,
    submit,
    misses,
    said,
    submitted,
  };
}

/** What the research step's submit asks to find. */
function outputsOfResearch(dir: string): void {
  for (const name of ["idea", "research/inspiration", "research/subject", "research/audience"]) {
    mkdirSync(dirname(join(dir, `${name}.md`)), { recursive: true });
    writeFileSync(join(dir, `${name}.md`), name);
  }
  for (const [file, text] of [
    ["run.py", "print(1)"],
    ["out.txt", "1"],
  ]) {
    mkdirSync(join(dir, "research/measurements/one"), { recursive: true });
    writeFileSync(join(dir, "research/measurements/one", file as string), text as string);
  }
  json(join(dir, "research/measurements/one/measurement.json"), {
    command: "run.py",
    script: "run.py",
    output: "out.txt",
    date: "2026-12-23",
    machine: "a mac",
  });
}

/** `film.json` as far as a test here rewrites it. */
type Film = { beats: unknown[] };

const videoFor = (path: string) => {
  const [w, h] = FORMATS[path.includes("16x9") ? "16x9" : ("9x16" as Format)];
  return video(w, h);
};

describe("the race of a submit that hashes", () => {
  test("a file replaced in the middle of the hash is a miss, and nothing is journaled", async () => {
    let swap = () => {};
    const r = await rig({ onRead: () => swap() });
    await r.deliverables();
    // The first video in order: by the time of the swap, its bytes are read and were good.
    const path = join(r.dir, "film/renders/demo-16x9.mp4");
    swap = () => {
      swap = () => {};
      copyFileSync(video(96, 64, 25, "blue"), path);
    };
    assert.match(await r.said(), /framevise did not make film\/renders\/demo-16x9\.mp4/);
    assert.equal(r.submitted(), 0);
  });

  test("a gate sent back in the middle of the hash is a miss, and nothing is journaled", async () => {
    let send = () => {};
    const r = await rig({ onRead: () => send() });
    await r.deliverables();
    send = () => {
      send = () => {};
      const decision = { verdict: "changes" as const, at: "2026-12-21T11:00:00Z" };
      r.journal.appendDecision("demo", "demo.film", decision);
    };
    assert.match(await r.said(), /sent the gate back/);
    assert.equal(r.submitted(), 0);
  });

  test("the engine's own videos pass", async () => {
    const r = await rig();
    await r.deliverables();
    assert.deepEqual(await r.misses(), []);
    assert.equal(r.submitted(), 1);
  });
});

const DELIVERABLE = "film/renders/demo-9x16.mp4";

const clickAsset = {
  id: "click",
  kind: "audio" as const,
  files: [{ path: "sound/click.wav", sha256: "0".repeat(64) }],
  tool: "synth",
  capability: "sfx",
  provider: "user",
  cost: { credits: 0 },
  licence: { id: "own", commercial: "yes" as const },
  made: { at: "2026-12-21T10:00:00Z" },
};

describe("the videos a step shows", () => {
  test("asks for one in every format, naming the path and the commands", async () => {
    const r = await rig();
    const all = await r.said();
    assert.match(
      all,
      /no video in 9x16 at film\/renders\/demo-9x16\.mp4: run framevise render all, then framevise assemble/,
    );
    assert.match(all, /no video in 16x9 at film\/renders\/demo-16x9\.mp4/);
    await r.make(DELIVERABLE);
    assert.doesNotMatch(await r.said(), /9x16/);
    assert.equal(r.submitted(), 0);
  });

  test("refuses a video made elsewhere, and one re-encoded by hand", async () => {
    const r = await rig();
    await r.deliverables();
    copyFileSync(video(64, 96, 25, "green"), join(r.dir, DELIVERABLE));
    copyFileSync(video(64, 96), join(r.dir, "film/renders/mine.mp4"));
    const all = await r.said();
    assert.match(
      all,
      /framevise did not make film\/renders\/demo-9x16\.mp4, or it was changed since: move it elsewhere to keep it, then run .*framevise assemble/,
    );
    assert.match(all, /film\/renders\/mine\.mp4 is no video of the film .*move it elsewhere/);
    rmSync(join(r.dir, "film/renders/mine.mp4"));
    await r.make(DELIVERABLE);
    assert.deepEqual(await r.misses(), []);
  });

  for (const [name, w, h, fps, said] of [
    ["another size", 32, 48, 25, /is 32x48 and the film's 9x16 is 64x96/],
    ["a low rate", 64, 96, 12, /shows 12 fps and a video of this film shows at least 25/],
  ] as const) {
    test(`refuses a video of ${name}, naming both numbers`, async () => {
      const r = await rig();
      await r.deliverables();
      // Journaled as framevise's own, so only the numbers are wrong.
      await r.make(DELIVERABLE, video(w, h, fps));
      assert.match(await r.said(), said);
    });
  }

  test("refuses an older picture, naming the commands, and takes it made again", async () => {
    const r = await rig();
    await r.deliverables();
    writeFileSync(join(r.dir, "beats/b1/9x16.html"), "<html>edited</html>");
    assert.match(
      await r.said(),
      /demo-9x16\.mp4 was made from an older picture: run framevise render all, then framevise assemble/,
    );
    await r.deliverables();
    assert.deepEqual(await r.misses(), []);
  });

  test("refuses a video without the sound the film now has, naming mix", async () => {
    const r = await rig();
    await r.deliverables();
    mkdirSync(join(r.dir, "sound"));
    writeFileSync(join(r.dir, "sound/click.wav"), "a click");
    appendAssets(r.dir, [clickAsset]);
    const file = join(r.dir, "film.json");
    const film = JSON.parse(readFileSync(file, "utf8"));
    json(file, { ...film, sound: { ...film.sound, music: { asset: "click" } } });
    assert.match(await r.said(), /sound as it is now: run framevise mix, then framevise assemble/);
  });

  test("refuses a video that holds an older mix than the one kept", async () => {
    const r = await rig();
    await r.deliverables();
    mkdirSync(join(r.dir, "sound"));
    writeFileSync(join(r.dir, "sound/click.wav"), "a click");
    appendAssets(r.dir, [clickAsset]);
    const file = join(r.dir, "film.json");
    const film = JSON.parse(readFileSync(file, "utf8"));
    json(file, { ...film, sound: { ...film.sound, music: { asset: "click" } } });
    const sound = (await soundOf(readFilm(r.dir), undefined, "9x16")).hash;
    const folder = soundFolder(DELIVERABLE);
    mkdirSync(join(r.dir, folder), { recursive: true });
    const parts = await Promise.all(
      SOUND_FILES.map(async (name) => {
        writeFileSync(join(r.dir, folder, name), name);
        const sha256 = await fileDigest(join(r.dir, folder, name));
        return { path: `${folder}/${name}`, sha256, from: { sound } };
      }),
    );
    await r.make(DELIVERABLE, undefined, undefined, sound);
    r.journal.appendJob("demo", { id: "remix", kind: "mix", status: "done", made: parts });
    assert.match(await r.said(), /demo-9x16\.mp4 holds an older mix.*run framevise assemble$/m);
  });

  test("judges the grey film at the script step, in its own place", async () => {
    const r = await rig({ at: "script" });
    assert.match(
      await r.said(),
      /film\/animatic\/demo-16x9\.mp4: run framevise render all, then framevise assemble/,
    );
    await r.deliverables("film/animatic");
    assert.deepEqual(await r.misses(), []);
  });

  test("a stale grey film does not stop the assemble step, which cannot remake it", async () => {
    const r = await rig({ at: "assemble" });
    await r.deliverables("film/animatic");
    writeFileSync(join(r.dir, "beats/b1/9x16.html"), "<html>edited</html>");
    await r.deliverables();
    assert.deepEqual(await r.misses(), []);
  });

  test("asks the beat step for one beat in every format, and judges every beat video", async () => {
    const r = await rig({ at: "beat" });
    assert.match(
      await r.said(),
      /no beat has a video in every format \(9x16, 16x9\).*framevise render b1, then framevise assemble --beat b1/,
    );
    await r.make("beats/b2/renders/b2-9x16.mp4", undefined, "b2");
    assert.match(await r.said(), /no beat has a video in every format/);
    await r.make("beats/b2/renders/b2-16x9.mp4", undefined, "b2");
    copyFileSync(video(64, 96), join(r.dir, "beats/b2/renders/hand.mp4"));
    assert.match(await r.said(), /beats\/b2\/renders\/hand\.mp4 is no video.*move it elsewhere/);
    rmSync(join(r.dir, "beats/b2/renders/hand.mp4"));
    await r.make("beats/b1/renders/b1-9x16.mp4", undefined, "b1");
    writeFileSync(join(r.dir, "beats/b1/9x16.html"), "<html>edited</html>");
    assert.match(
      await r.said(),
      /run framevise render b1, then framevise assemble --beat b1, or delete beats\/b1/,
    );
    rmSync(join(r.dir, "beats/b1/renders"), { recursive: true });
    assert.deepEqual(await r.misses(), []);
  });

  test("counts the videos of a beat that keeps its folder outside beats/", async () => {
    const r = await rig({ at: "beat" });
    const file = join(r.dir, "film.json");
    const film = JSON.parse(readFileSync(file, "utf8"));
    cpSync(join(r.dir, "beats/b1"), join(r.dir, "scenes/b1"), { recursive: true });
    const beat = join(r.dir, "scenes/b1/beat.json");
    const roots = { "9x16": "scenes/b1/9x16.html", "16x9": "scenes/b1/16x9.html" };
    json(beat, { ...JSON.parse(readFileSync(beat, "utf8")), roots });
    film.beats[0].dir = "scenes/b1";
    json(file, film);
    await r.make("scenes/b1/renders/b1-9x16.mp4", undefined, "b1");
    await r.make("scenes/b1/renders/b1-16x9.mp4", undefined, "b1");
    assert.deepEqual(await r.misses(), []);
  });

  test("never tells anyone to delete a file framevise did not make", async () => {
    const r = await rig();
    await r.deliverables();
    copyFileSync(video(64, 96, 25, "green"), join(r.dir, DELIVERABLE));
    copyFileSync(video(96, 64, 12), join(r.dir, "film/renders/demo-16x9.mp4"));
    copyFileSync(video(64, 96), join(r.dir, "film/renders/mine.mp4"));
    copyFileSync(video(32, 32), join(r.dir, "film/renders/small-9x16.mp4"));
    const all = await r.misses();
    assert.equal(all.length, 4);
    for (const { path, message } of all) {
      assert.doesNotMatch(message, /delete/, path);
      assert.match(message, /move it elsewhere/, path);
    }
  });

  test("says delete for a video framevise made under a name the film has not", async () => {
    const r = await rig();
    await r.deliverables();
    await r.make("film/renders/demo-old-9x16.mp4");
    assert.match(await r.said(), /delete film\/renders\/demo-old-9x16\.mp4/);
  });

  test("leaves a clip a page draws from alone, at any depth", async () => {
    const r = await rig({ at: "beat" });
    await r.make("beats/b1/renders/b1-9x16.mp4", undefined, "b1");
    await r.make("beats/b1/renders/b1-16x9.mp4", undefined, "b1");
    mkdirSync(join(r.dir, "beats/b2/assets/renders"), { recursive: true });
    copyFileSync(video(32, 32, 10), join(r.dir, "beats/b2/assets/renders/phone.mp4"));
    assert.deepEqual(await r.misses(), []);
  });

  test("asks nothing about the file an engine killed mid-assemble left", async () => {
    const r = await rig();
    await r.deliverables();
    const left = ".demo-9x16.01234567-89ab-cdef-0123-456789abcdef.tmp.mp4";
    writeFileSync(join(r.dir, "film/renders", left), "half a video");
    assert.deepEqual(await r.misses(), []);
  });

  test("refuses the film while a beat it draws from a video is out of date", async () => {
    const r = await rig();
    await r.make("beats/b1/renders/b1-9x16.mp4", undefined, "b1");
    symlinkSync("../b1/renders/b1-9x16.mp4", join(r.dir, "beats/b2/rewind.mp4"));
    writeFileSync(join(r.dir, "beats/b1/9x16.html"), "<html>edited</html>");
    // Made after the edit, from the same old beat video: its own picture is as it is now.
    await r.deliverables();
    assert.match(
      await r.said(),
      /beat b2 draws beats\/b1\/renders\/b1-9x16\.mp4, which is not made/,
    );
    assert.equal(r.submitted(), 0);
  });

  test("leaves a source clip of a beat alone", async () => {
    const r = await rig({ at: "beat" });
    await r.make("beats/b1/renders/b1-9x16.mp4", undefined, "b1");
    await r.make("beats/b1/renders/b1-16x9.mp4", undefined, "b1");
    copyFileSync(video(32, 32, 10), join(r.dir, "beats/b2/clip.mp4"));
    assert.deepEqual(await r.misses(), []);
  });

  test("lists and judges a beat where film.json puts it, outside beats/", async () => {
    const r = await rig({ at: "beat" });
    const file = join(r.dir, "film.json");
    const film = JSON.parse(readFileSync(file, "utf8"));
    for (const [i, id] of ["b1", "b2"].entries()) {
      cpSync(join(r.dir, `beats/${id}`), join(r.dir, `scenes/${id}`), { recursive: true });
      const beat = join(r.dir, `scenes/${id}/beat.json`);
      const roots = { "9x16": `scenes/${id}/9x16.html`, "16x9": `scenes/${id}/16x9.html` };
      json(beat, { ...JSON.parse(readFileSync(beat, "utf8")), roots });
      film.beats[i].dir = `scenes/${id}`;
    }
    json(file, film);
    rmSync(join(r.dir, "beats"), { recursive: true });
    await r.make("scenes/b1/renders/b1-9x16.mp4", undefined, "b1");
    await r.make("scenes/b1/renders/b1-16x9.mp4", undefined, "b1");
    assert.deepEqual(await r.misses(), []);
    assert.deepEqual(await listed(r.dir, "beat"), [
      "scenes/b1/beat.json",
      "scenes/b1/renders/b1-16x9.mp4",
      "scenes/b1/renders/b1-9x16.mp4",
      "scenes/b2/beat.json",
    ]);
    copyFileSync(video(32, 32), join(r.dir, "scenes/b2/renders.mp4"));
    mkdirSync(join(r.dir, "scenes/b2/renders"), { recursive: true });
    copyFileSync(video(32, 32), join(r.dir, "scenes/b2/renders/x.ts"));
    assert.match(await r.said(), /scenes\/b2\/renders\/x\.ts .*move it elsewhere/);
  });

  test("judges no file of a film in lab mode", async () => {
    const r = await rig({ mode: "lab" });
    mkdirSync(join(r.dir, "film/renders"), { recursive: true });
    copyFileSync(video(32, 48), join(r.dir, "film/renders/mine.mp4"));
    assert.equal((await r.submit()).ok, true);
  });
});

const listed = async (dir: string, id: string) => {
  const stage = stageGraph().stages.find((s) => s.id === id);
  assert.ok(stage);
  return (await readSubmission(dir, stage, { now: () => 0 })).files.map((f) => f.path);
};

describe("a folder framevise saves videos in", () => {
  const OWN = ["film/renders/demo-16x9.mp4", "film/renders/demo-9x16.mp4"];
  const clip = () => video(64, 64, 5, "green");
  type Rig = Awaited<ReturnType<typeof rig>>;
  const planted = (name: string) => (r: Rig) => {
    copyFileSync(clip(), join(r.dir, "film/renders", name));
  };
  /** What is put there, the path the miss names, and what of framevise's own is left listed. */
  const cases: [string, (r: Rig) => void | Promise<void>, string, string[]?][] = [
    ["a .ts clip", planted("x.ts"), "film/renders/x.ts"],
    ["a .wmv clip", planted("x.wmv"), "film/renders/x.wmv"],
    ["a .webp picture", planted("x.webp"), "film/renders/x.webp"],
    ["a .gif picture", planted("x.gif"), "film/renders/x.gif"],
    ["an .mkv clip", planted("x.mkv"), "film/renders/x.mkv"],
    ["a file with no ending", planted("clip"), "film/renders/clip"],
    [
      "the .mp4 in capitals",
      (r) => renameSync(join(r.dir, OWN[1] ?? ""), join(r.dir, "film/renders/demo-9x16.MP4")),
      "film/renders/demo-9x16.MP4",
      [OWN[0] ?? ""],
    ],
    ["a folder", (r) => mkdirSync(join(r.dir, "film/renders/takes")), "film/renders/takes"],
    [
      "a link to a made video",
      (r) => symlinkSync("demo-9x16.mp4", join(r.dir, "film/renders/again.mp4")),
      "film/renders/again.mp4",
    ],
    [
      "a link that leaves the film",
      (r) => symlinkSync(clip(), join(r.dir, "film/renders/out")),
      "film/renders/out",
    ],
    [
      "a file renamed to a made file's name",
      async (r) => {
        await r.make("film/renders/demo-old-9x16.mp4", video(64, 96, 25, "blue"));
        renameSync(join(r.dir, "film/renders/demo-old-9x16.mp4"), join(r.dir, OWN[1] ?? ""));
      },
      "film/renders/demo-9x16.mp4",
      [OWN[0] ?? ""],
    ],
  ];

  test("an honest film is listed whole and passes", async () => {
    const r = await rig();
    await r.deliverables();
    writeFileSync(join(r.dir, "film/renders/.DS_Store"), "finder");
    assert.deepEqual(await listed(r.dir, "film"), OWN);
    assert.deepEqual(await r.misses(), []);
  });

  for (const [name, plant, path, own = OWN] of cases) {
    test(`${name} is neither listed nor accepted`, async () => {
      const r = await rig();
      await r.deliverables();
      await plant(r);
      assert.deepEqual(await listed(r.dir, "film"), own);
      const misses = await r.misses();
      assert.deepEqual(
        misses.map((m) => m.path),
        [path],
      );
      assert.match(misses[0]?.message ?? "", /move it elsewhere/);
      assert.equal(r.submitted(), 0);
    });
  }
});

/** The three ways a gate is decided, each through its own handler. */
function ways(r: Awaited<ReturnType<typeof rig>>, gate: string) {
  const { journal, films, home } = r;
  const token = "t";
  const port = () => 1;
  const host = { host: "127.0.0.1:1" };
  const log = (m: string) => assert.fail(m);
  const maxBody = 100_000;
  const page = createPage({ journal, films, token, port, maxBody });
  const room = createRoom({ journal, films, events: {} as never, home, token, port, maxBody, log });
  const info = {} as never;
  const api = createApi({ info, journal, films, home, page: { origin: "", token }, log });
  const answer = async (response: Response | Promise<Response>) => {
    const got = await response;
    return { status: got.status, text: (await got.text()).replace(/&#47;/g, "/") };
  };
  const post = (url: string, body: string, headers: Record<string, string> = host) =>
    new Request(url, { method: "POST", headers, body });
  const link = `http://127.0.0.1:1/gate/${gate}`;
  return {
    socket: (verdict: string) =>
      answer(
        api(post("http://x/v0/gate/decide", JSON.stringify({ gate_id: gate, verdict, note: "n" }))),
      ),
    app: (verdict: string) =>
      answer(
        room(
          post(
            `http://127.0.0.1:1/room/v0/gates/${gate}/decide?token=t`,
            JSON.stringify({ verdict, note: "n" }),
          ),
        ),
      ),
    browser: async (verdict: string) => {
      const shown = await answer(page(new Request(`${link}?token=t`, { headers: host })));
      const seen = /name="seen" value="([^"]+)"/.exec(shown.text)?.[1] ?? "";
      const form = new URLSearchParams({ seen, verdict, note: "n", looked: "on" });
      return answer(page(post(`${link}/decide?token=t`, form.toString())));
    },
  };
}

describe("an approval of a gate that shows videos", () => {
  const SWAPPED = "film/animatic/demo-9x16.mp4";
  const GATE = "demo.animatic";

  async function waiting(options: Options = {}) {
    const r = await rig({ at: "script", ...options });
    await r.deliverables("film/animatic");
    assert.deepEqual(await r.misses(), []);
    r.film.process.openGate("script");
    const path = join(r.dir, SWAPPED);
    const kept = readFileSync(path);
    const approved = () =>
      r.journal
        .decisions("demo")
        .some((d) => d.gate_id === GATE && d.decision.verdict === "approve");
    return { ...r, path, kept, approved, ...ways(r, GATE) };
  }

  for (const way of ["socket", "app", "browser"] as const) {
    test(`is refused from the ${way} while a video is replaced, then taken`, async () => {
      const w = await waiting();
      writeFileSync(w.path, readFileSync(video(64, 96, 25, "green")));
      const refused = await w[way]("approve");
      assert.equal(refused.status, 422, refused.text);
      assert.match(refused.text, /demo\.animatic cannot be approved/);
      assert.match(refused.text, /did not make film\/animatic\/demo-9x16\.mp4.*framevise assemble/);
      assert.match(refused.text, /ask for changes/);
      assert.equal(w.approved(), false);
      writeFileSync(w.path, w.kept);
      assert.equal((await w[way]("approve")).status, 200);
      assert.equal(w.approved(), true);
    });
  }

  test("is refused while a video is missing or out of date, naming what to run", async () => {
    const w = await waiting();
    rmSync(w.path);
    assert.match((await w.socket("approve")).text, /no video in 9x16.*framevise assemble/);
    writeFileSync(w.path, w.kept);
    writeFileSync(join(w.dir, "beats/b1/9x16.html"), "<html>edited</html>");
    assert.match(
      (await w.socket("approve")).text,
      /made from an older picture: run framevise render/,
    );
    assert.equal(w.approved(), false);
  });

  test("still takes a request for changes, after which the video is made again", async () => {
    const w = await waiting();
    rmSync(w.path);
    assert.throws(() => w.film.process.checkJob("assemble"));
    assert.equal((await w.browser("changes")).status, 200);
    w.film.process.checkJob("assemble");
    await w.make(SWAPPED);
    assert.deepEqual(await w.misses(), []);
    w.film.process.openGate("script");
    assert.equal((await w.app("approve")).status, 200);
  });

  test("is refused when a video is swapped while it is checked", async () => {
    let swap = () => {};
    const w = await waiting({ onRead: () => swap() });
    swap = () => {
      swap = () => {};
      writeFileSync(w.path, readFileSync(video(64, 96, 25, "green")));
    };
    assert.equal((await w.socket("approve")).status, 422);
    assert.equal(w.approved(), false);
  });

  test("is refused when the gate was sent back and reopened while it was checked", async () => {
    let turn = () => {};
    const w = await waiting({ onRead: () => turn() });
    turn = () => {
      turn = () => {};
      w.film.process.decide(GATE, "changes", "again");
      w.film.process.submit("script");
    };
    const late = await w.socket("approve");
    assert.match(late.text, /changed while/);
    assert.equal(w.approved(), false);
  });

  test("of a gate that shows no video records its inputs with the decision", async () => {
    const r = await rig({ at: "research", earlier: true });
    outputsOfResearch(r.dir);
    assert.deepEqual(await r.misses("research"), []);
    r.film.process.openGate("research");
    assert.equal((await r.film.process.decide("demo.research", "approve")).status, "decided");
    assert.ok(recordedInputs(r.journal, "demo", "demo.research")?.["idea.md"]);
  });

  test("of an imported film is taken as before", async () => {
    const r = await rig({ at: "script", mode: "lab" });
    await r.submit();
    r.film.process.openGate("script");
    assert.equal((await ways(r, GATE).socket("approve")).status, 200);
  });
});

describe("an approval whose inputs changed", () => {
  type Rig = Awaited<ReturnType<typeof rig>>;
  const refused = async (answer: () => unknown) => {
    try {
      await answer();
    } catch (e) {
      assert.ok(e instanceof RefusalError, String(e));
      return e.body;
    }
    assert.fail("not refused");
  };
  const approve = async (r: Rig, step: string, gate: string) => {
    assert.equal((await r.submit(step)).ok, true, step);
    r.film.process.openGate(step);
    await r.film.process.decide(`demo.${gate}`, "approve");
  };
  /** The film approved, its package step current. */
  const finished = async () => {
    const r = await rig();
    await r.deliverables();
    await approve(r, "film", "film");
    return r;
  };
  const edit = (r: Rig) => writeFileSync(join(r.dir, "beats/b1/9x16.html"), "<html>new</html>");

  test("a beat changed at the package step is named, and the film's approval comes back", async () => {
    const r = await finished();
    assert.equal(
      (await refused(() => r.film.process.checkJob("hyperframes"))).hint?.slice(-21),
      "framevise submit film",
    );
    edit(r);
    const body = await refused(() => r.submit("package"));
    assert.match(body.message ?? "", /beat b1 as drawn in 9x16.*run framevise submit film/);
    // The step is the film's again: it renders, and its videos are judged.
    r.film.process.checkJob("hyperframes");
    assert.match(await r.said("film"), /made from an older picture/);
    await r.deliverables();
    await approve(r, "film", "film");
    assert.equal(r.film.process.next()?.step, "package");
  });

  test("sending the film again once every step is done brings its approval back", async () => {
    const r = await finished();
    for (const step of ["package", "publish"]) {
      mkdirSync(join(r.dir, step));
      assert.equal((await r.submit(step)).ok, true, step);
    }
    assert.equal(r.film.process.next(), null);
    edit(r);
    assert.match((await refused(() => r.submit("publish"))).message ?? "", /submit film/);
    await r.deliverables();
    await approve(r, "film", "film");
    assert.equal(r.film.process.next(), null);
  });

  test("two submits at once: one opens the approval, neither records a step", async () => {
    const r = await finished();
    edit(r);
    const stages = r.journal.submissions("demo").length;
    const both = await Promise.all([
      refused(() => r.submit("package")),
      refused(() => r.submit("package")),
    ]);
    assert.match(both.map((b) => b.message).join(), /changed since film was approved/);
    assert.equal(r.journal.submissions("demo").length, stages);
    assert.equal(r.journal.approvals("demo").filter((a) => a.record.what === "reopened").length, 1);
  });

  test("a source replaced while the grey film waits refuses its approval", async () => {
    const r = await rig({ at: "script" });
    const file = join(r.dir, "film.json");
    const film = JSON.parse(readFileSync(file, "utf8"));
    json(file, { ...film, sources: [{ id: "screen", kind: "recording", tape: "tape.json" }] });
    writeFileSync(join(r.dir, "tape.json"), "take one");
    await r.deliverables("film/animatic");
    assert.equal((await r.submit("script")).ok, true);
    r.film.process.openGate("script");
    writeFileSync(join(r.dir, "tape.json"), "take two");
    const body = await refused(() => r.film.process.decide("demo.animatic", "approve"));
    assert.match(body.message ?? "", /tape\.json changed since script was submitted/);
    assert.equal(r.film.process.awaitsSubmission("demo.animatic"), true);
    // The step is the current one again: it renders, and is sent before he can approve.
    assert.equal(r.film.process.next()?.step, "script");
    r.film.process.checkJob("hyperframes");
    assert.match(
      (await refused(() => r.film.process.decide("demo.animatic", "approve"))).hint ?? "",
      /submit script$/,
    );
    await approve(r, "script", "animatic");
    assert.equal(r.film.process.next()?.step, "styleframes");
  });

  test("a submit of work already refused is not offered for approval by page or room", async () => {
    const r = await finished();
    edit(r);
    await refused(() => r.submit("package"));
    const { journal, films, home } = r;
    const shared = { journal, films, token: "t", port: () => 1, maxBody: 100_000 };
    const page = createPage(shared);
    const log = (m: string) => assert.fail(m);
    const room = createRoom({ ...shared, events: {} as never, home, log });
    const headers = { host: "127.0.0.1:1" };
    const get = async (answer: typeof page, path: string) =>
      (await answer(new Request(`http://127.0.0.1:1${path}?token=t`, { headers }))).text();
    const [listed] = JSON.parse(await get(room, "/room/v0/films")).films;
    assert.equal(listed.gate, null);
    const { gates } = JSON.parse(await get(room, "/room/v0/films/demo"));
    const film = gates.find((g: { gate: { gate_id: string } }) => g.gate.gate_id === "demo.film");
    assert.equal(film.submission, undefined);
    assert.match(await get(page, "/gate/demo.film"), /being made again/);
  });

  test("an open window hears of the refusal, the new submit and the gate's opening", async () => {
    const r = await rig({ at: "research", earlier: true });
    const heard: string[] = [];
    const told = publishing(r.journal, (event) => {
      if (event.type === "gate") heard.push(`${event.gate.gate_id} ${event.gate.status}`);
    });
    const registry = join(r.home, "films.json");
    const onProjectionError = (e: unknown) => assert.fail(String(e));
    const log = (m: string) => assert.fail(m);
    const film = openFilms({ journal: told, registry, onProjectionError, log }).byDir(r.dir);
    outputsOfResearch(r.dir);
    await film.process.submit("research");
    film.process.openGate("research");
    assert.deepEqual(heard.splice(0), ["demo.research pending"]);
    writeFileSync(join(r.dir, "idea.md"), "two");
    await refused(() => film.process.decide("demo.research", "approve"));
    assert.deepEqual(heard.splice(0), ["demo.research pending"], "the refusal");
    await film.process.submit("research");
    assert.deepEqual(heard.splice(0), ["demo.research pending"], "the new submit");
    film.process.openGate("research");
    assert.deepEqual(heard.splice(0), ["demo.research pending"], "the gate's opening");
  });

  test("a replaced source of the grey film is named at the next submit", async () => {
    const r = await rig({ at: "script" });
    const file = join(r.dir, "film.json");
    const film = JSON.parse(readFileSync(file, "utf8"));
    json(file, { ...film, sources: [{ id: "screen", kind: "recording", tape: "tape.json" }] });
    writeFileSync(join(r.dir, "tape.json"), "take one");
    await r.deliverables("film/animatic");
    await approve(r, "script", "animatic");
    writeFileSync(join(r.dir, "tape.json"), "take two");
    // Replaced, then put back before anything looked: nothing to say.
    writeFileSync(join(r.dir, "tape.json"), "take one");
    assert.match(
      (await refused(() => r.submit("film"))).message ?? "",
      /the current step is styleframes/,
    );
    writeFileSync(join(r.dir, "tape.json"), "take two");
    const body = await refused(() => r.submit("styleframes"));
    assert.match(body.message ?? "", /tape\.json changed since animatic was approved/);
    assert.equal(r.film.process.next()?.step, "script");
  });
});

/** What a render of `beat` as the film is now is made from, in `format`. */
function drawing(dir: string, beat: string, format: Format) {
  const spec = readFilm(dir).film;
  const part = parts(spec).find((p) => p.id === beat);
  assert.ok(part);
  return pictureInputs(dir, spec, { ...part, roots: beatRoots(dir, part) }, format);
}

/** A done render of `beat` in every format: its job row and its kept frames. */
async function draw(r: Awaited<ReturnType<typeof rig>>, beat: string): Promise<void> {
  await keepFrames(r.journal, r.film, beat);
  for (const format of Object.keys(FORMATS) as Format[]) {
    const written = engineWritten(r.journal, r.film, new Set());
    const picture = await contentHash(drawing(r.dir, beat, format), written, new Map());
    const drew = { frames: 10, ms: 100, of: { beat, format, picture } };
    const id = `d${++draws}`;
    r.journal.appendJob("demo", { id, kind: "hyperframes", status: "done", drew });
  }
}
let draws = 0;

const edit = (dir: string, beat: string, format: Format = "9x16") =>
  writeFileSync(join(dir, `beats/${beat}/${format}.html`), `<html>${++draws}</html>`);

describe("an approval and the areas a scene names as seen and not read", () => {
  type Rig = Awaited<ReturnType<typeof rig>>;
  const AREA = { box: { "9x16": { x: 0, y: 0, w: 9, h: 9 } }, glance: "a drawn screen" };
  const name = (r: Rig, areas?: object[]) => {
    const file = join(r.dir, "beats/b1/beat.json");
    const beat = JSON.parse(readFileSync(file, "utf8"));
    json(file, { ...beat, glanceAreas: areas });
  };
  const refusal = async (answer: () => unknown) => {
    try {
      await answer();
    } catch (e) {
      assert.ok(e instanceof RefusalError, String(e));
      return e.body.message ?? "";
    }
    assert.fail("not refused");
  };
  const approve = async (r: Rig, step: string, gate = step) => {
    assert.deepEqual(await r.misses(step), []);
    r.film.process.openGate(step);
    await r.film.process.decide(`demo.${gate}`, "approve");
  };
  const CHANGES: [string, object[] | undefined, object[] | undefined][] = [
    ["named", undefined, [AREA]],
    ["moved", [AREA], [{ ...AREA, box: { "9x16": { x: 1, y: 1, w: 9, h: 9 } } }]],
    ["reworded", [AREA], [{ ...AREA, glance: "another screen" }]],
    ["removed", [AREA], undefined],
  ];
  const hardest = async (r: Rig) => {
    for (const format of Object.keys(FORMATS)) {
      await r.make(`beats/b1/renders/b1-${format}.mp4`, undefined, "b1");
    }
  };

  for (const [step, videos] of [
    ["film", (r: Rig) => r.deliverables()],
    ["beat", hardest],
  ] as const) {
    for (const [what, before, after] of CHANGES) {
      test(`of the ${step}: a waiting gate is not approved once one is ${what}`, async () => {
        const r = await rig({ at: step });
        name(r, before);
        await videos(r);
        assert.deepEqual(await r.misses(), []);
        r.film.process.openGate(step);
        name(r, after);
        const said = await refusal(() => r.film.process.decide(`demo.${step}`, "approve"));
        assert.match(said, /scene b1's areas, which framevise check reads, changed since/);
        assert.ok(said.endsWith(`run framevise submit ${step}`), said);
        // Nothing is made again: the same videos are taken.
        await approve(r, step);
      });
    }
  }

  test("of the film: one already given comes back, with no render to repeat", async () => {
    const r = await rig();
    await r.deliverables();
    await approve(r, "film");
    name(r, [AREA]);
    const next = r.film.process.next()?.step as string;
    assert.match(
      await refusal(() => r.submit(next)),
      /scene b1's areas.*run framevise submit film/,
    );
    await approve(r, "film");
    assert.equal(r.film.process.next()?.step, next);
  });

  for (const [when, recorded] of [
    ["", false],
    [", recorded with them by an engine before this too", true],
  ] as const) {
    test(`of the motion test: one already given stands, for the film's shows them${when}`, async () => {
      const r = await rig({ at: "beat" });
      await hardest(r);
      await approve(r, "beat");
      const inputs = recordedInputs(r.journal, "demo", "demo.beat") ?? {};
      assert.ok(Object.keys(inputs).length > 0);
      assert.ok(!Object.keys(inputs).some((name) => name.startsWith("scene ")));
      if (recorded) {
        const areas = { "scene b1's areas, which framevise check reads,": "a".repeat(64) };
        const record = { ...inputs, ...areas };
        r.journal.appendApproval("demo", {
          gate_id: "demo.beat",
          what: "recorded",
          inputs: record,
        });
      }
      name(r, [AREA]);
      const next = r.film.process.next()?.step as string;
      await r.submit(next);
      assert.equal(r.film.process.next()?.step, next);
      // What does change its picture still brings it back.
      writeFileSync(join(r.dir, "beats/b1/renders/b1-9x16.mp4"), "another video");
      assert.match(await refusal(() => r.submit(next)), /b1-9x16\.mp4.*run framevise submit beat/);
    });
  }

  /** The film approved as an engine before this recorded it: `beat.json` whole, no areas. */
  const approvedBefore = async (method: "picture-1" | "picture-2" = "picture-2") => {
    const r = await rig();
    name(r, [AREA]);
    const spec = readFilm(r.dir).film;
    const whole = (format: Format, beat?: string, fonts?: "unasked") =>
      pictureOf(r.journal, r.film, spec, format, beat, countingBeatWhole(new Map()), fonts);
    const fonts = method === "picture-1" ? "unasked" : undefined;
    for (const format of Object.keys(FORMATS) as Format[]) {
      const path = `film/renders/demo-${format}.mp4`;
      mkdirSync(dirname(join(r.dir, path)), { recursive: true });
      copyFileSync(videoFor(path), join(r.dir, path));
      const from = { picture: await whole(format), sound: "silent" };
      const made = [{ path, sha256: await fileDigest(join(r.dir, path)), from }];
      r.journal.appendJob("demo", { id: `old-${format}`, kind: "assemble", status: "done", made });
    }
    await approve(r, "film");
    const now = recordedInputs(r.journal, "demo", "demo.film") ?? {};
    const inputs: Record<string, string> = {};
    for (const [key, value] of Object.entries(now)) {
      if (key.startsWith("scene ")) continue;
      const drawn = /^(?:beat (\S+)|the film) as drawn in (\S+)$/.exec(key);
      inputs[key] = drawn ? `${method}:${await whole(drawn[2] as Format, drawn[1], fonts)}` : value;
    }
    r.journal.appendApproval("demo", { gate_id: "demo.film", what: "recorded", inputs });
    return r;
  };

  const page = (r: Rig, text: string) => {
    for (const format of ["9x16", "16x9"])
      writeFileSync(join(r.dir, `beats/b1/${format}.html`), text);
  };
  /** What a film may hold of areas: the list, and whether its page writes the word. */
  const STATES: [string, object[] | undefined, boolean][] = [
    ["none", undefined, false],
    ["an area", [AREA], false],
    ["an empty list", [], false],
    ["an area a page names", [AREA], true],
    ["a page that names them", undefined, true],
  ];
  const hold = (r: Rig, [, areas, named]: (typeof STATES)[number], text: string) => {
    name(r, areas);
    page(r, `<html>${text}${named ? "<!-- glanceAreas -->" : ""}</html>`);
  };
  /** The film approved and its package step current; what the next submit of it says. */
  const sentOn = async (r: Rig) => {
    mkdirSync(join(r.dir, "package"), { recursive: true });
    try {
      return (await r.submit("package")).ok ? "" : "missed";
    } catch (e) {
      assert.ok(e instanceof RefusalError, String(e));
      return e.body.message ?? "";
    }
  };

  for (const before of STATES) {
    test(`no approval of a film with ${before[0]} outlives a changed page`, async () => {
      for (const after of STATES) {
        const r = await rig();
        hold(r, before, "Ship faster");
        await r.deliverables();
        await approve(r, "film");
        hold(r, after, "Ship SLOWER");
        assert.match(await sentOn(r), /as drawn in .*submit film/, `then ${after[0]}`);
      }
    });
  }

  test("names the areas, and no picture, when only the areas changed", async () => {
    const r = await rig();
    await r.deliverables();
    await approve(r, "film");
    name(r, [AREA]);
    const said = await sentOn(r);
    assert.match(said, /^scene b1's areas, which framevise check reads, changed since/);
  });

  test("asks nothing for an empty list, which names no area", async () => {
    const r = await rig();
    await r.deliverables();
    await approve(r, "film");
    name(r, []);
    assert.equal(await sentOn(r), "");
  });

  for (const [odd, file, text] of [
    ["beat.json holds null", "beats/b1/beat.json", () => "null"],
    [
      "a beat of film.json is null",
      "film.json",
      (f: Film) => ({ ...f, beats: [...f.beats, null] }),
    ],
    [
      "a beat has no folder",
      "film.json",
      (f: Film) => ({ ...f, beats: [...f.beats, { id: "x" }] }),
    ],
    ["beats of film.json is no list", "film.json", (f: Film) => ({ ...f, beats: {} })],
  ] as const) {
    test(`says what changed when ${odd}`, async () => {
      const r = await rig();
      await r.deliverables();
      await approve(r, "film");
      const path = join(r.dir, file);
      const is = text(JSON.parse(readFileSync(path, "utf8")));
      writeFileSync(path, typeof is === "string" ? is : JSON.stringify(is));
      assert.match(await sentOn(r), /as drawn in .*submit film/);
    });
  }

  for (const method of ["picture-1", "picture-2"] as const) {
    test(`leaves one given by ${method} standing, until an area or a page changes`, async () => {
      const r = await approvedBefore(method);
      assert.equal(await sentOn(r), "");
      name(r, [{ ...AREA, glance: "another screen" }]);
      assert.match(await refusal(() => r.submit("publish")), /as drawn in.*submit film/);
      const edited = await approvedBefore(method);
      page(edited, "<html>new <!-- glanceAreas --></html>");
      assert.match(await sentOn(edited), /as drawn in.*submit film/);
    });
  }
});

describe("submit build", () => {
  test("names every scene with no render and what to run, which then passes", async () => {
    const r = await rig({ at: "build" });
    const misses = await r.misses();
    assert.equal(misses.length, 1);
    const message = misses[0]?.message ?? "";
    assert.match(message, /scene b1 \(9x16, 16x9\) and scene b2 \(9x16, 16x9\)/);
    assert.match(message, /Run framevise render b1, then .*then framevise submit build$/);
    assert.equal(r.submitted(), 0);
    const told = [...message.matchAll(/framevise render ([\w-]+)/g)].map((m) => m[1] as string);
    assert.deepEqual(told, ["b1", "b2"]);
    for (const beat of told) await draw(r, beat);
    assert.deepEqual(await r.submit(), { ok: true });
  });

  test("does not count a render made before the scene was changed", async () => {
    const r = await rig({ at: "build" });
    await draw(r, "b1");
    await draw(r, "b2");
    edit(r.dir, "b2", "16x9");
    const said = await r.said();
    // Both formats are drawn from the scene's one folder.
    assert.match(said, /scene b2 \(9x16, 16x9\)/);
    assert.doesNotMatch(said, /b1/);
  });

  test("counts kept frames with no job row, which a render that drew nothing leaves", async () => {
    const r = await rig({ at: "build" });
    await draw(r, "b1");
    await keepFrames(r.journal, r.film, "b2");
    assert.equal((await r.submit()).ok, true);
  });

  test("tells, and does not refuse, a scene still drawn as in the grey film", async () => {
    const r = await rig({ at: "build" });
    await draw(r, "b1");
    await draw(r, "b2");
    await r.make("film/animatic/demo-9x16.mp4");
    edit(r.dir, "b1");
    await draw(r, "b1");
    const answer = await r.submit();
    assert.ok(answer.ok, JSON.stringify(answer));
    assert.equal(answer.notes?.length, 1);
    assert.match(answer.notes?.[0] ?? "", /^scene b2 .*approved grey film.*framevise render b2$/);
  });
});

/** Runs every check over the film, as `framevise check all` does; the report. */
async function checkAll(r: Awaited<ReturnType<typeof rig>>) {
  const checks = createChecks();
  const provenance = { journal: r.journal, slug: "demo", lab: false };
  let run: string | undefined;
  for (;;) {
    const answer = await checks.check(r.dir, { film: r.dir, ...(run ? { run } : {}) }, provenance);
    if (answer.status === "done") return answer;
    run = answer.run;
  }
}

const judgementFile = (r: { dir: string }) => join(r.dir, "critique/judgement.md");

/** A judgement that names what `report` asks to be named. */
function judge(r: { dir: string }, report: Awaited<ReturnType<typeof checkAll>>): void {
  const findings = report.reports.flatMap(({ kind, verdict, findings }) => [
    ...(verdict === "not judged" ? [kind] : []),
    ...findings.filter((f) => f.ok === false).map((f) => `${kind}: ${f.subject}`),
  ]);
  mkdirSync(join(r.dir, "critique"), { recursive: true });
  const videos = "demo-9x16.mp4 and demo-16x9.mp4";
  writeFileSync(judgementFile(r), `Report ${report.at}. ${videos}.\n${findings.join("\n")}\n`);
}

describe("submit critique", () => {
  const made = async () => {
    const r = await rig({ at: "critique" });
    await r.deliverables();
    return r;
  };

  test("refuses an empty folder, and its message leads to acceptance", async () => {
    const r = await made();
    const misses = await r.misses();
    assert.equal(misses.length, 1);
    const first = misses[0]?.message ?? "";
    assert.match(first, /no check report.*no written judgement/);
    assert.match(first, /run framevise check all, then write .*critique\/judgement\.md/);
    assert.match(first, /demo-9x16\.mp4, demo-16x9\.mp4.*then run framevise submit critique/);

    const report = await checkAll(r);
    mkdirSync(join(r.dir, "critique"), { recursive: true });
    writeFileSync(judgementFile(r), "Looks fine.\n");
    const second = await r.said();
    assert.ok(second.includes(report.at), second);
    const unjudged = report.reports.filter((c) => c.verdict === "not judged");
    for (const { kind } of unjudged) assert.ok(second.includes(kind), kind);
    for (const finding of report.reports.flatMap((c) => c.findings)) {
      if (finding.ok === false) assert.ok(second.includes(finding.subject), finding.subject);
    }
    judge(r, report);
    assert.deepEqual(await r.submit(), { ok: true });
  });

  test("asks for the judgement again after a new report", async () => {
    const r = await made();
    judge(r, await checkAll(r));
    const report = await checkAll(r);
    const said = await r.said();
    assert.ok(said.includes(`the report's at: ${report.at}`), said);
    assert.doesNotMatch(said, /demo-9x16\.mp4/);
  });

  test("does not count a report made on an older video", async () => {
    const r = await made();
    judge(r, await checkAll(r));
    await r.make(DELIVERABLE, video(64, 96, 25, "green"));
    assert.match(await r.said(), /made on other files.*run framevise check all/);
    judge(r, await checkAll(r));
    assert.equal((await r.submit()).ok, true);
  });

  test("takes a stale video that is named, for the film step to make again", async () => {
    const r = await made();
    edit(r.dir, "b1");
    assert.throws(
      () => r.film.process.checkJob("hyperframes"),
      (e) => e instanceof RefusalError && /submit critique.*film step/.test(e.body.hint ?? ""),
    );
    judge(r, await checkAll(r));
    assert.match((await r.said("critique")) || "none", /^none$/);
    r.film.process.checkJob("hyperframes");
    assert.match(await r.said("film"), /older picture: run framevise render all/);
    await r.deliverables();
    assert.deepEqual(await r.misses("film"), []);
  });

  for (const [name, plant, said] of [
    ["empty", (file: string) => writeFileSync(file, " \n"), /judgement\.md is empty/],
    ["not text", (file: string) => writeFileSync(file, Buffer.from([0, 255])), /is not text/],
    [
      "huge",
      (file: string) => writeFileSync(file, "a".repeat(JUDGEMENT_MAX_BYTES + 1)),
      /judgement\.md is larger than/,
    ],
    [
      "a link leading outside the film",
      (file: string) => {
        writeFileSync(join(tmp, "outside.md"), "a judgement");
        symlinkSync(join(tmp, "outside.md"), file);
      },
      /judgement\.md .*outside/,
    ],
  ] as const) {
    test(`refuses a judgement file that is ${name}`, async () => {
      const r = await made();
      judge(r, await checkAll(r));
      rmSync(judgementFile(r));
      plant(judgementFile(r));
      assert.match(await r.said(), said);
    });
  }

  test("looks for whole names", () => {
    assert.equal(names("old-demo-9x16.mp4", "demo-9x16.mp4"), false);
    assert.equal(names("demo-9x16.mp4.bak", "demo-9x16.mp4"), false);
    assert.equal(names("film/renders/demo-9x16.mp4.", "demo-9x16.mp4"), true);
    assert.equal(names("in-sync", "sync"), false);
    assert.equal(names("Sync: fine", "sync"), true);
  });
});

describe("what a person meets at a gate that waits", () => {
  const approval = async (r: Awaited<ReturnType<typeof rig>>, gate: string) =>
    (await ways(r, `demo.${gate}`).socket("approve")).text;

  test("a made video with a second hard link is refused by the submit, as the page", async () => {
    const r = await rig();
    await r.deliverables();
    linkSync(join(r.dir, DELIVERABLE), join(r.dir, "second-name.mp4"));
    assert.deepEqual(await listed(r.dir, "film"), ["film/renders/demo-16x9.mp4"]);
    assert.match(await r.said(), /demo-9x16\.mp4 is also saved .* second name/);
    assert.equal(r.submitted(), 0);
  });

  test("a file name with a control character in a saving folder is refused in a sentence", async () => {
    const r = await rig();
    await r.deliverables();
    writeFileSync(join(r.dir, "film/renders/Icon\r"), "");
    const answer = await r.submit();
    // What a client reads the answer with: a path may hold no control character.
    assert.deepEqual(SubmitResponse.parse(answer), answer);
    assert.match(
      await r.said(),
      /film\/renders has a hidden character .*Icon\?.*rename it or move/,
    );
  });

  test("a link at a made video's own name is no file of framevise's", async () => {
    const r = await rig();
    await r.deliverables();
    renameSync(join(r.dir, DELIVERABLE), join(r.dir, "kept.mp4"));
    symlinkSync("../../kept.mp4", join(r.dir, DELIVERABLE));
    assert.deepEqual(await listed(r.dir, "film"), ["film/renders/demo-16x9.mp4"]);
    assert.match(await r.said(), /demo-9x16\.mp4 is a link/);
  });

  test("a foreign file in a saving folder changes what the page was shown with", async () => {
    const r = await rig();
    await r.deliverables();
    const stage = stageGraph().stages.find((s) => s.id === "film");
    assert.ok(stage);
    const shown = async () => (await readSubmission(r.dir, stage)).material;
    const before = await shown();
    writeFileSync(join(r.dir, "film/renders/x.ts"), "one");
    const after = await shown();
    assert.notEqual(after, before);
    writeFileSync(join(r.dir, "film/renders/x.ts"), "another");
    assert.notEqual(await shown(), after);
  });

  for (const [step, gate] of [
    ["beat", "beat"],
    ["film", "film"],
  ] as const) {
    test(`a note saved beside a scene while the ${gate} gate waits is named`, async () => {
      const r = await rig({ at: step });
      await draw(r, "b1");
      await draw(r, "b2");
      if (step === "film") await r.deliverables();
      else {
        for (const format of Object.keys(FORMATS)) {
          await r.make(`beats/b1/renders/b1-${format}.mp4`, videoFor(format), "b1");
        }
      }
      assert.deepEqual(await r.misses(), []);
      r.film.process.openGate(step);
      const note = join(r.dir, "beats/b1/idea.md");
      writeFileSync(note, "what if");
      const said = await approval(r, gate);
      assert.match(said, /beats\/b1\/idea\.md was saved/);
      assert.match(said, /Then press approve again/);
      assert.doesNotMatch(said, /older picture/);
      rmSync(note);
      assert.match(await approval(r, gate), /"decided"/);
    });
  }

  test("a video of a scene still grey is not the hardest scene", async () => {
    const r = await rig({ at: "beat" });
    await draw(r, "b1");
    await draw(r, "b2");
    for (const format of Object.keys(FORMATS)) await r.make(`film/animatic/demo-${format}.mp4`);
    const videos = async () => {
      for (const format of Object.keys(FORMATS)) {
        await r.make(`beats/b1/renders/b1-${format}.mp4`, videoFor(format), "b1");
      }
    };
    await videos();
    assert.match(await r.said(), /scene b1 is drawn as it was in the approved grey film/);
    edit(r.dir, "b1");
    await draw(r, "b1");
    await videos();
    assert.deepEqual(await r.misses(), []);
  });

  test("a film written during an approval says to press approve again", async () => {
    let write = () => {};
    const r = await rig({ onRead: () => write() });
    await r.deliverables();
    assert.deepEqual(await r.misses(), []);
    r.film.process.openGate("film");
    let n = 0;
    write = () => writeFileSync(join(r.dir, "busy"), String(n++));
    const said = await approval(r, "film");
    assert.match(said, /press approve again once nothing writes to it/);
    assert.doesNotMatch(said, /submit/);
    write = () => {};
    assert.match(await approval(r, "film"), /"decided"/);
  });

  test("a file missing at approval is to be put back, not submitted", async () => {
    const r = await rig({ at: "script" });
    await r.deliverables("film/animatic");
    assert.deepEqual(await r.misses(), []);
    r.film.process.openGate("script");
    const script = join(r.dir, "script.md");
    rmSync(script);
    const said = await approval(r, "animatic");
    assert.match(said, /script\.md is missing: put it back and press approve again, or ask/);
    assert.doesNotMatch(said, /framevise submit/);
    writeFileSync(script, "One line.\n");
    assert.match(await approval(r, "animatic"), /"decided"/);
  });

  test("an invalid film.json while the film is asked again is named, and renders allowed", async () => {
    const r = await rig();
    await r.deliverables();
    assert.deepEqual(await r.misses(), []);
    r.film.process.openGate("film");
    writeFileSync(join(r.dir, "beats/b1/9x16.html"), "<html>new</html>");
    assert.match(await approval(r, "film"), /the step is asked again/);
    writeFileSync(join(r.dir, "film.json"), "{ nope");
    const said = await approval(r, "film");
    assert.match(said, /film\.json is not JSON; fix it, then run framevise submit film/);
    assert.doesNotMatch(said, /No render, mix or assemble/);
  });

  test("a copied film folder is told what to do", async () => {
    const r = await rig();
    const copy = join(tmp, `copy-${++films}`);
    cpSync(r.dir, copy, { recursive: true });
    assert.throws(() => r.films.byDir(copy), /is not registered.*framevise new/);
  });

  test("a finished video missing at approval is to be put back too", async () => {
    const r = await rig();
    await r.deliverables();
    assert.deepEqual(await r.misses(), []);
    r.film.process.openGate("film");
    const video = join(r.dir, DELIVERABLE);
    const kept = readFileSync(video);
    rmSync(video);
    assert.match(await approval(r, "film"), /demo-9x16\.mp4 is missing: put it back and press/);
    writeFileSync(video, kept);
    assert.match(await approval(r, "film"), /"decided"/);
  });
});

describe("what the app is given to play at the film gate", () => {
  /** The waiting film gate's submission, as the app's room reads it. */
  async function atGate(r: Awaited<ReturnType<typeof rig>>) {
    const room = createRoom({
      journal: r.journal,
      films: r.films,
      events: {} as never,
      home: r.home,
      token: "t",
      port: () => 1,
      maxBody: 100_000,
      log: (m) => assert.fail(m),
    });
    const headers = { host: "127.0.0.1:1" };
    const url = "http://127.0.0.1:1/room/v0/films/demo?token=t";
    const { gates } = JSON.parse(await (await room(new Request(url, { headers }))).text());
    const film = gates.find((g: { gate: { gate_id: string } }) => g.gate.gate_id === "demo.film");
    return film.submission;
  }
  const listedAtGate = async (r: Awaited<ReturnType<typeof rig>>): Promise<string[]> =>
    (await atGate(r)).files.map((f: { path: string }) => f.path);

  test("a new film lists its video in every declared format", async () => {
    const r = await rig();
    await r.deliverables();
    assert.deepEqual(await r.misses(), []);
    r.film.process.openGate("film");
    assert.deepEqual(await listedAtGate(r), [
      "film/renders/demo-16x9.mp4",
      "film/renders/demo-9x16.mp4",
    ]);
  });

  test("videos framevise did not make are not listed, and the answer says something lies there", async () => {
    const r = await rig();
    await r.deliverables();
    assert.deepEqual(await r.misses(), []);
    r.film.process.openGate("film");
    assert.equal((await atGate(r)).material, undefined);
    for (const format of Object.keys(FORMATS)) {
      writeFileSync(join(r.dir, `film/renders/demo-${format}.mp4`), "another");
    }
    const submission = await atGate(r);
    assert.deepEqual(submission.files, []);
    assert.equal(typeof submission.material, "string");
  });

  test("an imported film's film step lists none, so the app finds its videos by name", async () => {
    const r = await rig();
    await r.deliverables();
    const stage = importedDefinition().stages.find((s) => s.id === "film");
    assert.ok(stage);
    assert.deepEqual((await readSubmission(r.dir, stage)).files, []);
  });
});

describe("the grey scene rule after more grey films", () => {
  type Rig = Awaited<ReturnType<typeof rig>>;
  const taken = async (r: Rig, step: string) => assert.equal(await r.said(step), "", step);
  const approve = async (r: Rig, gate: string) =>
    assert.match((await ways(r, `demo.${gate}`).socket("approve")).text, /"decided"/);
  const film = (dir: string) => JSON.parse(readFileSync(join(dir, "film.json"), "utf8"));
  const scenes = (r: Rig): string[] => film(r.dir).beats.map((b: { id: string }) => b.id);
  const longer = (r: Rig, dur: number) => {
    const spec = film(r.dir);
    spec.beats[0].dur = dur;
    json(join(r.dir, "film.json"), spec);
  };
  /** The look put on a scene, rendered, with its own video. */
  const dress = async (r: Rig, id: string) => {
    mkdirSync(join(r.dir, `beats/${id}/look`), { recursive: true });
    writeFileSync(join(r.dir, `beats/${id}/look/paint.css`), "body{color:red}");
    await draw(r, id);
    await beatVideos(r, id);
  };
  const beatVideos = async (r: Rig, id: string) => {
    for (const format of Object.keys(FORMATS)) {
      await r.make(`beats/${id}/renders/${id}-${format}.mp4`, videoFor(format), id);
    }
  };
  /** Every scene rendered, the grey film made of them, submitted and approved. */
  const grey = async (r: Rig) => {
    for (const id of scenes(r)) await draw(r, id);
    await r.deliverables("film/animatic");
    for (const id of scenes(r)) {
      if (existsSync(join(r.dir, `beats/${id}/renders`))) await beatVideos(r, id);
    }
    await taken(r, "script");
    r.film.process.openGate("script");
    await approve(r, "animatic");
  };
  /** A step approved as it stands, with the hashes its approval records. */
  const approved = async (r: Rig, step: string) => {
    const stages = stageGraph().stages;
    const inputs = await approvalInputs(r.journal, r.film, stages, step, new Map());
    r.journal.appendStage("demo", stages.find((s) => s.id === step) as never);
    const decision = { verdict: "approve" as const, at: "2026-12-21T10:00:00Z" };
    const gate = { gate_id: `demo.${step}`, stage: step };
    r.journal.appendGate("demo", { ...gate, status: "decided", decision });
    r.journal.appendApproval("demo", { gate_id: gate.gate_id, what: "recorded", inputs });
  };
  /** The grey film, the look and the stills approved, then b1 dressed. */
  async function dressed(one = false) {
    const r = await rig({ at: "script" });
    if (one) {
      const spec = film(r.dir);
      spec.beats.pop();
      json(join(r.dir, "film.json"), spec);
    }
    await grey(r);
    writeFileSync(join(r.dir, "stylesheet.md"), "x");
    await approved(r, "look");
    await approved(r, "styleframes");
    await dress(r, "b1");
    return r;
  }
  /** b1 made longer, which only a new grey film can answer. */
  async function again(r: Rig, dur: number) {
    longer(r, dur);
    assert.match(await r.said("beat"), /moved since the animatic/);
    // Naming the grey step opens its approval again.
    await r.said("script");
    await grey(r);
    assert.equal(r.film.process.next()?.step, "beat");
  }
  const refusedAsGrey = /drawn as it was in the approved grey film/;

  for (const one of [true, false]) {
    test(`a dressed scene is accepted after a second grey film (${one ? "one scene" : "two"})`, async () => {
      const r = await dressed(one);
      await again(r, 0.6);
      await taken(r, "beat");
    });
  }

  test("a dressed scene is accepted after a third grey film", async () => {
    const r = await dressed();
    await again(r, 0.6);
    await again(r, 0.8);
    await taken(r, "beat");
  });

  test("a scene never dressed is still refused after a second grey film", async () => {
    const r = await dressed();
    await again(r, 0.6);
    rmSync(join(r.dir, "beats/b1/renders"), { recursive: true });
    await beatVideos(r, "b2");
    assert.match(await r.said("beat"), /scene b2 is drawn as it was in the approved grey film/);
  });

  test("nothing is said of a scene that the second grey film added", async () => {
    const r = await dressed(true);
    longer(r, 0.6);
    const spec = film(r.dir);
    spec.beats.push({ id: "b2", dur: 0.4, dir: "beats/b2" });
    json(join(r.dir, "film.json"), spec);
    await r.said("beat");
    await r.said("script");
    await grey(r);
    rmSync(join(r.dir, "beats/b1/renders"), { recursive: true });
    await beatVideos(r, "b2");
    assert.doesNotMatch(await r.said("beat"), refusedAsGrey);
  });

  test("nothing is said of a film whose look came before its grey film", async () => {
    const r = await rig({ at: "script" });
    r.journal.appendStage("demo", stageGraph().stages.find((s) => s.id === "look") as never);
    await grey(r);
    await beatVideos(r, "b1");
    const { greyScenes } = await import("../../src/api/process.ts");
    assert.deepEqual([...(await greyScenes(r.journal, r.film, new Map()))], []);
  });
});

describe("what a refusal at a waiting gate tells a person to do", () => {
  type Rig = Awaited<ReturnType<typeof rig>>;
  const approval = async (r: Rig, gate: string) =>
    (await ways(r, `demo.${gate}`).socket("approve")).text;
  const videos = async (r: Rig, id: string) => {
    for (const format of Object.keys(FORMATS)) {
      await r.make(`beats/${id}/renders/${id}-${format}.mp4`, videoFor(format), id);
    }
  };
  /** The beat gate waiting on a video of each scene in `of`. */
  async function beatGate(of: string[], before: (r: Rig) => void = () => {}) {
    const r = await rig({ at: "beat" });
    before(r);
    for (const id of ["b1", "b2"]) await draw(r, id);
    for (const id of of) await videos(r, id);
    assert.equal(await r.said(), "");
    r.film.process.openGate("beat");
    return r;
  }

  const save = (r: Rig, name: string, text = name) =>
    writeFileSync(join(r.dir, "beats/b1", name), text);
  /** A scene with `n` pictures of its own, drawn with them. */
  const pictured = (n: number) => (r: Rig) => {
    mkdirSync(join(r.dir, "beats/b1/art"));
    for (let i = 0; i < n; i++) save(r, `art/${i}.png`);
  };
  const named = async (r: Rig, names: readonly string[]) => {
    const said = await approval(r, "beat");
    const files = names.map((n) => `beats/b1/${n}`).join(" and ");
    assert.ok(said.includes(`${files} ${names.length > 1 ? "were" : "was"} saved`), said);
    assert.doesNotMatch(said, /older picture|put the file back/);
  };

  for (const n of [39, 40]) {
    test(`a note is named in a scene with ${n} pictures of its own`, async () => {
      const r = await beatGate(["b1"], pictured(n));
      save(r, "idea.md");
      await named(r, ["idea.md"]);
    });
  }

  test("a note is named beside a video recorded with beat.json counted whole", async () => {
    const r = await rig({ at: "beat" });
    const file = join(r.dir, "beats/b1/beat.json");
    const box = { "9x16": { x: 0, y: 0, w: 9, h: 9 } };
    const glanceAreas = [{ box, glance: "a drawn screen" }];
    json(file, { ...JSON.parse(readFileSync(file, "utf8")), glanceAreas });
    pictured(3)(r);
    const spec = readFilm(r.dir).film;
    const whole = countingBeatWhole(new Map());
    for (const format of Object.keys(FORMATS) as Format[]) {
      await keepFrames(r.journal, r.film, "b1");
      const written = engineWritten(r.journal, r.film, new Set());
      const drawn = await contentHash(drawing(r.dir, "b1", format), written, whole);
      const drew = { frames: 10, ms: 100, of: { beat: "b1", format, picture: drawn } };
      r.journal.appendJob("demo", { id: `od${format}`, kind: "hyperframes", status: "done", drew });
      const path = `beats/b1/renders/b1-${format}.mp4`;
      mkdirSync(dirname(join(r.dir, path)), { recursive: true });
      copyFileSync(videoFor(path), join(r.dir, path));
      const picture = await pictureOf(r.journal, r.film, spec, format, "b1", whole);
      const from = { picture, sound: "silent" };
      const made = [{ path, sha256: await fileDigest(join(r.dir, path)), from }];
      r.journal.appendJob("demo", { id: `om${format}`, kind: "assemble", status: "done", made });
    }
    assert.equal(await r.said(), "");
    r.film.process.openGate("beat");
    save(r, "idea.md");
    await named(r, ["idea.md"]);
  });

  test("two notes are named beside a picture of the scene's own", async () => {
    const r = await beatGate(["b1"], (r) => save(r, "logo.svg"));
    save(r, "shot.png");
    save(r, "idea.md");
    await named(r, ["idea.md", "shot.png"]);
  });

  test("two notes at the film gate are taken away and the film is approved", async () => {
    const r = await rig();
    save(r, "logo.svg");
    for (const id of ["b1", "b2"]) await draw(r, id);
    await r.deliverables();
    assert.equal(await r.said(), "");
    r.film.process.openGate("film");
    save(r, "idea.md");
    save(r, "shot.png");
    const said = await approval(r, "film");
    assert.match(said, /beats\/b1\/idea\.md and beats\/b1\/shot\.png were saved/);
    assert.doesNotMatch(said, /changed since|step is asked again/);
    for (const name of ["idea.md", "shot.png"]) rmSync(join(r.dir, "beats/b1", name));
    assert.match(await approval(r, "film"), /"decided"/);
  });

  for (const name of ["idea.docx", "photo.heic", "notes.pdf", "idea"]) {
    test(`a file named ${name} saved beside a scene is named`, async () => {
      const r = await beatGate(["b1"]);
      save(r, name);
      await named(r, [name]);
    });
  }

  test("a note is named after a file of the scene was saved again unchanged", async () => {
    const r = await beatGate(["b1"], (r) => save(r, "logo.svg"));
    save(r, "idea.md");
    save(r, "logo.svg");
    await named(r, ["idea.md"]);
  });

  test("an edited page is not told as a file to move out", async () => {
    const r = await beatGate(["b1"], (r) => save(r, "logo.svg"));
    edit(r.dir, "b1");
    const said = await approval(r, "beat");
    assert.match(said, /older picture/);
    assert.doesNotMatch(said, /saved in the folder/);
  });

  const lockedWords = /cannot be read: it is locked/;
  const raw = (r: Rig) => new RegExp(`EACCES|EPERM|permission denied|${dirname(r.dir)}|/private/`);
  for (const path of [DELIVERABLE, "beats/b1/9x16.html"]) {
    test(`a locked ${path} is told in plain words`, async () => {
      const r = await rig();
      for (const id of ["b1", "b2"]) await draw(r, id);
      await r.deliverables();
      assert.equal(await r.said(), "");
      r.film.process.openGate("film");
      chmodSync(join(r.dir, path), 0o000);
      try {
        const said = await approval(r, "film");
        assert.match(said, lockedWords);
        assert.ok(said.includes(path), said);
        assert.doesNotMatch(said, raw(r));
      } finally {
        chmodSync(join(r.dir, path), 0o644);
      }
      assert.match(await approval(r, "film"), /"decided"|submit film/);
    });
  }

  test("a spare scene video deleted as told is not asked back", async () => {
    const r = await beatGate(["b1", "b2"]);
    edit(r.dir, "b2");
    assert.match(await approval(r, "beat"), /or delete beats\/b2\/renders\/b2-9x16\.mp4/);
    for (const format of Object.keys(FORMATS)) {
      rmSync(join(r.dir, `beats/b2/renders/b2-${format}.mp4`));
    }
    const said = await approval(r, "beat");
    assert.doesNotMatch(said, /put (it|them) back/);
    assert.match(said, /run framevise submit beat/);
    assert.equal(await r.said(), "");
  });

  test("the only scene's video is never said to be one to delete", async () => {
    const r = await beatGate(["b1"]);
    edit(r.dir, "b1");
    assert.doesNotMatch(await approval(r, "beat"), /or delete/);
    rmSync(join(r.dir, "beats/b1/renders/b1-9x16.mp4"));
    assert.match(await approval(r, "beat"), /b1-9x16\.mp4 is missing: put it back/);
  });

  test("for a hard link, removing the other name is enough, and nothing is put back", async () => {
    const r = await rig();
    await r.deliverables();
    assert.equal(await r.said(), "");
    r.film.process.openGate("film");
    linkSync(join(r.dir, DELIVERABLE), join(r.dir, "second-name.mp4"));
    const said = await approval(r, "film");
    assert.match(said, /Removing the other name is enough/);
    assert.match(said, /Then press approve again/);
    assert.doesNotMatch(said, /put the file back/);
    rmSync(join(r.dir, "second-name.mp4"));
    assert.match(await approval(r, "film"), /"decided"/);
  });

  test("a hidden name asks for nothing to be put back", async () => {
    const r = await rig();
    await r.deliverables();
    assert.equal(await r.said(), "");
    r.film.process.openGate("film");
    writeFileSync(join(r.dir, "film/renders/Icon\r"), "");
    const said = await approval(r, "film");
    assert.match(said, /Then press approve again/);
    assert.doesNotMatch(said, /put the file back/);
  });

  test("a grey scene asks for nothing to be put back", async () => {
    const r = await rig({ at: "beat" });
    for (const id of ["b1", "b2"]) await draw(r, id);
    for (const format of Object.keys(FORMATS)) await r.make(`film/animatic/demo-${format}.mp4`);
    const look = join(r.dir, "beats/b1/look");
    const drawn = async () => {
      await draw(r, "b1");
      await videos(r, "b1");
    };
    mkdirSync(look, { recursive: true });
    writeFileSync(join(look, "a.css"), "a");
    await drawn();
    assert.equal(await r.said(), "");
    r.film.process.openGate("beat");
    // The scene is put back as the grey film had it, and its videos made again.
    rmSync(look, { recursive: true });
    await drawn();
    const said = await approval(r, "beat");
    assert.match(said, /drawn as it was in the approved grey film/);
    assert.match(said, /ask for changes/);
    assert.doesNotMatch(said, /put the file back/);
  });

  test("a picture with a newline in its name, saved beside a scene, is named in one line", async () => {
    const r = await beatGate(["b1"]);
    writeFileSync(join(r.dir, "beats/b1/my\nshot.png"), "x");
    writeFileSync(join(r.dir, "beats/b1/idea.md"), "x");
    const said = await approval(r, "beat");
    assert.match(said, /beats\/b1\/idea\.md and beats\/b1\/my\?shot\.png were saved/);
    assert.match(said, /Then press approve again/);
  });
});

describe("a file framevise did not make is never one to delete", () => {
  const judged = stageGraph().stages.filter(judgesMade);
  /** A video's place in the step, and a name beside it that is no video of the film. */
  const places: Record<string, [string, string]> = {
    script: ["film/animatic/demo-9x16.mp4", "film/animatic/mine.mp4"],
    assemble: ["film/renders/demo-9x16.mp4", "film/renders/mine.mp4"],
    beat: ["beats/b2/renders/b2-9x16.mp4", "beats/b2/renders/mine.mp4"],
    film: ["film/renders/demo-9x16.mp4", "film/renders/mine.mp4"],
  };
  const contents = {
    "a video of the film's size": () => video(64, 96, 25, "green"),
    "a video of another size": () => video(32, 32, 25, "green"),
    "no video at all": () => {
      const file = join(tmp, "mine.txt");
      writeFileSync(file, "mine");
      return file;
    },
  };

  test("every step that judges videos is covered", () => {
    assert.deepEqual(judged.map((s) => s.id).sort(), Object.keys(places).sort());
  });

  for (const { id: step } of judged) {
    test(`at the ${step} step, under any name, linked or not`, async () => {
      const r = await rig({ at: step });
      for (const id of ["b1", "b2"]) await draw(r, id);
      if (step === "script") await r.deliverables("film/animatic");
      if (step === "assemble" || step === "film") await r.deliverables();
      const own = join(dirname(r.dir), "original.mp4");
      for (const path of places[step] ?? []) {
        for (const [kind, content] of Object.entries(contents)) {
          for (const linked of [false, true]) {
            const what = `${path}: ${kind}${linked ? ", linked" : ""}`;
            mkdirSync(dirname(join(r.dir, path)), { recursive: true });
            rmSync(join(r.dir, path), { force: true });
            rmSync(own, { force: true });
            if (linked) {
              copyFileSync(content(), own);
              linkSync(own, join(r.dir, path));
            } else copyFileSync(content(), join(r.dir, path));
            const miss = (await r.misses()).find((m) => m.message.includes(path));
            assert.ok(miss, what);
            assert.match(miss.message, /move it elsewhere/, what);
            assert.doesNotMatch(miss.message, /delete|Removing|hard link/, what);
            rmSync(join(r.dir, path));
          }
        }
      }
    });
  }

  test("a video framevise made and a person changed is not one to delete, linked too", async () => {
    const r = await rig();
    await r.deliverables();
    copyFileSync(video(64, 96, 25, "green"), join(r.dir, DELIVERABLE));
    linkSync(join(r.dir, DELIVERABLE), join(r.dir, "second-name.mp4"));
    const said = await r.said();
    assert.match(said, /framevise did not make .*move it elsewhere/);
    assert.doesNotMatch(said, /delete|Removing|hard link/);
  });
});
