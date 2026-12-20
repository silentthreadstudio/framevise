/**
 * The proof 3 run harness (T16): the hash map film rebuilt through the engine, run by hand on the
 * owner's Mac with the private lab. Every step writes under the run folder `FV_P3_RUN`; the lab
 * (`FV_HASHMAP_LAB`) is only read.
 *
 *   bun packages/engine/test/e2e/hashmap/harness.ts import
 *   bun packages/engine/test/e2e/hashmap/harness.ts render <masters|film> [--budget <s>]
 *   bun packages/engine/test/e2e/hashmap/harness.ts assemble <masters|film>
 *   bun packages/engine/test/e2e/hashmap/harness.ts check
 *   bun packages/engine/test/e2e/hashmap/harness.ts gate
 *
 * `import` runs `framevise import` into `<run>/film`, on an engine home of its own (`<run>/home`,
 * or `FV_P3_HOME`).
 * `render masters` re-renders the approved masters in software raster from copies of the lab's
 * beats, at the lab's pinned HyperFrames version (decision 44); `render film` renders the imported
 * film at its own pin, `readFilm(...).film.runners`. Each job is one chunk of one beat in one
 * format, run alone through the scheduler while the harness holds every slot of the lab's GPU lock.
 * Renders resume: a chunk already on disk is not rendered again. A render stops starting jobs when
 * its budget is spent and exits 3, so each call stays short; run it again until it exits 0.
 * `assemble masters` joins the software masters' picture; `assemble film` mixes each format through
 * the audio worker and assembles the deliverables. `check` runs the engine's AC5 checks (and the
 * blank-frame and cue-range checks) on the deliverables: there is no `framevise check` yet (M1).
 * `gate` submits the film stage and opens its gate for the owner, printing the page's url.
 */
import { execFile } from "node:child_process";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { BeatFilm, FormatId } from "@framevise/spec";
import {
  type CheckReport,
  checkBlank,
  checkCueRange,
  checkJoins,
  checkLength,
  checkLoudness,
  checkPicture,
  checkSync,
  type FormatFiles,
} from "../../../src/checks/index.ts";
import { buildCues } from "../../../src/cues/index.ts";
import { type FilmFolder, readFilm } from "../../../src/film/index.ts";
import { createScheduler, frameFile, hyperframesRunner } from "../../../src/jobs/index.ts";
import { openJournal } from "../../../src/journal/index.ts";
import { readManifest } from "../../../src/manifest/index.ts";
import { assemble, type BeatRender, mixJob, runMix } from "../../../src/media/index.ts";
import { holdGpu } from "./gpu-lock.ts";
import { FORMATS, labPin, publishedJoins, type RenderJob, renderJobs } from "./plan.ts";

const REPO = resolve(import.meta.dirname, "..", "..", "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "main.ts");
const WORKER = join(REPO, "workers", "audio");

/** The beat folder parts a software master render leaves out: media the lab made, and scratch. */
const SKIP = new Set(["renders", "preview", "node_modules", "__pycache__", ".DS_Store"]);

/** AC5's loudness on the deliverable: -16.0 ± 0.5 LUFS, at most -2.0 dBTP. */
const LOUDNESS = { target: -16, maxDbtp: -2 };

/** How long a render waits after letting go of the GPU lock, so a lab job can take its turn. */
const LAB_TURN_MS = 1500;

type Target = "masters" | "film";

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`set ${name}`);
  return resolve(value);
}

const run = () => env("FV_P3_RUN");
const lab = () => env("FV_HASHMAP_LAB");
const filmDir = () => join(run(), "film");
/**
 * The engine home: `<run>/home`, or `FV_P3_HOME` when the run folder is too deep for the engine's
 * socket path (macOS allows 103 bytes); a short symlink to `<run>/home` keeps the journal there.
 */
const home = () => (process.env.FV_P3_HOME ? resolve(process.env.FV_P3_HOME) : join(run(), "home"));

/** The imported film, which must be cut from beats. */
function imported(): FilmFolder & { film: BeatFilm } {
  const folder = readFilm(filmDir());
  if (!("beats" in folder.film)) throw new Error("the imported film is not cut from beats");
  return folder as FilmFolder & { film: BeatFilm };
}

/** `framevise <args> --json` on the run's engine home; the engine is left running. */
function framevise(args: string[]): Promise<{ code: number; out: string }> {
  const childEnv: NodeJS.ProcessEnv = { ...process.env, FRAMEVISE_HOME: home() };
  delete childEnv.FRAMEVISE_ENGINE;
  return new Promise((done) =>
    execFile(
      process.execPath,
      [CLI, ...args, "--json"],
      { env: childEnv, maxBuffer: 1 << 24 },
      (error, stdout, stderr) =>
        done({
          code: error ? Number((error as { code?: unknown }).code ?? 1) : 0,
          out: `${stdout}${stderr}`,
        }),
    ),
  );
}

