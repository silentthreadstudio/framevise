/**
 * A whole new film walked by a script, from `framevise new` to the approval of the finished film:
 * two 2 s scenes in 9x16 and 1x1, real renders, a real mix, and a script that plays both the agent
 * and the owner. It goes only through the CLI and the room's route, as a session does.
 *
 *   bun run test:walk                                             (Bun)
 *   FV_WALK=1 node --test packages/cli/test/e2e/walk/walk.test.ts   (Node)
 *
 * It needs ffmpeg, uv and the renderer and audio packages already on the machine: it downloads
 * nothing. Without FV_WALK it is skipped, since it renders for minutes; the gate lists the skip.
 * `film/` holds what the agent writes at each step: read it in order to learn a film's shape.
 * `film/README.md` says how those folders add up, what a run costs and how to get the renderer.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isEngine, mine } from "./reaper.ts";
import {
  decideInRoom,
  type Film,
  type Json,
  newFilm,
  openSession,
  type Session,
} from "./session.ts";
import { checkVideo, pixelAt } from "./video.ts";

const TOKENS = {
  ground: "#101a2b",
  dot: "#ffb347",
  piece: "#6ee7b7",
  words: "#ffffff",
  font: "sans-serif",
};
const ROSE = { ...TOKENS, ground: "#f6e7e4", dot: "#d9486b", words: "#4a1f2b" };
/** What the looks are offered to the owner as, by the folder of each in `looks/`. */
const LOOKS = [
  "amber=An amber dot in a night blue room",
  "rose=A rose dot, not quite round, on paper",
];
const LIMIT_MS = 15 * 60_000;
const skip = process.env.FV_WALK ? false : "renders for minutes: run bun run test:walk";

test("a new film is walked from new to the approved film", {
  skip,
  timeout: LIMIT_MS,
}, async () => {
  const started = Date.now();
  const session = openSession();
  try {
    await session.engine();
    const film = await newFilm(session, "walk");
    await research(film);
    await concept(film);
    await grey(film, session);
    await styleframes(film);
    await look(film);
    await hardest(film);
    await build(film);
    await assembled(film, session);
    await critique(film);
    await finished(film);
    await again(film, session);
    // Looked at before the cleanup, which would hide one: nothing of the killed engine's renderer,
    // or of any job, is still running. The engine's own command line does not name the folder.
    const jobs = mine(session.root).filter((p) => !isEngine(p));
    assert.deepEqual(jobs, [], "a job's process outlived the walk");
  } finally {
    const peak = session.peakKb();
    await session.close();
    console.log(
      `walk: ${((Date.now() - started) / 1000).toFixed(0)} s, ` +
        `peak disk ${(peak / 1024).toFixed(0)} MiB`,
    );
  }
  assert.equal(existsSync(session.root), false, "the walk's folder is left");
  assert.deepEqual(mine(session.root), [], "a process of the walk is left");
});

const expectStep = async (film: Film, step: string) =>
  assert.equal((await film.ok("next")).step, step);

async function research(film: Film): Promise<void> {
  await expectStep(film, "research");
  // Out of order: the script step is two steps away.
  const early = await film.refused(3, "submit", "script");
  assert.equal(early.error, "out_of_order");
  film.write("1-research");
  await submitted(film, "research");
}

/** Submits a step that has no gate. */
async function submitted(film: Film, step: string): Promise<void> {
  const answer = await film.ok("submit", step);
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.gate, undefined);
}

/** The options of concept.json, as the concept step offers them. */
function offered(film: Film): string[] {
  const { options } = JSON.parse(readFileSync(join(film.dir, "concept.json"), "utf8")) as {
    options: { id: string; sentence: string }[];
  };
  return options.map(({ id, sentence }) => `${id}=${sentence}`);
}

