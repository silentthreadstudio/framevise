/**
 * `framevise assemble` as the engine answers it, on a film of two beats rendered by a stand-in for
 * the HyperFrames CLI that draws each frame as the PNG kept beside the composition.
 */
import assert from "node:assert/strict";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe } from "node:test";
import { type AssembleResponse, DEFAULT_HYPERFRAMES_VERSION } from "@framevise/spec";
import { createChecks } from "../../src/api/checks.ts";
import { openFilms } from "../../src/api/films.ts";
import { clearCueLeftovers } from "../../src/api/make.ts";
import { createWork, type Work } from "../../src/api/work.ts";
import { writeRegistry } from "../../src/client/index.ts";
import { fileDigest } from "../../src/film/fingerprint.ts";
import { madeRecord, recordOf } from "../../src/film/made.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { openJournal } from "../../src/journal/index.ts";
import { localExec, run } from "../../src/media/exec.ts";
import { probe } from "../../src/media/measure.ts";
import { RefusalError } from "../../src/process/index.ts";
import { test } from "../helpers/deadline.ts";
import { ffmpeg } from "../media/fixtures.ts";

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

const json = (file: string, value: unknown) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
};

/** A registered film of beats b1 (10 frames) and b2 (25) in two formats, its step `at`. */
async function newFilm(id: string, at = "beat") {
  const dir = join(tmp, id);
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
      { id: "b1", dur: 0.4, dir: "beats/b1" },
      { id: "b2", dur: 1, dir: "beats/b2" },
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
  for (const stage of film.definition.stages) {
    if (stage.id === at) break;
    journal.appendStage(id, stage);
    if (!stage.gate) continue;
    const decision = { verdict: "approve" as const, at: "2026-12-21T10:00:00Z" };
    const gate = { gate_id: `${id}.${stage.gate}`, stage: stage.id };
    journal.appendGate(id, { ...gate, status: "decided", decision });
  }
  const work = createWork({
    journal,
    log: () => {},
    hyperframes: { cli: () => [process.execPath, join(tmp, `${id}.mjs`)] },
    headroom: { read: async () => ({ load: 0, freePct: 100 }) },
    totalMemGb: 16,
    freeDiskGb: () => 100,
  });
  open.push(work);
  const render = async (target = "all") => {
    const response = await work.render(film, { film: dir, target });
    assert.equal(response.status, "done", JSON.stringify(response));
  };
  const assemble = (request: { beat?: string; format?: "9x16" | "16x9" } = {}) =>
    work.assemble(film, { film: dir, ...request });
  return { dir, id, journal, film, render, assemble };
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

  test("refuses a step that does not allow the job", async () => {
    const f = await newFilm("early", "script");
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

/** The verdict of `length` on each video the film holds, as `check` answers it. */
async function judged(f: Awaited<ReturnType<typeof newFilm>>) {
  const checks = createChecks();
  const provenance = { journal: f.journal, slug: f.id, lab: false };
  let response = await checks.check(f.dir, { film: f.dir, kind: "length" }, provenance);
  while (response.status === "pending") {
    response = await checks.check(f.dir, { film: f.dir, run: response.run }, provenance);
  }
  const found = response.reports.flatMap((r) => r.findings);
  return found.map((x) => `${x.format} ${x.subject}: ${x.ok} ${x.ok === true ? "" : x.message}`);
}

const old = (lines: string[]) => lines.filter((line) => /older picture/.test(line));

describe("what check says of the videos", () => {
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
