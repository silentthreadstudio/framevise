/**
 * Renders through the scheduler, with a stand-in for the HyperFrames CLI that draws each frame as
 * the PNG kept beside the composition (`<composition>.png`), on a film cut from two beats. The last
 * case renders a one-composition film with the real CLI at the pinned version, and is skipped when
 * bunx cannot reach it (offline).
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, before, beforeEach, describe, type TestContext } from "node:test";
import {
  DEFAULT_HYPERFRAMES_VERSION,
  DEFAULT_PAGE_VERSION,
  type RenderResponse,
  SubmitResponse,
} from "@framevise/spec";
import { buildCueFile } from "../../src/api/cues.ts";
import { type Film, openFilms } from "../../src/api/films.ts";
import { JournalBusyError, serve } from "../../src/api/index.ts";
import { createWork, type Work, type WorkOptions } from "../../src/api/work.ts";
import { writeRegistry } from "../../src/client/index.ts";
import { pictureOf } from "../../src/film/made.ts";
import { readFilm } from "../../src/film/read.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { type Journal, openJournal } from "../../src/journal/index.ts";
import { readManifest } from "../../src/manifest/index.ts";
import { RefusalError } from "../../src/process/index.ts";
import { holdGpu } from "../e2e/hashmap/gpu-lock.ts";
import { cpuTimer, watchLoop } from "../helpers/busy.ts";
import { test } from "../helpers/deadline.ts";
import { settled, waitMs } from "../helpers/spawning.ts";
import { ffmpeg, scratch } from "../media/fixtures.ts";
import { earlierGraph } from "../process/earlier.ts";
import { makePipe, neverWaits } from "./room/pipe.ts";

const FORMATS = { "9x16": [270, 480], "16x9": [480, 270] } as const;
type Id = keyof typeof FORMATS;

/**
 * Draws frames from `<composition>.png`, that in `look/` before the one beside the page, logs each render, and waits while `hold` is there. While it
 * works it keeps what the pinned CLI keeps: a transaction folder beside the output, the sound in
 * it, and locks and `.tmp` files in the project's `.hyperframes/`. Like the CLI on an `index.html`
 * film, it also leaves history files there, rewritten by every run.
 */
const FAKE = `
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { rmSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const flag = (name) => args[args.indexOf(name) + 1];
const here = import.meta.dirname;
const output = flag("--output");
const transaction = join(dirname(output), ".." + output.split("/.").pop() + ".hf-transaction-x");
const state = join(args[1], ".hyperframes");
const scratch = [
  join(transaction, "owner.json"),
  join(output, "audio.m4a"),
  join(state, "video-state-lock", "owner.pid"),
  join(state, "video-state-lock", "owner.pid.start.hf1.tmp"),
  join(state, "render-outputs-lock", "owner.pid"),
  join(state, "video-state.json.hf1.tmp"),
];
for (const file of scratch) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, String(process.pid));
}
for (const name of ["history-clock", "history-turn.json", "video-state.json.invalid-x"]) {
  writeFileSync(join(state, name), String(Math.random()));
}
// \`fail\` holds how many runs still succeed; empty for none.
const log = join(here, "renders.log");
const ran = existsSync(log) ? readFileSync(log, "utf8").split("\\n").length - 1 : 0;
const fail = join(here, "fail");
if (existsSync(fail) && ran >= Number(readFileSync(fail, "utf8"))) process.exit(1);
appendFileSync(join(here, "renders.log"), args[1] + " " + flag("--composition") + "\\n");
// \`text.json\` holds the letters of each beat that asks for a web font, as the CLI does.
const asks = join(here, "text.json");
const letters = existsSync(asks) && JSON.parse(readFileSync(asks, "utf8"))[args[1].split("/").pop()];
if (letters) {
  // Asked of the job's server by its address: Bun takes no preload from NODE_OPTIONS.
  const at = process.env.FRAMEVISE_FONT_PROXY + "/";
  const css = await fetch(at + "fonts.googleapis.com/css2?family=Zz+Test&text=" + letters);
  for (const [, url] of css.ok ? (await css.text()).matchAll(/url\\(([^)]*)\\)/g) : []) {
    await fetch(url.replace("https://", at));
  }
  // And what the page would say of its one text, set in that family.
  // An "x" among them stands for a face the browser made up: a note of a done render.
  const exact = !letters.includes("x");
  const said = { named: ["Zz Test"], weight: "400", style: "normal", there: css.ok, exact };
  const answer = { blankOk: true, said: [{ ...said, own: css.ok, by: { "Zz Test": letters } }] };
  await fetch(at + "said", { method: "POST", body: JSON.stringify({ answer }) });
}
const until = Date.now() + 120_000;
while (existsSync(join(here, "hold")) && Date.now() < until) {
  await new Promise((resolve) => setTimeout(resolve, 20));
}
const page = flag("--composition") + ".png";
const painted = join(args[1], "look", page);
const drawn = existsSync(painted) ? painted : join(args[1], page);
const count = Math.round((Number(flag("--end")) - Number(flag("--start"))) * Number(flag("--fps")));
for (const file of scratch) rmSync(file);
rmSync(transaction, { recursive: true });
for (let k = 1; k <= count; k++) {
  const name = "frame_" + String(k).padStart(6, "0") + ".png";
  copyFileSync(drawn, join(flag("--output"), name));
}
`;

const tmp = scratch("fv-work-");
let art: { text: string; small: string; black: string };

/** A grey PNG, black, or with four E's `cap` px tall. */
async function picture(name: string, size: readonly [number, number], cap: number | "black") {
  const file = join(tmp.dir, name);
  const boxes: string[] = [];
  if (cap !== "black") {
    const stroke = Math.max(2, Math.round(cap / 7));
    const wide = Math.round(cap * 0.6);
    for (let k = 0; k < 4; k++) {
      const x = 20 + k * (wide + Math.round(cap / 4));
      const bars = [0, Math.round(cap / 2) - 1, cap - stroke].map((y) => [
        x,
        100 + y,
        wide,
        stroke,
      ]);
      for (const [bx, by, w, h] of [[x, 100, stroke, cap], ...bars]) {
        boxes.push(`,drawbox=x=${bx}:y=${by}:w=${w}:h=${h}:color=black:t=fill`);
      }
    }
  }
  const color = cap === "black" ? "black" : "0xe6dcc8";
  await ffmpeg([
    ...["-f", "lavfi", "-i", `color=c=${color}:s=${size[0]}x${size[1]}`],
    ...["-vf", `format=rgb24${boxes.join("")}`, "-frames:v", "1", file],
  ]);
  return file;
}

let root: string;
let journal: Journal;
let open: Work[] = [];
let nth = 0;

beforeEach(async () => {
  root = join(tmp.dir, `case-${++nth}`);
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "fake.mjs"), FAKE);
  journal = openJournal(join(root, "journal.db"));
  art ??= {
    text: await picture("text.png", [270, 480], 24),
    small: await picture("small.png", [270, 480], 18),
    black: await picture("black.png", [270, 480], "black"),
  };
});
afterEach(async () => {
  rmSync(join(root, "hold"), { force: true });
  await Promise.all(open.map((w) => w.close()));
  open = [];
  journal.close();
});
process.on("exit", tmp.cleanup);

function work(options: WorkOptions = {}): Work {
  const made = createWork({
    journal,
    log: () => {},
    hyperframes: { cli: () => [process.execPath, join(root, "fake.mjs")] },
    headroom: { read: async () => ({ load: 0, freePct: 100 }) },
    totalMemGb: 16,
    freeDiskGb: () => 100,
    ...options,
  });
  // A render asked with no limit of its own is asked again while pending, as the command does.
  const render = made.render.bind(made);
  made.render = (film, asked) =>
    asked.maxMs === undefined ? settled(() => render(film, asked)) : render(film, asked);
  open.push(made);
  return made;
}

const json = (file: string, value: unknown) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
};

/** Puts `picture` beside every composition of the beat. */
function paint(dir: string, beat: string, picture: string, format?: Id): void {
  for (const id of format ? [format] : (Object.keys(FORMATS) as Id[])) {
    writeFileSync(join(dir, "beats", beat, `${id}.html.png`), readFileSync(picture));
  }
}

function filmJson(id: string, seconds: number, extra: object = {}) {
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
  return {
    $schema: "film.v0.json",
    specVersion: 0,
    id,
    title: id,
    fps: 30,
    runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
    formats: { "9x16": format(FORMATS["9x16"]), "16x9": format(FORMATS["16x9"]) },
    world: { seed: 0, tokens: {}, text: {} },
    beats: ["b1", "b2"].map((beat) => ({ id: beat, dur: seconds, dir: `beats/${beat}` })),
    sound: {
      mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false },
    },
    ...extra,
  };
}

/**
 * A film registered with the graph `framevise new` stored before today's, its gates before `at`
 * approved, with a plan of two moments: its look was written before its stills. With `graph` it is
 * one made today.
 */
function makeFilm(
  id: string,
  { seconds = 1, at = "styleframes", extra = {} as object, graph = earlierGraph() } = {},
): Film {
  const dir = join(root, id);
  json(join(dir, "film.json"), filmJson(id, seconds, extra));
  for (const beat of ["b1", "b2"]) {
    const roots = { "9x16": `beats/${beat}/9x16.html`, "16x9": `beats/${beat}/16x9.html` };
    json(join(dir, "beats", beat, "beat.json"), {
      id: beat,
      triggers: {},
      cues: {},
      sfx: [],
      roots,
    });
    for (const file of Object.values(roots)) writeFileSync(join(dir, file), "<html></html>");
    paint(dir, beat, art.text);
  }
  json(join(dir, "styleframes", "plan.json"), {
    moments: [
      { id: "hook", beat: "b1", t: 0, why: "the opening" },
      { id: "turn", beat: "b2", t: 0.5, why: "the change" },
    ],
  });
  const stored = {
    ...graph,
    stages: graph.stages.map((s) => ({
      ...s,
      allowedJobs: s.id === "styleframes" ? [] : s.allowedJobs,
    })),
  };
  const home = join(root, `home-${id}`);
  writeRegistry([{ dir, definition: stored }], home);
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
  return film;
}

const renders = () => {
  const log = join(root, "renders.log");
  return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
};

const request = (
  film: Film,
  target: string,
  extra: { format?: Id | "1x1"; maxMs?: number } = {},
) => ({
  film: film.dir,
  target,
  ...extra,
});

function failed(response: RenderResponse): string[] {
  assert.equal(response.status, "failed", JSON.stringify(response));
  return response.status === "failed" ? response.misses.map((m) => m.message) : [];
}

const refused = (error: string, message: RegExp) => (e: unknown) =>
  e instanceof RefusalError && e.body.error === error && message.test(e.message);

