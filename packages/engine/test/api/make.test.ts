/**
 * `framevise assemble` as the engine answers it, on a film of two beats rendered by a stand-in for
 * the HyperFrames CLI that draws each frame as the PNG kept beside the composition.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe } from "node:test";
import {
  type AssembleResponse,
  type BeatFilm,
  DEFAULT_HYPERFRAMES_VERSION,
  type MixResponse,
  type PolishPlace,
} from "@framevise/spec";
import { createChecks } from "../../src/api/checks.ts";
import { openFilms } from "../../src/api/films.ts";
import { serve } from "../../src/api/index.ts";
import { clearCueLeftovers } from "../../src/api/make.ts";
import { createWork, type Work } from "../../src/api/work.ts";
import { enginePaths, writeRegistry } from "../../src/client/index.ts";
import { buildCues } from "../../src/cues/index.ts";
import { fileDigest, filmState } from "../../src/film/fingerprint.ts";
import { madeRecord, pictureOf, recordOf } from "../../src/film/made.ts";
import { readFilm } from "../../src/film/read.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { type Journal, openJournal } from "../../src/journal/index.ts";
import { localExec, run } from "../../src/media/exec.ts";
import { probe } from "../../src/media/measure.ts";
import { soundFolder } from "../../src/media/sound.ts";
import { synthesize, wav } from "../../src/media/synth.ts";
import { RefusalError } from "../../src/process/index.ts";
import { test } from "../helpers/deadline.ts";
import { round, roundPath, writeRound } from "../helpers/rounds.ts";
import { settled, until } from "../helpers/spawning.ts";
import { ffmpeg, speech, tone } from "../media/fixtures.ts";

const tmp = mkdtempSync(join(tmpdir(), "fv-make-"));
const open: Work[] = [];
after(async () => {
  await Promise.all(open.map((w) => w.close()));
  rmSync(tmp, { recursive: true, force: true });
});

const FAKE = `
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
const flag = (name) => args[args.indexOf(name) + 1];
const count = Math.round((Number(flag("--end")) - Number(flag("--start"))) * Number(flag("--fps")));
mkdirSync(flag("--output"), { recursive: true });
// As the pinned CLI does: history files of its own, rewritten by every run.
mkdirSync(join(args[1], ".hyperframes"), { recursive: true });
writeFileSync(join(args[1], ".hyperframes", "history-turn.json"), String(Math.random()));
for (let k = 1; k <= count; k++) {
  const name = "frame_" + String(k).padStart(6, "0") + ".png";
  copyFileSync(join(args[1], flag("--composition") + ".png"), join(flag("--output"), name));
}
`;

const SIZES = { "9x16": [64, 96], "16x9": [96, 64] } as const;
const rootPages = { "9x16": "b2-9x16.html", "16x9": "b2-16x9.html" };

const json = (file: string, value: unknown) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
};

/** Writes a film of beats b1 (10 frames) and b2 (25) in two formats, and its stand-in renderer. */
async function writeFilm(dir: string, id: string, durs = [0.4, 1]) {
  const format = ([w, h]: readonly [number, number]) => ({
    w,
    h,
    safe: {
      title: { x: 0, y: 0, w, h },
      action: { x: 0, y: 0, w, h },
      captions: { x: 0, y: 0, w, h },
    },
    floors: { textPx: 24, labelCapPx: 24 },
  });
  json(join(dir, "film.json"), {
    $schema: "film.v0.json",
    specVersion: 0,
    id,
    title: id,
    fps: 25,
    runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
    formats: { "9x16": format(SIZES["9x16"]), "16x9": format(SIZES["16x9"]) },
    world: { seed: 0, tokens: {}, text: {} },
    beats: [
      { id: "b1", dur: durs[0], dir: "beats/b1" },
      { id: "b2", dur: durs[1], dir: "beats/b2" },
    ],
    sound: {
      mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false },
    },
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
    for (const [name, [w, h]] of Object.entries(SIZES)) {
      writeFileSync(join(dir, `beats/${beat}/${name}.html`), "<html></html>");
      await ffmpeg([
        ...["-f", "lavfi", "-i", `color=c=red:s=${w}x${h}`, "-frames:v", "1"],
        join(dir, `beats/${beat}/${name}.html.png`),
      ]);
    }
  }
  writeFileSync(join(tmp, `${id}.mjs`), FAKE);
}

/** How the engine renders here: the film's stand-in, on a machine with room. */
const standIn = (id: string) => ({
  hyperframes: { cli: () => [process.execPath, join(tmp, `${id}.mjs`)] },
  headroom: { read: async () => ({ load: 0, freePct: 100 }) },
  totalMemGb: 16,
  freeDiskGb: () => 100,
});

/** Journals the stages before `at` as submitted, their gates approved. */
function reach(journal: Journal, id: string, at: string) {
  for (const stage of stageGraph().stages) {
    if (stage.id === at) break;
    journal.appendStage(id, stage);
    if (!stage.gate) continue;
    const decision = { verdict: "approve" as const, at: "2026-12-21T10:00:00Z" };
    const gate = { gate_id: `${id}.${stage.gate}`, stage: stage.id };
    journal.appendGate(id, { ...gate, status: "decided", decision });
  }
}

/** A registered film as `writeFilm` makes it, its step `at`. */
async function newFilm(id: string, at = "beat", { durs = [0.4, 1], parent = tmp } = {}) {
  const dir = join(parent, id);
  await writeFilm(dir, id, durs);
  const journal = openJournal(join(tmp, `${id}.db`));
  const home = join(tmp, `home-${id}`);
  writeRegistry([{ dir, definition: stageGraph() }], home);
  const films = openFilms({
    journal,
    registry: join(home, "films.json"),
    onProjectionError: () => {},
    log: () => {},
  });
  const film = films.byDir(dir);
  reach(journal, id, at);
  const work = createWork({
    journal,
    log: () => {},
    ...standIn(id),
  });
  open.push(work);
  const render = async (target = "all") => {
    const response = await settled(() => work.render(film, { film: dir, target }));
    assert.equal(response.status, "done", JSON.stringify(response));
  };
  const assemble = (request: { beat?: string; format?: "9x16" | "16x9" } = {}) =>
    settled(() => work.assemble(film, { film: dir, ...request }));
  const mix = (request: { beat?: string; format?: "9x16" | "16x9" } = {}) =>
    settled(() => work.mix(film, { film: dir, ...request }));
  return { dir, id, journal, film, work, render, assemble, mix };
}

function done(response: AssembleResponse) {
  assert.equal(response.status, "done", JSON.stringify(response));
  return response as Extract<AssembleResponse, { status: "done" }>;
}

const refused = (error: string, message: RegExp) => (e: unknown) =>
  e instanceof RefusalError &&
  e.body.error === error &&
  message.test([e.message, ...(e.body.misses ?? []).map((m) => m.message)].join("\n"));