async function concept(film: Film): Promise<void> {
  await expectStep(film, "concept");
  film.write("2-concept");
  assert.equal((await film.job("render", "sketches/grow")).status, "done");
  const read = await film.gate("concept", ...offered(film));
  assert.equal((await film.ok("gate", "wait", read.id, "--max", "1")).status, "pending");
  // A file changed while the gate waits: the owner would approve what was made without it.
  appendFileSync(join(film.dir, "research/subject.md"), "A line added after the submit.\n");
  const stale = await film.refused(3, "gate", "decide", read.id, "approve", "--pick", "grow");
  assert.match(JSON.stringify(stale), /subject\.md changed/);
  const first = await film.gate("concept", ...offered(film));
  const note = "name the split in the first option";
  await decideInRoom(first.url, first.id, { verdict: "changes", note });
  const back = await film.ok("gate", "wait", first.id);
  assert.equal(back.status, "decided");
  assert.match(JSON.stringify(back), /name the split/);

  film.edit<{ options: { sentence: string }[] }>("concept.json", ({ options }) => {
    (options[0] as { sentence: string }).sentence = "A dot grows until it splits in two";
  });
  const second = await film.gate("concept", ...offered(film));
  await film.ok("gate", "decide", second.id, "approve", "--pick", "grow");
  assert.equal((await film.ok("gate", "wait", second.id)).status, "decided");
}

/** Sound, frames and video of the whole film, as the step's brief asks. */
async function makeFilm(film: Film): Promise<void> {
  await film.ok("cues", "build");
  assert.equal((await film.job("render", "all")).status, "done");
  assert.equal((await film.job("mix")).status, "done");
  assert.equal((await film.job("assemble")).status, "done");
}

type Place = "animatic" | "beat" | "film";
/** The parts a viewer scores of the animatic; of the motion test and the film, three more. */
const PARTS = ["argument", "transitions", "shapes", "reading"];

