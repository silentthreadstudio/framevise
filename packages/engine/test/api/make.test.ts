/**
 * `framevise assemble` as the engine answers it, on a film of two beats rendered by a stand-in for
 * the HyperFrames CLI that draws each frame as the PNG kept beside the composition.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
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
import { serve } from "../../src/api/index.ts";
import { clearCueLeftovers } from "../../src/api/make.ts";
import { createWork, type Work } from "../../src/api/work.ts";
import { enginePaths, writeRegistry } from "../../src/client/index.ts";
import { fileDigest } from "../../src/film/fingerprint.ts";
import { madeRecord, pictureOf, recordOf } from "../../src/film/made.ts";
import { readFilm } from "../../src/film/read.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { type Journal, openJournal } from "../../src/journal/index.ts";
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
    const response = await work.render(film, { film: dir, target });
    assert.equal(response.status, "done", JSON.stringify(response));
  };
  const assemble = (request: { beat?: string; format?: "9x16" | "16x9" } = {}) =>
    work.assemble(film, { film: dir, ...request });
  return { dir, id, journal, film, work, render, assemble };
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
    while (!made()) await new Promise((resolve) => setTimeout(resolve, 20));
    rmSync(file);
    done(await f.work.assemble(f.film, request));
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

  for (const list of ["m3u8", "ffconcat", "gltf"]) {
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

/** The commands a refusal or a finding tells its reader to run. */
const TOLD =
  /framevise (next|render [a-z0-9-]+|assemble(?: --beat [a-z0-9-]+)?|submit [a-z]+|gate (?:open|wait) [a-z0-9.-]+)/g;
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

  /** Runs a command; refused, does what the refusal names, then runs it again. */
  const obey = async (args: string, depth = 0): Promise<void> => {
    // A step's own work, which `submit` asks for by the path that is missing.
    if (args === "submit critique") json(join(dir, "critique/notes.json"), {});
    const first = await fv(args);
    if (first.code === 0) return;
    const named = told(first.out).filter((c) => c !== args);
    const what = `${args}: ${JSON.stringify(first.out)}`;
    assert.ok(named.length > 0 && depth < 6, `no way out of ${what}`);
    for (const command of named) await obey(command, depth + 1);
    const again = await fv(args);
    assert.equal(again.code, 0, `${args}, after ${named.join("; ")}: ${JSON.stringify(again.out)}`);
  };

  /** What `check length` says of each video it judges. */
  const judge = async () => {
    const { out } = await fv("check length");
    type Finding = { ok: boolean | null; message: string };
    assert.ok(out.reports, JSON.stringify(out));
    const reports = out.reports as { findings: Finding[] }[];
    return reports.flatMap((r) => r.findings);
  };

  /** Follows what `check` says until every video it judges is current. */
  const current = async () => {
    for (const command of (await judge()).flatMap((f) => told(f.message))) await obey(command);
    const after = await judge();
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
  current: () => Promise<void>;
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