describe("assemble", () => {
  test("makes the film in every format from today's frames, and records what from", async () => {
    const f = await newFilm("whole");
    await f.render();
    const { outputs, note } = done(await f.assemble());
    assert.deepEqual(outputs, [
      { format: "9x16", path: "film/renders/whole-9x16.mp4", frames: 35 },
      { format: "16x9", path: "film/renders/whole-16x9.mp4", frames: 35 },
    ]);
    assert.match(note, /the film has no sound, so the track is silent/);
    const file = join(f.dir, "film/renders/whole-9x16.mp4");
    const p = await probe(file);
    assert.deepEqual(p.video, { frames: 35, w: 64, h: 96, fps: 25 });
    assert.ok(p.audio);
    const { lines } = await run(localExec, [
      ...["ffprobe", "-v", "error", "-select_streams", "v:0"],
      ...["-show_entries", "frame=key_frame", "-of", "csv=p=0", file],
    ]);
    const full = lines.flatMap((line, i) => (line.startsWith("1") ? [i] : []));
    assert.deepEqual(full, [0, 12, 24], "half of 25 fps, rounded down");
    assert.deepEqual(readdirSync(join(f.dir, "film/renders")).sort(), [
      "whole-16x9.mp4",
      "whole-9x16.mp4",
    ]);
    assert.equal(existsSync(join(f.dir, "cues.json")), false);
    const record = recordOf(
      madeRecord(f.journal, "whole"),
      "film/renders/whole-9x16.mp4",
      await fileDigest(file),
    );
    assert.match(record?.from?.picture ?? "", /^[0-9a-f]{64}$/);
  });

  test("makes one beat in one format, in the beat's folder", async () => {
    const f = await newFilm("one");
    await f.render("b2");
    const { outputs } = done(await f.assemble({ beat: "b2", format: "16x9" }));
    assert.deepEqual(outputs, [
      { beat: "b2", format: "16x9", path: "beats/b2/renders/b2-16x9.mp4", frames: 25 },
    ]);
  });

  test("refuses beats with no frames of today's picture, naming the command", async () => {
    const f = await newFilm("stale");
    await assert.rejects(f.assemble(), refused("validation", /run framevise render b1/));
    await f.render();
    writeFileSync(join(f.dir, "beats/b2/9x16.html"), "<html>edited</html>");
    await assert.rejects(f.assemble(), (e) => {
      assert.ok(refused("validation", /beat b2 in 9x16 .*run framevise render b2/)(e));
      assert.doesNotMatch(JSON.stringify((e as RefusalError).body), /render b1/);
      return true;
    });
    assert.equal(existsSync(join(f.dir, "film/renders")), false);
  });

  test("assembles beats whose lengths are no whole number of frames", async () => {
    // 31.25 frames each: the beats render 31, and the film holds 63, 32 of them b2's.
    const f = await newFilm("odd", "beat", { durs: [1.25, 1.25] });
    json(join(f.dir, "film.json"), {
      ...JSON.parse(readFileSync(join(f.dir, "film.json"), "utf8")),
      intendedBlack: [{ from: 1.3, to: 1.4 }],
    });
    await f.render();
    const { outputs } = done(await f.assemble({ format: "9x16" }));
    assert.equal(outputs[0]?.frames, 63);
    assert.deepEqual(
      (await judged(f)).filter((line) => !/: true /.test(line) && line.startsWith("9x16")),
      [],
    );
    // b2 alone holds its own frames; its black is placed where the film has it.
    assert.equal(done(await f.assemble({ beat: "b2", format: "9x16" })).outputs[0]?.frames, 31);
  });

  test("assembles again when the video it made is gone before its answer is read", async () => {
    const f = await newFilm("unread");
    await f.render();
    const file = join(f.dir, "film/renders/unread-9x16.mp4");
    const request = { film: f.dir, format: "9x16" as const };
    const first = await f.work.assemble(f.film, { ...request, maxMs: 1 });
    assert.equal(first.status, "pending");
    const made = () => f.journal.jobs("unread").some((j) => j.made && j.status === "done");
    await until(made, "the video made");
    rmSync(file);
    done(await settled(() => f.work.assemble(f.film, request)));
    assert.ok(existsSync(file));
  });

  test("refuses a beat that draws another beat's old video, naming what remakes it", async () => {
    const f = await newFilm("behind");
    await f.render("b1");
    done(await f.assemble({ beat: "b1" }));
    symlinkSync("../b1/renders/b1-9x16.mp4", join(f.dir, "beats/b2/rewind.mp4"));
    await f.render("b2");
    done(await f.assemble());
    done(await f.assemble({ beat: "b2" }));
    writeFileSync(join(f.dir, "beats/b1/9x16.html"), "<html>rewound</html>");
    await f.render("b1");
    const remake = /beat b2 draws .*run framevise render b1, then framevise assemble --beat b1/;
    await assert.rejects(f.assemble(), refused("validation", remake));
    await assert.rejects(f.assemble({ beat: "b2" }), refused("validation", remake));
    // b2's own picture is as it was; what it draws is not.
    rmSync(join(f.dir, "film/renders"), { recursive: true });
    const lines = (await judged(f)).filter((line) => line.includes("b2-9x16"));
    assert.ok(
      lines.every((line) => !/: true /.test(line)),
      lines.join("\n"),
    );
    assert.ok(
      lines.some((line) => remake.test(line)),
      lines.join("\n"),
    );
    done(await f.assemble({ beat: "b1" }));
    await f.render("b2");
    done(await f.assemble());
    assert.deepEqual(old(await judged(f)), []);
  });

  for (const list of ["m3u8", "m3u", "mpd", "ffconcat", "gltf"]) {
    test(`refuses an old video that a beat draws through a .${list} file`, async () => {
      const f = await newFilm(`listed-${list}`);
      // b2's page lies at the film root, so it may draw b1's video; it names it in the list only.
      const beat = JSON.parse(readFileSync(join(f.dir, "beats/b2/beat.json"), "utf8"));
      json(join(f.dir, "beats/b2/beat.json"), { ...beat, roots: rootPages });
      for (const name of Object.values(rootPages)) {
        writeFileSync(join(f.dir, name), `<video src="l.${list}">`);
        const png = `beats/b2/${name.replace("b2-", "")}.png`;
        copyFileSync(join(f.dir, png), join(f.dir, `${name}.png`));
      }
      writeFileSync(join(f.dir, `l.${list}`), "beats/b1/renders/b1-9x16.mp4\n");
      await f.render("b1");
      done(await f.assemble({ beat: "b1" }));
      await f.render();
      done(await f.assemble());
      writeFileSync(join(f.dir, "beats/b1/9x16.html"), "<html>rewound</html>");
      await f.render();
      const remake = /beat b2 draws .*run framevise render b1, then framevise assemble --beat b1/;
      await assert.rejects(f.assemble(), refused("validation", remake));
      done(await f.assemble({ beat: "b1" }));
      await f.render();
      done(await f.assemble());
    });
  }

  test("takes no editor's leftover for a change to the film", async () => {
    const f = await newFilm("editing");
    await f.render();
    done(await f.assemble());
    const beat = join(f.dir, "beats/b1");
    writeFileSync(join(beat, ".9x16.html.swp"), "swap");
    writeFileSync(join(beat, "9x16.html~"), "before");
    writeFileSync(join(beat, ".DS_Store"), "finder");
    symlinkSync("someone@host.123:45", join(beat, ".#9x16.html"));
    const lines = await judged(f);
    assert.deepEqual(old(lines), [], lines.join("\n"));
    done(await f.assemble());
  });

  test("says what to do with a film that is one composition", async () => {
    const f = await newFilm("single");
    oneComposition(f.dir);
    await assert.rejects(
      f.assemble(),
      refused(
        "validation",
        /put `beats` in place of `composition`, each with a `beat.json` and a page/,
      ),
    );
  });

  test("refuses a step that does not allow the job", async () => {
    const f = await newFilm("early", "look");
    await assert.rejects(f.assemble(), refused("out_of_order", /does not allow job kind assemble/));
  });

  test("refuses an unknown beat and format", async () => {
    const f = await newFilm("names");
    await assert.rejects(f.assemble({ beat: "b9" }), refused("validation", /no beat b9/));
    await assert.rejects(
      f.assemble({ format: "1x1" as "9x16" }),
      refused("validation", /no format 1x1/),
    );
  });

  test("says what to do about a folder named like the finished film's file", async () => {
    const f = await newFilm("folder");
    await f.render();
    mkdirSync(join(f.dir, "film/renders/folder-9x16.mp4"), { recursive: true });
    await assert.rejects(
      f.assemble(),
      refused(
        "validation",
        /film\/renders\/folder-9x16\.mp4 is a folder.*move it elsewhere, then run framevise assemble/,
      ),
    );
  });

  test("writes nothing through a renders folder that is a link", async () => {
    const f = await newFilm("linked");
    await f.render();
    const outside = join(tmp, "outside");
    mkdirSync(outside);
    mkdirSync(join(f.dir, "film"));
    symlinkSync(outside, join(f.dir, "film/renders"));
    const response = await f.assemble();
    assert.equal(response.status, "failed", JSON.stringify(response));
    assert.match(JSON.stringify(response), /is a link/);
    assert.deepEqual(readdirSync(outside), []);
  });

  test("clears what a stopped engine left of a cue table at the next write", async () => {
    const f = await newFilm("leftovers");
    writeFileSync(join(f.dir, ".cues.json.0e9a.tmp"), "half");
    writeFileSync(join(f.dir, "cues.json"), "{}");
    clearCueLeftovers(f.dir);
    assert.equal(existsSync(join(f.dir, ".cues.json.0e9a.tmp")), false);
    assert.ok(existsSync(join(f.dir, "cues.json")));
  });
});

/** The verdict of one check, `length` unless named, on each video the film holds, as `check` answers it. */
async function judged(f: Awaited<ReturnType<typeof newFilm>>, kind: "length" | "blank" = "length") {
  const checks = createChecks();
  const provenance = { journal: f.journal, slug: f.id, lab: false };
  let response = await checks.check(f.dir, { film: f.dir, kind }, provenance);
  while (response.status === "pending") {
    response = await checks.check(f.dir, { film: f.dir, run: response.run }, provenance);
  }
  const found = response.reports.flatMap((r) => r.findings);
  return found.map((x) => `${x.format} ${x.subject}: ${x.ok} ${x.ok === true ? "" : x.message}`);
}

/** Rewrites a film of beats as one composition, drawn by b2's pages. */
function oneComposition(dir: string): void {
  const { beats: _, ...spec } = JSON.parse(readFileSync(join(dir, "film.json"), "utf8"));
  const roots = { "9x16": "beats/b2/9x16.html", "16x9": "beats/b2/16x9.html" };
  const windows = [{ id: "film", from: 0, to: 1.4 }];
  json(join(dir, "film.json"), { ...spec, composition: { roots, windows } });
}

/** The cue table the film's files give now, as `framevise cues build` writes it. */
function buildCueTable(dir: string) {
  const { film, beats, words } = readFilm(dir);
  return buildCues({ film: film as BeatFilm, beats, words }).table;
}

const old = (lines: string[]) => lines.filter((line) => /older picture/.test(line));

describe("what was made before framevise asked pages about fonts", () => {
  const VIDEO = "film/renders/{id}-9x16.mp4";

  /** Makes the record of the film's 9x16 video say what an engine that asked nothing recorded. */
  const asMainRecorded = async (f: Awaited<ReturnType<typeof newFilm>>) => {
    const path = VIDEO.replace("{id}", f.id);
    const spec = readFilm(f.dir).film;
    const film = { slug: f.id, dir: f.dir };
    const args = [f.journal, film, spec, "9x16", undefined, new Map()] as const;
    const picture = await pictureOf(...args, "unasked");
    const job = f.journal.jobs(f.id).find((j) => j.made?.some((m) => m.path === path));
    assert.ok(job?.made);
    const made = job.made.map((m) => ({ ...m, from: { ...m.from, picture } }));
    f.journal.appendJob(f.id, { ...job, made });
  };

  /** A film whose frames and video an engine that asked nothing made. */
  const old = async (id: string) => {
    const f = await newFilm(id);
    await f.render();
    done(await f.assemble({ format: "9x16" }));
    for (const beat of ["b1", "b2"]) {
      const stamp = join(f.dir, `.fv/frames/${beat}/9x16.noindex/.render.json`);
      const { fonts: _, ffmpeg: __, ...before } = JSON.parse(readFileSync(stamp, "utf8"));
      writeFileSync(stamp, JSON.stringify(before));
    }
    await asMainRecorded(f);
    return f;
  };

  test("assemble takes neither its frames nor its video, and says why", async () => {
    const f = await old("unasked");
    const why = /beat b1 in 9x16 .*before framevise checked fonts.*run framevise render b1/;
    await assert.rejects(f.assemble({ format: "9x16" }), refused("validation", why));
    rmSync(join(f.dir, ".fv/frames"), { recursive: true });
    await assert.rejects(f.assemble({ format: "9x16" }), refused("validation", why));
  });

  test("check does not pass its video, and one render and assemble settle it", async () => {
    const f = await old("onesettle");
    const lines = (await judged(f)).filter((line) => line.startsWith("9x16"));
    assert.ok(lines.length > 0);
    for (const line of lines) assert.match(line, /before framevise checked fonts/);
    await f.render();
    done(await f.assemble({ format: "9x16" }));
    assert.ok((await judged(f)).every((line) => !/checked fonts/.test(line)));
    const drawn = readFileSync(join(f.dir, ".fv/frames/b1/9x16.noindex/.render.json"), "utf8");
    await f.render();
    assert.equal(
      readFileSync(join(f.dir, ".fv/frames/b1/9x16.noindex/.render.json"), "utf8"),
      drawn,
    );
  });

  for (const beat of ["b1", "b2"]) {
    test(`a video is not copied while ${beat}'s record holds a stand-in`, async () => {
      const f = await newFilm(`standin-${beat}`);
      await f.render();
      done(await f.assemble({ format: "9x16" }));
      const record = { letters: [], standIns: ["drawn with a stand-in for Zz"], notes: [] };
      json(join(f.dir, `.fv/frames/${beat}/9x16.noindex/.fonts.json`), record);
      const why = new RegExp(`beat ${beat} in 9x16 has a stand-in font`);
      await assert.rejects(f.assemble({ format: "9x16" }), refused("validation", why));
    });
  }
});

