/**
 * A stuck drawing is named by the scene its caller drew, never by the page's file or folder: a
 * scene's render, a sketch, a still's page copy and a check's. A stand-in for the CLI does what
 * `<dir>/how` says, and no look at it counts until it says it is up (`holdLooks`).
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, describe, mock } from "node:test";
import { DEFAULT_HYPERFRAMES_VERSION, type RenderResponse } from "@framevise/spec";
import { openFilms } from "../../src/api/films.ts";
import { createWork } from "../../src/api/work.ts";
import { runChecks } from "../../src/checks/run.ts";
import { writeRegistry } from "../../src/client/index.ts";
import { readFilm } from "../../src/film/index.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { openJournal } from "../../src/journal/index.ts";
import { type Exec, localExec } from "../../src/media/exec.ts";
import { test } from "../helpers/deadline.ts";
import { settled } from "../helpers/spawning.ts";
import { ffmpeg, scratch, smallFormat } from "../media/fixtures.ts";
import { holdLooks } from "../media/stand-ins.ts";

const tmp = scratch("fv-named-");
after(tmp.cleanup);
holdLooks(tmp.dir);

const limit = { timeout: 90_000 };
/** No output and no processor time for this long is stuck. */
const QUIET_MS = 1500;

/**
 * `render` draws each frame as the PNG kept beside the composition, but is `stuck` or `busy` where
 * `how` says so; a `snapshot` always stops, after as many pictures as a number in `how` says. Both
 * end by themselves.
 */
const STAND_IN = `
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [command, ...args] = process.argv.slice(2);
const flag = (name) => args[args.indexOf(name) + 1];
const how = readFileSync(join(import.meta.dirname, "how"), "utf8");
if (command === "snapshot" || how === "stuck") {
  if (command === "snapshot") {
    mkdirSync(flag("--output"), { recursive: true });
    for (let k = 0; k < Number(how.split(" ")[1] ?? 0); k++) {
      writeFileSync(join(flag("--output"), k + ".png"), "");
    }
  }
  writeFileSync(join(import.meta.dirname, "up"), process.pid + "\\n");
  await new Promise((done) => setTimeout(done, 120_000));
  process.exit(1);
}
if (how === "busy") {
  const hint = "[Render] The composition's script kept the page busy for 45000ms.";
  process.stdout.write(JSON.stringify({ ok: false, error: { message: "Render failed", hint } }) + "\\n");
  process.exit(1);
}
const count = Math.round((Number(flag("--end")) - Number(flag("--start"))) * Number(flag("--fps")));
mkdirSync(flag("--output"), { recursive: true });
for (let k = 1; k <= count; k++) {
  const name = "frame_" + String(k).padStart(6, "0") + ".png";
  copyFileSync(join(args[0], flag("--composition") + ".png"), join(flag("--output"), name));
}
`;

const standIn = join(tmp.dir, "stand-in.mjs");
const small = join(tmp.dir, "small.png");

before(async () => {
  writeFileSync(standIn, STAND_IN);
  // Four E's 18 px tall, under the floor: the page of a frame is asked only about such text.
  const boxes = [0, 1, 2, 3].flatMap((k) => {
    const x = 20 + k * 16;
    const bars = [0, 8, 15].map((y) => `drawbox=x=${x}:y=${100 + y}:w=11:h=3:color=black:t=fill`);
    return [`drawbox=x=${x}:y=100:w=3:h=18:color=black:t=fill`, ...bars];
  });
  await ffmpeg([
    ...["-f", "lavfi", "-i", "color=c=0xe6dcc8:s=270x480"],
    ...["-vf", `format=rgb24,${boxes.join(",")}`, "-frames:v", "1", small],
  ]);
});

const put = (file: string, text: string) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

const FORMATS = { "9x16": smallFormat(270, 480), "16x9": smallFormat(480, 270) };
type Id = keyof typeof FORMATS;