async function importFilm(): Promise<number> {
  if (existsSync(join(filmDir(), "film.json"))) {
    console.log(`already imported: ${filmDir()}`);
    return 0;
  }
  const { code, out } = await framevise(["import", lab(), "--film", filmDir()]);
  console.log(out);
  return code;
}

/** The software masters' beats: the lab's beat folders, copied once without their media. */
function masterBeats(film: BeatFilm): (beat: string) => string {
  const to = (beat: string) => join(run(), "masters-sw", "beats", beat);
  for (const ref of film.beats) {
    if (existsSync(to(ref.id))) continue;
    cpSync(join(lab(), "beats", ref.id), to(ref.id), {
      recursive: true,
      filter: (src) => !SKIP.has(basename(src)),
    });
  }
  return to;
}

function jobsFor(target: Target): RenderJob[] {
  const { dir, film } = imported();
  const frames = (beat: string, format: FormatId) =>
    join(run(), "frames", target, `${beat}-${format}`);
  if (target === "film") {
    return renderJobs(film, film.runners, (beat) => join(dir, "beats", beat), frames);
  }
  const pin = labPin(
    lab(),
    film.beats.map((b) => b.id),
  );
  return renderJobs(film, pin, masterBeats(film), frames);
}

/** The folder the runner writes a job's frames to. */
const folderOf = (job: RenderJob) => `${job.input.frames}.noindex`;

function rendered(job: RenderJob): boolean {
  for (let f = job.input.from; f < job.input.to; f++) {
    if (!existsSync(join(folderOf(job), frameFile(f)))) return false;
  }
  return true;
}

async function render(target: Target, budgetS: number): Promise<number> {
  const deadline = Date.now() + budgetS * 1000;
  const jobs = jobsFor(target);
  const todo = jobs.filter((j) => !rendered(j));
  console.log(
    `${target}: ${jobs.length - todo.length} of ${jobs.length} jobs on disk, at hyperframes ${jobs[0]?.input.runners.hyperframes}`,
  );
  if (todo.length === 0) return 0;
  const journal = openJournal(join(run(), "jobs", "journal.sqlite"));
  const scheduler = createScheduler({
    journal,
    runners: [hyperframesRunner()],
    machine: { memBudgetGb: 11 },
  });
  try {
    for (const [i, job] of todo.entries()) {
      const left = deadline - Date.now();
      if (left <= 0) {
        console.log(`budget spent: ${todo.length - i} jobs left`);
        return 3;
      }
      const what = `${job.beat} ${job.format} [${job.input.from}, ${job.input.to})`;
      let release: () => void;
      try {
        release = await holdGpu({ waitMs: left });
      } catch (e) {
        console.log(`${what}: ${(e as Error).message}; ${todo.length - i} jobs left`);
        return 3;
      }
      const started = Date.now();
      try {
        const { job: done } = await scheduler.submit({
          film: "hashmap",
          kind: "hyperframes",
          input: job.input,
        }).done;
        if (done.status !== "done") {
          console.log(`${what}: ${done.status}: ${done.reason ?? "no reason"}`);
          return 1;
        }
      } finally {
        release();
      }
      console.log(`${what}: ${((Date.now() - started) / 1000).toFixed(1)} s`);
      // The lab's lock polls once a second: give a waiting lab job the slots before taking them back.
      await new Promise((resolve) => setTimeout(resolve, LAB_TURN_MS));
    }
    return 0;
  } finally {
    await scheduler.close();
    journal.close();
  }
}

/** Each format's beat renders, as frame folders numbered from the beat's first frame. */
function rendersOf(target: Target, film: BeatFilm, format: FormatId): Record<string, BeatRender> {
  return Object.fromEntries(
    film.beats.map((b) => [
      b.id,
      { frames: join(run(), "frames", target, `${b.id}-${format}.noindex`), start: 0 },
    ]),
  );
}