/** Round `n` of `place` as it is written, its three weak moments in `scene`. */
function round(film: Film, place: Place, n: number, scene: string, kept = "new"): void {
  const parts = place === "animatic" ? PARTS : [...PARTS, "animation", "look", "sound"];
  const ids = (of: number) => ["start", "middle", "end"].map((name) => `${name}-${of}`);
  const why = "the dot grows with no cause";
  const value = {
    round: n,
    by: "viewer",
    beside: null,
    // Only the film is held to the measure, 8.
    scores: parts.map((part) => ({ part, score: place === "film" && n > 0 ? 8 : 6, at: 1, why })),
    weakest: ids(n).map((id, i) => ({
      id,
      scenes: [scene],
      from: i * 0.5,
      to: i * 0.5 + 0.5,
      part: "shapes",
      why,
    })),
    redone: (n === 0 ? [] : ids(n - 1)).map((id) => ({
      id,
      change: "it was drawn another way",
      kept,
      why: "the shape stays clear of the words",
    })),
    stop: place === "film" && n > 0 ? "at the measure" : null,
  };
  const folder = join(film.dir, "critique/rounds", place);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${n}.json`), `${JSON.stringify(value, null, 2)}\n`);
}

/**
 * Round `n`: a file of a scene is written as each of `versions` in turn and drawn, one of them as
 * the scene never was. The last stays: the new one, or the one before when it was put back.
 */
async function redo(film: Film, place: Place, n: number, path: string, ...versions: string[]) {
  const step = place === "animatic" ? "script" : place;
  const bare = await film.refused(4, "submit", step);
  assert.match(JSON.stringify(bare.misses), new RegExp(`rounds/${place}/${n}\\.json is missing`));
  const scene = path.split("/")[1] as string;
  assert.notEqual(read(film, path), versions[0]);
  for (const version of versions) {
    writeFileSync(join(film.dir, path), version);
    // One format is enough to turn a version down in.
    const only = version === versions.at(-1) ? [] : ["--format", "9x16"];
    assert.equal((await film.job("render", scene, ...only)).status, "done");
  }
  const kept = versions.length > 1 ? "old" : "new";
  if (kept === "new") {
    const of = place === "beat" ? ["--beat", scene] : [];
    assert.equal((await film.job("assemble", ...of)).status, "done");
  }
  round(film, place, n, scene, kept);
}

const read = (film: Film, path: string) => readFileSync(join(film.dir, path), "utf8");

/** The first two rounds, without which the step is refused; `better` is the file as redone. */
async function polished(film: Film, place: "animatic" | "beat", path: string, better: string) {
  const step = place === "animatic" ? "script" : place;
  const bare = await film.refused(4, "submit", step);
  assert.match(JSON.stringify(bare.misses), new RegExp(`rounds/${place}/0\\.json is missing`));
  round(film, place, 0, "grow");
  await redo(film, place, 1, path, better);
}

const MOVE = "beats/grow/move.js";
const PAINT = "beats/grow/look/look.css";
/** A scene's movement with everything in it lower by some pixels, in the tall frame. */
const lower = (move: string, px: number) => move.replace("tall ? 900", `tall ? ${900 + px}`);
/** A dot that is not quite round. */
const uneven = (paint: string) => `${paint}.dot { border-radius: 44%; }\n`;

async function grey(film: Film, session: Session): Promise<void> {
  await expectStep(film, "script");
  await film.ok("asset", "add", "--synth", "tick");
  film.write("3-grey");

  // A number with no source.
  const script = join(film.dir, "script.md");
  const words = readFileSync(script, "utf8");
  writeFileSync(script, `It grows 300 times.\n${words}`);
  const unsourced = await film.refused(4, "submit", "script");
  assert.match(JSON.stringify(unsourced.misses), /300/);
  writeFileSync(script, words);

  // The first try starts too low: its rounds bring it to where the fixture has it.
  const move = read(film, MOVE);
  writeFileSync(join(film.dir, MOVE), lower(move, 40));

  await film.ok("cues", "build");
  await film.ok("check", "continuity");
  await film.ok("check", "reading-time");
  await killedMidRender(film, session);
  await makeFilm(film);
  await polished(film, "animatic", MOVE, lower(move, 20));
  await backToStoryboard(film);
  // Of a new story, the animatic is judged once more.
  await redo(film, "animatic", 2, MOVE, move);
  const gate = await film.gate("script");
  await decideInRoom(gate.url, gate.id, { verdict: "approve" });
  assert.equal((await film.ok("gate", "wait", gate.id)).status, "decided");
}

/**
 * The animatic fails for its story while its approval waits: a new story is drawn and approved
 * first, and the animatic made before it can no longer be approved.
 */
async function backToStoryboard(film: Film): Promise<void> {
  const failed = await film.gate("script");
  // The concept step alone renders a sketch, and it is not the current step yet.
  await film.refused(3, "render", "sketches/grow");
  appendFileSync(join(film.dir, "concepts.md"), "\nBoard 1 failed: the split came from nowhere.\n");
  film.edit<{ options: { sentence: string; tension: string }[] }>("concept.json", ({ options }) => {
    Object.assign(options[0] as object, {
      sentence: "A dot swells until it cannot hold, and splits in two",
      tension: "one shape that grows too large to stay one",
    });
  });
  // With nothing offered it is refused, which leaves the step open to draw in.
  const opened = await film.refused(4, "submit", "concept");
  assert.match(JSON.stringify(opened.misses), /--option/);
  await expectStep(film, "concept");
  const page = join(film.dir, "sketches/grow/9x16.html");
  const board = readFileSync(page, "utf8");
  writeFileSync(page, board.replace("[[140, 800, true]]", "[[90, 900, true]]"));
  assert.equal((await film.job("render", "sketches/grow")).status, "done");
  const again = await film.gate("concept", ...offered(film));
  await film.ok("gate", "decide", again.id, "approve", "--pick", "grow");
  await film.refused(3, "gate", "decide", failed.id, "approve");
  await expectStep(film, "script");
}

/** Starts a render, kills the engine once a frame is drawn, and leaves the render to be asked again. */
async function killedMidRender(film: Film, session: Session): Promise<void> {
  const asked = film.run("render", "all");
  const chunks = join(session.home, "chunks.noindex");
  const drawing = () =>
    existsSync(chunks) &&
    readdirSync(chunks, { recursive: true }).some((path) => String(path).endsWith(".png"));
  const deadline = Date.now() + 120_000;
  while (!drawing()) {
    assert.ok(Date.now() < deadline, "no frame was drawn in two minutes");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const [engine, ...others] = mine(session.root).filter(isEngine);
  assert.ok(engine && others.length === 0, "the walk has one engine");
  process.kill(engine.pid, "SIGKILL");
  const cut = await asked;
  assert.equal(cut.code, 5, `the render outlived its engine: ${cut.stdout}`);
}

/** A cue moved after the grey film is refused at `step`; the scene's file is put back. */
async function movedCue(film: Film, step: string, scene: string, nth: number): Promise<void> {
  const path = `beats/${scene}/beat.json`;
  const approved = readFileSync(join(film.dir, path), "utf8");
  film.edit<{ cues: { hit: { t: number } } }>(path, (beat) => {
    beat.cues.hit.t = 0.8;
  });
  await film.ok("cues", "build");
  const moved = await film.refused(4, "submit", step);
  assert.match(JSON.stringify(moved.misses), new RegExp(`hit.*scene ${nth}.*later`));
  writeFileSync(join(film.dir, path), approved);
  await film.ok("cues", "build");
}

/** Each look as a whole copy of the scene `grow`, then its own paint, and the plan of the stills. */
function paintLooks(film: Film): void {
  for (const look of ["amber", "rose"]) {
    cpSync(join(film.dir, "beats/grow"), join(film.dir, "looks", look), { recursive: true });
  }
  film.write("4-styleframes");
}

async function styleframes(film: Film): Promise<void> {
  await expectStep(film, "styleframes");
  paintLooks(film);
  await film.ok("cues", "build");
  // A look that moves otherwise than the approved scene is drawn for nobody to pick.
  const move = join(film.dir, "looks/rose/move.js");
  const approved = readFileSync(move, "utf8");
  writeFileSync(move, `${approved}// another move\n`);
  const strayed = await film.refused(4, "render", "styleframes");
  assert.match(JSON.stringify(strayed), /look rose .*move\.js differs/);
  writeFileSync(move, approved);
  // A look copied without the scene's times, which its page cannot do without, is given them.
  const times = (folder: string) => join(film.dir, folder, "times.js");
  rmSync(times("looks/rose"), { force: true });
  assert.equal((await film.job("render", "styleframes")).status, "done");
  assert.deepEqual(readFileSync(times("looks/rose")), readFileSync(times("beats/grow")));
  looksDiffer(film, { amber: TOKENS.dot, rose: ROSE.dot });
  const gate = await film.gate("styleframes", ...LOOKS);
  await film.ok("gate", "decide", gate.id, "approve", "--pick", "rose");
}