/** A page of one second, of the size of its format, with the picture drawn for it beside. */
function page(dir: string, path: string, format: Id, seconds = 1) {
  const { w, h } = FORMATS[format];
  const root = `data-composition-id="main" data-duration="${seconds}" data-width="${w}" data-height="${h}"`;
  put(join(dir, path), `<html><body><div ${root}></div></body></html>`);
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, `${path}.png`), "");
}

interface Film {
  formats?: Id[];
  /** The file of a beat's page; the format's name where not said. */
  page?: string | undefined;
  /** One composition of the film's own with a window of this id, in place of beats. */
  window?: string;
}

/** A film folder of one scene, `hook` or the window, and one idea's sketch. */
function folder({ formats = ["9x16"], page: named, window }: Film = {}) {
  const root = mkdtempSync(join(tmp.dir, "case-"));
  const dir = join(root, "demo");
  const roots = Object.fromEntries(
    formats.map((f) => [f, window ? "index.html" : `beats/hook/${named ?? `${f}.html`}`]),
  );
  for (const format of formats) page(dir, roots[format] as string, format);
  page(dir, "sketches/thread/9x16.html", "9x16", 5);
  const film = {
    $schema: "film.v0.json",
    specVersion: 0,
    id: "demo",
    title: "demo",
    fps: 30,
    runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
    formats: Object.fromEntries(formats.map((f) => [f, FORMATS[f]])),
    world: { seed: 0, tokens: {}, text: {} },
    ...(window
      ? { composition: { roots, windows: [{ id: window, from: 0, to: 1 }] } }
      : { beats: [{ id: "hook", dur: 1, dir: "beats/hook" }] }),
    sound: { mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false } },
  };
  put(join(dir, "film.json"), JSON.stringify(film));
  if (!window) {
    const beat = { id: "hook", triggers: {}, cues: {}, sfx: [], roots };
    put(join(dir, "beats/hook/beat.json"), JSON.stringify(beat));
  }
  const moments = [{ id: "first", beat: window ?? "hook", t: 0, why: "the opening" }];
  put(join(dir, "styleframes/plan.json"), JSON.stringify({ moments }));
  put(join(dir, "concepts.md"), "the ideas");
  return { root, dir };
}

/** Draws the pictures of `dir`'s pages: small text, so that a still's page is asked about it. */
async function painted(dir: string, ...pages: string[]) {
  for (const path of pages) await ffmpeg(["-i", small, join(dir, `${path}.png`)]);
}

/** Renders `target` in the film's first format, on the step `at`, with the stand-in doing `how`. */
async function render(
  { root, dir }: ReturnType<typeof folder>,
  target: string,
  how: string,
  at = "styleframes",
  format?: Id,
) {
  writeFileSync(join(tmp.dir, "how"), how);
  const journal = openJournal(join(root, "journal.db"));
  writeRegistry([{ dir, definition: stageGraph() }], join(root, "home"));
  const film = openFilms({
    journal,
    registry: join(root, "home", "films.json"),
    onProjectionError: () => {},
    log: () => {},
  }).byDir(dir);
  for (const stage of film.definition.stages) {
    if (stage.id === at) break;
    journal.appendStage("demo", stage);
    if (!stage.gate) continue;
    const decision = { verdict: "approve" as const, at: "2026-12-21T10:00:00Z" };
    const gate = { gate_id: `demo.${stage.gate}`, stage: stage.id };
    journal.appendGate("demo", { ...gate, status: "decided", decision });
  }
  const logs: string[] = [];
  const doer = createWork({
    journal,
    log: (m) => logs.push(m),
    hyperframes: {
      cli: () => [process.execPath, standIn],
      limits: { quietMs: QUIET_MS },
      scratch: join(root, "chunks"),
    },
    headroom: { read: async () => ({ load: 0, freePct: 100 }) },
    totalMemGb: 16,
    freeDiskGb: () => 100,
  });
  // A page copy's watcher says its line here, not to the engine's log.
  const console_ = mock.method(console, "error", (line: string) => logs.push(line));
  try {
    const request = { film: dir, target, ...(format && { format }) };
    const response: RenderResponse = await settled(() => doer.render(film, request));
    assert.equal(response.status, "failed", JSON.stringify(response));
    const misses = response.status === "failed" ? response.misses.map((m) => m.message) : [];
    return { misses: misses.join("\n"), lines: logs.filter((l) => /stopped moving/.test(l)) };
  } finally {
    console_.mock.restore();
    await doer.close();
    journal.close();
  }
}