async function assembleTarget(target: Target): Promise<number> {
  const { dir, film, beats, words } = imported();
  const { table, issues } = buildCues({ film, beats, words });
  if (issues.length > 0)
    throw new Error(`the film's cues did not resolve: ${JSON.stringify(issues)}`);
  if (target === "masters") {
    const renders = Object.fromEntries(FORMATS.map((f) => [f, rendersOf("masters", film, f)]));
    const { files } = await assemble({
      film,
      renders,
      cues: table,
      out: join(run(), "masters-sw"),
    });
    for (const a of files) console.log(`${a.format}: ${a.file} (${a.frames} frames, no sound)`);
    return 0;
  }
  const assets = Object.fromEntries(
    readManifest(dir).map((a) => [a.id, join(dir, a.files[0]?.path ?? "")]),
  );
  for (const format of FORMATS) {
    const outDir = join(run(), "mix", format);
    const plan = { film, beats, table, assets, deliverable: "film" as const, format, outDir };
    const mix = await runMix(await mixJob(`p3-mix-${format}`, plan), {
      worker: WORKER,
      dir: outDir,
    });
    console.log(
      `${format} mix: ${mix.lufs} LUFS, ${mix.dbtp} dBTP (target ${mix.targetLufs}), flags [${mix.flags.join(", ")}]`,
    );
    const { files } = await assemble({
      film,
      renders: { [format]: rendersOf("film", film, format) },
      mix: mix.mix,
      cues: table,
      out: join(run(), "out"),
    });
    for (const a of files) console.log(`${a.format}: ${a.file} (${a.frames} frames)`);
  }
  return 0;
}

/** A report as text: its verdict, then each finding. */
function text(r: CheckReport, label: string = r.kind): string {
  const mark = (ok: boolean | null) => (ok === null ? "--  " : ok ? "ok  " : "FAIL");
  return `[${label}] ${r.ok ? "PASS" : "FAIL"}\n${r.findings
    .map((f) => `  ${mark(f.ok)} ${f.format ?? ""} ${f.subject}: ${f.message}`)
    .join("\n")}`;
}

async function check(): Promise<number> {
  const { film, beats, words } = imported();
  const { table } = buildCues({ film, beats, words });
  const byFormat = (path: (f: FormatId) => string) =>
    Object.fromEntries(FORMATS.map((f) => [f, path(f)])) as FormatFiles;
  const files = byFormat((f) => join(run(), "out", `hashmap-${f}.mp4`));
  const pairs = (reference: (f: FormatId) => string) =>
    Object.fromEntries(
      FORMATS.map((f) => [f, { candidate: files[f] as string, reference: reference(f) }]),
    );
  const edl = readFileSync(join(lab(), "film", "edl.md"), "utf8");
  const required: [string, CheckReport][] = [
    ["length", await checkLength({ film, files })],
    ["sync", checkSync({ film, table, words })],
    ["cue-range", checkCueRange({ film, table })],
    [
      "loudness",
      await checkLoudness({ files: Object.values(files) as string[], limits: LOUDNESS }),
    ],
    ["joins", await checkJoins({ files, published: publishedJoins(edl) })],
    ["blank", await checkBlank({ film, files })],
    [
      "picture (against the software masters, decision 44)",
      await checkPicture({ pairs: pairs((f) => join(run(), "masters-sw", `hashmap-${f}.mp4`)) }),
    ],
  ];
  const info: [string, CheckReport][] = [
    [
      "picture (against the approved GPU masters, for information)",
      await checkPicture({
        pairs: pairs((f) => join(lab(), "film", "renders", `hashmap-${f}.mp4`)),
      }),
    ],
  ];
  const lines = [
    "The engine's AC5 checks, run by the harness; the framevise check command does not exist yet (M1).",
    ...required.map(([label, r]) => text(r, label)),
    ...info.map(([label, r]) => text(r, label)),
  ];
  const ok = required.every(([, r]) => r.ok);
  const picture = required.at(-1)?.[1];
  if (picture && !picture.ok) {
    lines.push(
      "The picture misses the floor. Fallback, NOT taken: assemble from the existing beat renders.",
    );
  }
  lines.push(ok ? "AC5: PASS" : "AC5: FAIL");
  console.log(lines.join("\n"));
  writeFileSync(join(run(), "checks.json"), `${JSON.stringify({ required, info, ok }, null, 2)}\n`);
  return ok ? 0 : 1;
}

async function gate(): Promise<number> {
  const submitted = await framevise(["submit", "film", "--film", filmDir()]);
  console.log(submitted.out);
  if (submitted.code !== 0) return submitted.code;
  const opened = await framevise(["gate", "open", "film", "--film", filmDir()]);
  console.log(opened.out);
  return opened.code;
}

async function main(argv: string[]): Promise<number> {
  const [command, target, ...rest] = argv;
  const isTarget = (t: string | undefined): t is Target => t === "masters" || t === "film";
  if (command === "import") return importFilm();
  if (command === "render" && isTarget(target)) {
    const at = rest.indexOf("--budget");
    return render(target, at < 0 ? 480 : Number(rest[at + 1]));
  }
  if (command === "assemble" && isTarget(target)) return assembleTarget(target);
  if (command === "check") return check();
  if (command === "gate") return gate();
  console.error(
    "usage: harness.ts import | render <masters|film> [--budget <s>] | assemble <masters|film> | check | gate",
  );
  return 2;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