/** Each look's still has that look's dot in the middle of the frame, in every format. */
function looksDiffer(film: Film, dots: Record<string, string>): void {
  for (const [look, colour] of Object.entries(dots)) {
    for (const [format, y] of [
      ["9x16", 900],
      ["1x1", 590],
    ] as const) {
      const still = join(film.dir, `styleframes/${look}/${format}.png`);
      assert.equal(pixelAt(still, 540, y), colour, `${look} in ${format}`);
    }
  }
}

/** Writes the look the owner picked down: the scene's paint, the stylesheet and the colours. */
function writeLook(film: Film, tokens: Record<string, string>): void {
  const { decisions } = JSON.parse(
    readFileSync(join(film.dir, "decisions/styleframes.json"), "utf8"),
  ) as { decisions: { pick: string }[] };
  const pick = decisions.at(-1)?.pick as string;
  cpSync(join(film.dir, "looks", pick, "look"), join(film.dir, "beats/grow/look"), {
    recursive: true,
  });
  film.write(`5-look/${pick}`);
  // The stylesheet's palette and type, in the one field of film.json the look writes.
  film.edit<{ world: { tokens: Record<string, string> } }>("film.json", (f) => {
    f.world.tokens = tokens;
  });
}

async function look(film: Film): Promise<void> {
  await expectStep(film, "look");
  writeLook(film, ROSE);
  // The stylesheet of another look than the one picked.
  const picked = readFileSync(join(film.dir, "stylesheet.md"), "utf8");
  film.write("5-look/amber");
  const other = await film.refused(4, "submit", "look");
  assert.match(JSON.stringify(other.misses), /does not name .*rose/);
  writeFileSync(join(film.dir, "stylesheet.md"), picked);

  // After the animatic the look may move nothing.
  await movedCue(film, "look", "grow", 1);
  // A new file in look/ is not movement.
  writeFileSync(join(film.dir, "beats/grow/look/extra.css"), "/* paint only */\n");

  // Written after the pick, it opens nothing again: the next step is the motion test.
  await submitted(film, "look");
}