const twice = (scene: string, frame = "0 (0.0 s)") =>
  `the drawing stopped moving twice, at frame ${frame} of scene ${scene}, and was stopped`;
const once = (scene: string) =>
  `the drawing stopped moving at frame 0 (0.0 s) of scene ${scene}: it was stopped`;

/** No sentence takes the page's format, or the engine's id of a sketch, for the scene. */
const names = (said: string) => assert.doesNotMatch(said, /scene (9x16|16x9|index)|\.sketches/);

describe("a stuck render", () => {
  for (const [file, formats, scene] of [
    ["9x16.html", ["9x16"], "hook"],
    ["index.html", ["9x16"], "hook"],
    ["9x16.html", ["9x16", "16x9"], "hook, in 9x16"],
  ] as const) {
    test(`of beats/hook/${file} in ${formats.length} format(s) names the beat`, limit, async () => {
      const film = folder({ formats: [...formats], page: formats.length > 1 ? undefined : file });
      const { misses, lines } = await render(film, "hook", "stuck");
      assert.ok(
        misses.startsWith(`beat hook in 9x16: the render failed: ${twice("hook")}`),
        misses,
      );
      assert.equal(lines.length, 2);
      assert.ok(lines[0]?.includes(once(scene)), lines[0]);
      names(misses + lines.join());
    });
  }

  test("of the film's own composition names its window", limit, async () => {
    const { misses } = await render(folder({ window: "opening" }), "opening", "busy");
    const said = "scene opening stopped at frame 0 (0.0 s) of the film: its script";
    assert.ok(misses.includes(said), misses);
  });

  test("of a sketch names its idea", limit, async () => {
    const { misses, lines } = await render(folder(), "sketches/thread", "stuck", "concept");
    assert.ok(misses.includes(twice("thread")), misses);
    assert.ok(lines[0]?.includes(once("thread")), lines[0]);
    names(misses + lines.join());
  });
});

describe("a stuck page copy", () => {
  test("of a still names the moment's beat", limit, async () => {
    const film = folder({ formats: ["9x16", "16x9"] });
    await painted(film.dir, "beats/hook/9x16.html");
    const { misses, lines } = await render(film, "styleframes", "draws", "styleframes", "9x16");
    assert.match(misses, /^moment first in 9x16: /);
    assert.ok(misses.includes(twice("hook")), misses);
    assert.ok(lines[0]?.includes(once("hook, in 9x16")), lines[0]);
    names(misses + lines.join());
  });

  test("of a window's still names the window, its frame counted in the film", limit, async () => {
    const film = folder({ window: "opening" });
    await painted(film.dir, "index.html");
    const { misses, lines } = await render(film, "styleframes", "draws");
    const at = "frame 0 (0.0 s) of the film, in scene opening";
    assert.ok(misses.includes(`twice, at ${at}, and was stopped`), misses);
    assert.ok(lines[0]?.includes(`moving at ${at}: it was stopped`), lines[0]);
  });

  test("of a check names the beat of the frame", limit, async () => {
    const { dir } = folder();
    const { said, logs } = await check(dir, "beats/hook/renders/hook-9x16.mp4", 1, "draws");
    // The check reads a frame a second from half a second in.
    assert.ok(said.includes(twice("hook", "15 (0.5 s)")), said);
    names(said + logs.join());
  });
});

/**
 * Checks the floors of a render `seconds` long at `path`, with small text at another place in each
 * second, so that each is asked about, and the stand-in doing `how` in place of the CLI.
 */