describe("what check says of the videos", () => {
  test("a folder renamed only in letter case leaves its video current", async () => {
    const f = await newFilm("cased");
    await f.render("b1");
    done(await f.assemble({ beat: "b1" }));
    renameSync(join(f.dir, "beats/b1"), join(f.dir, "beats/moving"));
    renameSync(join(f.dir, "beats/moving"), join(f.dir, "beats/B1"));
    // A disk that tells the two apart has no beats/b1 any more, and says so elsewhere.
    if (!existsSync(join(f.dir, "beats/b1"))) return;
    assert.deepEqual(old(await judged(f)), []);
  });

  test("a video that a page at the film's root names is refused with that page", async () => {
    const f = await newFilm("itself");
    const beat = JSON.parse(readFileSync(join(f.dir, "beats/b2/beat.json"), "utf8"));
    json(join(f.dir, "beats/b2/beat.json"), { ...beat, roots: rootPages });
    for (const name of Object.values(rootPages)) {
      writeFileSync(join(f.dir, name), "<html></html>");
      const png = `beats/b2/${name.replace("b2-", "")}.png`;
      copyFileSync(join(f.dir, png), join(f.dir, `${name}.png`));
    }
    writeFileSync(join(f.dir, "b2-9x16.html"), "<!-- see film/renders/itself-9x16.mp4 -->");
    await f.render();
    done(await f.assemble({ format: "9x16" }));
    const says = /b2-9x16\.html names film\/renders\/itself-9x16\.mp4.*take the name out/;
    const lines = await judged(f, "blank");
    assert.ok(
      lines.some((line) => says.test(line)),
      lines.join("\n"),
    );
    await f.render();
    await assert.rejects(f.assemble({ format: "9x16" }), refused("validation", says));
  });

  test("nothing is out of date after b1's video, a still and b2's video", async () => {
    const f = await newFilm("turns");
    json(join(f.dir, "styleframes/plan.json"), {
      moments: [{ id: "hook", beat: "b1", t: 0, why: "the opening" }],
    });
    await f.render("b1");
    done(await f.assemble({ beat: "b1" }));
    await f.render("styleframes");
    await f.render("b2");
    done(await f.assemble({ beat: "b2" }));
    const lines = await judged(f);
    assert.deepEqual(old(lines), [], lines.join("\n"));
    assert.equal(lines.filter((line) => /: true /.test(line)).length, 4, lines.join("\n"));
  });

  test("a video made from beats is out of date once the film is one composition", async () => {
    const f = await newFilm("merged");
    await f.render();
    done(await f.assemble());
    assert.ok((await judged(f, "blank")).every((line) => /: true /.test(line)));
    oneComposition(f.dir);
    const lines = await judged(f, "blank");
    assert.equal(lines.length, 2, lines.join("\n"));
    assert.ok(
      lines.every((line) => /: false |: null |: undefined /.test(line)),
      lines.join("\n"),
    );
    assert.ok(
      lines.every((line) => /one composition/.test(line)),
      lines.join("\n"),
    );
  });

  test("a video made from one composition is judged by it, and not by beats", async () => {
    const f = await newFilm("split");
    await f.render();
    done(await f.assemble({ format: "9x16" }));
    const beats = readFileSync(join(f.dir, "film.json"), "utf8");
    oneComposition(f.dir);
    const path = "film/renders/split-9x16.mp4";
    const spec = readFilm(f.dir).film;
    const picture = await pictureOf(f.journal, f.film, spec, "9x16", undefined, new Map());
    const sha256 = await fileDigest(join(f.dir, path));
    const made = [{ path, sha256, from: { picture } }];
    f.journal.appendJob("split", { id: "w1", kind: "assemble", status: "done", made });
    const current = (await judged(f, "blank")).filter((line) => line.startsWith("9x16"));
    assert.ok(
      current.every((line) => /: true /.test(line)),
      current.join("\n"),
    );
    const page = join(f.dir, "beats/b2/9x16.html");
    writeFileSync(page, "<html>edited</html>");
    const nine = async () =>
      (await judged(f, "blank")).filter((line) => line.startsWith("9x16")).join("\n");
    assert.match(await nine(), /one composition now/);
    writeFileSync(page, "<html></html>");
    assert.match(await nine(), /: true /);
    writeFileSync(join(f.dir, "film.json"), beats);
    assert.match(await nine(), /older picture/);
  });

  test("a video that draws another beat's render goes out of date when that changes", async () => {
    const f = await newFilm("rewind");
    await f.render("b1");
    done(await f.assemble({ beat: "b1", format: "9x16" }));
    symlinkSync("../b1/renders/b1-9x16.mp4", join(f.dir, "beats/b2/rewind.mp4"));
    await f.render("b2");
    done(await f.assemble({ beat: "b2" }));
    assert.deepEqual(old(await judged(f)), []);
    writeFileSync(join(f.dir, "beats/b1/9x16.html"), "<html>rewound</html>");
    await f.render("b1");
    appendFileSync(join(f.dir, "beats/b1/renders/b1-9x16.mp4"), "made again");
    const lines = old(await judged(f));
    assert.ok(
      lines.some((line) => line.includes("b2-9x16")),
      lines.join("\n"),
    );
  });
});

const MAIN = join(import.meta.dirname, "../../../cli/src/main.ts");

interface Told {
  code: number;
  out: Record<string, unknown>;
}

/**
 * One polish round of `place`: b1 is drawn another way by `render`, and what it was stays. The
 * film's own round 0 went with the critique.
 */
async function redo(dir: string, place: PolishPlace, render: () => Promise<unknown>) {
  if (place !== "film") writeRound(dir, place, round(place, 0, { score: 5 }));
  const page = join(dir, "beats/b1/9x16.html");
  const kept = readFileSync(page, "utf8");
  writeFileSync(page, "<html>another way</html>");
  await render();
  writeFileSync(page, kept);
  await render();
  writeRound(dir, place, round(place, 1, { stop: "at the measure" }));
}

/** The commands a refusal or a finding tells its reader to run. */
const TOLD =
  /framevise (next|cues build|render [a-z0-9-]+|mix(?: --beat [a-z0-9-]+)?|assemble(?: --beat [a-z0-9-]+)?|submit [a-z]+|gate (?:open|wait) [a-z0-9.-]+)/g;
const told = (out: unknown) => [...JSON.stringify(out).matchAll(TOLD)].map((m) => m[1] as string);

/**
 * A film of two beats at the step `at`, the engine serving it with the stand-in renderer, and the
 * real CLI to drive it with: nothing but the CLI touches the engine.
 */
async function walk(id: string, at: string, fn: (w: Walker) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), "fv-walk-"));
  const dir = join(root, id);
  const home = join(root, "home");
  await writeFilm(dir, id);
  const spec = JSON.parse(readFileSync(join(dir, "film.json"), "utf8"));
  delete spec.formats["16x9"];
  json(join(dir, "film.json"), spec);
  mkdirSync(home, { recursive: true });
  writeRegistry([{ dir, definition: stageGraph() }], home);
  const journal = openJournal(enginePaths(home).journal);
  reach(journal, id, at);
  journal.close();
  const engine = await serve({ home, log: () => {}, work: standIn(id) });

  const env: NodeJS.ProcessEnv = { ...process.env, FRAMEVISE_HOME: home };
  delete env.FRAMEVISE_ENGINE;
  const once = (args: string) =>
    new Promise<Told>((resolve) => {
      const argv = [MAIN, ...args.split(" "), "--json"];
      execFile(process.execPath, argv, { cwd: dir, env }, (error, stdout) => {
        const code = error ? Number((error as { code?: unknown }).code ?? 1) : 0;
        resolve({ code, out: JSON.parse(stdout) });
      });
    });
  const fv = async (args: string): Promise<Told> => {
    for (;;) {
      const run = await once(args);
      if (run.out.status !== "pending" || args.startsWith("gate")) return run;
    }
  };

  const judgement = async () => {
    const { out } = await fv("check all");
    type Cell = {
      kind: string;
      verdict: string;
      findings: { ok: boolean | null; subject: string }[];
    };
    const named = (out.reports as Cell[]).flatMap(({ kind, verdict, findings }) => [
      ...(verdict === "not judged" ? [kind] : []),
      ...findings.filter((f) => f.ok === false).map((f) => `${kind}: ${f.subject}`),
    ]);
    mkdirSync(join(dir, "critique"), { recursive: true });
    const text = `Report ${out.at}. ${id}-9x16.mp4. ${named.join("; ")}.\n`;
    writeFileSync(join(dir, "critique/judgement.md"), text);
  };

  /** A step's own work, which `submit` asks for: the critique's judgement, and each polish round. */
  const work = async (args: string) => {
    if (args === "submit critique") {
      await judgement();
      writeRound(dir, "film", round("film", 0, { score: 5 }));
    }
    const place = args === "submit beat" ? "beat" : args === "submit film" ? "film" : undefined;
    if (!place || existsSync(join(dir, roundPath(place, 1)))) return;
    // Refused out of turn, a submit is asked again once its step has come.
    if ((await fv("next")).out.step !== place) return;
    await redo(dir, place, async () => assert.equal((await fv("render b1")).code, 0));
  };

  /** Runs a command; refused, does what the refusal names, then runs it again. */
  const obey = async (args: string, depth = 0): Promise<void> => {
    await work(args);
    const first = await fv(args);
    // The report goes with the step, so that what `current` reads is its own check.
    const done = () => {
      if (args === "submit critique") rmSync(join(dir, "critique/checks.json"), { force: true });
    };
    if (first.code === 0) return done();
    const named = told(first.out).filter((c) => c !== args);
    const what = `${args}: ${JSON.stringify(first.out)}`;
    assert.ok(named.length > 0 && depth < 6, `no way out of ${what}`);
    for (const command of named) await obey(command, depth + 1);
    if (args !== "submit critique") await work(args);
    const again = await fv(args);
    assert.equal(again.code, 0, `${args}, after ${named.join("; ")}: ${JSON.stringify(again.out)}`);
    done();
  };

  /** What a check says of each video it judges. */
  const judge = async (kind: string) => {
    const { out } = await fv(`check ${kind}`);
    type Finding = { ok: boolean | null; message: string };
    assert.ok(out.reports, JSON.stringify(out));
    const reports = out.reports as { findings: Finding[] }[];
    return reports.flatMap((r) => r.findings);
  };

  /** Follows what `check` says until every video it judges is current. */
  const current = async (kind = "length") => {
    for (const command of (await judge(kind)).flatMap((f) => told(f.message))) await obey(command);
    const after = await judge(kind);
    // Where only some beats have a video, the film's is not judged, which is no beat out of date.
    const off = after.filter(
      (f) => f.ok !== true && !/have no render of their own/.test(f.message),
    );
    assert.ok(after.length > off.length && off.length === 0, JSON.stringify(after));
  };

  const edit = (beat: string) =>
    writeFileSync(join(dir, `beats/${beat}/9x16.html`), `<html>${Math.random()}</html>`);
  const beats = (change: (list: { id: string }[]) => unknown[]) => {
    const now = JSON.parse(readFileSync(join(dir, "film.json"), "utf8"));
    json(join(dir, "film.json"), { ...now, beats: change(now.beats) });
  };
  const add = (id: string) => {
    cpSync(join(dir, "beats/b2"), join(dir, "beats", id), { recursive: true });
    const beat = JSON.parse(readFileSync(join(dir, `beats/${id}/beat.json`), "utf8"));
    const roots = { "9x16": `beats/${id}/9x16.html`, "16x9": `beats/${id}/16x9.html` };
    json(join(dir, `beats/${id}/beat.json`), { ...beat, id, roots });
    rmSync(join(dir, `beats/${id}/renders`), { recursive: true, force: true });
    beats((list) => [...list, { id, dur: 0.4, dir: `beats/${id}` }]);
  };
  const remove = (id: string) => beats((list) => list.filter((b) => b.id !== id));

  try {
    await fn({ dir, fv, obey, current, edit, add, remove });
  } finally {
    await engine.stop();
    rmSync(root, { recursive: true, force: true });
  }
}

