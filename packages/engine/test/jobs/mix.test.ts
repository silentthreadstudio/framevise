/** The `mix` job: the parts and the mix are swapped in whole from one run, or left as they were. */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe } from "node:test";
import type { BeatFilm } from "@framevise/spec";
import { buildCues } from "../../src/cues/index.ts";
import { type MixJobInput, type MixJobOutput, mixRunner } from "../../src/jobs/mix.ts";
import { localExec } from "../../src/media/exec.ts";
import { SOUND_FILES } from "../../src/media/sound.ts";
import { beat, beatRef, film } from "../cues/film.ts";
import { test } from "../helpers/deadline.ts";
import { scratch, tone } from "../media/fixtures.ts";

const tmp = scratch("fv-job-mix-");
const FOLDER = ".fv/sound/film/renders/cue-test-16x9";
const PARENT = ".fv/sound/film/renders";

/** A worker that writes each file as `text`, and reports the second effect as 2.5 dB too loud. */
const WORKER = `
import { readFileSync, writeFileSync } from "node:fs";
const [text, , job, , result] = process.argv.slice(2);
const { id, input } = JSON.parse(readFileSync(job, "utf8"));
const file = (name) => input.outDir + "/" + name + ".wav";
for (const name of ["voice", "music", "effects", "mix"]) writeFileSync(file(name), text);
if (text === "fail") process.exit(1);
const stems = { voice: file("voice"), music: file("music"), effects: file("effects") };
writeFileSync(result, JSON.stringify({ id, ok: true, credits: 0, output: {
  deliverable: "film", targetLufs: -16, lufs: -18, dbtp: -2, flags: ["target-lufs-missed"],
  samples: 1, sampleRate: 48000, mix: file("mix"), stems,
  tooLoud: [{ effect: 1, overDb: 2.5 }] } }));
`;

async function input(dir: string, unchanged = async () => {}): Promise<MixJobInput> {
  mkdirSync(join(dir, "sound"), { recursive: true });
  await tone(join(dir, "sound/click.wav"), 0.2);
  const tap = (id: string, t: number) => ({
    ...{ id, at: { t }, asset: "click", gainDb: 0, kind: "action" as const, what: id },
  });
  const spec: BeatFilm = film([beatRef("b1", 1)], {
    formats: ["16x9"],
    driver: { kind: "authored" },
  });
  const beats = { b1: beat("b1", { sfx: [tap("first", 0.1), tap("second", 0.5)] }) };
  const { table } = buildCues({ film: spec, beats, words: [] });
  const assets = { click: join(dir, "sound/click.wav") };
  const plan = { film: spec, beats, table, assets, deliverable: "film", format: "16x9" } as const;
  return { dir, folder: FOLDER, plan, sound: "hash", unchanged };
}

/** Runs the job with a worker that writes `text` into every file. */
function mix(of: MixJobInput, text: string) {
  const script = join(tmp.dir, "worker.mjs");
  writeFileSync(script, WORKER);
  const runner = mixRunner({
    command: (argv) => [process.execPath, script, text, ...argv.slice(argv.indexOf("mix") + 1)],
  });
  return runner.run(of, {
    job: "j1",
    signal: new AbortController().signal,
    exec: localExec,
    progress: () => {},
  } as unknown as Parameters<typeof runner.run>[1]);
}

const kept = (dir: string) =>
  SOUND_FILES.map((name) => readFileSync(join(dir, FOLDER, name), "utf8"));

describe("the mix job", () => {
  after(tmp.cleanup);

  test("puts the four files in place, lists them with their sound, and names loud effects", async () => {
    const dir = join(tmp.dir, "made");
    const { made, output } = await mix(await input(dir), "one");
    assert.deepEqual(kept(dir), ["one", "one", "one", "one"]);
    assert.deepEqual(
      made?.map((m) => [m.path, m.from]),
      SOUND_FILES.map((name) => [`${FOLDER}/${name}`, { sound: "hash" }]),
    );
    assert.deepEqual((output as MixJobOutput).tooLoud, [{ beat: "b1", id: "second", overDb: 2.5 }]);
  });

  test("leaves the old set whole when the worker fails or the sound changed meanwhile", async () => {
    const dir = join(tmp.dir, "kept");
    await mix(await input(dir), "old");
    await assert.rejects(mix(await input(dir), "fail"), /the mix worker/);
    const changed = await input(dir, async () => {
      throw new Error("the film's sound changed");
    });
    await assert.rejects(mix(changed, "new"), /sound changed/);
    assert.deepEqual(kept(dir), ["old", "old", "old", "old"]);
    assert.deepEqual(readdirSync(join(dir, PARENT)), ["cue-test-16x9"]);
  });

  test("clears what a stopped engine left beside the folder", async () => {
    const dir = join(tmp.dir, "left");
    for (const left of [".cue-test-16x9.dead.tmp", ".cue-test-16x9.dead.old"]) {
      mkdirSync(join(dir, PARENT, left), { recursive: true });
    }
    await mix(await input(dir), "one");
    assert.deepEqual(readdirSync(join(dir, PARENT)), ["cue-test-16x9"]);
  });

  test("asks for more memory for a longer film", async () => {
    const of = await input(join(tmp.dir, "memory"));
    const need = (dur: number) => {
      const spec = { ...of.plan.film, beats: [beatRef("b1", dur)] };
      const resources = mixRunner().resources;
      assert.equal(typeof resources, "function");
      return (resources as (i: unknown) => { memGb: number })({
        ...of,
        plan: { ...of.plan, film: spec },
      }).memGb;
    };
    assert.ok(need(600) > need(6));
    // One beat of a long film asks for its own length, not the film's.
    const two = { ...of.plan.film, beats: [beatRef("b1", 6), beatRef("b2", 600)] };
    const resources = mixRunner().resources as (i: unknown) => { memGb: number };
    const one = resources({ ...of, plan: { ...of.plan, film: two, beat: "b1" } }).memGb;
    assert.equal(one, need(6));
  });
});
