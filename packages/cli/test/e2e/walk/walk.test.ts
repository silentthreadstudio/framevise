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
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { enginePaths } from "@framevise/engine/client";
import { under } from "./reaper.ts";
import {
  decideInRoom,
  type Film,
  type Json,
  newFilm,
  openSession,
  type Session,
} from "./session.ts";

const TOKENS = {
  ground: "#101a2b",
  dot: "#ffb347",
  piece: "#6ee7b7",
  words: "#ffffff",
  font: "sans-serif",
};
const LIMIT_MS = 15 * 60_000;
const skip = process.env.FV_WALK ? false : "renders for minutes: run bun run test:walk";

test("a new film is walked from new to the approved film", {
  skip,
  timeout: LIMIT_MS,
}, async () => {
  const started = Date.now();
  const session = openSession();
  let engine: number | undefined;
  try {
    const film = await newFilm(session, "walk");
    await research(film);
    await concept(film);
    await grey(film, session);
    await look(film);
    await styleframes(film);
    await hardest(film);
    await build(film);
    await assembled(film, session);
    await critique(film);
    await finished(film);
    await again(film, session);
    // Looked at before the cleanup, which would hide one: nothing of the killed engine's renderer,
    // or of any job, is still running. The engine's own command line does not name the folder.
    assert.deepEqual(under(session.root), [], "a job's process outlived the walk");
    engine = enginePid(session);
  } finally {
    const peak = session.peakKb();
    await session.close();
    console.log(
      `walk: ${((Date.now() - started) / 1000).toFixed(0)} s, ` +
        `peak disk ${(peak / 1024).toFixed(0)} MiB`,
    );
  }
  assert.equal(existsSync(session.root), false, "the walk's folder is left");
  assert.throws(() => process.kill(engine as number, 0), "the walk's engine is left");
  assert.deepEqual(under(session.root), [], "a process of the walk is left");
});

function enginePid(session: Session): number {
  const { lock } = enginePaths(session.home);
  return (JSON.parse(readFileSync(lock, "utf8")) as { pid: number }).pid;
}

const expectStep = async (film: Film, step: string) =>
  assert.equal((await film.ok("next")).step, step);

async function research(film: Film): Promise<void> {
  await expectStep(film, "research");
  // Out of order: the script step is three steps away.
  const early = await film.refused(3, "submit", "script");
  assert.equal(early.error, "out_of_order");
  film.write("1-research");
  const gate = await film.gate("research");
  assert.equal((await film.ok("gate", "wait", gate.id, "--max", "1")).status, "pending");
  await film.ok("gate", "decide", gate.id, "approve");
  assert.equal((await film.ok("gate", "wait", gate.id)).status, "decided");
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
}

/** Sound, frames and video of the whole film, as the step's brief asks. */
async function makeFilm(film: Film): Promise<void> {
  await film.ok("cues", "build");
  assert.equal((await film.job("render", "all")).status, "done");
  assert.equal((await film.job("mix")).status, "done");
  assert.equal((await film.job("assemble")).status, "done");
}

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

  await film.ok("cues", "build");
  await film.ok("check", "continuity");
  await film.ok("check", "reading-time");
  await killedMidRender(film, session);
  await makeFilm(film);
  const gate = await film.gate("script");
  await decideInRoom(gate.url, gate.id, { verdict: "approve" });
  assert.equal((await film.ok("gate", "wait", gate.id)).status, "decided");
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
  process.kill(enginePid(session), "SIGKILL");
  const cut = await asked;
  assert.equal(cut.code, 5, `the render outlived its engine: ${cut.stdout}`);
}

async function look(film: Film): Promise<void> {
  await expectStep(film, "look");
  film.write("4-look");
  // The stylesheet's palette and type, in the one field of film.json the look writes.
  film.edit<{ world: { tokens: Record<string, string> } }>("film.json", (f) => {
    f.world.tokens = TOKENS;
  });

  // After the grey film the look may move nothing.
  const beat = join(film.dir, "beats/grow/beat.json");
  const approved = readFileSync(beat, "utf8");
  film.edit<{ cues: { hit: { t: number } } }>("beats/grow/beat.json", (b) => {
    b.cues.hit.t = 0.8;
  });
  const moved = await film.refused(4, "submit", "look");
  assert.match(JSON.stringify(moved.misses), /hit.*scene 1.*later/);
  writeFileSync(beat, approved);
  // A new file in look/ is not movement.
  writeFileSync(join(film.dir, "beats/grow/look/extra.css"), "/* paint only */\n");

  const gate = await film.gate("look");
  await film.ok("gate", "decide", gate.id, "approve");
}

async function styleframes(film: Film): Promise<void> {
  await expectStep(film, "styleframes");
  film.write("5-styleframes");
  await film.ok("cues", "build");
  assert.equal((await film.job("render", "styleframes")).status, "done");
  const gate = await film.gate("styleframes");
  await film.ok("gate", "decide", gate.id, "approve");
}

async function hardest(film: Film): Promise<void> {
  await expectStep(film, "beat");
  film.write("6-beat");
  await film.ok("cues", "build");
  assert.equal((await film.job("render", "grow")).status, "done");
  assert.equal((await film.job("mix", "--beat", "grow")).status, "done");
  assert.equal((await film.job("assemble", "--beat", "grow")).status, "done");
  const gate = await film.gate("beat");
  await film.ok("gate", "decide", gate.id, "approve");
}

async function build(film: Film): Promise<void> {
  await expectStep(film, "build");
  film.write("7-build");
  await film.ok("cues", "build");
  assert.equal((await film.job("render", "split")).status, "done");
  assert.equal((await film.ok("submit", "build")).ok, true);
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
  assert.equal((await film.ok("submit", "critique")).ok, true);
}

async function finished(film: Film): Promise<void> {
  await expectStep(film, "film");
  const gate = await film.gate("film");
  await film.ok("gate", "decide", gate.id, "approve");
  await expectStep(film, "package");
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
  await second.ok("gate", "decide", (await second.gate("research")).id, "approve");
  second.write("2-concept");
  const concept = await second.gate("concept", ...offered(second));
  await second.ok("gate", "decide", concept.id, "approve", "--pick", "grow");
  await second.ok("asset", "add", "--synth", "tick");
  for (const step of ["3-grey", "5-styleframes", "6-beat", "7-build"]) second.write(step);
  await second.ok("cues", "build");
  assert.equal((await second.job("render", "all")).status, "done");

  const [was, is] = [frames(first), frames(second)];
  // 2 scenes of 2 s at 30 fps in 2 formats.
  assert.equal(Object.keys(was).length, 240);
  assert.deepEqual(is, was);
  const digest = createHash("sha256").update(JSON.stringify(was)).digest("hex").slice(0, 16);
  console.log(`walk: 240 frames, digest ${digest}`);
}