interface Walker {
  dir: string;
  fv: (args: string) => Promise<Told>;
  obey: (args: string) => Promise<void>;
  current: (kind?: string) => Promise<void>;
  edit: (beat: string) => void;
  add: (beat: string) => void;
  remove: (beat: string) => void;
}

/** Long enough for a dozen or so starts of `framevise` on a busy machine. */
const WALK = { timeout: 180_000 };

describe("following only the messages ends in a current film", () => {
  test("a beat changed after submit build, before any video", WALK, () =>
    walk("changed", "build", async (w) => {
      await w.obey("render all");
      await w.obey("submit build");
      w.edit("b2");
      await w.obey("assemble");
      await w.current();
    }),
  );

  test("beats never rendered", WALK, () =>
    walk("never", "build", async (w) => {
      await w.obey("submit build");
      await w.obey("assemble");
      await w.current();
    }),
  );

  test("beats added and removed, before any video and after one", WALK, () =>
    walk("recast", "build", async (w) => {
      await w.obey("render all");
      await w.obey("submit build");
      w.add("b3");
      await w.obey("assemble");
      await w.current();
      w.remove("b1");
      await w.current();
      w.add("b4");
      w.edit("b3");
      await w.current();
    }),
  );

  test("a beat removed before the first video", WALK, () =>
    walk("dropped", "build", async (w) => {
      await w.obey("render all");
      await w.obey("submit build");
      w.remove("b1");
      await w.obey("assemble");
      await w.current();
    }),
  );

  test("a beat's old video at the build step, which assembles nothing", WALK, () =>
    walk("early", "beat", async (w) => {
      await w.obey("render b1");
      await w.obey("assemble --beat b1");
      await w.obey("submit beat");
      await w.obey("gate open beat");
      await w.obey("gate decide early.beat approve");
      w.edit("b1");
      await w.current();
    }),
  );

  test("a beat changed at critique, then while the film's gate is open", WALK, () =>
    walk("late", "assemble", async (w) => {
      await w.obey("assemble");
      await w.obey("submit assemble");
      w.edit("b2");
      await w.current();
      await w.obey("submit film");
      await w.obey("gate open film");
      w.edit("b2");
      // The owner holds the film: the way on is their answer, which the messages lead to.
      const held = await w.fv("render b2");
      assert.equal(held.code, 3, JSON.stringify(held.out));
      assert.deepEqual(told(held.out), ["gate wait late.film"]);
      await w.obey("gate decide late.film changes");
      await w.current();
    }),
  );
});

/** What a film may sound of, and in which beats it speaks. */
interface Sounds {
  effects?: boolean;
  music?: boolean;
  voice?: string[];
}

/** A click whose loudest sample comes early, with silence after it. */
const click = (path: string, hz = 900) =>
  ffmpeg(["-f", "lavfi", "-i", `aevalsrc=0.8*sin(2*PI*${hz}*t)*exp(-t*30):s=48000:d=0.4`, path]);

/** Gives a film of `writeFilm` its sounds: each file, its manifest row and the spec naming it. */
async function addSound(dir: string, { effects, music, voice = [] }: Sounds) {
  mkdirSync(join(dir, "sound"), { recursive: true });
  const rows: string[] = [];
  const asset = async (id: string, make: (path: string) => Promise<unknown>) => {
    const path = `sound/${id}.wav`;
    await make(join(dir, path));
    rows.push(
      JSON.stringify({
        id,
        kind: "audio",
        files: [{ path, sha256: await fileDigest(join(dir, path)) }],
        tool: "ffmpeg",
        capability: "sfx",
        provider: "user",
        cost: { credits: 0 },
        licence: { id: "own", commercial: "yes" },
        made: { at: "2026-01-01T00:00:00Z" },
      }),
    );
  };
  const film = JSON.parse(readFileSync(join(dir, "film.json"), "utf8"));
  if (music) {
    await asset("track", (path) => tone(path, 6, 220));
    film.sound.music = { asset: "track" };
  }
  if (voice.length > 0) {
    const words = [
      [0.2, 0.5],
      [1.2, 1.5],
    ] as const;
    await asset("take", (path) =>
      speech(path, { seconds: 3, words: words.map(([a, b]): [number, number] => [a, b]) }),
    );
    film.sources = [
      {
        id: "voice",
        kind: "voice",
        take: "take",
        words: "timeline/words.json",
        aligner: { model: "test", stepMs: 10 },
      },
    ];
    const placed = words.map(([start, end], i) => ({ id: `w${i}`, text: "one", start, end }));
    json(join(dir, "timeline/words.json"), placed);
    for (const [i, beat] of film.beats.entries()) {
      if (voice.includes(beat.id)) beat.voice = { slice: [i, i + 0.7], at: 0.1 };
    }
  }
  if (effects) {
    await asset("click", click);
    for (const { id } of film.beats) {
      const file = join(dir, `beats/${id}/beat.json`);
      const beat = JSON.parse(readFileSync(file, "utf8"));
      const tap = { id: "tap", at: { t: 0.3 }, asset: "click", gainDb: -6, kind: "action" };
      json(file, { ...beat, sfx: [{ ...tap, what: "a tap" }] });
    }
  }
  json(join(dir, "film.json"), film);
  writeFileSync(join(dir, "manifest.jsonl"), `${rows.join("\n")}\n`);
}

/** Gives the asset's manifest row the digest of the file as it is now. */
function rehash(dir: string, id: string) {
  const file = join(dir, "manifest.jsonl");
  const rows = readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  for (const row of rows.filter((r) => r.id === id)) {
    for (const f of row.files)
      f.sha256 = createHash("sha256")
        .update(readFileSync(join(dir, f.path)))
        .digest("hex");
  }
  writeFileSync(file, `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`);
}

async function soundFilm(id: string, sounds: Sounds, at = "beat") {
  const f = await newFilm(id, at, { durs: [1, 2] });
  await addSound(f.dir, sounds);
  return f;
}

function mixed(response: MixResponse) {
  assert.equal(response.status, "done", JSON.stringify(response));
  return response as Extract<MixResponse, { status: "done" }>;
}

/** Every finding of one check, as `check` answers it. */
async function findings(
  f: Awaited<ReturnType<typeof newFilm>>,
  kind: "loudness" | "voice-cuts" | "word-cuts" | "sync" | "onsets" | "cue-range",
) {
  const checks = createChecks();
  const provenance = { journal: f.journal, slug: f.id, lab: false };
  let response = await checks.check(f.dir, { film: f.dir, kind }, provenance);
  while (response.status === "pending") {
    response = await checks.check(f.dir, { film: f.dir, run: response.run }, provenance);
  }
  return response.reports.filter((r) => r.kind === kind).flatMap((r) => r.findings);
}

const SOUND_CHECKS = ["loudness", "voice-cuts", "word-cuts"] as const;
const PARTS = ["effects.wav", "mix.wav", "music.wav", "voice.wav"];
const sound = (dir: string, mp4: string) => join(dir, soundFolder(mp4));
const digests = (folder: string) =>
  Promise.all(PARTS.map((name) => fileDigest(join(folder, name))));