async function hardest(film: Film): Promise<void> {
  await expectStep(film, "beat");
  await motionTest(film);
  await polished(film, "beat", PAINT, uneven(read(film, PAINT)));
  const failed = await film.gate("beat");
  await film.ok("gate", "decide", failed.id, "changes", "--note", "the rose is too sweet");
  await backToStyleframes(film, "#b8405c");
  // The look written down, and the motion test's video, are the first pick's.
  assert.equal((await film.refused(3, "submit", "beat")).error, "out_of_order");
  await askedAgain(film, "look");
  writeLook(film, TOKENS);
  await submitted(film, "look");
  await expectStep(film, "beat");
  const paint = read(film, PAINT);
  writeFileSync(join(film.dir, PAINT), uneven(paint));
  await motionTest(film);
  await redo(film, "beat", 2, PAINT, paint);
  const gate = await film.gate("beat");
  await film.ok("gate", "decide", gate.id, "approve");
}

/** A step with no gate, done before, is the current one after another pick, and `next` says why. */
async function askedAgain(film: Film, step: "look" | "build"): Promise<void> {
  const next = await film.ok("next");
  assert.equal(next.step, step);
  assert.match(String((next.brief as string[])[0]), new RegExp(`^${step} is asked again`));
}

async function motionTest(film: Film): Promise<void> {
  film.write("6-beat");
  await film.ok("cues", "build");
  const drawn = await film.job("render", "grow");
  assert.equal(drawn.status, "done");
  assert.match(String(drawn.note), /Drawing the whole film takes about \d+/);
  assert.equal((await film.job("mix", "--beat", "grow")).status, "done");
  assert.equal((await film.job("assemble", "--beat", "grow")).status, "done");
}

/** The style frames once more, with another rose: the owner picks again, and it is amber. */
async function backToStyleframes(film: Film, rose: string): Promise<void> {
  appendFileSync(join(film.dir, "looks/rose/look/look.css"), `.dot { background: ${rose}; }\n`);
  film.edit<{ moments: { t: number }[] }>("styleframes/plan.json", ({ moments }) => {
    for (const moment of moments) moment.t = 1.5;
  });
  // With no option it is refused, which leaves the step open to render in.
  const opened = await film.refused(4, "submit", "styleframes");
  assert.match(JSON.stringify(opened.misses), /--option/);
  await expectStep(film, "styleframes");
  assert.equal((await film.job("render", "styleframes")).status, "done");
  looksDiffer(film, { amber: TOKENS.dot, rose });
  const gate = await film.gate("styleframes", ...LOOKS);
  await film.ok("gate", "decide", gate.id, "approve", "--pick", "amber");
}