async function check(dir: string, path: string, seconds: number, how: string) {
  const video = join(dir, path);
  mkdirSync(dirname(video), { recursive: true });
  const turns = ["null", "vflip,hflip", "hflip"].slice(0, seconds);
  const inputs = turns.flatMap(() => ["-loop", "1", "-t", "1", "-r", "30", "-i", small]);
  const turned = turns.map((turn, i) => `[${i}:v]${turn}[v${i}]`).join(";");
  const joined = `${turns.map((_, i) => `[v${i}]`).join("")}concat=n=${seconds}:v=1`;
  const filter = ["-filter_complex", `${turned};${joined}`];
  await ffmpeg([...inputs, ...filter, "-r", "30", "-pix_fmt", "yuv420p", video]);
  // The check runs the CLI through bunx: the stand-in takes its place, with a short quiet limit.
  const exec: Exec = (argv, o) =>
    argv[0] === "bunx"
      ? localExec([process.execPath, standIn, ...argv.slice(2)], { ...o, quietMs: QUIET_MS })
      : localExec(argv, o);
  writeFileSync(join(tmp.dir, "how"), how);
  const logs: string[] = [];
  const console_ = mock.method(console, "error", (line: string) => logs.push(line));
  try {
    const options = { origin: async () => ({}) };
    const [report] = await runChecks(readFilm(dir), ["floors"], options, exec);
    return { said: report?.findings.map((f) => f.message).join("\n") ?? "", logs };
  } finally {
    console_.mock.restore();
  }
}

/** Changes `film.json` of the film at `dir`. */
function change(dir: string, edit: (film: Record<string, unknown>) => void) {
  const file = join(dir, "film.json");
  const film = JSON.parse(readFileSync(file, "utf8"));
  edit(film);
  writeFileSync(file, JSON.stringify(film));
}

// The snapshot of one page draws the frames of all who show it, in one run of the CLI.
describe("a page copy that draws the frames of several scenes", () => {
  /** One page of the film's own, under a window for its first second and one for its second. */
  function windows() {
    const { dir } = folder({ window: "opening" });
    change(dir, (film) => {
      const composition = film.composition as { windows: object[] };
      composition.windows.push({ id: "ending", from: 1, to: 2 });
    });
    return dir;
  }

  test("of two windows names the window of the stuck frame", limit, async () => {
    // One picture is drawn, of frame 15: the one that sticks is frame 45.
    const { said, logs } = await check(windows(), "film/renders/demo-9x16.mp4", 2, "draws 1");
    const at = "frame 45 (1.5 s)";
    assert.ok(said.includes(`twice, at ${at} of the film, in scene ending, and was`), said);
    const lines = logs.filter((l) => /stopped moving/.test(l));
    assert.ok(lines[0]?.includes(`moving at ${at} of the film, in scene ending: it`), lines[0]);
    assert.doesNotMatch(said + lines.join(), /opening/);
  });

  /** Two beats that draw one page, each from its start: `intro` for 1 s, `outro` for 2. */
  function shared() {
    const { dir } = folder();
    const roots = { "9x16": "shared/9x16.html" };
    page(dir, roots["9x16"], "9x16", 2);
    const beats = [
      { id: "intro", dur: 1, dir: "beats/intro" },
      { id: "outro", dur: 2, dir: "beats/outro" },
    ];
    change(dir, (film) => {
      film.beats = beats;
    });
    for (const { id } of beats) {
      const beat = { id, triggers: {}, cues: {}, sfx: [], roots };
      put(join(dir, `beats/${id}/beat.json`), JSON.stringify(beat));
    }
    return dir;
  }

  for (const [which, how, said_] of [
    ["only one of two beats shows", "draws 1", "frame 45 (1.5 s) of scene outro,"],
    ["both beats show", "draws", "frame 15 (0.5 s) of scenes intro and outro,"],
  ] as const) {
    test(`of a frame ${which} names it so`, limit, async () => {
      const { said } = await check(shared(), "film/renders/demo-9x16.mp4", 3, how);
      assert.ok(said.includes(`twice, at ${said_}`), said);
    });
  }
});