describe("following only the messages ends in a film that holds its sound", () => {
  test("mixed, changed, its frames gone, then held at the film gate", { timeout: 600_000 }, () =>
    walk("heard", "assemble", async (w) => {
      await addSound(w.dir, { effects: true, music: true });
      // Each refusal names the next command: assemble asks for a render and a mix.
      await w.obey("assemble");
      await w.current("loudness");
      // A louder effect file: the check says to mix, the mix says to assemble.
      await click(join(w.dir, "sound/click.wav"), 1400);
      rehash(w.dir, "click");
      await w.current("loudness");
      // With the frames gone the picture of the video there is today's, and is kept.
      rmSync(join(w.dir, ".fv/frames"), { recursive: true });
      await click(join(w.dir, "sound/click.wav"), 700);
      rehash(w.dir, "click");
      await w.current("loudness");
      assert.equal(existsSync(join(w.dir, ".fv/frames")), false, "nothing was rendered");
      await w.obey("submit assemble");
      await w.obey("submit film");
      await w.obey("gate open film");
      w.edit("b2");
      await w.obey("gate decide heard.film changes");
      await w.current("loudness");
      await w.obey("mix --beat b1");
      await w.obey("assemble --beat b1");
    }),
  );

  test("a cue, a beat, a format, an asset or the sound itself changed", { timeout: 600_000 }, () =>
    walk("recued", "assemble", async (w) => {
      const change = (path: string, edit: (value: ReturnType<typeof JSON.parse>) => void) => {
        const value = JSON.parse(readFileSync(join(w.dir, path), "utf8"));
        edit(value);
        json(join(w.dir, path), value);
      };
      await addSound(w.dir, { effects: true, music: true });
      await w.obey("assemble");
      change("beats/b1/beat.json", (b) => {
        b.sfx[0].gainDb = -9;
      });
      await w.current("loudness");
      w.add("b3");
      await w.current("loudness");
      w.remove("b1");
      await w.current("loudness");
      change("film.json", (f) => {
        f.formats["16x9"] = f.formats["9x16"];
      });
      await w.obey("assemble");
      await w.current("loudness");
      rmSync(join(w.dir, ".fv/sound"), { recursive: true });
      await w.obey("assemble");

      const rows = readFileSync(join(w.dir, "manifest.jsonl"), "utf8");
      writeFileSync(join(w.dir, "manifest.jsonl"), rows.replace(/.*"id":"click".*\n/, ""));
      const lost = await w.fv("mix");
      assert.equal(lost.code, 4, JSON.stringify(lost.out));
      assert.match(
        JSON.stringify(lost.out),
        /asset .{0,3}click.{0,3} has no file in manifest.jsonl/,
      );
      writeFileSync(join(w.dir, "manifest.jsonl"), rows);
      await w.obey("assemble");

      // All sound taken out: the video still holds it until it is assembled again.
      change("film.json", (f) => {
        delete f.sound.music;
      });
      for (const beat of ["b2", "b3"]) {
        change(`beats/${beat}/beat.json`, (b) => {
          b.sfx = [];
        });
      }
      await w.current("loudness");
    }),
  );
});