describe("render styleframes", () => {
  test("renders each moment in each format, one format after the other, with rows", async () => {
    const film = makeFilm("demo");
    const response = await work().render(film, request(film, "styleframes"));
    assert.equal(response.status, "done", JSON.stringify(response));
    if (response.status !== "done") return;
    const paths = [
      "styleframes/hook/9x16.png",
      "styleframes/turn/9x16.png",
      "styleframes/hook/16x9.png",
      "styleframes/turn/16x9.png",
    ];
    assert.deepEqual(
      response.outputs.map((o) => o.path),
      paths,
    );
    for (const path of paths) assert.ok(existsSync(join(film.dir, path)), path);
    assert.deepEqual(
      readManifest(film.dir).map((r) => r.files[0]?.path),
      paths,
    );
    // The moment 0.5 s into b2 is its frame 15.
    assert.ok(existsSync(join(film.dir, ".fv/frames/b2/9x16.noindex/frame_000015.png")));
    assert.deepEqual(
      journal.jobs("demo").map((j) => j.status),
      ["done", "done", "done", "done"],
    );
  });

  test("fails a still under the floor, naming its moment and format", async () => {
    const film = makeFilm("demo");
    paint(film.dir, "b2", art.small, "9x16");
    const response = await work().render(film, request(film, "styleframes", { format: "9x16" }));
    const [miss, ...more] = failed(response);
    assert.deepEqual(more, []);
    assert.match(miss ?? "", /^moment turn in 9x16: .*18 px cap.*the floor is 24 px cap/);
    assert.equal(renders().length, 2);
  });

  test("takes intended black as frames of the beat, and fails black outside it", async () => {
    // b2 starts at 1 s, so the fade at 1.4-1.6 s holds its frame 15.
    const intendedBlack = [{ from: 1.4, to: 1.6 }];
    const film = makeFilm("faded", { extra: { intendedBlack } });
    paint(film.dir, "b2", art.black);
    const made = await work().render(film, request(film, "styleframes", { format: "9x16" }));
    assert.doesNotMatch(JSON.stringify(made), /blank/);
    assert.equal(renders().length, 2);

    const stray = makeFilm("stray");
    paint(stray.dir, "b2", art.black);
    const response = await work().render(stray, request(stray, "styleframes", { format: "9x16" }));
    assert.match(failed(response)[0] ?? "", /moment turn in 9x16: .*blank twice: black/);
  });

  test("refuses a step that does not allow the job, before anything runs", async () => {
    const film = makeFilm("early", { at: "look" });
    await assert.rejects(
      work().render(film, request(film, "styleframes")),
      refused("out_of_order", /step look does not allow job kind hyperframes/),
    );
    assert.deepEqual(renders(), []);
  });

  test("refuses a film whose pages framevise draws, before anything is drawn or written", async () => {
    const film = makeFilm("own-pages", { extra: { runners: { page: DEFAULT_PAGE_VERSION } } });
    for (const target of ["styleframes", "b1", "all"]) {
      await assert.rejects(
        work().render(film, request(film, target)),
        refused("validation", /^framevise can check this film's pages but not make its video yet$/),
      );
    }
    assert.deepEqual(renders(), []);
    assert.deepEqual(journal.jobs("own-pages"), []);
    assert.equal(existsSync(join(film.dir, ".fv")), false);
  });

  test("refuses a moment past its beat, an unknown beat and an unknown format", async () => {
    const film = makeFilm("demo");
    const doer = work();
    await assert.rejects(
      doer.render(film, request(film, "b9")),
      refused("validation", /b9; there are b1, b2/),
    );
    await assert.rejects(
      doer.render(film, request(film, "all", { format: "1x1" })),
      refused("validation", /no format 1x1/),
    );
    json(join(film.dir, "styleframes", "plan.json"), {
      moments: [{ id: "late", beat: "b1", t: 1, why: "past the end" }],
    });
    await assert.rejects(
      doer.render(film, request(film, "styleframes")),
      refused("validation", /moment late is at 1 s, past the end of b1/),
    );
    assert.deepEqual(renders(), []);
  });
});

describe("stills of a scene with a named area", () => {
  const all = { x: 0, y: 0, w: 270, h: 200 };
  const area = { box: { "9x16": all, "16x9": { ...all, w: 480 } }, glance: "a drawn screen" };
  const name = (film: Film, areas?: object[]) => {
    const file = join(film.dir, "beats/b1/beat.json");
    const beat = JSON.parse(readFileSync(file, "utf8"));
    json(file, { ...beat, glanceAreas: areas });
  };
  const record = (film: Film) =>
    JSON.parse(readFileSync(join(film.dir, ".fv/frames/.stills/hook/9x16.json"), "utf8"));

  test("its answer warns of a wide area and says which format has no box", async () => {
    const film = makeFilm("demo");
    for (const beat of ["b1", "b2"]) paint(film.dir, beat, art.text);
    const doer = work();
    const note = async () => {
      const answer = await doer.render(film, request(film, "styleframes"));
      assert.ok(answer.status !== "pending");
      return answer.note ?? "";
    };
    assert.equal(await note(), "");
    const huge = { x: 0, y: 0, w: 4000, h: 4000 };
    name(film, [{ box: { "9x16": huge }, glance: "texture" }]);
    const said = await note();
    assert.match(said, /9x16: WARNING: glanceAreas leave 100 % of the frame.*The owner is warned/);
    assert.match(said, /glanceAreas 0 has no box for 16x9, so it leaves nothing out there/);
  });

  test("passes, records what was excused, and is asked again when the area changes before the pick", async () => {
    const film = makeFilm("demo");
    for (const beat of ["b1", "b2"]) paint(film.dir, beat, art.text);
    paint(film.dir, "b1", art.small);
    const doer = work();
    const stills = () => doer.render(film, request(film, "styleframes"));
    failed(await stills());
    const drawn = renders().length;

    name(film, [area]);
    const passed = await stills();
    assert.equal(passed.status, "done", JSON.stringify(passed));
    assert.equal(renders().length, drawn, "naming an area draws nothing");
    assert.match(record(film).excused?.[0] ?? "", /^glanceAreas 0 of beat b1, "a drawn screen": /);

    name(film, [{ ...area, glance: "another screen" }]);
    const late = await film.process.submit("styleframes");
    assert.ok(!late.ok);
    assert.match(late.misses[0]?.message ?? "", /other areas .*render styleframes$/);
    assert.equal((await stills()).status, "done");
    assert.equal(renders().length, drawn, "a new reason draws nothing");

    name(film);
    failed(await stills());
    assert.equal(renders().length, drawn, "removing it draws nothing");

    name(film, [area]);
    assert.equal((await stills()).status, "done");
    assert.deepEqual(await film.process.submit("styleframes"), { ok: true, gate: "styleframes" });

    // What the gate waits with is what it approves.
    const gate = film.process.openGate("styleframes").gate_id;
    const approve = () => film.process.decide(gate, "approve");
    const asked = /scene b1's areas, which framevise render styleframes reads, changed since/;
    name(film, [{ ...area, glance: "a third screen" }]);
    await assert.rejects(async () => approve(), asked);
    assert.equal((await stills()).status, "done");
    assert.deepEqual(await film.process.submit("styleframes"), { ok: true, gate: "styleframes" });
    film.process.openGate("styleframes");
    await approve();

    // The pick is of pictures, and an area changes none: it is not asked for again.
    name(film, [area]);
    const next = film.process.next()?.step as string;
    assert.notEqual(next, "styleframes");
    await film.process.submit(next);
    assert.notEqual(film.process.next()?.step, "styleframes");
    assert.equal(renders().length, drawn);
  });
});

describe("submit styleframes after the renders", () => {
  const stills = (film: Film, format?: Id) =>
    request(film, "styleframes", format ? { format } : {});
  const submit = (film: Film) => film.process.submit("styleframes");
  const all = ["hook/9x16", "turn/9x16", "hook/16x9", "turn/16x9"];

  /** The messages of a refused submit. */
  async function refusals(film: Film): Promise<string[]> {
    const answer = await submit(film);
    assert.equal(answer.ok, false, JSON.stringify(answer));
    return answer.ok ? [] : answer.misses.map((m) => m.message);
  }
  const named = async (film: Film) =>
    (await refusals(film)).map((m) => /^moment (\S+) in (\S+) /.exec(m)?.slice(1).join("/"));

  /** The film as an engine started now loads it. */
  const restarted = (film: Film, onStillRead?: () => void) =>
    openFilms({
      journal,
      registry: join(root, "home-demo", "films.json"),
      onProjectionError: () => {},
      log: () => {},
      ...(onStillRead ? { onStillRead } : {}),
    }).byDir(film.dir);

  async function rendered() {
    const film = makeFilm("demo");
    const doer = work();
    const response = await doer.render(film, stills(film));
    assert.equal(response.status, "done", JSON.stringify(response));
    return { film, doer };
  }

  /** Drops the cached frames, so the next render runs the CLI again. */
  const redraw = (film: Film) => {
    for (const beat of ["b1", "b2"]) {
      rmSync(join(film.dir, ".fv/frames", beat), { recursive: true });
    }
  };

  test("takes a complete set that passed, after a restart too", async () => {
    const { film } = await rendered();
    assert.deepEqual(await submit(restarted(film)), { ok: true, gate: "styleframes" });
  });

  test("takes a set made one format at a time", async () => {
    const film = makeFilm("demo");
    const doer = work();
    await doer.render(film, stills(film, "9x16"));
    await doer.render(film, stills(film, "16x9"));
    assert.equal((await submit(film)).ok, true);
  });

  test("records a passed still under the digests it is judged by", async () => {
    const { film } = await rendered();
    const record = join(film.dir, ".fv/frames/.stills/hook/9x16.json");
    const { picture, sha256 } = JSON.parse(readFileSync(record, "utf8"));
    assert.match(picture, /^[0-9a-f]{64}$/);
    const still = readFileSync(join(film.dir, "styleframes/hook/9x16.png"));
    assert.equal(sha256, createHash("sha256").update(still).digest("hex"));
  });

  test("refuses a still recorded before clips were extracted as PNG", async () => {
    const { film } = await rendered();
    const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
    /** The picture hash of b1 in 9x16, from the settings given. */
    const picture = (settings: unknown[]) => {
      const lines = [settings];
      for (const name of readdirSync(join(film.dir, "beats/b1")).sort()) {
        if (name === ".hyperframes") continue;
        const path = join(film.dir, "beats/b1", name);
        const s = statSync(path, { bigint: true });
        const id = `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;
        // `beat.json` counts without its identity.
        const own = name === "beat.json" ? [] : [id];
        lines.push([`beats/b1/${name}`, ...own, sha(path)]);
      }
      const text = lines.map((line) => `${JSON.stringify(line)}\n`).join("");
      return createHash("sha256").update(text).digest("hex");
    };
    const before = ["9x16", 270, 480, 30, [], DEFAULT_HYPERFRAMES_VERSION, "beats/b1", "9x16.html"];
    const file = join(film.dir, ".fv/frames/.stills/hook/9x16.json");
    const record = JSON.parse(readFileSync(file, "utf8"));
    // The same still, so the hash rebuilt here is the engine's own, but for the format.
    assert.equal(record.picture, picture([...before, "png"]));
    writeFileSync(file, JSON.stringify({ ...record, picture: picture(before) }));
    assert.deepEqual(await named(film), ["hook/9x16"]);
  });

  test("keeps a one-composition still until its page names a left-out file", async () => {
    const { film, draw } = windowed("");
    await work().render(film, stills(film));
    mkdirSync(join(film.dir, "sound"));
    writeFileSync(join(film.dir, "sound/mix.wav"), "x");
    assert.deepEqual(await submit(film), { ok: true, gate: "styleframes" });
    draw('<audio src="sound/mix.wav"></audio>', art.text);
    assert.match((await refusals(film)).join("\n"), /names sound\/mix\.wav, which is never drawn/);
  });

  test("refuses stills whose composition is edited while they are hashed", async () => {
    const { film } = await rendered();
    const answer = submit(film);
    writeFileSync(join(film.dir, "beats/b1/9x16.html"), "<html>late</html>");
    const late = await answer;
    assert.deepEqual(late.ok ? [] : late.misses.map((m) => m.path), [
      "styleframes/hook/9x16.png",
      "styleframes/hook/16x9.png",
    ]);
    assert.equal(journal.submissions("demo").at(-1)?.stage.id, "look");
  });

  test("refuses stills whose folder is swapped in and back while they are hashed", async () => {
    const { film } = await rendered();
    const at = (path: string) => join(film.dir, path);
    // b2 now holds an edited, unrendered page; the folder that was rendered waits beside it.
    renameSync(at("beats/b2"), at("rendered"));
    mkdirSync(at("beats/b2"));
    for (const name of ["beat.json", "9x16.html", "16x9.html", "9x16.html.png", "16x9.html.png"]) {
      writeFileSync(at(`beats/b2/${name}`), readFileSync(at(`rendered/${name}`)));
    }
    writeFileSync(at("beats/b2/9x16.html"), "<html>edited</html>");
    writeFileSync(at("beats/b2/16x9.html"), "<html>edited</html>");
    // The submit lists the edited folder, reads with the rendered one in its place, and is given
    // the edited one back once each of the four stills' folders has been read.
    let reads = 0;
    const loaded = restarted(film, () => {
      if (++reads !== 4) return;
      renameSync(at("beats/b2"), at("rendered"));
      renameSync(at("edited"), at("beats/b2"));
    });
    const answer = submit(loaded);
    renameSync(at("beats/b2"), at("edited"));
    renameSync(at("rendered"), at("beats/b2"));
    const got = await answer;
    assert.deepEqual(got.ok ? [] : got.misses.map((m) => m.path), [
      "styleframes/turn/9x16.png",
      "styleframes/turn/16x9.png",
    ]);
    assert.equal(journal.submissions("demo").at(-1)?.stage.id, "look");
  });

  test("journals no stills of a folder swapped in and back at any point of the hashing", async () => {
    const { film } = await rendered();
    const at = (path: string) => join(film.dir, path);
    // b2 now holds an edited, unrendered page; the folder that was rendered waits beside it.
    renameSync(at("beats/b2"), at("rendered"));
    mkdirSync(at("beats/b2"));
    for (const name of ["beat.json", "9x16.html", "16x9.html", "9x16.html.png", "16x9.html.png"]) {
      writeFileSync(at(`beats/b2/${name}`), readFileSync(at(`rendered/${name}`)));
    }
    writeFileSync(at("beats/b2/9x16.html"), "<html>edited</html>");
    writeFileSync(at("beats/b2/16x9.html"), "<html>edited</html>");
    const swapIn = () => {
      renameSync(at("beats/b2"), at("edited"));
      renameSync(at("rendered"), at("beats/b2"));
    };
    const swapBack = () => {
      renameSync(at("beats/b2"), at("rendered"));
      renameSync(at("edited"), at("beats/b2"));
    };
    // The submit lists the edited folder, reads with the rendered one in its place, and is given
    // the edited one back after its first hash, its second, and so on until it reads no more.
    for (let back = 1; ; back++) {
      let reads = 0;
      const loaded = restarted(film, () => {
        if (++reads === back) swapBack();
      });
      const answer = submit(loaded);
      swapIn();
      const got = await answer;
      // It read less than that: the rendered folder was in place all along.
      if (reads < back) {
        swapBack();
        assert.ok(back > 4, `only ${reads} reads`);
        break;
      }
      assert.equal(got.ok, false, `swapped back after read ${back}`);
      assert.equal(journal.submissions("demo").at(-1)?.stage.id, "look");
    }
  });

  test("refuses a submit the owner sent back while it was hashing", async () => {
    const { film } = await rendered();
    let sendBack = false;
    const loaded = restarted(film, () => {
      if (!sendBack) return;
      sendBack = false;
      loaded.process.decide(loaded.process.openGate("styleframes").gate_id, "changes", "again");
    });
    const rows = () =>
      journal.submissions("demo").filter((s) => s.stage.id === "styleframes").length;
    assert.equal((await submit(loaded)).ok, true);
    sendBack = true;
    const late = await submit(loaded);
    assert.equal(late.ok, false, JSON.stringify(late));
    assert.match(late.ok ? "" : (late.misses[0]?.message ?? ""), /sent the gate back.*the notes/);
    assert.equal(rows(), 1);
    assert.equal((await submit(loaded)).ok, true);
    assert.equal(rows(), 2);
  });

  test("refuses a still replaced while it is hashed", async () => {
    const { film } = await rendered();
    const answer = submit(film);
    writeFileSync(join(film.dir, "styleframes/turn/16x9.png"), readFileSync(art.small));
    const late = await answer;
    assert.deepEqual(late.ok ? [] : late.misses.map((m) => m.path), ["styleframes/turn/16x9.png"]);
  });

  test("names a still under the floor and the command, after a restart too", async () => {
    const film = makeFilm("demo");
    paint(film.dir, "b2", art.small, "9x16");
    await work().render(film, stills(film));
    for (const loaded of [film, restarted(film)]) {
      const [miss, ...more] = await refusals(loaded);
      assert.deepEqual(more, []);
      const told =
        /^moment turn in 9x16 is under its floor \(.*18 px cap.*fix the composition first/;
      assert.match(miss ?? "", told);
      assert.match(miss ?? "", /then run framevise render styleframes$/);
    }
    assert.equal(journal.submissions("demo").at(-1)?.stage.id, "look");
  });

  test("names every still of a film never rendered", async () => {
    const film = makeFilm("demo");
    mkdirSync(join(film.dir, "styleframes"), { recursive: true });
    assert.deepEqual(await named(film), all);
    assert.match((await refusals(film))[0] ?? "", /was never made/);
  });

  test("refuses older good stills after a render of them failed", async () => {
    const { film, doer } = await rendered();
    redraw(film);
    writeFileSync(join(root, "fail"), "");
    assert.equal((await doer.render(film, stills(film))).status, "failed");
    assert.ok(existsSync(join(film.dir, "styleframes/hook/9x16.png")));
    assert.deepEqual(await named(film), all);
  });

  test("names only the still replaced by hand", async () => {
    const { film } = await rendered();
    writeFileSync(join(film.dir, "styleframes/turn/16x9.png"), readFileSync(art.small));
    const [miss, ...more] = await refusals(film);
    assert.deepEqual(more, []);
    assert.match(miss ?? "", /^moment turn in 16x9 no longer matches the film/);
  });

  test("refuses the stills of each beat whose composition changed, and no other", async () => {
    const { film } = await rendered();
    const stale =
      /^moment \S+ in \S+ no longer matches the film; run framevise render styleframes$/;
    const refusedAs = async (stills: string[]) => {
      assert.deepEqual(await named(film), stills);
      for (const miss of await refusals(film)) assert.match(miss, stale);
    };
    writeFileSync(join(film.dir, "beats/b1/9x16.html"), "<html>2</html>");
    await refusedAs(["hook/9x16", "hook/16x9"]);
    writeFileSync(join(film.dir, "beats/b2/9x16.html"), "<html>2</html>");
    await refusedAs(all);
  });

  test("names a moment and a format the film gained after the stills", async () => {
    const film = makeFilm("demo");
    const spec = filmJson("demo", 1);
    const tall = { "9x16": spec.formats["9x16"] };
    json(join(film.dir, "film.json"), { ...spec, formats: tall });
    await work().render(film, stills(film));
    json(join(film.dir, "film.json"), spec);
    json(join(film.dir, "styleframes", "plan.json"), {
      moments: ["hook", "more"].map((id) => ({ id, beat: "b1", t: 0, why: "a moment" })),
    });
    const misses = (await refusals(film)).join("\n");
    assert.match(misses, /moment more in 9x16 was never made/);
    assert.match(misses, /moment hook in 16x9 was never made/);
    assert.match(misses, /moment more in 16x9 was never made/);
  });

  const HOOK = { id: "hook", beat: "b1", t: 0, why: "the opening" };
  const plan = (film: Film, moments: object[]) =>
    json(join(film.dir, "styleframes", "plan.json"), { moments });
  const paths = async (film: Film) => {
    const answer = await submit(film);
    return answer.ok ? [] : answer.misses.map((m) => m.path ?? "");
  };
  /** Deletes every file a refusal says to delete. */
  const obey = async (film: Film) => {
    for (const path of await paths(film)) rmSync(join(film.dir, path));
  };

  test("refuses the passed stills of a format the film dropped, until deleted", async () => {
    const { film, doer } = await rendered();
    const spec = filmJson("demo", 1);
    json(join(film.dir, "film.json"), { ...spec, formats: { "9x16": spec.formats["9x16"] } });
    await doer.render(film, stills(film));
    assert.deepEqual(await paths(film), ["styleframes/hook/16x9.png", "styleframes/turn/16x9.png"]);
    assert.match(
      (await refusals(film))[0] ?? "",
      /hook in 16x9 is not in today's.*delete styleframes/,
    );
    await obey(film);
    assert.equal((await submit(film)).ok, true);
  });

  test("refuses the passed stills of a moment the plan dropped, until deleted", async () => {
    const { film, doer } = await rendered();
    plan(film, [HOOK]);
    await doer.render(film, stills(film));
    assert.deepEqual(await paths(film), ["styleframes/turn/16x9.png", "styleframes/turn/9x16.png"]);
    await obey(film);
    assert.equal((await submit(film)).ok, true);
  });

  test("refuses a dropped still under the floor that has no record", async () => {
    const film = makeFilm("demo");
    paint(film.dir, "b2", art.small);
    const doer = work();
    await doer.render(film, stills(film));
    rmSync(join(film.dir, ".fv/frames"), { recursive: true });
    plan(film, [HOOK]);
    await doer.render(film, stills(film));
    assert.deepEqual(await paths(film), ["styleframes/turn/16x9.png", "styleframes/turn/9x16.png"]);
  });

  test("leaves other files of the stills folder alone", async () => {
    const { film } = await rendered();
    json(join(film.dir, ".fv/frames/.stills/.DS_Store"), "x");
    assert.equal((await submit(film)).ok, true);
    writeFileSync(join(film.dir, "styleframes/sheet.png"), "x");
    writeFileSync(join(film.dir, "styleframes/hook/notes.md"), "x");
    assert.ok((await paths(film)).every((path) => !/sheet|notes/.test(path)));
  });

  test("refuses stills drawn before framevise asked pages about fonts", async () => {
    const { film } = await rendered();
    const record = join(film.dir, ".fv/frames/.stills/hook/9x16.json");
    const { fonts: _, ...before } = JSON.parse(readFileSync(record, "utf8"));
    json(record, before);
    const [first] = await refusals(film);
    assert.match(first ?? "", /hook in 9x16 was drawn before framevise checked fonts/);
  });

  test("refuses stills checked against other floors", async () => {
    const { film } = await rendered();
    const spec = filmJson("demo", 1);
    spec.formats["9x16"].floors = { textPx: 60, labelCapPx: 60 };
    json(join(film.dir, "film.json"), spec);
    const [first] = await refusals(film);
    assert.match(first ?? "", /hook in 9x16 was checked against other floors/);
  });

  test("keeps the reader's reason and names the file at fault", async () => {
    const { film } = await rendered();
    const fault = async () => {
      const answer = await submit(film);
      assert.equal(answer.ok, false, JSON.stringify(answer));
      return answer.ok ? undefined : answer.misses[0];
    };
    plan(film, [{ ...HOOK, id: "Hook" }]);
    assert.equal((await fault())?.path, "styleframes/plan.json");
    assert.match((await fault())?.message ?? "", /moments\/0\/id: .*render styleframes$/);
    plan(film, [HOOK]);
    rmSync(join(film.dir, "beats/b1/9x16.html"));
    assert.equal((await fault())?.path, "beats/b1/9x16.html");
    writeFileSync(join(film.dir, "film.json"), "{");
    assert.equal((await fault())?.path, "film.json");
    assert.match((await fault())?.message ?? "", /film\.json is not JSON/);
  });

  test("refuses, never throws, on a folder for a still or a file it cannot read", async () => {
    const { film } = await rendered();
    const still = join(film.dir, "styleframes/hook/9x16.png");
    rmSync(still);
    mkdirSync(still);
    const folder = await refusals(film);
    assert.equal(folder.length, 1);
    assert.match(folder[0] ?? "", /hook in 9x16 .*folder where its still goes; delete it, then/);
    // Nothing draws a file outside every beat, so it is not read.
    writeFileSync(join(film.dir, "locked"), "x", { mode: 0 });
    assert.deepEqual(await refusals(film), folder);
    writeFileSync(join(film.dir, "beats/b2/locked"), "x", { mode: 0 });
    assert.deepEqual(await paths(film), ["styleframes/hook/9x16.png", "beats/b2/locked"]);
    const [first, unread] = await refusals(film);
    assert.equal(first, folder[0]);
    assert.match(
      unread ?? "",
      /beats\/b2\/locked'; fix it, then run framevise render styleframes$/,
    );
  });

  test("refuses while a retry runs, and after the engine stops under it", async () => {
    const { film, doer } = await rendered();
    redraw(film);
    writeFileSync(join(root, "hold"), "");
    const early = await doer.render(film, { ...stills(film), maxMs: 1 });
    assert.equal(early.status, "pending");
    assert.deepEqual(await named(film), all);
    await doer.close();
    assert.deepEqual(await named(restarted(film)), all);
  });

  test("refuses a still whose queued render failed after an earlier one passed it", async () => {
    const film = makeFilm("demo");
    const doer = work();
    writeFileSync(join(root, "hold"), "");
    await doer.render(film, { ...stills(film), maxMs: 1 });
    const queued = doer.render(film, stills(film, "9x16"));
    await until(() => renders().length === 1);
    // The queued render must draw the first still again, and the CLI fails it there.
    rmSync(join(film.dir, ".fv/frames/b1/9x16.inputs"));
    writeFileSync(join(root, "fail"), "4");
    rmSync(join(root, "hold"));
    assert.equal((await queued).status, "failed");
    assert.deepEqual(await named(film), ["hook/9x16"]);
  });

  test("refuses a still recorded for another frame of the same picture", async () => {
    const { film } = await rendered();
    const record = join(film.dir, ".fv/frames/.stills/turn/9x16.json");
    json(record, { ...JSON.parse(readFileSync(record, "utf8")), frame: 3 });
    assert.deepEqual(await named(film), ["turn/9x16"]);
  });

  test("counts a dropped still whatever the case of its name", async () => {
    const { film, doer } = await rendered();
    const folder = join(film.dir, "styleframes/hook");
    renameSync(join(folder, "16x9.png"), join(folder, "16x9.PNG"));
    rmSync(join(film.dir, "styleframes/turn/16x9.png"));
    const spec = filmJson("demo", 1);
    json(join(film.dir, "film.json"), { ...spec, formats: { "9x16": spec.formats["9x16"] } });
    await doer.render(film, stills(film));
    assert.deepEqual(await paths(film), ["styleframes/hook/16x9.PNG"]);
  });

  test("asks for a folder spelled in another case, never for the planned still", async () => {
    const film = makeFilm("demo");
    mkdirSync(join(film.dir, "styleframes/Hook"));
    await work().render(film, stills(film));
    const misses = await refusals(film);
    assert.match(misses[0] ?? "", /styleframes\/Hook differs from moment hook.*rename or delete/);
    assert.doesNotMatch(misses.join("\n"), /delete styleframes/);
  });

  test("answers in the spec's shape, naming only a file it knows", async () => {
    const { film } = await rendered();
    const misses = async () => {
      const answer = SubmitResponse.parse(await submit(film));
      return answer.ok ? [] : answer.misses;
    };
    mkdirSync(join(film.dir, "styleframes/a\\b"));
    writeFileSync(join(film.dir, "styleframes/a\\b/9x16.png"), "x");
    const odd = (await misses()).find((m) => m.message.includes("a\\b"));
    assert.ok(odd && odd.path === undefined, JSON.stringify(odd));
    writeFileSync(join(film.dir, "manifest.jsonl"), "{nope");
    assert.equal((await misses())[0]?.path, "manifest.jsonl");
    rmSync(join(film.dir, "manifest.jsonl"));
    plan(film, [{ ...HOOK, t: 9 }]);
    assert.equal((await misses())[0]?.path, "styleframes/plan.json");
  });

  test("says what is wrong with a plan it cannot read", async () => {
    const { film } = await rendered();
    writeFileSync(join(film.dir, "styleframes", "plan.json"), "{");
    assert.match((await refusals(film))[0] ?? "", /plan\.json.*render styleframes$/);
  });
});

describe("two or three looks of one moment", () => {
  const LOOKS = ["ink", "paper", "wire"];
  const row = (look: string, t = 0.5) => ({ id: look, look, beat: "b2", t, why: "the change" });
  const plan = (film: Film, moments: object[]) =>
    json(join(film.dir, "styleframes/plan.json"), { moments });
  const shas = (film: Film, format: Id = "9x16") =>
    LOOKS.map((look) => {
      const still = readFileSync(join(film.dir, `styleframes/${look}/${format}.png`));
      return createHash("sha256").update(still).digest("hex");
    });

  /** A film made today whose scene b2 is copied to a folder for each look, each drawn its own way. */
  function lookFilm(at = "styleframes"): Film {
    const film = makeFilm("demo", { graph: stageGraph(), at });
    for (const [i, look] of LOOKS.entries()) {
      cpSync(join(film.dir, "beats/b2"), join(film.dir, "looks", look), { recursive: true });
      repaint(film, look, 24 + 6 * i);
    }
    plan(
      film,
      LOOKS.map((look) => row(look)),
    );
    return film;
  }
  /** Gives a look a picture of its own, by the size of its letters. */
  function repaint(film: Film, look: string, cap: number): void {
    const paint = join(film.dir, "looks", look, "look");
    mkdirSync(paint, { recursive: true });
    for (const id of Object.keys(FORMATS)) {
      writeFileSync(join(paint, `${id}.html.png`), readFileSync(caps(cap)));
    }
  }
  const caps = (cap: number) => join(tmp.dir, `caps-${cap}.png`);
  before(async () => {
    for (const cap of [24, 30, 36, 42]) await picture(`caps-${cap}.png`, [270, 480], cap);
  });
  const draw = async (film: Film, doer = work()) => {
    const answer = await doer.render(film, request(film, "styleframes"));
    assert.equal(answer.status, "done", JSON.stringify(answer));
    return answer.status === "done" ? answer : undefined;
  };
  const submit = (film: Film, looks: string[] = LOOKS) =>
    film.process.submit(
      "styleframes",
      looks.length > 0 ? looks.map((id) => ({ id, line: `the ${id} one` })) : undefined,
    );

  test("each is a picture of its own, of the same second of the same scene", async () => {
    const film = lookFilm();
    const answer = await draw(film);
    assert.deepEqual(
      answer?.outputs.map((o) => [o.beat, o.moment, o.path]),
      ["9x16", "16x9"].flatMap((format) =>
        LOOKS.map((look) => ["b2", look, `styleframes/${look}/${format}.png`]),
      ),
    );
    assert.equal(new Set(shas(film)).size, 3);
    for (const look of LOOKS) {
      // The scene's frame at 0.5 s.
      const kept = readdirSync(join(film.dir, `.fv/frames/.looks/${look}/9x16.noindex`));
      assert.ok(kept.includes("frame_000015.png"), kept.join());
    }
    assert.equal(existsSync(join(film.dir, ".fv/frames/b2")), false);
    assert.deepEqual(await submit(film), { ok: true, gate: "styleframes" });
  });

  test("the answer tells no time, which would compare the machine's load and not the looks", async () => {
    assert.equal((await draw(lookFilm()))?.note, undefined);
  });

  /** What a render and a submit say of a look that may not be shown; both must refuse. */
  const refusal = async (film: Film) => {
    const drawn = renders().length;
    const asked = work().render(film, request(film, "styleframes"));
    const why = await asked.then(
      () => assert.fail("rendered"),
      (e) => (e instanceof RefusalError ? e.message : assert.fail(String(e))),
    );
    assert.equal(renders().length, drawn);
    const answer = await submit(film);
    const said = answer.ok ? "" : (answer.misses[0]?.message ?? "");
    assert.ok(said.startsWith(why), `${said} / ${why}`);
    return why;
  };

  test("a look with a file of its own outside look/ is refused by name, with what to do", async () => {
    const film = lookFilm();
    await draw(film);
    writeFileSync(join(film.dir, "looks/paper/9x16.html"), "<html>moved</html>");
    writeFileSync(join(film.dir, "looks/paper/extra.css"), "body {}");
    rmSync(join(film.dir, "looks/paper/beat.json"));
    assert.equal(
      await refusal(film),
      "look paper changes more than the paint of b2: in looks/paper/, 9x16.html differs, " +
        "beat.json is missing, extra.css is not in beats/b2/. Copy the whole of beats/b2/ to " +
        "looks/paper/ again and keep only your looks/paper/look/",
    );
  });

  test("looks of the scene as it was before a new animatic are refused until copied again", async () => {
    const film = lookFilm();
    const script = join(film.dir, "beats/b2/parts/move.js");
    mkdirSync(dirname(script));
    writeFileSync(script, "// one");
    const copy = () => {
      for (const look of LOOKS) {
        cpSync(dirname(script), join(film.dir, "looks", look, "parts"), { recursive: true });
      }
    };
    copy();
    await draw(film);
    writeFileSync(script, "// two");
    assert.match(
      await refusal(film),
      /^look ink changes .*: in looks\/ink\/, parts\/move\.js differs\./,
    );
    copy();
    await draw(film);
    assert.equal((await submit(film)).ok, true);
  });

  test("what framevise and the Mac write, and the scene's own paint, refuse nothing", async () => {
    const film = lookFilm();
    for (const file of [
      "beats/b2/renders/b2-9x16.mp4",
      "beats/b2/.DS_Store",
      "beats/b2/look/a.css",
    ]) {
      mkdirSync(dirname(join(film.dir, file)), { recursive: true });
      writeFileSync(join(film.dir, file), "x");
    }
    await draw(film);
    assert.deepEqual(await submit(film), { ok: true, gate: "styleframes" });
  });

  test("each is drawn with the scene's times as they are now, whatever its copy had", async () => {
    const film = lookFilm();
    const times = (folder: string) => readFileSync(join(film.dir, folder, "times.js"), "utf8");
    const same = () => {
      buildCueFile(film.dir);
      for (const look of LOOKS) assert.equal(times(`looks/${look}`), times("beats/b2"), look);
    };
    const old = "// Written by `framevise cues build`: the times before\n";
    writeFileSync(join(film.dir, "looks/ink/times.js"), old);
    // The scene plays no recording any more.
    const take = join(film.dir, "looks/ink/take.json");
    writeFileSync(take, '{"by":"framevise cues build"}');
    await draw(film);
    assert.equal(existsSync(take), false);
    same();
    assert.equal((await submit(film)).ok, true);
  });

  test("a time changed in film.json alone asks for the looks again", async () => {
    const film = lookFilm();
    await draw(film);
    const file = join(film.dir, "film.json");
    const spec = JSON.parse(readFileSync(file, "utf8"));
    spec.beats[1].dur = 0.8;
    json(file, spec);
    buildCueFile(film.dir);
    const answer = await submit(film);
    const said = answer.ok ? [] : answer.misses.map((m) => m.message);
    for (const look of LOOKS) {
      const why = `looks/${look}/times.js is not what the film's times and takes give now: run framevise render`;
      assert.ok(
        said.some((line) => line.startsWith(why)),
        said.join("\n"),
      );
    }
    await draw(film);
    assert.deepEqual(await submit(film), { ok: true, gate: "styleframes" });
  });

  test("a times.js of the author's own in a look is left, and refused", async () => {
    const film = lookFilm();
    const own = join(film.dir, "looks/ink/times.js");
    writeFileSync(own, "// mine");
    await assert.rejects(draw(film), (e) =>
      /looks\/ink\/times\.js \(own-file\)/.test(JSON.stringify(e)),
    );
    assert.equal(readFileSync(own, "utf8"), "// mine");
  });

  test("a changed file in one makes only its picture old", async () => {
    const film = lookFilm();
    const doer = work();
    await draw(film, doer);
    const before = shas(film);
    repaint(film, "paper", 42);
    const answer = await submit(film);
    const said = answer.ok ? [] : answer.misses.map((m) => m.message);
    assert.deepEqual(
      said.map((m) => /^look (\S+) in (\S+) no longer matches the film/.exec(m)?.slice(1)),
      [
        ["paper", "9x16"],
        ["paper", "16x9"],
      ],
    );
    const drawn = renders().length;
    await draw(film, doer);
    assert.deepEqual(
      renders()
        .slice(drawn)
        .map((line) => /looks\/(\w+) /.exec(line)?.[1]),
      ["paper", "paper"],
    );
    const now = shas(film);
    assert.deepEqual([now[0], now[2]], [before[0], before[2]]);
    assert.notEqual(now[1], before[1]);
    assert.equal((await submit(film)).ok, true);
  });

  test("a changed file in one makes no scene's frames old, nor what a video is made from", async () => {
    const film = lookFilm("beat");
    const doer = work();
    assert.equal((await doer.render(film, request(film, "all"))).status, "done");
    const picture = () =>
      pictureOf(journal, film, readFilm(film.dir).film, "9x16", undefined, new Map());
    const [drawn, was] = [renders().length, await picture()];
    repaint(film, "paper", 42);
    assert.equal((await doer.render(film, request(film, "all"))).status, "done");
    assert.equal(renders().length, drawn);
    assert.equal(await picture(), was);
  });

  test("a submit without an option for each is refused", async () => {
    const film = lookFilm();
    await draw(film);
    for (const [offered, why] of [
      [[], /none is offered/],
      [["ink", "paper"], /left out: wire/],
    ] as const) {
      const answer = await submit(film, [...offered]);
      assert.match(answer.ok ? "" : (answer.misses[0]?.message ?? ""), why);
    }
  });

  test("a submit with a look whose folder is empty or gone names the file it lacks", async () => {
    const film = lookFilm();
    await draw(film);
    const why =
      /^look wire has no looks\/wire\/9x16\.html: copy the whole of beats\/b2\/ to looks\/wire\//;
    const lacking = async () => {
      const answer = await submit(film);
      assert.match(answer.ok ? "" : (answer.misses[0]?.message ?? ""), why);
    };
    rmSync(join(film.dir, "looks/wire"), { recursive: true });
    await lacking();
    mkdirSync(join(film.dir, "looks/wire"));
    await lacking();
    for (const look of LOOKS) rmSync(join(film.dir, "looks", look), { recursive: true });
    const empty = await submit(film);
    assert.match(empty.ok ? "" : (empty.misses[0]?.message ?? ""), /^look ink has no looks\/ink\//);
  });

  test("one, four or two different seconds are refused, before anything runs", async () => {
    const film = lookFilm();
    for (const [moments, why] of [
      [[row("ink")], /2 or 3 looks, and 1 is planned/],
      [[...LOOKS, "clay"].map((look) => row(look)), /2 or 3 looks, and 4 are planned/],
      [[row("ink"), row("paper", 0.6)], /every look shows the one moment, b2 at 0\.5 s/],
    ] as const) {
      plan(film, [...moments]);
      await assert.rejects(
        work().render(film, request(film, "styleframes")),
        (e) => e instanceof RefusalError && why.test(JSON.stringify(e.body)),
      );
    }
    assert.deepEqual(renders(), []);
  });

  test("a look that is no whole copy of the scene is refused, saying what to copy", async () => {
    const film = lookFilm();
    rmSync(join(film.dir, "looks/wire/16x9.html"));
    await assert.rejects(
      work().render(film, request(film, "styleframes")),
      refused(
        "validation",
        /look wire has no looks\/wire\/16x9\.html: copy the whole of beats\/b2\//,
      ),
    );
  });
});

describe("the render of the motion test", () => {
  const noteOf = async (at: string, target: string, seconds = 2) => {
    const film = makeFilm("demo", { at, seconds });
    const answer = await work().render(film, request(film, target));
    assert.equal(answer.status, "done", JSON.stringify(answer));
    return answer.status === "done" ? (answer.note ?? "") : "";
  };

  test("tells how long the whole film takes to draw", async () => {
    assert.match(
      await noteOf("beat", "b1"),
      /^Drawing the whole film takes about \d.* on this Mac/,
    );
  });

  test("is the one that does", async () => {
    assert.equal(await noteOf("build", "b1"), "");
  });
});

describe("render a beat", () => {
  test("keeps its frames until a file of the film or the pin changes", async () => {
    const film = makeFilm("demo", { at: "beat" });
    const doer = work();
    const render = async () => {
      const response = await doer.render(film, request(film, "b1", { format: "9x16" }));
      assert.equal(response.status, "done", JSON.stringify(response));
      return response;
    };
    const first = await render();
    assert.deepEqual(first.status === "done" && first.outputs, [
      { beat: "b1", format: "9x16", path: ".fv/frames/b1/9x16.noindex", frames: 30 },
    ]);
    await render();
    assert.equal(renders().length, 1);

    writeFileSync(join(film.dir, "beats/b1/9x16.html"), "<html>edited</html>");
    await render();
    assert.equal(renders().length, 2);
    writeFileSync(join(film.dir, "beats/b1/shared.css"), "body {}");
    await render();
    assert.equal(renders().length, 3);
    writeFileSync(join(film.dir, "beats/b1/logo.svg"), "<svg></svg>");
    await render();
    assert.equal(renders().length, 4);
    json(join(film.dir, "film.json"), filmJson("demo", 1, { runners: { hyperframes: "0.10.49" } }));
    await render();
    assert.equal(renders().length, 5);
  });

  test("answers pending with the job, and the same request waits on it", async () => {
    const film = makeFilm("demo", { at: "beat" });
    const doer = work();
    writeFileSync(join(root, "hold"), "");
    const early = await doer.render(film, request(film, "all", { maxMs: 1 }));
    assert.equal(early.status, "pending", JSON.stringify(early));
    if (early.status !== "pending") return;
    assert.equal(early.job, journal.jobs("demo")[0]?.id);
    assert.deepEqual([early.done, early.total, early.progress], [0, 4, 0]);
    const again = await doer.render(film, request(film, "all", { maxMs: 1 }));
    assert.equal(again.status === "pending" && again.job, early.job);
    assert.equal(journal.jobs("demo").length, 1);
    rmSync(join(root, "hold"));
    const done = await doer.render(film, request(film, "all"));
    assert.equal(done.status, "done", JSON.stringify(done));
    assert.equal(journal.jobs("demo").length, 4);
  });

  for (const folder of ["", "comp"]) {
    test(`asking again while the CLI works waits on the same render, root in '${folder}'`, async () => {
      const { film } = windowed(folder);
      writeFileSync(join(film.dir, "voice.wav"), "sound");
      const doer = work();
      const render = (maxMs?: number) =>
        doer.render(film, request(film, "film", maxMs ? { maxMs } : {}));
      writeFileSync(join(root, "hold"), "");
      const early = await render(1);
      // The CLI's own files are there once it has logged its run.
      await until(() => renders().length === 1);
      const again = await render(1);
      assert.deepEqual([early.status, again.status], ["pending", "pending"], JSON.stringify(again));
      assert.ok(early.status === "pending" && again.status === "pending");
      assert.equal(again.job, early.job);
      rmSync(join(root, "hold"));
      const done = await render();
      assert.equal(done.status, "done", JSON.stringify(done));
      assert.equal(journal.jobs("windowed").length, 1);
    });
  }

  test("keeps its place in the queue over all its chunks", async () => {
    // 130 frames: two chunks, so two processes of one job.
    const long = makeFilm("long", { seconds: 130 / 30, at: "beat" });
    const short = makeFilm("short", { at: "beat" });
    const doer = work();
    writeFileSync(join(root, "hold"), "");
    const first = await doer.render(long, request(long, "b1", { format: "9x16", maxMs: 1 }));
    const second = await doer.render(short, request(short, "b1", { format: "9x16", maxMs: 1 }));
    assert.deepEqual([first.status, second.status], ["pending", "pending"]);
    rmSync(join(root, "hold"));
    await doer.render(long, request(long, "b1", { format: "9x16" }));
    await doer.render(short, request(short, "b1", { format: "9x16" }));
    assert.deepEqual(
      renders().map((line) => line.includes("/long/")),
      [true, true, false],
    );
  });
});

/** A one-composition film whose composition is `<folder>/vertical.html`, with one moment. */
function windowed(folder: string, seconds = 1) {
  const film = makeFilm("windowed");
  const { beats: _, ...shared } = filmJson("windowed", seconds);
  const path = join(folder, "vertical.html");
  json(join(film.dir, "film.json"), {
    ...shared,
    formats: { "9x16": shared.formats["9x16"] },
    composition: { roots: { "9x16": path }, windows: [{ id: "film", from: 0, to: seconds }] },
  });
  json(join(film.dir, "styleframes", "plan.json"), {
    moments: [{ id: "hook", beat: "film", t: 0, why: "the opening" }],
  });
  const draw = (html: string, picture: string) => {
    mkdirSync(join(film.dir, folder), { recursive: true });
    writeFileSync(join(film.dir, path), html);
    writeFileSync(join(film.dir, `${path}.png`), readFileSync(picture));
  };
  draw("<html>1</html>", art.text);
  return { film, draw };
}

describe("an edited composition is drawn again wherever its root lies", () => {
  const folders = [
    "",
    "comp",
    "styleframes",
    "styleframes/comp",
    "styleframes/hook",
    "film",
    "critique",
    "package",
    "publish",
    "decisions",
    "notes",
    "references",
    "renders",
    "snapshots",
    "node_modules",
    ".drafts",
    "beats/b1",
  ];
  for (const folder of folders) {
    test(`root in '${folder}'`, async () => {
      const { film, draw } = windowed(folder);
      const doer = work();
      const render = () => doer.render(film, request(film, "styleframes"));
      assert.equal((await render()).status, "done");
      // What the engine writes is not an edit: the still, its row, a decision, the CLI's state.
      json(join(film.dir, "decisions", "research.json"), {});
      for (const file of ["video-state.json", "history-id", "render-outputs.json"]) {
        json(join(film.dir, folder, ".hyperframes", file), Math.random());
      }
      assert.equal((await render()).status, "done");
      assert.equal(renders().length, 1);

      draw("<html>2</html>", art.small);
      assert.match(failed(await render())[0] ?? "", /the floor is 24 px cap/);
      assert.equal(renders().length, 2);
    });
  }

  test("a beat kept in film/", async () => {
    const film = makeFilm("moved", { at: "beat" });
    const spec = filmJson("moved", 1);
    json(join(film.dir, "film.json"), { ...spec, beats: [{ id: "b1", dur: 1, dir: "film/b1" }] });
    const roots = { "9x16": "film/b1/9x16.html", "16x9": "film/b1/16x9.html" };
    json(join(film.dir, "film/b1/beat.json"), {
      id: "b1",
      triggers: {},
      cues: {},
      sfx: [],
      roots,
    });
    for (const path of Object.values(roots)) {
      writeFileSync(join(film.dir, path), "a");
      writeFileSync(join(film.dir, `${path}.png`), readFileSync(art.text));
    }
    const doer = work();
    await doer.render(film, request(film, "b1", { format: "9x16" }));
    writeFileSync(join(film.dir, roots["9x16"]), "b");
    await doer.render(film, request(film, "b1", { format: "9x16" }));
    assert.equal(renders().length, 2);
  });

  test("a file over 2 GiB in the film is hashed, not read whole", async () => {
    const { film } = windowed("");
    const big = join(film.dir, "capture.mov");
    writeFileSync(big, "");
    truncateSync(big, 2_300_000_000);
    const response = await work().render(film, request(film, "styleframes"));
    assert.equal(response.status, "done", JSON.stringify(response));
  });
});

/**
 * Renders `target` in an engine of its own, holds the chunk that starts at `heldAt` seconds, and
 * kills the engine once the CLI has run `ran` times. Call what it returns to let the CLI go.
 */
async function killedEngine(film: Film, target: string, heldAt: string, ran: number) {
  mkdirSync(join(root, "crash"));
  const held = `flag("--start") === "${heldAt}" && existsSync(join(here, "hold"))`;
  writeFileSync(join(root, "crash/fake.mjs"), FAKE.replace('existsSync(join(here, "hold"))', held));
  writeFileSync(join(root, "crash/hold"), "");
  const src = new URL("../../src/", import.meta.url).href;
  writeFileSync(
    join(root, "engine.mjs"),
    `const { createWork } = await import("${src}api/work.ts");
    const { openJournal } = await import("${src}journal/index.ts");
    const [slug, dir, target, db, fake, scratch] = process.argv.slice(2);
    const work = createWork({ journal: openJournal(db), log: () => {}, totalMemGb: 16,
      hyperframes: { cli: () => [process.execPath, fake], scratch }, freeDiskGb: () => 100,
      headroom: { read: async () => ({ load: 0, freePct: 100 }) } });
    const film = { slug, dir, process: { checkJob() {} } };
    await work.render(film, { film: dir, target, format: "9x16" });`,
  );
  let exited = () => {};
  const gone = new Promise<void>((done) => {
    exited = done;
  });
  const argv = [join(root, "engine.mjs"), film.slug, film.dir, target, join(root, "other.db")];
  argv.push(join(root, "crash/fake.mjs"), join(root, "crash/chunks"));
  const engine = execFile(process.execPath, argv, () => exited());
  const log = join(root, "crash/renders.log");
  const runs = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").length - 1 : 0);
  await until(() => runs() === ran);
  engine.kill("SIGKILL");
  await gone;
  return () => rmSync(join(root, "crash/hold"), { force: true });
}

async function until(ready: () => boolean): Promise<void> {
  const late = Date.now() + waitMs();
  while (!ready()) {
    assert.ok(Date.now() < late, `never came true: ${ready}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe("any change to what draws a frame is drawn again", () => {
  /** Renders the one-composition film, changes it, renders again; returns how often the CLI ran. */
  async function runsAfter(setup: (dir: string) => void, change: (dir: string) => void) {
    const { film } = windowed("");
    setup(film.dir);
    const doer = work();
    const render = () => doer.render(film, request(film, "film"));
    assert.equal((await render()).status, "done");
    await render();
    assert.equal(renders().length, 1, "an unchanged film keeps its frames");
    change(film.dir);
    assert.equal((await render()).status, "done");
    return renders().length;
  }
  const put = (dir: string, path: string, text = "1") => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const relink = (dir: string, path: string, to: string) => {
    unlinkSync(join(dir, path));
    symlinkSync(to, join(dir, path));
  };

  test("a folder link pointed at another folder of the film", async () => {
    const ran = await runsAfter(
      (dir) => {
        put(dir, "themes/a/t.css", "a");
        put(dir, "themes/b/t.css", "b");
        symlinkSync("themes/a", join(dir, "zz-theme"));
      },
      (dir) => relink(dir, "zz-theme", "themes/b"),
    );
    assert.equal(ran, 2);
  });

  test("a file link pointed at another file of the film", async () => {
    const ran = await runsAfter(
      (dir) => {
        put(dir, "a.css");
        put(dir, "b.css");
        symlinkSync("a.css", join(dir, "theme.css"));
      },
      (dir) => relink(dir, "theme.css", "b.css"),
    );
    assert.equal(ran, 2);
  });

  test("a linked file outside the film", async () => {
    const outside = () => join(root, "outside.css");
    const ran = await runsAfter(
      (dir) => {
        writeFileSync(outside(), "1");
        symlinkSync(outside(), join(dir, "out.css"));
      },
      () => writeFileSync(outside(), "2"),
    );
    assert.equal(ran, 2);
  });

  test("a file added, a dot file among them", async () => {
    const ran = await runsAfter(
      () => {},
      (dir) => put(dir, "assets/.tokens"),
    );
    assert.equal(ran, 2);
  });

  test("a dot file of the film edited, hyperframes.json among them", async () => {
    for (const path of [".tokens", "assets/.hidden", "hyperframes.json"]) {
      rmSync(join(root, "renders.log"), { force: true });
      const ran = await runsAfter(
        (dir) => put(dir, path),
        (dir) => put(dir, path, "2"),
      );
      assert.equal(ran, 2, path);
    }
  });

  test("a file under .hyperframes/ that a composition can draw from", async () => {
    for (const file of [
      "prepared-assets/gif/a.webm",
      "requests/a.png",
      "studio-motion.json",
      "studio-manual-edits.json",
    ]) {
      rmSync(join(root, "renders.log"), { force: true });
      const path = `.hyperframes/${file}`;
      const ran = await runsAfter(
        (dir) => put(dir, path),
        (dir) => put(dir, path, "2"),
      );
      assert.equal(ran, 2, path);
    }
  });

  test("the rest of .hyperframes/ is the CLI's own state", async () => {
    const files = [
      "history-clock-probe",
      "history-turn.json",
      "project.lock",
      "project.json",
      "artifacts/checks/a.json",
      "prepared-assets/downloads/a.png",
    ].map((file) => `.hyperframes/${file}`);
    const ran = await runsAfter(
      () => {},
      (dir) => {
        for (const path of files) put(dir, path);
      },
    );
    assert.equal(ran, 1);
  });

  test("a file deleted", async () => {
    const ran = await runsAfter(
      (dir) => put(dir, "base.css"),
      (dir) => rmSync(join(dir, "base.css")),
    );
    assert.equal(ran, 2);
  });

  test("an asset recorded in the manifest under a still's kind of id", async () => {
    const ran = await runsAfter(
      (dir) => {
        put(dir, "assets/bg.png");
        const sha256 = createHash("sha256").update("1").digest("hex");
        const row = {
          id: "styleframe-bg",
          kind: "image",
          files: [{ path: "assets/bg.png", sha256 }],
          tool: "hyperframes",
          capability: "render",
          provider: "hyperframes",
          params: {},
          cost: { credits: 0 },
          licence: { id: "unknown", commercial: "unknown" },
          made: { step: "styleframes", job: "j1", at: "2026-12-21T10:00:00Z" },
        };
        put(dir, "manifest.jsonl", `${JSON.stringify(row)}\n`);
      },
      (dir) => put(dir, "assets/bg.png", "2"),
    );
    assert.equal(ran, 2);
  });

  test("a recorded still replaced by hand", async () => {
    const { film } = windowed("");
    const doer = work();
    await doer.render(film, request(film, "styleframes"));
    await doer.render(film, request(film, "film"));
    writeFileSync(join(film.dir, "styleframes/hook/9x16.png"), readFileSync(art.small));
    await doer.render(film, request(film, "film"));
    assert.equal(renders().length, 3);
  });

  test("stills render over ones replaced by hand", async () => {
    const film = makeFilm("over");
    const doer = work();
    const render = () => doer.render(film, request(film, "styleframes", { format: "9x16" }));
    assert.equal((await render()).status, "done");
    for (const moment of ["hook", "turn"]) {
      writeFileSync(join(film.dir, `styleframes/${moment}/9x16.png`), readFileSync(art.small));
    }
    writeFileSync(join(film.dir, "beats/b1/9x16.html"), "<html>2</html>");
    const response = await render();
    assert.equal(response.status, "done", JSON.stringify(response));
  });

  test("edited and undone between two runs of the engine", async () => {
    const { film, draw } = windowed("");
    await work().render(film, request(film, "styleframes"));
    draw("<html>2</html>", art.small);
    draw("<html>1</html>", art.text);
    await work().render(film, request(film, "styleframes"));
    assert.equal(renders().length, 2);
  });

  test("edited while the render runs, and undone after it", async () => {
    const { film, draw } = windowed("");
    const doer = work();
    writeFileSync(join(root, "hold"), "");
    const first = await doer.render(film, request(film, "styleframes", { maxMs: 300 }));
    assert.equal(first.status, "pending");
    await until(() => renders().length === 1);
    draw("<html>2</html>", art.small);
    rmSync(join(root, "hold"));
    await until(() => journal.jobs("windowed")[0]?.status === "done");
    await new Promise((resolve) => setTimeout(resolve, 500));
    draw("<html>1</html>", art.text);
    const second = await doer.render(film, request(film, "styleframes"));
    assert.equal(second.status, "done", JSON.stringify(second));
    assert.equal(renders().length, 2);
  });

  test("a film changed under a render fails it and keeps no still", async () => {
    const { film, draw } = windowed("");
    const doer = work();
    writeFileSync(join(root, "hold"), "");
    const answer = doer.render(film, request(film, "styleframes"));
    await until(() => renders().length === 1);
    draw("<html>2</html>", art.small);
    rmSync(join(root, "hold"));
    assert.match(failed(await answer)[0] ?? "", /changed while/);
    assert.ok(!existsSync(join(film.dir, "styleframes/hook/9x16.png")));
  });

  test("edited and undone while the render runs", async () => {
    const { film, draw } = windowed("");
    const doer = work();
    writeFileSync(join(root, "hold"), "");
    const answer = doer.render(film, request(film, "styleframes"));
    await until(() => renders().length === 1);
    draw("<html>2</html>", art.small);
    draw("<html>1</html>", art.text);
    rmSync(join(root, "hold"));
    assert.match(failed(await answer)[0] ?? "", /changed while/);
    assert.equal((await doer.render(film, request(film, "styleframes"))).status, "done");
    assert.equal(renders().length, 2);
  });

  test("changed while waiting behind another render", async () => {
    const { film, draw } = windowed("");
    const doer = work();
    writeFileSync(join(root, "hold"), "");
    const ahead = doer.render(film, request(film, "film"));
    await until(() => renders().length === 1);
    const behind = doer.render(film, request(film, "styleframes"));
    draw("<html>2</html>", art.small);
    rmSync(join(root, "hold"));
    await ahead;
    assert.match(failed(await behind)[0] ?? "", /changed while/);
    assert.equal(renders().length, 1, "no job for a film that is no longer the one asked about");
  });
});

describe("no composition is kept in the renderer's state folder", () => {
  const moveIt = (path: string) =>
    refused("validation", new RegExp(`${path.replaceAll(".", "\\.")} .*move it`));

  /** Asks for the film and its stills, both refused by `path`, with nothing drawn. */
  async function refusedBy(film: Film, path: string, target = "film") {
    const doer = work();
    for (const asked of [target, "styleframes"]) {
      await assert.rejects(doer.render(film, request(film, asked)), moveIt(path));
    }
    assert.deepEqual(renders(), []);
  }

  for (const folder of [".hyperframes/mine", ".HyperFrames/mine"]) {
    test(`a root in ${folder}/`, async () => {
      const { film } = windowed(folder);
      await refusedBy(film, `${folder}/vertical.html`);
    });
  }

  test("a root that a link leads into .hyperframes/", async () => {
    const { film } = windowed("look");
    mkdirSync(join(film.dir, ".hyperframes"));
    renameSync(join(film.dir, "look"), join(film.dir, ".hyperframes/mine"));
    symlinkSync(".hyperframes/mine", join(film.dir, "look"));
    await refusedBy(film, "look/vertical.html");
  });

  test("a beat's folder in .hyperframes/", async () => {
    const film = makeFilm("demo");
    mkdirSync(join(film.dir, ".hyperframes"));
    renameSync(join(film.dir, "beats/b1"), join(film.dir, ".hyperframes/b1"));
    symlinkSync("../.hyperframes/b1", join(film.dir, "beats/b1"));
    await refusedBy(film, "beats/b1", "b1");
  });

  test("a .hyperframes that is a link", async () => {
    const { film } = windowed("");
    mkdirSync(join(film.dir, "state"));
    symlinkSync("state", join(film.dir, ".hyperframes"));
    const doer = work();
    await assert.rejects(
      doer.render(film, request(film, "film")),
      refused("validation", /\.hyperframes is a link.*make it a folder/),
    );
    assert.deepEqual(renders(), []);
  });
});

describe("no way out of a render leaves frames vouched for unless they were verified", () => {
  const stampOf = (film: Film) => readText(join(film.dir, ".fv/frames/b1/9x16.inputs"));
  const vouched = (film: Film) => /^[0-9a-f]{64}$/.test(stampOf(film) ?? "");
  const one = (film: Film) => request(film, "b1", { format: "9x16" });
  const readText = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : undefined);

  /** A render of beat b1 held in the CLI, its frames not yet drawn. */
  async function held(options: WorkOptions = {}) {
    const film = makeFilm("demo", { at: "beat" });
    const doer = work(options);
    writeFileSync(join(root, "hold"), "");
    const answer = doer.render(film, one(film));
    await until(() => renders().length === 1);
    const release = () => rmSync(join(root, "hold"));
    return { film, doer, answer, release };
  }

  /** Asks again, which must draw again, and answers done. */
  async function drawnAgain(film: Film, doer = work()) {
    const before = renders().length;
    const response = await doer.render(film, one(film));
    assert.equal(response.status, "done", JSON.stringify(response));
    assert.equal(renders().length, before + 1);
    assert.ok(vouched(film));
  }

  test("a job still running has no stamp a killed engine could leave behind", async () => {
    const { film, answer, release } = await held();
    assert.ok(!vouched(film), stampOf(film));
    release();
    assert.equal((await answer).status, "done");
    assert.ok(vouched(film));
  });

  test("a job that fails after some frames are drawn", async () => {
    const film = makeFilm("demo", { at: "beat", seconds: 5 });
    const doer = work();
    writeFileSync(join(root, "fail"), "1");
    assert.match(failed(await doer.render(film, one(film)))[0] ?? "", /failed/);
    assert.ok(existsSync(join(film.dir, ".fv/frames/b1/9x16.noindex/frame_000000.png")));
    assert.ok(!vouched(film), stampOf(film));
    rmSync(join(root, "fail"));
    assert.equal((await doer.render(film, one(film))).status, "done");
    assert.equal(renders().length, 2, "only the chunk that failed is drawn again");
    assert.ok(vouched(film), stampOf(film));
  });

  test("a one-window film killed in its last of three chunks draws one chunk", async () => {
    const { film } = windowed("", 12);
    const release = await killedEngine(film, "film", "8", 3);
    try {
      const done = await work().render(film, request(film, "film", { format: "9x16" }));
      assert.equal(done.status, "done", JSON.stringify(done));
      assert.equal(renders().length, 1, "this engine's CLI ran once, the killed one's three times");
    } finally {
      release();
    }
  });

  test("a job cancelled after its first chunk keeps that chunk", async () => {
    const film = makeFilm("demo", { at: "beat", seconds: 5 });
    const doer = work();
    const hold = 'flag("--start") === "4" && existsSync(join(here, "hold"))';
    writeFileSync(join(root, "fake.mjs"), FAKE.replace('existsSync(join(here, "hold"))', hold));
    writeFileSync(join(root, "hold"), "");
    const answer = doer.render(film, one(film));
    await until(() => renders().length === 2);
    await doer.close();
    await answer;
    rmSync(join(root, "hold"));
    assert.equal((await work().render(film, one(film))).status, "done");
    assert.equal(renders().length, 3, "the second chunk alone");
  });

  test("a folder seen changed by a job that failed keeps no chunk of it", async () => {
    const film = makeFilm("demo", { at: "beat", seconds: 5 });
    const doer = work();
    writeFileSync(join(root, "fail"), "1");
    writeFileSync(join(root, "hold"), "");
    const answer = doer.render(film, one(film));
    await until(() => renders().length === 1);
    const extra = join(film.dir, "beats/b1/extra.png");
    writeFileSync(extra, "drawn with this");
    rmSync(join(root, "hold"));
    assert.match(failed(await answer)[0] ?? "", /failed/);
    assert.equal(stampOf(film), "rendering");
    // The folder is as it was asked about again; the chunk drawn meanwhile is not.
    rmSync(extra);
    rmSync(join(root, "fail"));
    assert.equal((await doer.render(film, one(film))).status, "done");
    assert.equal(renders().length, 3, "both chunks are drawn");
  });

  test("a job cancelled by the engine closing", async () => {
    const { film, doer, release } = await held();
    await doer.close();
    release();
    assert.ok(!vouched(film), stampOf(film));
    await drawnAgain(film);
  });

  test("a folder that will not hold still to be hashed after the job", async () => {
    let moving = false;
    let count = 0;
    let extra = "";
    const { film, doer, answer, release } = await held({
      onListed: () => {
        if (!moving) return;
        writeFileSync(`${extra}.new`, `${++count}`);
        renameSync(`${extra}.new`, extra);
      },
    });
    // A picture the page draws is there during the render, rewritten under every last hash.
    extra = join(film.dir, "beats/b1/extra.png");
    writeFileSync(extra, "0");
    moving = true;
    release();
    assert.match(failed(await answer)[0] ?? "", /changed while it was being rendered/);
    assert.ok(count >= 6, `${count}`);
    assert.equal(stampOf(film), "rendering");
    // With the picture gone the folder is as it was asked about; its frames are not.
    moving = false;
    rmSync(extra);
    await drawnAgain(film, doer);
  });

  test("a file that cannot be read after the job", async () => {
    const { film, doer, answer, release } = await held();
    const locked = join(film.dir, "beats/b1/locked");
    writeFileSync(locked, "x", { mode: 0 });
    release();
    assert.match(failed(await answer)[0] ?? "", /EACCES/);
    assert.equal(stampOf(film), "rendering");
    rmSync(locked);
    await drawnAgain(film, doer);
  });

  test("a composition refused after the job", async () => {
    const { film, doer, answer, release } = await held();
    const root9x16 = join(film.dir, "beats/b1/9x16.html");
    renameSync(root9x16, `${root9x16}.away`);
    release();
    assert.match(failed(await answer)[0] ?? "", /9x16\.html/);
    assert.equal(stampOf(film), "rendering");
    renameSync(`${root9x16}.away`, root9x16);
    await drawnAgain(film, doer);
  });

  test("a stamp that cannot be written after the job", async () => {
    const { film, doer, answer, release } = await held();
    const stamp = join(film.dir, ".fv/frames/b1/9x16.inputs");
    chmodSync(stamp, 0o444);
    release();
    assert.match(failed(await answer)[0] ?? "", /EACCES/);
    assert.ok(!vouched(film), stampOf(film));
    chmodSync(stamp, 0o644);
    assert.equal((await doer.render(film, one(film))).status, "done");
    assert.equal(renders().length, 1);
    assert.ok(vouched(film), stampOf(film));
  });

  test("a still that cannot be saved keeps its verified frame, and no passing record", async () => {
    const film = makeFilm("demo");
    mkdirSync(join(film.dir, "styleframes/hook/9x16.png"), { recursive: true });
    const response = await work().render(film, request(film, "styleframes", { format: "9x16" }));
    assert.equal(response.status, "failed");
    assert.ok(vouched(film), stampOf(film));
    const record = readText(join(film.dir, ".fv/frames/.stills/hook/9x16.json"));
    assert.equal(record, "{}");
  });
});

describe("two engines on one film", () => {
  /** Frame `n` of the one-window film is the picture at `file`. */
  const shows = (film: Film, n: number, file: string) => {
    const name = `frame_${String(n).padStart(6, "0")}.png`;
    const frame = join(film.dir, ".fv/frames/film/9x16.noindex", name);
    return existsSync(frame) && readFileSync(frame).equals(readFileSync(file));
  };
  const stamp = (film: Film) => readFileSync(join(film.dir, ".fv/frames/film/9x16.inputs"), "utf8");

  /**
   * Engine `a`, with a home of its own, draws a one-window film of three chunks and holds the last
   * two after drawing them. The page then changes, and engine `b` starts on it and holds.
   */
  async function started() {
    const { film, draw } = windowed("comp", 12);
    // Both write the CLI's state files in the one project folder.
    const fake = FAKE.replace("rmSync(file)", "rmSync(file, { force: true })");
    writeFileSync(join(root, "fake.mjs"), fake);
    mkdirSync(join(root, "a"));
    // It says so once a chunk's frames are copied: the page may change from then on.
    const drawsThenHolds =
      fake.replace('existsSync(join(here, "hold"))', "false") +
      `appendFileSync(join(here, "drawn"), flag("--start") + "\\n");
      const late = Date.now() + 120_000;
      while (existsSync(join(here, "hold-" + flag("--start"))) && Date.now() < late) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }`;
    writeFileSync(join(root, "a/fake.mjs"), drawsThenHolds);
    for (const start of ["4", "8"]) writeFileSync(join(root, `a/hold-${start}`), "");
    const theirs = openJournal(join(root, "a.db"));
    const a = createWork({
      journal: theirs,
      log: () => {},
      hyperframes: { cli: () => [process.execPath, join(root, "a/fake.mjs")] },
      headroom: { read: async () => ({ load: 0, freePct: 100 }) },
      totalMemGb: 16,
      freeDiskGb: () => 100,
    });
    const log = join(root, "a/drawn");
    const drawn = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").length - 1 : 0);
    const first = a.render(film, request(film, "film"));
    await until(() => drawn() === 2);
    draw("<html>2</html>", art.small);
    writeFileSync(join(root, "hold"), "");
    const second = work().render(film, request(film, "film"));
    await until(() => renders().length === 1);
    const release = (start: string) => rmSync(join(root, `a/hold-${start}`), { force: true });
    const end = async () => {
      release("4");
      release("8");
      rmSync(join(root, "hold"), { force: true });
      await a.close();
      theirs.close();
    };
    return { film, drawn, first, second, release, end };
  }

  async function redraws(film: Film) {
    const before = renders().length;
    const response = await work().render(film, request(film, "film"));
    assert.equal(response.status, "done", JSON.stringify(response));
    assert.equal(renders().length, before + 3, "all three chunks are drawn again");
    for (const n of [0, 120, 240]) assert.ok(shows(film, n, art.small), `frame ${n}`);
  }

  test("the one that saw a change marks the other's stamp before the other is done", async () => {
    const { film, first, second, release, end } = await started();
    try {
      release("4");
      release("8");
      assert.equal((await first).status, "failed");
      assert.equal(stamp(film), "rendering");
      rmSync(join(root, "hold"));
      // It took the first's old chunk as finished, so it does not answer for these frames.
      assert.match(failed(await second)[0] ?? "", /changed while it was being rendered/);
      assert.equal(stamp(film), "rendering");
      await redraws(film);
    } finally {
      await end();
    }
  });

  test("the one that saw a change marks the other's verified stamp", async () => {
    const { film, drawn, first, second, release, end } = await started();
    try {
      release("4");
      await until(() => shows(film, 120, art.text) && drawn() === 3);
      rmSync(join(root, "hold"));
      // The stated limit: the other is done before the first has looked.
      assert.equal((await second).status, "done");
      assert.match(stamp(film), /^[0-9a-f]{64}$/);
      release("8");
      assert.equal((await first).status, "failed");
      assert.equal(stamp(film), "rendering");
      await redraws(film);
    } finally {
      await end();
    }
  });
});

describe("what a render needs of the machine", () => {
  test("refuses before starting on too little memory or disk", async () => {
    const film = makeFilm("demo", { at: "beat" });
    await assert.rejects(
      work({ totalMemGb: 5.5 }).render(film, request(film, "all")),
      refused("budget", /needs 1 GB of memory and this machine has 5\.5 GB, 0\.5 GB after/),
    );
    await assert.rejects(
      work({ freeDiskGb: () => 9 }).render(film, request(film, "all")),
      refused("budget", /needs 10 GB of free disk and there is 9\.0 GB/),
    );
    assert.deepEqual(renders(), []);
  });
});

describe("the engine's chunk folder", () => {
  test("is cleared when the engine starts, and not by one that finds the home held", async () => {
    const home = mkdtempSync(join(tmpdir(), "fvh-"));
    const left = join(home, "chunks.noindex", "fv-chunk-killed", "frame_000000.png");
    const leave = () => {
      mkdirSync(dirname(left), { recursive: true });
      writeFileSync(left, "half a chunk");
    };
    leave();
    const engine = await serve({ home, log: () => {} });
    try {
      assert.ok(!existsSync(left));
      leave();
      await assert.rejects(serve({ home, log: () => {} }), JournalBusyError);
      assert.ok(existsSync(left), "the running engine's chunk stays");
    } finally {
      await engine.stop();
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("has its volume checked for room, as the film has", async () => {
    const film = makeFilm("room", { at: "beat" });
    const scratch = join(root, "home", "chunks.noindex");
    const doer = work({
      hyperframes: { cli: () => [process.execPath, join(root, "fake.mjs")], scratch },
      freeDiskGb: (dir) => (dir === scratch ? 9 : 100),
    });
    await assert.rejects(
      doer.render(film, request(film, "all")),
      refused("budget", /there is 9\.0 GB on (the disk |the volume of .*chunks\.noindex)/),
    );
    assert.deepEqual(renders(), []);
  });
});

const reachable = await new Promise<boolean>((resolve) =>
  execFile(
    "bunx",
    [`hyperframes@${DEFAULT_HYPERFRAMES_VERSION}`, "--version"],
    { timeout: 120_000 },
    (error, out) => resolve(!error && out.trim() === DEFAULT_HYPERFRAMES_VERSION),
  ),
);

const composition = ([w, h]: readonly [number, number], size: number) => `<!doctype html>
<html lang="en">
  <body style="margin: 0">
    <div id="root" data-composition-id="main" data-start="0" data-duration="1"
      data-width="${w}" data-height="${h}"
      style="position: absolute; inset: 0; background: #f0ead8">
      <div style="position: absolute; left: 20px; top: 60px; color: #111;
        font: bold ${size}px sans-serif">HELLO THERE</div>
    </div>
  </body>
</html>
`;

/**
 * Holds one slot of the owner's lab GPU lock around a test's real renders (D69). Where the slots
 * stay busy the test is skipped, and says so.
 */
async function onGpu(t: TestContext, renders: () => Promise<void>): Promise<void> {
  let release: () => void;
  try {
    release = await holdGpu({ waitMs: 120_000 });
  } catch (e) {
    t.skip(`not rendered: ${(e as Error).message}`);
    return;
  }
  try {
    await renders();
  } finally {
    release();
  }
}

/** A font framevise ships with its app, for a look to bring as a file. */
const FONT = join(
  import.meta.dirname,
  "../../../desktop/src/renderer/shared/ui/fonts/Geist-SemiBold.woff2",
);

/** A picture's mean colour, as red, green and blue of 255. */
function meanColour(file: string): Promise<number[]> {
  const raw = ["-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"];
  return new Promise((resolve, reject) =>
    execFile("ffmpeg", ["-v", "error", "-i", file, ...raw], { encoding: "buffer" }, (error, out) =>
      error ? reject(error) : resolve([...out]),
    ),
  );
}

const offline = reachable ? false : "bunx cannot reach the pinned hyperframes (offline?)";

describe("render with the real CLI", () => {
  test(
    "renders 2 moments in 2 formats from the film's own compositions",
    {
      timeout: 300_000,
      skip: offline,
    },
    (t) =>
      onGpu(t, async () => {
        const film = makeFilm("real");
        // One root at the film's root and one beside the stills: both are projects the CLI writes in.
        const roots = { "9x16": "styleframes/vertical.html", "16x9": "wide.html" };
        // The shape `framevise new` makes: one composition with a window, at the film's root.
        const { beats: _, ...shared } = filmJson("real", 1);
        json(join(film.dir, "film.json"), {
          ...shared,
          composition: { roots, windows: [{ id: "film", from: 0, to: 1 }] },
        });
        for (const [format, file] of Object.entries(roots)) {
          writeFileSync(join(film.dir, file), composition(FORMATS[format as Id], 44));
        }
        json(join(film.dir, "styleframes", "plan.json"), {
          moments: [
            { id: "first", beat: "film", t: 0, why: "the opening" },
            { id: "half", beat: "film", t: 0.5, why: "the middle" },
          ],
        });
        const chunks = join(root, "home", "chunks.noindex");
        const doer = work({ hyperframes: { scratch: chunks } });
        const render = async (format?: Id) => {
          for (;;) {
            const extra = format ? { format } : {};
            const answer = await doer.render(film, request(film, "styleframes", extra));
            if (answer.status !== "pending") return answer;
          }
        };
        const made = await render();
        assert.equal(made.status, "done", JSON.stringify(made));
        assert.deepEqual(readdirSync(chunks), []);
        const stills = ["first/9x16", "half/9x16", "first/16x9", "half/16x9"].map(
          (still) => `styleframes/${still}.png`,
        );
        assert.deepEqual(
          readManifest(film.dir).map((r) => r.files[0]?.path),
          stills,
        );

        // Nothing the CLI wrote into the project counts as a change: the frames are not made again.
        const frame = join(film.dir, ".fv/frames/film/9x16.noindex/frame_000000.png");
        const rendered = statSync(frame).mtimeMs;
        assert.equal((await render()).status, "done");
        assert.equal(statSync(frame).mtimeMs, rendered);

        writeFileSync(join(film.dir, roots["9x16"]), composition(FORMATS["9x16"], 18));
        assert.match(
          failed(await render("9x16"))[0] ?? "",
          /^moment first in 9x16: .*floor is 24 px/,
        );
        assert.notEqual(statSync(frame).mtimeMs, rendered);
      }),
  );

  test(
    "draws each look of a scene by its own paint, one in a font of its own",
    {
      timeout: 300_000,
      skip: offline,
    },
    (t) =>
      onGpu(t, async () => {
        const film = makeFilm("looks", { graph: stageGraph() });
        const beat = join(film.dir, "beats/b1");
        for (const id of Object.keys(FORMATS) as Id[]) {
          const page = composition(FORMATS[id], 44)
            .replace("<body", '<head><link rel="stylesheet" href="look/look.css"></head><body')
            .replace(" sans-serif", " var(--face, sans-serif)");
          writeFileSync(join(beat, `${id}.html`), page);
        }
        const looks = ["plain", "own-font"];
        for (const look of looks) {
          cpSync(beat, join(film.dir, "looks", look), { recursive: true });
          mkdirSync(join(film.dir, "looks", look, "look"));
          writeFileSync(join(film.dir, "looks", look, "look/look.css"), "");
        }
        const own = join(film.dir, "looks/own-font/look");
        cpSync(FONT, join(own, "face.woff2"));
        writeFileSync(
          join(own, "look.css"),
          '@font-face { font-family: "Own Face"; font-weight: 700; src: url("face.woff2"); }\n' +
            ':root { --face: "Own Face"; }\n',
        );
        const row = { beat: "b1", t: 0.5, why: "the words are up" };
        const moments = looks.map((look) => ({ id: look, look, ...row }));
        json(join(film.dir, "styleframes/plan.json"), { moments });
        const doer = work({ hyperframes: {} });
        const made = await doer.render(film, request(film, "styleframes", { format: "9x16" }));
        // A font that did not load would have been drawn in another, which fails the render.
        assert.equal(made.status, "done", JSON.stringify(made));
        const [plain, faced] = looks.map((look) =>
          readFileSync(join(film.dir, `styleframes/${look}/9x16.png`)),
        );
        assert.notDeepEqual(plain, faced);
      }),
  );

  /**
   * A film whose composition is `index.html`, for which the CLI keeps a history of the project,
   * with `media` beside it, as long as `seconds`.
   */
  async function indexFilm(media?: "voice.wav" | "clip.mp4", seconds = 1) {
    const { film } = windowed("");
    const spec = filmJson("windowed", seconds);
    const { beats: _, ...shared } = spec;
    json(join(film.dir, "film.json"), {
      ...shared,
      formats: { "9x16": spec.formats["9x16"] },
      composition: {
        roots: { "9x16": "index.html" },
        windows: [{ id: "film", from: 0, to: seconds }],
      },
    });
    const timed = `data-start="0" data-duration="${seconds}"`;
    let tag = "";
    if (media === "voice.wav") {
      await ffmpeg(["-f", "lavfi", "-i", `sine=d=${seconds}`, join(film.dir, media)]);
      tag = `<audio id="a" ${timed} data-track-index="1" src="${media}"></audio>`;
    }
    if (media === "clip.mp4") {
      const source = `testsrc=s=128x128:r=30:d=${seconds}`;
      await ffmpeg(["-f", "lavfi", "-i", source, "-pix_fmt", "yuv420p", join(film.dir, media)]);
      tag = `<video id="v" muted playsinline ${timed} data-track-index="0" src="${media}"></video>`;
    }
    writeFileSync(
      join(film.dir, "index.html"),
      composition(FORMATS["9x16"], 44)
        .replace('data-duration="1"', `data-duration="${seconds}"`)
        .replace("</div>\n    </div>", `</div>${tag}\n    </div>`),
    );
    return film;
  }

  /** Renders the film with the real CLI, asked every `maxMs`; returns every answer in order. */
  async function answers(film: Film, maxMs?: number): Promise<RenderResponse[]> {
    const doer = work({ hyperframes: {} });
    const all: RenderResponse[] = [];
    do {
      all.push(await doer.render(film, request(film, "film", maxMs ? { maxMs } : {})));
    } while (all.at(-1)?.status === "pending");
    return all;
  }

  for (const media of ["voice.wav", "clip.mp4"] as const) {
    test(
      `an index.html film with ${media} is done on its first render`,
      {
        timeout: 300_000,
        skip: offline,
      },
      (t) =>
        onGpu(t, async () => {
          const last = (await answers(await indexFilm(media))).at(-1);
          assert.equal(last?.status, "done", JSON.stringify(last));
        }),
    );
  }

  for (const path of [".hyperframes/Requests/a.png", ".HyperFrames/requests/a.png"]) {
    test(
      `a picture at ${path} is drawn again when it changes`,
      {
        timeout: 300_000,
        skip: offline,
      },
      (t) =>
        onGpu(t, async () => {
          const film = await indexFilm();
          const file = join(film.dir, path);
          mkdirSync(dirname(file), { recursive: true });
          const style = "position:absolute;inset:0;width:270px;height:480px";
          writeFileSync(
            join(film.dir, "index.html"),
            composition(FORMATS["9x16"], 44).replace(
              "HELLO THERE</div>",
              `</div><img src="${path}" style="${style}">`,
            ),
          );
          for (const colour of ["red", "blue"]) {
            const source = `color=c=${colour}:s=270x480`;
            await ffmpeg(["-f", "lavfi", "-i", source, "-frames:v", "1", "-y", file]);
            const last = (await answers(film)).at(-1);
            assert.equal(last?.status, "done", JSON.stringify(last));
            const [red = 0, , blue = 0] = await meanColour(
              join(film.dir, ".fv/frames/film/9x16.noindex/frame_000000.png"),
            );
            assert.equal(red > blue ? "red" : "blue", colour);
          }
        }),
    );
  }

  test(
    "an index.html film renders while a HyperFrames history turn is open",
    {
      timeout: 300_000,
      skip: offline,
    },
    (t) =>
      onGpu(t, async () => {
        const film = await indexFilm();
        const begin = ["history", "begin", "--who", "test", "--label", "an edit"];
        await new Promise<void>((resolve, reject) =>
          execFile(
            "bunx",
            [`hyperframes@${DEFAULT_HYPERFRAMES_VERSION}`, ...begin],
            { cwd: film.dir, env: { ...process.env, HYPERFRAMES_NO_TELEMETRY: "1" } },
            (error) => (error ? reject(error) : resolve()),
          ),
        );
        assert.ok(existsSync(join(film.dir, ".hyperframes/history-turn.json")), "no turn is open");
        const last = (await answers(film)).at(-1);
        assert.equal(last?.status, "done", JSON.stringify(last));
      }),
  );

  test(
    "a longer index.html film polled while it renders keeps one job",
    {
      timeout: 300_000,
      skip: offline,
    },
    (t) =>
      onGpu(t, async () => {
        const all = await answers(await indexFilm("voice.wav", 10), 500);
        const last = all.at(-1);
        assert.equal(last?.status, "done", JSON.stringify(last));
        const jobs = all.flatMap((a) => (a.status === "pending" ? [a.job] : []));
        assert.ok(jobs.length > 1, "polled while it rendered");
        assert.deepEqual([...new Set(jobs)], [journal.jobs("windowed")[0]?.id]);
        assert.equal(journal.jobs("windowed").length, 1);
      }),
  );
});

describe("a link that arrives after a render was asked for", () => {
  const tree = (dir: string) => readdirSync(dir, { recursive: true, encoding: "utf8" }).sort();

  /** A folder outside the film holding frames and leftovers of the owner's, named as b1's are. */
  function theirs(): string {
    const dir = join(root, "outside", "frames/b1/9x16.noindex");
    mkdirSync(join(dir, ".chunk-0"), { recursive: true });
    for (const file of ["frame_000000.png", "frame_000777.png", ".chunk-0/keep.txt"]) {
      writeFileSync(join(dir, file), "owner's own");
    }
    return join(root, "outside");
  }

  /** Starts `first`, held in the renderer, and `second`, which waits its turn behind it. */
  async function queued() {
    const first = makeFilm("first", { at: "beat" });
    const film = makeFilm("second", { at: "beat" });
    const doer = work();
    writeFileSync(join(root, "hold"), "");
    const ask = (of: Film) => request(of, "b1", { format: "9x16" });
    await doer.render(first, { ...ask(first), maxMs: 1 });
    await doer.render(film, { ...ask(film), maxMs: 1 });
    // The first renderer at work, and the second render's frame folder claimed behind it.
    const claimed = join(film.dir, ".fv/frames/b1/9x16.noindex/.render.json");
    while (renders().length === 0 || !existsSync(claimed)) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const answer = () => {
      rmSync(join(root, "hold"), { force: true });
      return doer.render(film, ask(film));
    };
    return { film, answer };
  }

  test("a queued render touches nothing outside when .fv becomes a link", async () => {
    const { film, answer } = await queued();
    const away = theirs();
    const before = tree(away);
    rmSync(join(film.dir, ".fv"), { recursive: true });
    symlinkSync(away, join(film.dir, ".fv"));
    const [miss] = failed(await answer());
    assert.match(miss ?? "", /\.fv is a link; .*: remove the link/);
    assert.deepEqual(tree(away), before);
    const frame = join(away, "frames/b1/9x16.noindex/frame_000000.png");
    assert.equal(readFileSync(frame, "utf8"), "owner's own");
    assert.equal(renders().length, 1, "the queued renderer was never started");
  });

  test("a queued renderer is not started in a beat's folder that now leads outside", async () => {
    const { film, answer } = await queued();
    const away = join(root, "outside");
    renameSync(join(film.dir, "beats/b1"), away);
    symlinkSync(away, join(film.dir, "beats/b1"));
    const before = tree(away);
    rmSync(join(root, "hold"));
    // The film does not read while the beat leads outside: wait for the job, then put it back.
    const running = () =>
      journal.jobs(film.slug).some((j) => j.status === "queued" || j.status === "running");
    await until(() => !running());
    assert.deepEqual(tree(away), before);
    assert.equal(renders().length, 1);
    rmSync(join(film.dir, "beats/b1"));
    renameSync(away, join(film.dir, "beats/b1"));
    assert.match(failed(await answer())[0] ?? "", /beats\/b1 is a link that leads outside/);
  });

  test("a cache moved out and linked during a chunk takes no frame and loses none", async () => {
    // Two chunks of one job.
    const film = makeFilm("long", { seconds: 130 / 30, at: "beat" });
    const doer = work();
    writeFileSync(join(root, "hold"), "");
    await doer.render(film, request(film, "b1", { format: "9x16", maxMs: 1 }));
    await until(() => renders().length === 1);
    const away = join(root, "outside");
    renameSync(join(film.dir, ".fv"), away);
    symlinkSync(away, join(film.dir, ".fv"));
    const before = tree(away);
    rmSync(join(root, "hold"));
    const [miss] = failed(await doer.render(film, request(film, "b1", { format: "9x16" })));
    assert.match(miss ?? "", /\.fv is a link/);
    assert.deepEqual(tree(away), before);
  });
});

describe("a render in a film with links", () => {
  /** A folder outside the film holding the owner's own files, named as a render would name its. */
  function outside(): string {
    const dir = join(root, "outside");
    mkdirSync(join(dir, "frames", "b1", "9x16.noindex"), { recursive: true });
    writeFileSync(join(dir, "frames", "b1", "9x16.noindex", "mine.txt"), "mine");
    return dir;
  }
  const mine = () => readdirSync(join(root, "outside"), { recursive: true }).sort();

  test("refuses .fv linked to a folder outside, writing and deleting nothing there", async () => {
    const { film } = windowed("");
    symlinkSync(outside(), join(film.dir, ".fv"));
    const before = mine();
    const doer = work();
    const [miss] = failed(await doer.render(film, request(film, "film")));
    assert.match(miss ?? "", /\.fv is a link; .*: remove the link/);
    // Stills are marked before any job, so asking for them is refused outright.
    await assert.rejects(
      doer.render(film, request(film, "styleframes")),
      refused("validation", /\.fv is a link/),
    );
    assert.deepEqual(mine(), before);
    assert.deepEqual(renders(), []);
  });

  for (const link of [".fv", ".fv/frames/film/9x16.noindex"]) {
    test(`deletes nothing through ${link} linked to a folder of the film`, async () => {
      const { film } = windowed("");
      mkdirSync(join(film.dir, "kept/frames/film/9x16.noindex"), { recursive: true });
      writeFileSync(join(film.dir, "kept/frames/film/9x16.noindex/mine.txt"), "mine");
      mkdirSync(dirname(join(film.dir, link)), { recursive: true });
      const to = link === ".fv" ? "kept" : "kept/frames/film/9x16.noindex";
      symlinkSync(join(film.dir, to), join(film.dir, link));
      const doer = work();
      const asked = doer.render(film, request(film, "film"));
      const response = await asked.catch((e: unknown) => e);
      assert.match(JSON.stringify(response) + String(response), /is a link/);
      assert.ok(existsSync(join(film.dir, "kept/frames/film/9x16.noindex/mine.txt")));
      assert.deepEqual(renders(), []);
    });
  }

  test("renders a beat whose folder is a link to another folder of the film", async () => {
    const film = makeFilm("demo", { at: "beat" });
    renameSync(join(film.dir, "beats/b1"), join(film.dir, "takes"));
    symlinkSync("../takes", join(film.dir, "beats/b1"));
    const response = await work().render(film, request(film, "b1", { format: "9x16" }));
    assert.equal(response.status, "done", JSON.stringify(response));
  });

  test("renders nothing from a beat's folder linked outside the film", async () => {
    const film = makeFilm("demo", { at: "beat" });
    const away = join(root, "outside");
    renameSync(join(film.dir, "beats/b1"), away);
    // The compositions are links back into the film, so only the folder leads out.
    for (const file of ["9x16.html", "16x9.html"]) {
      writeFileSync(join(film.dir, file), "<html></html>");
      rmSync(join(away, file));
      symlinkSync(join(film.dir, file), join(away, file));
    }
    writeFileSync(join(film.dir, "beat.json"), readFileSync(join(away, "beat.json")));
    rmSync(join(away, "beat.json"));
    symlinkSync(join(film.dir, "beat.json"), join(away, "beat.json"));
    symlinkSync(away, join(film.dir, "beats/b1"));
    const before = mine();
    await assert.rejects(
      work().render(film, request(film, "b1", { format: "9x16" })),
      refused("validation", /beats\/b1 is a link that leads outside the film/),
    );
    assert.deepEqual(mine(), before);
    assert.deepEqual(renders(), []);
  });
});

describe("frames are kept until something in the composition's own folder changes", () => {
  const put = (dir: string, path: string, text = "1") => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };

  /** Renders the target again and returns how often the CLI has run so far. */
  function runs(film: Film, target: string, extra: { format?: Id } = {}) {
    const doer = work();
    return async () => {
      const response = await doer.render(film, request(film, target, extra));
      assert.equal(response.status, "done", JSON.stringify(response));
      return renders().length;
    };
  }

  test("a changed sound, note, decision, plan or .DS_Store redraws nothing", async () => {
    const { film } = windowed("");
    const files = [
      "sound/mix.wav",
      "sound/music/track.wav",
      "notes/mine.md",
      "decisions/mine.json",
      ".DS_Store",
      "assets/.DS_Store",
    ];
    for (const file of files) put(film.dir, file);
    const again = runs(film, "film");
    assert.equal(await again(), 1);
    for (const file of files) put(film.dir, file, "2");
    json(join(film.dir, "styleframes/plan.json"), {
      moments: [{ id: "hook", beat: "film", t: 0.5, why: "moved" }],
    });
    assert.equal(await again(), 1);
    for (const file of files) rmSync(join(film.dir, file));
    assert.equal(await again(), 1);
    put(film.dir, "assets/sound/a.png");
    assert.equal(await again(), 2, "only the film's own sound folder is left out");
  });

  test("a left-out file or folder that a link draws from redraws", async () => {
    const { film } = windowed("");
    put(film.dir, "notes/a.json");
    put(film.dir, "sound/art/b.wav");
    mkdirSync(join(film.dir, "assets"));
    symlinkSync("../notes/a.json", join(film.dir, "assets/a.json"));
    symlinkSync("../sound/art", join(film.dir, "assets/art"));
    const again = runs(film, "film");
    assert.equal(await again(), 1);
    put(film.dir, "notes/a.json", "2");
    assert.equal(await again(), 2);
    put(film.dir, "sound/art/b.wav", "2");
    assert.equal(await again(), 3);
  });

  test("a sound changed while the film renders does not fail it", async () => {
    const { film } = windowed("");
    put(film.dir, "sound/mix.wav");
    writeFileSync(join(root, "hold"), "");
    const answer = work().render(film, request(film, "film"));
    await until(() => renders().length === 1);
    put(film.dir, "sound/mix.wav", "2");
    rmSync(join(root, "hold"));
    assert.equal((await answer).status, "done");
  });

  test("a beat redraws for its own folder and settings, and for nothing outside it", async () => {
    const film = makeFilm("demo", { at: "beat" });
    const again = runs(film, "b1", { format: "9x16" });
    assert.equal(await again(), 1);
    for (const path of ["shared.css", "beats/b2/logo.svg", "sound/mix.wav", "beats/b1/.DS_Store"]) {
      put(film.dir, path);
    }
    assert.equal(await again(), 1);
    // In a beat's folder a name is only a name.
    put(film.dir, "beats/b1/sound/hit.wav");
    assert.equal(await again(), 2);
    put(film.dir, "beats/b1/notes/data.json");
    assert.equal(await again(), 3);
    const spec = filmJson("demo", 1) as ReturnType<typeof filmJson> & { intendedBlack?: object[] };
    const edit = (change: () => void) => {
      change();
      json(join(film.dir, "film.json"), spec);
    };
    edit(() => (spec.title = "another title"));
    assert.equal(await again(), 3);
    edit(() => (spec.formats["9x16"].w = 271));
    assert.equal(await again(), 4);
    edit(() => (spec.fps = 25));
    assert.equal(await again(), 5);
    edit(() => (spec.intendedBlack = [{ from: 0, to: 0.5 }]));
    assert.equal(await again(), 6);
  });

  test("a composition folder's link pointed at a folder like it redraws", async () => {
    const { film, draw } = windowed("comp");
    draw("<html>1</html>", art.text);
    renameSync(join(film.dir, "comp"), join(film.dir, "a"));
    mkdirSync(join(film.dir, "b"));
    for (const file of ["vertical.html", "vertical.html.png"]) {
      writeFileSync(join(film.dir, "b", file), readFileSync(join(film.dir, "a", file)));
    }
    symlinkSync("a", join(film.dir, "comp"));
    const again = runs(film, "film");
    assert.equal(await again(), 1);
    unlinkSync(join(film.dir, "comp"));
    symlinkSync("b", join(film.dir, "comp"));
    assert.equal(await again(), 2);
  });

  /** Each names a picture or video in a folder that leaves other types out. */
  const drawn: Record<string, [string, Record<string, string>]> = {
    "a picture named through another folder": [
      "notes/a.png",
      { "vertical.html": '<img src="img/../notes/a.png">' },
    ],
    "a picture a fetched data file names": [
      "notes/a.png",
      { "vertical.html": '<script>fetch("d.json")</script>', "d.json": '{"img":"notes/a.png"}' },
    ],
    "a video a playlist names": [
      "sound/a.mp4",
      {
        "vertical.html": '<video src="p.ffconcat">',
        "p.ffconcat": "ffconcat version 1.0\nfile sound/a.mp4\n",
      },
    ],
    "a picture in decisions/": [
      "decisions/x.png",
      { "vertical.html": '<img src="decisions/x.png">' },
    ],
    "a script's text in notes/": ["notes/a.js", { "vertical.html": "<p>x</p>" }],
  };
  for (const [what, [file, files]] of Object.entries(drawn)) {
    test(`${what} redraws when it changes`, async () => {
      const { film } = windowed("");
      for (const [path, text] of Object.entries({ [file]: "1", ...files })) {
        put(film.dir, path, text);
      }
      const again = runs(film, "film");
      assert.equal(await again(), 1);
      put(film.dir, file, "2");
      assert.equal(await again(), 2);
    });
  }

  const naming: Record<string, [string, Record<string, string>]> = {
    "a sound in the page": ["sound/mix.wav", { "vertical.html": '<audio src="sound/mix.wav">' }],
    "a sound with a space in its name": [
      "sound/my take.wav",
      { "vertical.html": '<audio src="sound/my take.wav">' },
    ],
    "a sound a playlist names": [
      "sound/a.wav",
      {
        "vertical.html": '<video src="p.ffconcat">',
        "p.ffconcat": "ffconcat version 1.0\nfile sound/a.wav\n",
      },
    ],
    "a note its script fetches": [
      "notes/n1.json",
      { "vertical.html": '<script src="js/a.js"></script>', "js/a.js": 'fetch("notes/n1.json")' },
    ],
    "a note a fetched data file names": [
      "notes/facts.md",
      { "vertical.html": '<script>fetch("d.json")</script>', "d.json": '["notes\\/facts.md"]' },
    ],
    "a decision its stylesheet's stylesheet draws": [
      "decisions/x.json",
      {
        "vertical.html": '<link rel=stylesheet href="css/a.css">',
        "css/a.css": '@import "b.css";',
        "css/b.css": "a { background: url(../decisions/x.json) }",
      },
    ],
    "the plan": [
      "styleframes/plan.json",
      { "vertical.html": "<script>fetch('./styleframes/plan.json')</script>" },
    ],
    "the manifest": ["manifest.jsonl", { "vertical.html": '<a href="/manifest.jsonl">' }],
  };
  for (const [what, [file, files]] of Object.entries(naming)) {
    test(`a composition that names ${what} is refused by name`, async () => {
      const { film } = windowed("");
      if (file !== "styleframes/plan.json") put(film.dir, file);
      for (const [path, text] of Object.entries(files)) put(film.dir, path, text);
      await assert.rejects(
        work().render(film, request(film, "film")),
        refused(
          "validation",
          /names .*(sound|notes|decisions|styleframes|manifest).*never drawn; .*or remove the mention/,
        ),
      );
      assert.deepEqual(renders(), []);
    });
  }

  const stillNamed: Record<string, Record<string, string>> = {
    "its page": { "vertical.html": '<img src="styleframes/hook/9x16.png">' },
    "a stylesheet of it": {
      "vertical.html": '<link rel=stylesheet href="css/a.css">',
      "css/a.css": "a { background: url(../styleframes/hook/9x16.png) }",
    },
    "a script of it": {
      "vertical.html": '<script src="js/a.js"></script>',
      "js/a.js": 'img.src = "./styleframes/hook/9x16.png"',
    },
  };
  for (const [what, files] of Object.entries(stillNamed)) {
    test(`a still that ${what} names is refused, made yet or not`, async () => {
      const { film } = windowed("");
      for (const [path, text] of Object.entries(files)) put(film.dir, path, text);
      const asked = async () => {
        for (const target of ["film", "styleframes"]) {
          await assert.rejects(
            work().render(film, request(film, target)),
            refused(
              "validation",
              /names .*styleframes\/hook\/9x16\.png.*copy the file.*does not follow later changes/,
            ),
          );
        }
      };
      await asked();
      put(film.dir, "styleframes/hook/9x16.png");
      await asked();
      assert.deepEqual(renders(), []);
    });
  }

  const links: [string, string, string, string][] = [
    ["a linked folder", "assets/s", "../styleframes", "assets/s/hook/9x16.png"],
    ["a linked file", "assets/a.png", "../styleframes/hook/9x16.png", "assets/a.png"],
  ];
  for (const [what, link, to, name] of links) {
    test(`a still named through ${what} is refused, made yet or not`, async () => {
      const { film } = windowed("");
      mkdirSync(join(film.dir, "assets"));
      symlinkSync(to, join(film.dir, link));
      put(film.dir, "vertical.html", `<img src="${name}">`);
      const asked = () =>
        assert.rejects(
          work().render(film, request(film, "film")),
          refused("validation", /names .*copy the file/),
        );
      await asked();
      put(film.dir, "styleframes/hook/9x16.png");
      await asked();
      assert.deepEqual(renders(), []);
    });
  }

  test("words about stills, and a folder of that name elsewhere, are not refused", async () => {
    const { film } = windowed("");
    put(film.dir, "css/styleframes/a.png");
    put(film.dir, "css/a.css", "a { background: url(styleframes/a.png) }");
    put(
      film.dir,
      "vertical.html",
      '<link rel=stylesheet href="css/a.css"><img src="assets/styleframes/b.png">' +
        "<p>Our styleframes. See styleframes/hook, or styleframes/.</p>",
    );
    assert.equal(await runs(film, "film")(), 1);
  });

  test("names that lead to no never-drawn file are drawn", async () => {
    const { film } = windowed("");
    // Each of these files is one, and none is what the text beside it leads to.
    for (const path of ["notes/a.json", "sound/mix.wav", "css/notes/a.png", "assets/sound/a.png"]) {
      put(film.dir, path);
    }
    put(film.dir, "css/a.css", "a { background: url(notes/a.png) }");
    put(
      film.dir,
      "vertical.html",
      '<link rel=stylesheet href="css/a.css"><img src="assets/sound/a.png">' +
        '<img src="my-notes/a.json"><a href="/notes/2026">x</a>' +
        '<script>show("notes/second"); fetch("film.json"); fetch("notes/gone.json")</script>',
    );
    assert.equal(await runs(film, "film")(), 1);
  });

  for (const name of ["styleframes/ref.svg", "styleframes/ref.JPG", "styleframes/ref/take.mp4"]) {
    test(`a picture or video of the owner's own, ${name}, is refused`, async () => {
      const { film } = windowed("");
      put(film.dir, name);
      put(film.dir, "vertical.html", `<img src="${name}">`);
      await assert.rejects(
        work().render(film, request(film, "film")),
        refused(
          "validation",
          /names styleframes\/ref.*copy the file to another folder.*remove the mention$/,
        ),
      );
    });
  }

  for (const [what, file, page] of [
    [
      "a font",
      "styleframes/type.woff2",
      "<style>@font-face{src:url(styleframes/type.woff2)}</style>",
    ],
    ["a script", "styleframes/kit.js", '<script src="styleframes/kit.js"></script>'],
    ["a stylesheet", "styleframes/kit.css", '<link rel=stylesheet href="styleframes/kit.css">'],
  ] as const) {
    test(`${what} kept in styleframes/ is drawn, and redraws when it changes`, async () => {
      const { film } = windowed("");
      put(film.dir, file);
      put(film.dir, "vertical.html", page);
      const again = runs(film, "film");
      assert.equal(await again(), 1);
      put(film.dir, file, "2");
      assert.equal(await again(), 2);
    });
  }

  test("a script kept in styleframes/ that names a still is refused", async () => {
    const { film } = windowed("");
    put(film.dir, "styleframes/kit.js", 'img.src = "styleframes/hook/9x16.png"');
    put(film.dir, "vertical.html", '<script src="styleframes/kit.js"></script>');
    await assert.rejects(
      work().render(film, request(film, "film")),
      refused("validation", /kit\.js names styleframes\/hook\/9x16\.png.*copy the file/),
    );
  });

  test("a named file with another hard link is refused, as the engine reads none", async () => {
    const { film } = windowed("");
    put(film.dir, "a.js");
    linkSync(join(film.dir, "a.js"), join(root, "elsewhere.js"));
    put(film.dir, "vertical.html", '<script src="a.js"></script>');
    await assert.rejects(
      work().render(film, request(film, "film")),
      refused("validation", /a\.js has other hard links; copy it into the film's assets\/ folder/),
    );
  });

  test("a named pipe where the frames' stamp goes is refused, and nothing waits on it", async () => {
    const { film } = windowed("");
    const stamp = join(film.dir, ".fv/frames/film/9x16.inputs");
    mkdirSync(dirname(stamp), { recursive: true });
    makePipe(stamp);
    const misses = await neverWaits(stamp, async () =>
      failed(await work().render(film, request(film, "film"))),
    );
    assert.match(misses.join(), /9x16\.inputs is not a file but a named pipe/);
  });

  test("a name split where a long file is read in chunks is still refused", async () => {
    const { film } = windowed("");
    put(film.dir, "sound/mix.wav");
    // The name straddles the first 128 KiB.
    put(film.dir, "a.js", `${"x;\n".repeat(43_688)}f("sound/mix.wav");`);
    put(film.dir, "vertical.html", '<script src="a.js"></script>');
    await assert.rejects(
      work().render(film, request(film, "film")),
      refused("validation", /a\.js names sound\/mix\.wav/),
    );
  });

  test("a file of very many names does not hold up the engine", async () => {
    const { film } = windowed("");
    const names = Array.from({ length: 100_000 }, (_, i) => `n${i}.png`);
    put(film.dir, "a.js", names.join(" "));
    put(film.dir, "vertical.html", '<script src="a.js"></script>');
    const loop = watchLoop();
    try {
      // Refused for disk, after the names are looked up and the film is hashed.
      await assert.rejects(
        work({ freeDiskGb: () => 9 }).render(film, request(film, "film")),
        refused("budget", /free disk/),
      );
      const held = loop.longest();
      assert.ok(held < 1000, `the engine was held for ${Math.round(held)} ms`);
    } finally {
      loop.stop();
    }
  });

  for (const late of ["notes/n.json", "sound/mix.wav", "assets/.DS_Store"]) {
    test(`a submit is refused when ${late}, which the page names, appears while it reads`, async () => {
      const { film } = windowed("");
      put(film.dir, "vertical.html", `<img src="${late}">`);
      const done = await work().render(film, request(film, "styleframes"));
      assert.equal(done.status, "done", JSON.stringify(done));
      let reads = 0;
      const loaded = openFilms({
        journal,
        registry: join(root, "home-windowed", "films.json"),
        onProjectionError: () => {},
        log: () => {},
        onStillRead: () => {
          if (++reads === 2) put(film.dir, late);
        },
      }).byDir(film.dir);
      const answer = await loaded.process.submit("styleframes");
      assert.ok(reads >= 2, `the submit read ${reads} times`);
      assert.equal(answer.ok, false, JSON.stringify(answer));
      assert.match(JSON.stringify(answer), /vertical\.html names .*, which is never drawn/);
    });
  }

  test("a page with a 2 MB inline picture is read in under 5 seconds", async () => {
    const { film } = windowed("");
    const picture = "iVBORw0KGgoAAA+/".repeat(2 ** 17);
    put(film.dir, "vertical.html", `<img src="data:image/png;base64,${picture}">`);
    put(film.dir, "a.js", `const raw = "${picture.replaceAll("/", ".")}";`);
    put(film.dir, "b.html", '<script src="a.js"></script>');
    put(film.dir, "c.html", `<img src="data:image/png;base64,${picture}"><a href="b.html">b</a>`);
    put(film.dir, "vertical.html", `<img src="data:,${picture}"><a href="c.html">c</a>`);
    const again = runs(film, "film");
    const used = cpuTimer();
    assert.equal(await again(), 1);
    assert.equal(await again(), 1);
    const took = used();
    assert.ok(took < 5000, `two requests took ${Math.round(took)} ms`);
  });

  test("the critic's checks.json, written during and after a render, redraws nothing", async () => {
    const { film } = windowed("");
    put(film.dir, "critique/frame.png");
    writeFileSync(join(root, "hold"), "");
    const answer = work().render(film, request(film, "film"));
    await until(() => renders().length === 1);
    put(film.dir, "critique/checks.json", "{}");
    rmSync(join(root, "hold"));
    assert.equal((await answer).status, "done");
    const again = runs(film, "film");
    assert.equal(await again(), 1);
    put(film.dir, "critique/checks.json", '{"ran":true}');
    assert.equal(await again(), 1);
    // The rest of the folder is the critic's own, and may be drawn.
    put(film.dir, "critique/frame.png", "2");
    assert.equal(await again(), 2);
  });

  test("hashing a large film does not hold up the engine", async () => {
    const { film } = windowed("");
    writeFileSync(join(film.dir, "capture.mov"), "");
    truncateSync(join(film.dir, "capture.mov"), 500_000_000);
    let ticks = 0;
    const timer = setInterval(() => ticks++, 5);
    try {
      // Refused for disk, after the film is hashed: nothing but the hashing runs meanwhile.
      await assert.rejects(
        work({ freeDiskGb: () => 9 }).render(film, request(film, "film")),
        refused("budget", /free disk/),
      );
    } finally {
      clearInterval(timer);
    }
    assert.ok(ticks > 5, `the timer ran ${ticks} times`);
  });

  test("an engine killed halfway keeps no frame of what was edited since", async () => {
    // 130 frames: two chunks. The stand-in holds the second one.
    const film = makeFilm("long", { seconds: 130 / 30, at: "beat" });
    const release = await killedEngine(film, "b1", "4", 2);
    const frames = join(film.dir, ".fv/frames/b1/9x16.noindex");
    try {
      paint(film.dir, "b1", art.small, "9x16");
      const done = await work().render(film, request(film, "b1", { format: "9x16" }));
      assert.equal(done.status, "done", JSON.stringify(done));
      for (const frame of ["frame_000000.png", "frame_000129.png"]) {
        assert.deepEqual(readFileSync(join(frames, frame)), readFileSync(art.small), frame);
      }
    } finally {
      release();
    }
  });

  /** A one-composition film at the pinned version, `body` in its picture, in `folder`. */
  function realFilm(id: string, root9x16: string, body: string) {
    const film = makeFilm(id);
    const { beats: _, ...shared } = filmJson(id, 1);
    json(join(film.dir, "film.json"), {
      ...shared,
      formats: { "9x16": shared.formats["9x16"] },
      composition: { roots: { "9x16": root9x16 }, windows: [{ id: "film", from: 0, to: 0.1 }] },
    });
    put(
      film.dir,
      root9x16,
      composition(FORMATS["9x16"], 44)
        .replace('data-duration="1"', 'data-duration="1" data-no-timeline')
        .replace("HELLO THERE</div>", `</div>${body}`),
    );
    return film;
  }

  const at = (x: number, y: number) =>
    `style="position:absolute;left:${x}px;top:${y}px;width:90px;height:120px"`;

  /** Renders the film with the real CLI; returns the colour at each point of its first frame. */
  async function drawnColours(film: Film, points: [number, number][]) {
    const doer = work({ hyperframes: {} });
    for (;;) {
      const answer = await doer.render(film, request(film, "film"));
      if (answer.status === "pending") continue;
      assert.equal(answer.status, "done", JSON.stringify(answer));
      break;
    }
    const frame = join(film.dir, ".fv/frames/film/9x16.noindex/frame_000000.png");
    return Promise.all(points.map(([x, y]) => colourAt(frame, x, y)));
  }

  async function colourAt(frame: string, x: number, y: number): Promise<string> {
    const raw = `${frame}.${x}-${y}.rgb`;
    const crop = `crop=8:8:${x + 40}:${y + 50},scale=1:1`;
    await ffmpeg(["-i", frame, "-vf", crop, "-f", "rawvideo", "-pix_fmt", "rgb24", "-y", raw]);
    const [r = 0, g = 0, b = 0] = readFileSync(raw);
    if (r > 180 && g > 180 && b > 180) return "background";
    return r > b ? "red" : "blue";
  }

  /** A second of one colour at `path`, encoded by `codec`. */
  async function video(path: string, colour: string, codec: string[]) {
    mkdirSync(dirname(path), { recursive: true });
    const source = `color=c=${colour}:s=128x128:r=30:d=1`;
    await ffmpeg(["-f", "lavfi", "-i", source, "-pix_fmt", "yuv420p", ...codec, "-y", path]);
  }

  test(
    "the real CLI redraws a video changed where its cache would not see it",
    { timeout: 600_000, skip: offline },
    (t) =>
      onGpu(t, async () => {
        const clip = (src: string, x: number, track: number) =>
          `<video muted playsinline data-start="0" data-duration="1" data-track-index="${track}"
            src="${src}" ${at(x, 0)}></video>`;
        const film = realFilm(
          "cached",
          "vertical.html",
          clip("v/list.m3u8", 0, 0) + clip("v/same.avi", 180, 1),
        );
        const segment = join(film.dir, "v/s0.ts");
        const same = join(film.dir, "v/same.avi");
        const draw = async (colour: string) => {
          await video(segment, colour, ["-c:v", "libx264", "-f", "mpegts"]);
          await video(same, colour, ["-c:v", "rawvideo"]);
          // The same size and time as before: only the bytes differ.
          utimesSync(same, 1_000_000_000, 1_000_000_000);
        };
        put(
          film.dir,
          "v/list.m3u8",
          "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:1\n#EXTINF:1.0,\ns0.ts\n#EXT-X-ENDLIST\n",
        );
        const points: [number, number][] = [
          [0, 0],
          [180, 0],
        ];
        await draw("red");
        assert.deepEqual(await drawnColours(film, points), ["red", "red"]);
        const size = statSync(same).size;
        await draw("blue");
        assert.equal(statSync(same).size, size);
        assert.deepEqual(await drawnColours(film, points), ["blue", "blue"]);
      }),
  );

  // Run this at each HyperFrames upgrade: frames are kept for the composition's folder alone.
  test(
    "the real CLI draws nothing from outside the project folder, whatever the user's settings",
    { timeout: 600_000, skip: offline },
    (t) =>
      onGpu(t, async () => {
        const body =
          `<link rel=stylesheet href="../other/s.css"><img src="../other/i.png" ${at(0, 0)}>` +
          `<div class=b ${at(180, 0)}></div>`;
        const film = realFilm("outside", "comp/vertical.html", body);
        // A film that is one composition, with a folder link that leaves it.
        const linking = realFilm("linking", "vertical.html", `<img src="out/i.png" ${at(90, 0)}>`);
        const linked = join(root, "linked");
        mkdirSync(linked);
        mkdirSync(join(film.dir, "other"));
        const paint = (path: string, colour: string) => {
          const source = `color=c=${colour}:s=90x120`;
          return ffmpeg(["-f", "lavfi", "-i", source, "-frames:v", "1", "-y", path]);
        };
        await paint(join(film.dir, "other/i.png"), "red");
        await paint(join(linked, "i.png"), "red");
        put(film.dir, "other/s.css", ".b{background:red}");
        symlinkSync(linked, join(linking.dir, "out"));

        const settings = process.env.HYPERFRAMES_CONFIG_DIR;
        process.env.HYPERFRAMES_CONFIG_DIR = join(root, "settings");
        try {
          // The user once let these projects draw outside files; HyperFrames remembers that.
          const direct = (project: string, out: string, flags: string[]) =>
            new Promise<void>((resolve, reject) =>
              execFile(
                "bunx",
                [
                  ...[`hyperframes@${DEFAULT_HYPERFRAMES_VERSION}`, "render"],
                  ...[project, "--composition", "vertical.html", ...flags],
                  ...["--format", "png-sequence", "--fps", "30", "--start", "0", "--end", "0.1"],
                  ...["--workers", "1", "--no-browser-gpu", "--output", join(root, out)],
                ],
                { env: { ...process.env, HYPERFRAMES_NO_TELEMETRY: "1" } },
                (error) => (error ? reject(error) : resolve()),
              ),
            );
          for (const [name, project, x] of [
            ["borrow", join(film.dir, "comp"), 0],
            ["link", linking.dir, 90],
          ] as const) {
            await direct(project, `${name}-first`, ["--include-outside-files"]);
            await direct(project, `${name}-remembered`, []);
            const control = join(root, `${name}-remembered/frame_000001.png`);
            assert.equal(await colourAt(control, x, 0), "red", "the settings no longer allow it");
          }
          const borrowed: [number, number][] = [
            [0, 0],
            [180, 0],
          ];
          assert.deepEqual(await drawnColours(film, borrowed), ["background", "background"]);
          assert.deepEqual(await drawnColours(linking, [[90, 0]]), ["background"]);
          await paint(join(linked, "i.png"), "blue");
          assert.deepEqual(await drawnColours(linking, [[90, 0]]), ["background"]);
        } finally {
          if (settings === undefined) delete process.env.HYPERFRAMES_CONFIG_DIR;
          else process.env.HYPERFRAMES_CONFIG_DIR = settings;
        }
      }),
  );
});

describe("render with a web font", () => {
  const woff2 = () => {
    const bytes = Buffer.alloc(48);
    bytes.writeUInt32BE(0x774f4632, 0);
    bytes.writeUInt32BE(48, 8);
    return bytes;
  };
  const css = (file: string) =>
    "@font-face { font-style: normal; font-weight: 400; " +
    `src: url(https://fonts.gstatic.com/s/zz/${file}.woff2) format('woff2'); }`;
  const asked: string[] = [];
  let offline = false;
  /** The source: a whole family, or one for the letters asked. */
  const fontFetch = async (url: string) => {
    if (offline) throw new TypeError("fetch failed");
    asked.push(url);
    const { hostname, searchParams } = new URL(url);
    if (hostname === "fonts.gstatic.com") return new Response(woff2());
    return new Response(css(searchParams.get("text") ?? "whole"));
  };
  const before = process.env.HYPERFRAMES_FONT_CACHE_DIR;
  let films = 0;
  const made = (text: Record<string, string>) => {
    const film = makeFilm(`fonts${++films}`, { at: "beat" });
    json(join(root, "text.json"), text);
    process.env.HYPERFRAMES_FONT_CACHE_DIR = join(film.dir, "..", `cache${films}`);
    asked.length = 0;
    offline = false;
    return film;
  };
  afterEach(() => {
    rmSync(join(root, "text.json"), { force: true });
    if (before === undefined) delete process.env.HYPERFRAMES_FONT_CACHE_DIR;
    else process.env.HYPERFRAMES_FONT_CACHE_DIR = before;
  });
  const fonts = () =>
    work({ hyperframes: { cli: () => [process.execPath, join(root, "fake.mjs")], fontFetch } });

  // The renderer's cache, as a film drawn before left it: one family for the letter A.
  const seed = () => {
    const cache = process.env.HYPERFRAMES_FONT_CACHE_DIR as string;
    const url = "https://fonts.googleapis.com/css2?family=Zz+Test&text=A";
    const sha = (kind: string, text: string) => createHash(kind).update(text).digest("hex");
    json(join(cache, "_css", `${sha("sha256", url)}.json`), { status: 200, body: css("A") });
    mkdirSync(join(cache, "zz-test"), { recursive: true });
    const file = "https://fonts.gstatic.com/s/zz/A.woff2";
    writeFileSync(join(cache, "zz-test", `${sha("sha1", file).slice(0, 12)}.woff2`), woff2());
  };

  test("names a font not fetched, takes no such frames, and draws again", async () => {
    const film = made({ b1: "A" });
    const engine = fonts();
    offline = true;
    const one = request(film, "b1", { format: "9x16" });
    const [miss, ...more] = failed(await engine.render(film, one));
    assert.deepEqual(more, []);
    assert.match(miss ?? "", /^beat b1 in 9x16: drawn with a stand-in because Zz Test 400/);
    await assert.rejects(
      engine.assemble(film, { film: film.dir, beat: "b1", format: "9x16" }),
      (e: RefusalError) =>
        /beat b1 in 9x16 has a stand-in font, so render it again first: .*Zz Test 400/.test(
          e.body.misses?.[0]?.message ?? "",
        ),
    );
    offline = false;
    const again = await engine.render(film, one);
    assert.equal(again.status, "done", JSON.stringify(again));
    assert.equal(renders().length, 2);
  });

  test("says a render's font notes again where its frames are kept", async () => {
    const film = made({ b1: "Ax" });
    const engine = fonts();
    const one = request(film, "b1", { format: "9x16" });
    const note = /Zz Test 400 has no face of its own/;
    for (const time of ["first", "second"]) {
      const response = await engine.render(film, one);
      assert.equal(response.status, "done", JSON.stringify(response));
      assert.match((response.status === "done" && response.note) || "", note, time);
    }
    const whole = await engine.assemble(film, { film: film.dir, beat: "b1", format: "9x16" });
    assert.match(JSON.stringify(whole), note, "assemble");
  });

  test("draws a film again when a new letter gets its family whole", async () => {
    const film = made({ b1: "A", b2: "A" });
    seed();
    const engine = fonts();
    for (const beat of ["b1", "b2"]) {
      const first = await engine.render(film, request(film, beat, { format: "9x16" }));
      assert.equal(first.status, "done", JSON.stringify(first));
    }
    assert.deepEqual(asked, [], "a film drawn before asks the web for nothing");
    // b2 gains a letter: the family comes whole, and b1 is no longer of today's picture.
    json(join(root, "text.json"), { b1: "A", b2: "AB" });
    writeFileSync(join(film.dir, "beats/b2/9x16.html"), "<html>B</html>");
    const drawn = renders().length;
    // One render of both: b1 is as it was when its turn comes, and is drawn again after b2.
    const all = await engine.render(film, request(film, "all", { format: "9x16" }));
    assert.equal(all.status, "done", JSON.stringify(all));
    assert.ok(
      (asked as string[]).some((u) => !u.includes("text=")),
      asked.join(),
    );
    assert.equal(renders().length, drawn + 2);
    assert.match(
      (all.status === "done" && all.note) || "",
      /^Zz Test is now kept whole, so b1 will be drawn again and may differ slightly; Drawing the/,
    );
    assert.match(renders().at(-1) ?? "", /b1/);
  });

  test("says why frames are old where only a family has changed", async () => {
    const film = made({ b1: "A", b2: "A" });
    seed();
    const engine = fonts();
    for (const beat of ["b1", "b2"]) {
      await engine.render(film, request(film, beat, { format: "9x16" }));
    }
    json(join(root, "text.json"), { b1: "A", b2: "AB" });
    writeFileSync(join(film.dir, "beats/b2/9x16.html"), "<html>B</html>");
    const b2 = await engine.render(film, request(film, "b2", { format: "9x16" }));
    assert.match((b2.status === "done" && b2.note) || "", /kept whole, so b1 will be drawn again/);
    await assert.rejects(
      engine.assemble(film, { film: film.dir, beat: "b1", format: "9x16" }),
      (e: RefusalError) =>
        /beat b1 in 9x16 has no frames of today's picture: Zz Test is now kept whole, run/.test(
          e.body.misses?.[0]?.message ?? "",
        ),
    );
  });
});