async function build(film: Film): Promise<void> {
  await expectStep(film, "build");
  film.write("7-build");
  // With no render of the new look the step is refused, and what the refusal says is run.
  const bare = await film.refused(4, "submit", "build");
  const [miss, ...rest] = bare.misses as { message: string }[];
  assert.ok(miss && rest.length === 0, JSON.stringify(bare));
  assert.doesNotMatch(miss.message, /grow/);
  const told = [...miss.message.matchAll(/framevise (cues build|render [\w-]+)/g)];
  assert.deepEqual(
    told.map((m) => m[1]),
    ["render split"],
  );
  await film.ok("cues", "build");
  assert.equal((await film.job("render", "split")).status, "done");
  // Still refused two approvals later, on a step with no gate.
  await movedCue(film, "build", "split", 2);
  // The cue table was written again, so, as assemble would, the step asks for the render again.
  assert.equal((await film.job("render", "split")).status, "done");
  assert.equal((await film.ok("submit", "build")).ok, true);
  await pickedOnceMore(film);
}

/**
 * With every scene built the owner sees the looks once more. Each step that wears the pick comes
 * back, the build too, though he keeps amber and nothing of the film changes.
 */
async function pickedOnceMore(film: Film): Promise<void> {
  await backToStyleframes(film, "#8c2f46");
  await askedAgain(film, "look");
  await submitted(film, "look");
  await expectStep(film, "beat");
  const paint = read(film, PAINT);
  await redo(film, "beat", 3, PAINT, uneven(paint), paint);
  const gate = await film.gate("beat");
  await film.ok("gate", "decide", gate.id, "approve");
  assert.equal((await film.refused(3, "submit", "assemble")).error, "out_of_order");
  await askedAgain(film, "build");
  await submitted(film, "build");
}

async function assembled(film: Film, session: Session): Promise<void> {
  await expectStep(film, "assemble");
  await makeFilm(film);

  // A video framevise did not make.
  const video = join(film.dir, "film/renders/walk-9x16.mp4");
  const own = join(session.root, "hand-made.mp4");
  execFileSync("ffmpeg", [
    ...["-v", "error", "-f", "lavfi", "-i", "color=c=black:s=1080x1920:r=30:d=4"],
    ...["-pix_fmt", "yuv420p", own],
  ]);
  renameSync(own, video);
  const forged = await film.refused(4, "submit", "assemble");
  assert.match(JSON.stringify(forged.misses), /walk-9x16\.mp4/);
  // As the refusal says: move it elsewhere, then assemble again.
  renameSync(video, own);
  assert.equal((await film.job("assemble")).status, "done");
  assert.equal((await film.ok("submit", "assemble")).ok, true);
}

async function critique(film: Film): Promise<void> {
  await expectStep(film, "critique");
  const empty = await film.refused(4, "submit", "critique");
  assert.match(JSON.stringify(empty.misses), /framevise check all.*critique\/judgement\.md/);
  const report = await film.ok("check", "all");
  const reports = report.reports as { kind: string; verdict: string; findings: Json[] }[];
  const failed = reports.flatMap(({ kind, verdict, findings }) =>
    verdict === "failed" || findings.some((f) => f.ok === false) ? [{ kind, findings }] : [],
  );
  assert.deepEqual(failed, []);
  // What a film this small, or any new film, leaves unjudged. Such a report says `ok: false`
  // while none of its findings does; any other kind that stops judging fails here.
  const unjudged = new Set(reports.flatMap((r) => (r.verdict === "passed" ? [] : [r.kind])));
  assert.deepEqual([...unjudged].sort(), [
    "continuity",
    "determinism",
    "fade-boxes",
    "joins",
    "picture",
  ]);
  console.log(
    `walk: check all ${report.verdict}, passed ${report.passed}, failed ${report.failed}, ` +
      `not judged ${report.notJudged}`,
  );
  // The refusal names what the judgement lacks of this report.
  mkdirSync(join(film.dir, "critique"), { recursive: true });
  const judgement = join(film.dir, "critique/judgement.md");
  writeFileSync(judgement, "walk-9x16.mp4 and walk-1x1.mp4: a dot grows, then two pieces.\n");
  const half = await film.refused(4, "submit", "critique");
  assert.ok(JSON.stringify(half.misses).includes(String(report.at)));
  appendFileSync(judgement, `Report ${report.at}. Not judged: ${[...unjudged].join(", ")}.\n`);
  const unscored = await film.refused(4, "submit", "critique");
  assert.match(JSON.stringify(unscored.misses), /rounds\/film\/0\.json is missing/);
  round(film, "film", 0, "split");
  assert.equal((await film.ok("submit", "critique")).ok, true);
}