describe("the sound of a film", { timeout: 600_000 }, () => {
  test("is never judged when it is not in the file", { timeout: 600_000 }, async () => {
    const f = await soundFilm("unheard", { effects: true, music: true, voice: ["b1", "b2"] });
    await f.render();
    mixed(await f.mix({ format: "9x16" }));
    done(await f.assemble({ format: "9x16" }));
    for (const kind of SOUND_CHECKS) {
      const found = (await findings(f, kind)).filter((x) => x.format !== "16x9");
      assert.ok(
        found.length > 0 && found.every((x) => x.ok === true),
        `${kind}: ${JSON.stringify(found)}`,
      );
    }
    await click(join(f.dir, "sound/click.wav"), 1800);
    const before = await fileDigest(join(f.dir, "film/renders/unheard-9x16.mp4"));
    for (const again of [false, true]) {
      if (again) mixed(await f.mix({ format: "9x16" }));
      for (const kind of SOUND_CHECKS) {
        const found = (await findings(f, kind)).filter((x) => x.format !== "16x9");
        const what = `${kind}: ${JSON.stringify(found)}`;
        assert.ok(found.length > 0 && found.every((x) => x.ok === null), what);
        const way = again ? /run framevise assemble/ : /run framevise mix, then framevise assemble/;
        assert.ok(
          found.every((x) => way.test(x.message)),
          what,
        );
      }
    }
    assert.equal(await fileDigest(join(f.dir, "film/renders/unheard-9x16.mp4")), before);
    done(await f.assemble({ format: "9x16" }));
    assert.ok((await findings(f, "voice-cuts")).every((x) => x.ok === true));
  });

  test("keeps the old parts whole when the engine dies between them", {
    timeout: 600_000,
  }, async () => {
    const f = await soundFilm("killed", { effects: true });
    await f.render();
    mixed(await f.mix({ format: "9x16" }));
    const folder = sound(f.dir, "film/renders/killed-9x16.mp4");
    const old = await digests(folder);
    // Writes the first part where the job asks, then never ends.
    const half = join(tmp, "half.mjs");
    writeFileSync(
      half,
      `import { readFileSync, writeFileSync } from "node:fs";
const job = JSON.parse(readFileSync(process.argv[process.argv.indexOf("--in") + 1], "utf8"));
writeFileSync(job.input.outDir + "/voice.wav", "half");
writeFileSync(${JSON.stringify(join(tmp, "half.done"))}, "");
setInterval(() => {}, 1000);
`,
    );
    const dying = createWork({
      journal: f.journal,
      log: () => {},
      ...standIn(f.id),
      mix: { command: (argv) => [process.execPath, half, ...argv.slice(argv.indexOf("mix") + 1)] },
    });
    await click(join(f.dir, "sound/click.wav"), 1800);
    const request = { film: f.dir, format: "9x16" as const, maxMs: 1 };
    await dying.mix(f.film, request);
    await until(() => existsSync(join(tmp, "half.done")), "the first part written");
    assert.deepEqual(await digests(folder), old, "while the second part is not there");
    await dying.close();
    assert.deepEqual(await digests(folder), old, "after the engine stopped");
    assert.deepEqual(readdirSync(dirname(folder)), ["killed-9x16"]);
    await assert.rejects(
      f.assemble({ format: "9x16" }),
      refused("validation", /run framevise mix/),
    );
    // What an engine killed outright leaves is cleared by the next mix.
    mkdirSync(join(dirname(folder), ".killed-9x16.dead.tmp"));
    mixed(await f.mix({ format: "9x16" }));
    assert.deepEqual(readdirSync(dirname(folder)), ["killed-9x16"]);
    done(await f.assemble({ format: "9x16" }));
  });

  const HAS: [string, Sounds][] = [
    ["effects", { effects: true }],
    ["music", { music: true }],
    ["voice", { voice: ["b1", "b2"] }],
    ["some", { voice: ["b2"], effects: true }],
    ["none", {}],
  ];
  for (const [name, sounds] of HAS) {
    test(`takes what the film has: ${name}`, { timeout: 600_000 }, async () => {
      const f = await soundFilm(`has-${name}`, sounds);
      await f.render();
      const path = `film/renders/has-${name}-9x16.mp4`;
      const silent = name === "none";
      const made = mixed(await f.mix({ format: "9x16" }));
      assert.equal(made.outputs.length, silent ? 0 : 1);
      assert.equal(existsSync(sound(f.dir, path)), !silent);
      done(await f.assemble({ format: "9x16" }));
      assert.ok((await probe(join(f.dir, path))).audio);
      const kinds = [...SOUND_CHECKS, "sync", "onsets", "cue-range"] as const;
      for (const kind of kinds) {
        if (kind !== "loudness" && kind !== "voice-cuts" && kind !== "word-cuts") {
          json(join(f.dir, "cues.json"), buildCueTable(f.dir));
        }
        const found = (await findings(f, kind)).filter((x) => x.format !== "16x9");
        const what = `${kind}: ${JSON.stringify(found)}`;
        if (!sounds.voice && /voice|word|sync/.test(kind)) {
          assert.ok(
            found.every((x) => x.ok === true && /does not apply/.test(x.message)),
            what,
          );
        }
        if (silent)
          assert.ok(
            found.every((x) => x.ok === true),
            what,
          );
      }
    });
  }

  test("lists the parts beside the video, keeps the film's fingerprint, and mixes no silent beat", async () => {
    const f = await soundFilm("listed", { effects: true });
    const beat = join(f.dir, "beats/b1/beat.json");
    json(beat, { ...JSON.parse(readFileSync(beat, "utf8")), sfx: [] });
    await f.render();
    const silent = mixed(await f.mix({ beat: "b1" }));
    assert.deepEqual(silent.outputs, []);
    assert.match(silent.note, /beat b1 has no voice, music or effects/);
    assert.match(done(await f.assemble({ beat: "b1" })).note, /beat b1 has no sound/);

    const before = (await filmState(f.dir)).fingerprint;
    mixed(await f.mix({ format: "9x16" }));
    done(await f.assemble({ format: "9x16" }));
    assert.equal((await filmState(f.dir)).fingerprint, before);
    const path = "film/renders/listed-9x16.mp4";
    const made = madeRecord(f.journal, f.id);
    for (const file of [path, ...PARTS.map((name) => `${soundFolder(path)}/${name}`)]) {
      const sha256 = await fileDigest(join(f.dir, file));
      assert.ok(recordOf(made, file, sha256), file);
    }
  });

  test("takes a new mix of the same sound for one the video does not hold", async () => {
    const f = await soundFilm("twice", { effects: true, music: true });
    await f.render();
    mixed(await f.mix({ format: "9x16" }));
    done(await f.assemble({ format: "9x16" }));
    // The same film, mixed by a worker that gives other bytes, as a newer one might.
    const stub = join(tmp, "twice-mix.mjs");
    writeFileSync(
      stub,
      `import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
const [from, , job, , result] = process.argv.slice(2);
const { id, input } = JSON.parse(readFileSync(job, "utf8"));
const file = (name) => input.outDir + "/" + name + ".wav";
for (const name of ["voice", "music", "effects", "mix"]) copyFileSync(from, file(name));
const stems = { voice: file("voice"), music: file("music"), effects: file("effects") };
writeFileSync(result, JSON.stringify({ id, ok: true, credits: 0, output: { deliverable: "film",
  targetLufs: -16, lufs: -16, dbtp: -3, flags: [], samples: 1, sampleRate: 48000,
  mix: file("mix"), stems } }));
`,
    );
    const command = (argv: readonly string[]) => [
      ...[process.execPath, stub, join(f.dir, "sound/track.wav")],
      ...argv.slice(argv.indexOf("mix") + 1),
    ];
    const work = createWork({
      journal: f.journal,
      log: () => {},
      ...standIn(f.id),
      mix: { command },
    });
    open.push(work);
    mixed(await settled(() => work.mix(f.film, { film: f.dir, format: "9x16" })));
    const found = (await findings(f, "loudness")).filter((x) => x.format === "9x16");
    assert.equal(found[0]?.ok, null, JSON.stringify(found));
    assert.match(found[0]?.message ?? "", /run framevise assemble$/);
  });

  test("names the beats an effect edit draws again before it sends anyone to assemble", async () => {
    const f = await soundFilm("redrawn", { effects: true });
    await f.render();
    const first = mixed(await f.mix({ format: "9x16" }));
    assert.doesNotMatch(first.note, /framevise render/);
    done(await f.assemble({ format: "9x16" }));
    const file = join(f.dir, "beats/b2/beat.json");
    const beat = JSON.parse(readFileSync(file, "utf8"));
    json(file, { ...beat, sfx: [{ ...beat.sfx[0], gainDb: -9 }] });
    const { note } = mixed(await f.mix({ format: "9x16" }));
    assert.match(note, /beat b2 .*run framevise render b2, then framevise assemble to put/);
    assert.doesNotMatch(note, /render b1/);
  });

  test("corrects the encoded sound until check passes what mix calls right", {
    timeout: 600_000,
  }, async () => {
    const f = await soundFilm("sweep", { effects: true });
    await f.render();
    const click = join(f.dir, "sound/click.wav");
    const lavfi = (...args: string[]) => ffmpeg(["-f", "lavfi", "-i", ...args, click]);
    const sounds: [string, () => Promise<unknown>][] = [
      // AAC adds 0.9 dB to the peak of this knock, takes 1.8 dB off the peak of the pair of
      // samples, and 0.6 LU off the white noise, which it cuts above 20 kHz.
      ["knock", async () => writeFileSync(click, wav(synthesize({ recipe: "knock", f0: 330 }, 2)))],
      [
        "pair",
        () => lavfi("aevalsrc=if(eq(n\\,1)\\,0.9\\,if(eq(n\\,2)\\,-0.9\\,0)):s=48000:d=0.005"),
      ],
      [
        "noise",
        () => {
          const hat = "highpass=f=6000,afade=t=in:d=0.04,afade=t=out:st=0.04:d=0.08";
          return lavfi("anoisesrc=color=white:r=48000:d=0.12:a=0.5:seed=1", "-af", hat);
        },
      ],
      ["tick", () => lavfi("aevalsrc=0.8*sin(2*PI*3000*t)*exp(-t*400):s=48000:d=0.02")],
      ["click", () => lavfi("aevalsrc=0.8*sin(2*PI*900*t)*exp(-t*30):s=48000:d=0.4")],
    ];
    const failed: string[] = [];
    for (const [name, make] of sounds) {
      await make();
      rehash(f.dir, "click");
      mixed(await f.mix({ format: "9x16" }));
      const { note } = done(await f.assemble({ format: "9x16" }));
      // The gain the track took is told and kept with the video; with none, neither.
      const kept = join(sound(f.dir, "film/renders/sweep-9x16.mp4"), "gain.json");
      const told = /turned (up|down) by ([\d.]+) dB/.exec(note);
      assert.equal(existsSync(kept), told !== null, `${name}: ${note}`);
      if (told) {
        const { gainDb } = JSON.parse(readFileSync(kept, "utf8"));
        assert.equal(gainDb, Number(told[2]) * (told[1] === "up" ? 1 : -1));
      }
      if (name === "knock") assert.ok(told, note);
      const [found] = (await findings(f, "loudness")).filter((x) => x.format === "9x16");
      if (found?.ok !== true) failed.push(`${name}: ${found?.message}`);
    }
    assert.deepEqual(failed, []);
  });

  test("says beforehand which limit a sound cannot meet, in the words check uses", async () => {
    const f = await soundFilm("unmet", { effects: true, music: true });
    await ffmpeg([
      ...["-f", "lavfi", "-i", "aevalsrc=0.012*sin(2*PI*220*t):s=48000:d=6"],
      join(f.dir, "sound/track.wav"),
    ]);
    await ffmpeg([
      ...["-f", "lavfi", "-i", "aevalsrc=0.9*sin(2*PI*3000*t)*exp(-t*400):s=48000:d=0.02"],
      join(f.dir, "sound/click.wav"),
    ]);
    rehash(f.dir, "click");
    rehash(f.dir, "track");
    await f.render();
    mixed(await f.mix({ format: "9x16" }));
    const { note } = done(await f.assemble({ format: "9x16" }));
    const said = /the film in 9x16 cannot meet its limits: (.+)$/.exec(note)?.[1];
    assert.match(said ?? "", /under the target of -16.*peaks.*ceiling.*gainDb/, note);
    const [found] = (await findings(f, "loudness")).filter((x) => x.format === "9x16");
    assert.equal(found?.ok, false);
    assert.ok(said && found?.message.endsWith(said), found?.message);
  });

  test("raises a sound the mixer could not by 3 dB at most, and says it stays quiet", async () => {
    const f = await soundFilm("faint", { effects: true });
    for (const b of ["b1", "b2"]) {
      const file = join(f.dir, `beats/${b}/beat.json`);
      const beat = JSON.parse(readFileSync(file, "utf8"));
      json(file, { ...beat, sfx: [{ ...beat.sfx[0], gainDb: -55 }] });
    }
    await f.render();
    mixed(await f.mix({ format: "9x16" }));
    const { note } = done(await f.assemble({ format: "9x16" }));
    assert.match(note, /turned up by 3 dB.*cannot meet its limits: .*raise the effects' gainDb/);
  });

  test("says in one sentence why it cannot mix, and what kept a mix from its target", async () => {
    const f = await soundFilm("said", { effects: true, music: true });
    const served = async (mix: Parameters<typeof createWork>[0]["mix"]) => {
      const work = createWork({
        journal: f.journal,
        log: () => {},
        ...standIn(f.id),
        ...(mix ? { mix } : {}),
      });
      open.push(work);
      return settled(() => work.mix(f.film, { film: f.dir, format: "9x16" }));
    };
    await assert.rejects(
      served({ worker: join(tmp, "nowhere") }),
      refused(
        "validation",
        /audio worker's folder, and there is none at .*nowhere: install framevise again/,
      ),
    );
    await assert.rejects(
      served({ searchPath: tmp }),
      refused("validation", /needs uv.*: ask the user .*`framevise tools install uv`/),
    );
    // With uv there and none of its packages, it asks for them and installs nothing by itself.
    const bare = join(tmp, "bare-tools");
    mkdirSync(bare);
    for (const name of ["pyproject.toml", "uv"]) writeFileSync(join(bare, name), "");
    await assert.rejects(
      served({ worker: bare, searchPath: bare }),
      refused("validation", /not installed\. Nothing was downloaded: ask the user .*install uv`/),
    );
    assert.deepEqual(readdirSync(bare).sort(), ["pyproject.toml", "uv"]);
    const stub = join(tmp, "said-mix.mjs");
    writeFileSync(
      stub,
      `import { readFileSync, writeFileSync } from "node:fs";
const [out, , job, , result] = process.argv.slice(2);
const { id, input } = JSON.parse(readFileSync(job, "utf8"));
const file = (name) => input.outDir + "/" + name + ".wav";
for (const name of ["voice", "music", "effects", "mix"]) writeFileSync(file(name), out);
const stems = { voice: file("voice"), music: file("music"), effects: file("effects") };
writeFileSync(result, JSON.stringify({ id, ok: true, credits: 0, output: { deliverable: "film",
  targetLufs: -16, dbtp: -2.5, samples: 1, sampleRate: 48000, mix: file("mix"), stems,
  ...JSON.parse(out) } }));
`,
    );
    const said = async (out: object) => {
      const command = (argv: readonly string[]) => [
        ...[process.execPath, stub, JSON.stringify(out)],
        ...argv.slice(argv.indexOf("mix") + 1),
      ];
      // A new level each time, so that each answer is a mix of its own.
      const spec = join(f.dir, "film.json");
      const film = JSON.parse(readFileSync(spec, "utf8"));
      film.sound.mix.maxDbtp -= 0.1;
      json(spec, film);
      return mixed(await served({ command })).note;
    };
    const missed = { lufs: -18, flags: ["target-lufs-missed"] };
    // Drawn, so that the note says nothing of a render.
    await f.render();
    assert.match(
      await said({ ...missed, tooLoud: [{ effect: 1, overDb: 2.5 }] }),
      /under its target of -16: effect "tap" of beat b2 is too loud for the music by 2\.5 dB; lower its gainDb/,
    );
    assert.match(
      await said({ lufs: -30, flags: ["target-lufs-missed", "gain-capped"] }),
      /a mix is raised 30 dB at most/,
    );
    assert.match(
      await said(missed),
      /mixed to -18 LUFS, not its target of -16; run framevise assemble/,
    );
    const film = JSON.parse(readFileSync(join(f.dir, "film.json"), "utf8"));
    delete film.sound.music;
    json(join(f.dir, "film.json"), film);
    assert.match(await said(missed), /as loud as its clicks allow \(the target is -16\)/);
  });
});

describe("a film framevise new made before the six steps", () => {
  test("walks to assemble through the real steps", { timeout: 300_000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), "fv-new-walk-"));
    const home = join(root, "home");
    mkdirSync(home, { recursive: true });
    writeFileSync(join(tmp, "walked.mjs"), FAKE);
    const engine = await serve({
      home,
      log: () => {},
      work: standIn("walked"),
      earlierFilms: true,
    });
    const env: NodeJS.ProcessEnv = { ...process.env, FRAMEVISE_HOME: home };
    delete env.FRAMEVISE_ENGINE;
    const dir = join(root, "walked");
    const once = (cwd: string, args: string[]) =>
      new Promise<Told>((resolve) => {
        const argv = [MAIN, ...args, "--json"];
        execFile(process.execPath, argv, { cwd, env }, (error, stdout) => {
          const code = error ? Number((error as { code?: unknown }).code ?? 1) : 0;
          resolve({ code, out: JSON.parse(stdout) });
        });
      });
    const fv = async (...args: string[]) => {
      for (;;) {
        const run = await once(dir, args);
        if (run.out.status !== "pending" || args[0] === "gate") return run;
      }
    };
    const ok = async (...args: string[]) => {
      const run = await fv(...args);
      assert.equal(run.code, 0, `${args.join(" ")}: ${JSON.stringify(run.out)}`);
      return run;
    };
    const missed = async (step: string) => {
      const run = await fv("submit", step);
      assert.equal(run.code, 4, JSON.stringify(run.out));
      return JSON.stringify(run.out);
    };
    const approve = async (step: string, gate = step, pick: string[] = []) => {
      await ok("gate", "open", step);
      await ok("gate", "decide", `walked.${gate}`, "approve", ...pick);
    };
    const put = (path: string, text: string) => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    };
    try {
      writeFileSync(join(root, "idea.txt"), "Show where a request goes.");
      const made = await once(root, [
        "new",
        "walked",
        "--idea",
        "idea.txt",
        "--pages",
        "hyperframes",
      ]);
      assert.equal(made.code, 0, JSON.stringify(made.out));

      for (const name of ["inspiration", "subject", "audience"]) put(`research/${name}.md`, "x");
      put("research/measurements/README.md", "none yet");
      await ok("submit", "research");

      const sentence = "One request, followed.";
      const option = {
        id: "one",
        sentence,
        feeling: "The viewer feels how far a click travels.",
        tension: "it feels instant, it travels far",
        carrier: "one packet",
        grammar: "each beat starts where the packet lands",
        music: "none",
        material: [],
        technique: "a match cut",
        medium: "2D: a route is a line",
        bar: "a plain explainer",
        limits: "no host names",
        drivenBy: "the trace",
        critic: { by: "critic", failed: [] },
      };
      put("concepts.md", "One option.");
      put("concept.json", JSON.stringify({ options: [option] }));
      await ok("submit", "concept", "--option", `one=${sentence}`);
      await approve("concept", "concept", ["--pick", "one"]);

      // The script step is where the one composition becomes beats.
      put("script.md", "One request, followed.\n");
      assert.match(await missed("script"), /still one composition/);
      const early = await fv("assemble");
      assert.equal(early.code, 4, JSON.stringify(early.out));
      assert.match(JSON.stringify(early.out), /put `beats` in place of `composition`/);

      const { composition: _, ...spec } = JSON.parse(readFileSync(join(dir, "film.json"), "utf8"));
      const beats = ["b1", "b2"].map((id) => ({ id, dur: 0.2, dir: `beats/${id}` }));
      put("film.json", JSON.stringify({ ...spec, beats }));
      assert.match(await missed("script"), /beat b1 has no beats\/b1\/beat\.json: write it as/);
      for (const { id, dir: folder } of beats) {
        const roots = { "9x16": `${folder}/9x16.html` };
        put(`${folder}/beat.json`, JSON.stringify({ id, triggers: {}, cues: {}, sfx: [], roots }));
        put(`${folder}/9x16.html`, "<html></html>");
        await ffmpeg([
          ...["-f", "lavfi", "-i", "color=c=gray:s=1080x1920", "-frames:v", "1"],
          join(dir, `${folder}/9x16.html.png`),
        ]);
      }
      const rough = "film/animatic/walked-9x16.mp4";
      assert.match(
        await missed("script"),
        /no video in 9x16 at film\/animatic\/walked-9x16\.mp4: run framevise render all, then framevise assemble/,
      );
      await ok("render", "all");
      await ok("assemble");
      assert.ok(existsSync(join(dir, rough)));
      assert.equal(existsSync(join(dir, "film/renders")), false);
      assert.match(await missed("script"), /nobody has judged the animatic yet/);
      await redo(dir, "animatic", () => ok("render", "b1"));
      await ok("submit", "script");
      await approve("script", "animatic");

      const looks = ["ink", "paper"];
      for (const look of looks) {
        cpSync(join(dir, "beats/b1"), join(dir, "looks", look), { recursive: true });
        put(`looks/${look}/look/paint.css`, `/* ${look} */`);
      }
      const row = { beat: "b1", t: 0, why: "the opening" };
      const moments = looks.map((look) => ({ id: look, look, ...row }));
      put("styleframes/plan.json", JSON.stringify({ moments }));
      await ok("render", "styleframes");
      assert.match(await missed("styleframes"), /offer every look .*none is offered/);
      await ok("submit", "styleframes", "--option", "ink=Ink, 1 s", "--option", "paper=Paper, 1 s");
      await approve("styleframes", "styleframes", ["--pick", "ink"]);
      put("stylesheet.md", "The pick: ink.");
      await ok("submit", "look");

      assert.match(await missed("beat"), /framevise render b1, then framevise assemble --beat b1/);
      await ok("render", "b1");
      await ok("assemble", "--beat", "b1");
      assert.match(await missed("beat"), /drawn as it was in the approved animatic/);
      put("beats/b1/look/paint.css", "body{color:red}");
      await ok("render", "b1");
      await ok("assemble", "--beat", "b1");
      assert.match(await missed("beat"), /nobody has judged the motion test yet/);
      await redo(dir, "beat", () => ok("render", "b1"));
      await ok("submit", "beat");
      await approve("beat");
      await ok("render", "all");
      await ok("submit", "build");

      assert.match(await missed("assemble"), /no video in 9x16 at film\/renders\/walked-9x16\.mp4/);
      await ok("assemble");
      await ok("submit", "assemble");
      const next = await ok("next");
      assert.equal(next.out.step, "critique", JSON.stringify(next.out));
    } finally {
      await engine.stop();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

type Made = Awaited<ReturnType<typeof newFilm>>;

/** What `submit` says against the step; empty when it is taken. */
async function against(f: Made, step: string): Promise<string> {
  const answer = await f.film.process.submit(step);
  return answer.ok ? "" : answer.misses.map((m) => m.message).join("\n");
}

/** `framevise check all` over the film; the report. */
async function checked(f: Made) {
  const checks = createChecks();
  const provenance = { journal: f.journal, slug: f.id, lab: false };
  let run: string | undefined;
  for (;;) {
    const request = { film: f.dir, ...(run ? { run } : {}) };
    const answer = await checks.check(f.dir, request, provenance);
    if (answer.status === "done") return answer;
    run = answer.run;
  }
}

/** Writes the judgement a report asks for: its at, every video, what it could not judge or failed. */
function judgedAll(f: Made, report: Awaited<ReturnType<typeof checked>>): void {
  const named = report.reports.flatMap(({ kind, verdict, findings }) => [
    ...(verdict === "not judged" ? [kind] : []),
    ...findings.filter((x) => x.ok === false).map((x) => `${kind}: ${x.subject}`),
  ]);
  mkdirSync(join(f.dir, "critique"), { recursive: true });
  const videos = `${f.id}-9x16.mp4 and ${f.id}-16x9.mp4`;
  const text = `Report ${report.at}. ${videos}.\n${named.join("\n")}\n`;
  writeFileSync(join(f.dir, "critique/judgement.md"), text);
}

/** Writes the film's round 0 where a refusal of the critique asks for it. */
function scored(f: Made, said: string): void {
  if (!said.includes("critique/rounds/film/0.json is missing")) return;
  writeRound(f.dir, "film", round("film", 0, { score: 5 }));
}

/**
 * Does what the critique's refusals say, three rounds at most: moves away a video it names as one
 * it cannot take, checks, writes the judgement and submits. What the last round was told.
 */
async function obeyed(f: Made): Promise<string> {
  let said = await against(f, "critique");
  for (let round = 0; said !== "" && round < 3; round++) {
    for (const [, video] of said.matchAll(/(film\/renders\/\S+\.mp4) [^;]*move it elsewhere/g)) {
      renameSync(join(f.dir, video as string), join(tmp, `${f.id}-moved-${round}`));
    }
    scored(f, said);
    if (said.includes("framevise check all")) judgedAll(f, await checked(f));
    said = await against(f, "critique");
  }
  return said;
}

/** A film at the critique, its videos rendered and assembled. */
async function atCritique(id: string, prepare: (dir: string) => void = () => {}) {
  const f = await newFilm(id, "assemble");
  prepare(f.dir);
  await f.render();
  done(await f.assemble());
  assert.equal(await against(f, "assemble"), "");
  return f;
}

const stillPlan = (dir: string) =>
  json(join(dir, "styleframes/plan.json"), {
    moments: ["b1", "b2"].map((beat) => ({ id: `m-${beat}`, beat, t: 0, why: "x" })),
  });

/** Follows `submit build`'s commands until it is taken, three rounds at most. */
async function built(f: Made): Promise<string> {
  let said = await against(f, "build");
  for (let round = 0; said !== "" && round < 3; round++) {
    for (const [, target] of said.matchAll(/framevise render ([\w-]+)/g)) {
      await f.render(target);
    }
    said = await against(f, "build");
  }
  return said;
}

describe("submit build asks for every frame", () => {
  const still = async (f: Made) => {
    stillPlan(f.dir);
    const response = await settled(() =>
      f.work.render(f.film, { film: f.dir, target: "styleframes" }),
    );
    assert.equal(response.status, "done", JSON.stringify(response));
  };

  test("a still of each scene, drawn at build, is no render of it", async () => {
    const f = await newFilm("onestill", "build");
    await still(f);
    assert.match(await against(f, "build"), /scene b1 \(9x16, 16x9\) and scene b2/);
    assert.equal(await built(f), "");
  });

  test("nor are the stills the styleframes step drew", async () => {
    const f = await newFilm("oldstill", "styleframes");
    await still(f);
    reach(f.journal, "oldstill", "build");
    assert.match(await against(f, "build"), /scene b1 .* and scene b2/);
    assert.equal(await built(f), "");
  });

  test("a scene made longer is asked for again", async () => {
    const f = await newFilm("longer", "build");
    await f.render();
    const spec = JSON.parse(readFileSync(join(f.dir, "film.json"), "utf8"));
    spec.beats[1].dur = 3;
    json(join(f.dir, "film.json"), spec);
    assert.match(await against(f, "build"), /scene b2/);
    assert.equal(await built(f), "");
  });

  test("a render in a stand-in font does not count", async () => {
    const f = await newFilm("standin", "build");
    await f.render();
    for (const beat of ["b1", "b2"]) {
      const folder = join(f.dir, `.fv/frames/${beat}/9x16.noindex`);
      json(join(folder, ".fonts.json"), { letters: [], standIns: ["Zz is missing"], notes: [] });
    }
    const said = await against(f, "build");
    assert.match(said, /scene b1 \(9x16\) and scene b2 \(9x16\).*Zz is missing/);
    assert.equal(await built(f), "");
  });

  test("a composition's windows are asked for, each by its own frames", async () => {
    const f = await newFilm("onecomp", "build");
    const { beats: _, ...spec } = JSON.parse(readFileSync(join(f.dir, "film.json"), "utf8"));
    const roots = { "9x16": "beats/b2/9x16.html", "16x9": "beats/b2/16x9.html" };
    const windows = [
      { id: "intro", from: 0, to: 0.4 },
      { id: "rest", from: 0.4, to: 1.4 },
    ];
    json(join(f.dir, "film.json"), { ...spec, composition: { roots, windows } });
    assert.match(await against(f, "build"), /window intro .* and window rest/);
    assert.equal(await built(f), "");
  });

  test("deleted frames are asked for again", async () => {
    const f = await newFilm("nofv", "build");
    await f.render();
    rmSync(join(f.dir, ".fv"), { recursive: true });
    assert.match(await against(f, "build"), /scene b1 .* and scene b2/);
    assert.equal(await built(f), "");
  });
});

describe("the critique's refusals end in acceptance", () => {
  for (const [name, path, text] of [
    ["a page", "beats/b1/9x16.html", "<html><p>A critique of pure reason</p></html>"],
    ["a stylesheet", "beats/b1/beat.css", "/* after the critique: softer */"],
  ] as const) {
    test(`with the word critique in ${name}`, async () => {
      const id = `word-${path.slice(-3).replace(".", "")}`;
      const f = await atCritique(id, (dir) => writeFileSync(join(dir, path), text));
      const before = await filmState(f.dir);
      assert.equal(await obeyed(f), "");
      assert.equal((await filmState(f.dir)).fingerprint, before.fingerprint);
    });
  }

  for (const [name, plant, why] of [
    ["has a second hard link", (v: string) => linkSync(v, `${v}.kept`), /hard link/],
    [
      "is a link out of the film",
      (v: string) => {
        renameSync(v, join(tmp, "outside-video.mp4"));
        symlinkSync(join(tmp, "outside-video.mp4"), v);
      },
      /outside the film folder/,
    ],
    [
      "is a folder",
      (v: string) => {
        rmSync(v);
        mkdirSync(v);
      },
      /not a (regular )?file/,
    ],
  ] as const) {
    test(`with a video that ${name}, which is named`, async () => {
      const id = `video-${name.split(" ").at(-1)}`;
      const f = await atCritique(id);
      const video = `film/renders/${id}-9x16.mp4`;
      plant(join(f.dir, video));
      const said = await against(f, "critique");
      assert.ok(said.includes(video), said);
      assert.match(said, why);
      assert.equal(await obeyed(f), "");
    });
  }

  test("with a video missing", async () => {
    const f = await atCritique("gone");
    rmSync(join(f.dir, "film/renders/gone-9x16.mp4"));
    assert.equal(await obeyed(f), "");
  });

  test("but not by a critique folder that leads out of the film", async () => {
    const f = await atCritique("leads-out");
    const outside = join(tmp, "their-notes");
    mkdirSync(outside);
    writeFileSync(join(outside, "secret.md"), "not the film's");
    symlinkSync(outside, join(f.dir, "critique"));
    assert.match(await against(f, "critique"), /critique is a link that leads outside the film/);
  });

  test("and reads and lists only so much", async () => {
    const f = await atCritique("many");
    mkdirSync(join(f.dir, "critique"));
    for (let i = 0; i < 60; i++) writeFileSync(join(f.dir, `critique/n${i}.md`), " ");
    const said = await against(f, "critique");
    assert.match(said, /more than 20/);
    assert.ok(said.length < 3000, `${said.length} characters`);
    for (let i = 20; i < 60; i++) rmSync(join(f.dir, `critique/n${i}.md`));
    assert.match(await against(f, "critique"), /and 10 more/);
  });
});

describe("the grey remark", () => {
  test("says nothing of a grey film assembled from more than one picture", async () => {
    const f = await newFilm("regrey", "script");
    await f.render();
    done(await f.assemble());
    for (const beat of ["b1", "b2"]) {
      for (const page of ["9x16", "16x9"]) {
        writeFileSync(join(f.dir, `beats/${beat}/${page}.html`), `<html>dressed ${beat}</html>`);
      }
    }
    await f.render();
    done(await f.assemble());
    reach(f.journal, "regrey", "build");
    assert.deepEqual(await f.film.process.submit("build"), { ok: true });
  });
});

/** Puts `count` failed findings of `floors` into the report `check all` wrote. */
async function failing(f: Made, count: number): Promise<void> {
  await checked(f);
  const path = join(f.dir, "critique/checks.json");
  const report = JSON.parse(readFileSync(path, "utf8"));
  const cell = report.reports.find((r: { kind: string }) => r.kind === "floors");
  cell.verdict = "failed";
  cell.findings = Array.from({ length: count }, (_, i) => {
    const subject = `b1 line number ${i}`;
    return { verdict: "failed", ok: false, subject, message: "too small" };
  });
  json(path, report);
}

/**
 * Follows the critique's refusals by their words alone, three rounds at most: what to move or mend,
 * to check, and to name. How many rounds it took, or what the last refusal said.
 */
async function followed(f: Made): Promise<number | string> {
  const failed: string[] = [];
  let said = await against(f, "critique");
  for (let round = 1; said !== "" && round <= 3; round++) {
    for (const [, path] of said.matchAll(/(critique\S*) is [^;.]*?move it elsewhere/g)) {
      renameSync(join(f.dir, path as string), join(tmp, `${f.id}-moved-${round}`));
    }
    if (said.includes("mend or remove")) {
      for (const [, path] of said.matchAll(/(critique\/\S+) is (?:empty|not text)/g)) {
        rmSync(join(f.dir, path as string));
      }
    }
    scored(f, said);
    const report = said.includes("run framevise check all") ? await checked(f) : undefined;
    // What `check all` answers lists every finding.
    for (const { kind, findings } of report?.reports ?? []) {
      failed.push(...findings.filter((x) => x.ok === false).map((x) => `${kind} on ${x.subject}`));
    }
    const rest = /every one stands in (critique\/checks\.json)/.exec(said)?.[1];
    if (rest) {
      const stored = JSON.parse(readFileSync(join(f.dir, rest), "utf8"));
      for (const { kind, findings } of stored.reports) {
        failed.push(...findings.map((x: { subject: string }) => `${kind} on ${x.subject}`));
      }
    }
    const listed = /by kind and subject: (.*?)(?: and \d+ more\b|, then run)/.exec(said)?.[1];
    failed.push(...(listed?.split("; ") ?? []));
    if (said.includes("write in critique/judgement.md")) {
      const at = report?.at ?? /the report's at: (\S+?)[,;]/.exec(said)?.[1] ?? "";
      const unjudged = report?.reports.filter((r) => r.verdict === "not judged") ?? [];
      const kinds = [
        ...unjudged.map((r) => r.kind),
        ...(/each kind not judged: ([\w, -]+?)(?:, and |, then)/.exec(said)?.[1]?.split(", ") ??
          []),
      ];
      mkdirSync(join(f.dir, "critique"), { recursive: true });
      const videos = `${f.id}-9x16.mp4 and ${f.id}-16x9.mp4`;
      const text = [`Report ${at}. ${videos}.`, ...kinds, ...failed].join("\n");
      writeFileSync(join(f.dir, "critique/judgement.md"), `${text}\n`);
    }
    said = await against(f, "critique");
    if (said === "") return round;
  }
  return said;
}

describe("the critique's refusal gives all it asks for at once", () => {
  for (const count of [45, 600]) {
    test(`${count} failed findings are named within three rounds`, async () => {
      const f = await atCritique(`failed-${count}`);
      await failing(f, count);
      const first = await against(f, "critique");
      assert.ok(first.length < 12_000, `${first.length} characters`);
      if (count === 45) assert.match(first, /line number 44/);
      else assert.match(first, /and \d+ more.*every one stands in critique\/checks\.json/);
      assert.equal(typeof (await followed(f)), "number");
    });
  }

  test("empty and binary notes are mended within two rounds", async () => {
    const f = await atCritique("junk-notes");
    mkdirSync(join(f.dir, "critique"), { recursive: true });
    writeFileSync(join(f.dir, "critique/empty.md"), " ");
    writeFileSync(join(f.dir, "critique/binary.txt"), Buffer.from([0, 1, 2, 255]));
    assert.match(await against(f, "critique"), /Next, mend or remove/);
    const rounds = await followed(f);
    assert.ok(typeof rounds === "number" && rounds <= 2, String(rounds));
  });

  const elsewhere = (f: Made) => {
    const other = join(f.dir, "reviews");
    mkdirSync(other);
    return other;
  };
  for (const [name, plant, path] of [
    [
      "critique as a link in the film",
      (f: Made) => symlinkSync(elsewhere(f), join(f.dir, "critique")),
      "critique is a link",
    ],
    [
      "critique as a file",
      (f: Made) => writeFileSync(join(f.dir, "critique"), "x"),
      "critique is not a folder",
    ],
    [
      "checks.json as a folder",
      (f: Made) => mkdirSync(join(f.dir, "critique/checks.json"), { recursive: true }),
      "critique/checks.json is not a file",
    ],
    [
      "checks.json as a link",
      (f: Made) => {
        mkdirSync(join(f.dir, "critique"));
        symlinkSync(join(elsewhere(f), "checks.json"), join(f.dir, "critique/checks.json"));
      },
      "critique/checks.json is a link",
    ],
    [
      "judgement.md as a folder",
      (f: Made) => mkdirSync(join(f.dir, "critique/judgement.md"), { recursive: true }),
      "critique/judgement.md is a folder",
    ],
  ] as const) {
    test(`${name} is named and can be moved`, async () => {
      const id = `odd-${path.replace(/\W+/g, "-")}`;
      const f = await atCritique(id);
      plant(f);
      assert.ok((await against(f, "critique")).includes(path));
      assert.equal(typeof (await followed(f)), "number");
    });
  }
});