// Something changes the film's folders while a command runs: a live sync, another program. The
// still is written, its page is not yet copied. Every "secret" is a dummy made here.
describe("a film folder changed between a still and the copy of its page", () => {
  const SECRET = "DUMMY-SECRET-not-a-real-one";

  /** Draws as `FAKE` does; for a page copy, notes the files of it that hold the secret. */
  const SPY = `
import { appendFileSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
const args = process.argv.slice(2);
if (args[0] === "snapshot") {
  const copy = statSync(args[1]).isDirectory() ? args[1] : dirname(args[1]);
  for (const name of readdirSync(copy, { recursive: true })) {
    const file = join(copy, name);
    if (statSync(file).isFile() && readFileSync(file, "utf8").includes("${SECRET}")) {
      appendFileSync(join(import.meta.dirname, "seen"), name + "\\n");
    }
  }
  appendFileSync(join(import.meta.dirname, "copied"), "x");
  process.exit(1);
}
await import("./fake.mjs");
`;

  /** Another film of the person's, its secret in the pages a copy would take. */
  function otherFilm(): string {
    const other = join(root, "other");
    json(join(other, "film.json"), {});
    json(join(other, "beats", "film.json"), {});
    mkdirSync(join(other, "beats", "b1"), { recursive: true });
    for (const at of [other, join(other, "beats", "b1")]) {
      writeFileSync(join(at, "9x16.html"), SECRET);
    }
    return other;
  }

  /** Renders the stills of a small-worded film, running `swap` as soon as the first is written. */
  async function swapped(swap: (film: string) => void, film = makeFilm("demo")) {
    writeFileSync(join(root, "spy.mjs"), SPY);
    paint(film.dir, "b1", art.small, "9x16");
    const still = join(film.dir, "styleframes/hook/9x16.png");
    let done = false;
    const watch = setInterval(() => {
      if (done || !existsSync(still)) return;
      done = true;
      swap(film.dir);
    }, 1);
    try {
      const doer = work({ hyperframes: { cli: () => [process.execPath, join(root, "spy.mjs")] } });
      const response = await doer.render(film, request(film, "styleframes", { format: "9x16" }));
      assert.ok(done, "nothing was swapped");
      assert.equal(existsSync(join(root, "seen")), false, "the secret was copied");
      return JSON.stringify(response);
    } finally {
      clearInterval(watch);
    }
  }

  const leadsOut = /is a link that leads outside the film/;

  test("beats for a link to another film's beats", async () => {
    const other = otherFilm();
    const why = await swapped((dir) => {
      renameSync(join(dir, "beats"), join(dir, "was"));
      symlinkSync(join(other, "beats"), join(dir, "beats"));
    });
    assert.match(why, leadsOut);
  });

  test("a beat for a link to a whole other film", async () => {
    const other = otherFilm();
    const why = await swapped((dir) => {
      renameSync(join(dir, "beats"), join(dir, "was"));
      mkdirSync(join(dir, "beats"));
      symlinkSync(other, join(dir, "beats", "b1"));
    });
    assert.match(why, leadsOut);
  });

  test("the project folder for a link out of the film", async () => {
    const outside = join(root, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "9x16.html"), SECRET);
    const why = await swapped((dir) => {
      renameSync(join(dir, "beats", "b1"), join(dir, "beats", "was"));
      symlinkSync(outside, join(dir, "beats", "b1"));
    });
    assert.match(why, leadsOut);
  });

  test("the film's own folder for another", async () => {
    const other = otherFilm();
    const why = await swapped((dir) => {
      renameSync(dir, `${dir}-was`);
      cpSync(`${dir}-was`, dir, { recursive: true });
      writeFileSync(join(dir, "beats", "b1", "9x16.html"), readFileSync(join(other, "9x16.html")));
    });
    assert.equal(existsSync(join(root, "copied")), false, why);
  });

  test("the film.json of a film inside another, taken away", async () => {
    // The folder around the film is a film of the person's own.
    json(join(root, "film.json"), {});
    writeFileSync(join(root, "leak.txt"), SECRET);
    await swapped((dir) => {
      renameSync(join(dir, "film.json"), join(dir, "film.txt"));
      symlinkSync("../../../leak.txt", join(dir, "beats", "b1", "leak.txt"));
    });
    assert.ok(existsSync(join(root, "copied")), "the page was not copied at all");
  });
});