async function finished(film: Film): Promise<void> {
  await expectStep(film, "film");
  const split = "beats/split/move.js";
  const move = read(film, split);
  await redo(film, "film", 1, split, lower(move, 20), move);
  const gate = await film.gate("film");
  await film.ok("gate", "decide", gate.id, "approve");
  await expectStep(film, "package");
  watch(film);
}

/**
 * The finished videos, looked at: 4 s of 30 fps, the amber dot for 2 s and then the mint pieces,
 * a few frames of each against the frames rendered in that format, and a tick 0.2 s into each
 * scene (its cue in `beat.json`), as loud as the ceiling `film.json` gives the mix.
 */
function watch(film: Film): void {
  const { sound } = JSON.parse(readFileSync(join(film.dir, "film.json"), "utf8")) as {
    sound: { mix: { maxDbtp: number } };
  };
  for (const [format, h] of [
    ["9x16", 1920],
    ["1x1", 1080],
  ] as const) {
    checkVideo(join(film.dir, `film/renders/walk-${format}.mp4`), {
      w: 1080,
      h,
      fps: 30,
      scenes: [
        { id: "grow", seconds: 2, colour: TOKENS.dot },
        { id: "split", seconds: 2, colour: TOKENS.piece },
      ],
      onsets: [0.2, 2.2],
      peakDb: sound.mix.maxDbtp,
      frames: (scene) => join(film.dir, ".fv/frames", scene, `${format}.noindex`),
    });
  }
}

/** The hash of every frame of the film, by its path under `.fv/frames`. */
function frames(film: Film, scenes = ["grow", "split"]): Record<string, string> {
  const found: Record<string, string> = {};
  for (const scene of scenes) {
    const folder = join(film.dir, ".fv/frames", scene);
    for (const path of readdirSync(folder, { recursive: true }).map(String).sort()) {
      if (!path.endsWith(".png")) continue;
      const bytes = readFileSync(join(folder, path));
      found[`${scene}/${path}`] = createHash("sha256").update(bytes).digest("hex");
    }
  }
  return found;
}

/**
 * The finished film's files in a second new film, rendered from nothing and without a kill: every
 * frame is byte for byte the first film's.
 */
async function again(first: Film, session: Session): Promise<void> {
  const second = await newFilm(session, "again");
  second.write("1-research");
  await submitted(second, "research");
  second.write("2-concept");
  const concept = await second.gate("concept", ...offered(second));
  await second.ok("gate", "decide", concept.id, "approve", "--pick", "grow");
  await second.ok("asset", "add", "--synth", "tick");
  for (const step of ["3-grey", "4-styleframes"]) second.write(step);
  cpSync(join(second.dir, "looks/amber/look"), join(second.dir, "beats/grow/look"), {
    recursive: true,
  });
  for (const step of ["6-beat", "7-build"]) second.write(step);
  await second.ok("cues", "build");
  assert.equal((await second.job("render", "all")).status, "done");

  const [was, is] = [frames(first), frames(second)];
  // 2 scenes of 2 s at 30 fps in 2 formats.
  assert.equal(Object.keys(was).length, 240);
  assert.deepEqual(is, was);
  const digest = createHash("sha256").update(JSON.stringify(was)).digest("hex").slice(0, 16);
  console.log(`walk: 240 frames, digest ${digest}`);
}
