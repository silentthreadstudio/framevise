/**
 * The proof 3 run harness (T16): the hash map film rebuilt through the engine, run by hand on the
 * owner's Mac with the private lab. Every step writes under the run folder `FV_P3_RUN`; the lab
 * (`FV_HASHMAP_LAB`) is only read.
 *
 *   bun packages/engine/test/e2e/hashmap/harness.ts import
 *   bun packages/engine/test/e2e/hashmap/harness.ts render <masters|film> [--budget <s>]
 *   bun packages/engine/test/e2e/hashmap/harness.ts bank <masters|film> [--max <n>]
 *   bun packages/engine/test/e2e/hashmap/harness.ts assemble <masters|film> [--format <id>]
 *   bun packages/engine/test/e2e/hashmap/harness.ts check
 *   bun packages/engine/test/e2e/hashmap/harness.ts place
 *   bun packages/engine/test/e2e/hashmap/harness.ts gate
 *
 * `import` runs `framevise import` into `<run>/film`, on an engine home of its own (`<run>/home`,
 * or `FV_P3_HOME`).
 * `render masters` re-renders the approved masters in software raster from copies of the lab's
 * beats, at the lab's pinned HyperFrames version (decision 44); `render film` renders the imported
 * film at its own pin, `readFilm(...).film.runners`. Each job is one chunk of one beat in one
 * format, run one at a time through the scheduler, each holding one slot of the lab's GPU lock.
 * Renders resume: a chunk already on disk is not rendered again. A render stops starting jobs when
 * its budget is spent and exits 3, so each call stays short; run it again until it exits 0. It
 * stops (exit 4) when the disk has under 10 GB free. A job waits for the engine's headroom (load and
 * free memory) before it takes a lock slot, so a paused job never sits on one, and a job still
 * running two minutes after the budget is cancelled; either way the call exits 3.
 * A beat's frames are banked once all of them are on disk, by `render` as it goes or by `bank`
 * (smallest beat first, at most `--max` per call): encoded to one lossless x264 4:4:4 video, checked against its PNGs (frame
 * count, size, SSIM of every frame, logged to `<run>/bank/bank.jsonl` for the proof), and only then
 * are its PNGs deleted. A banked beat counts as rendered, and assembly reads its video.
 * `assemble masters` joins the software masters' picture; `assemble film` mixes each format through
 * the audio worker and assembles the deliverables. `check` runs the engine's AC5 checks (and the
 * blank-frame and cue-range checks) on the deliverables: there is no `framevise check` yet (M1).
 * `place` runs only the beat-placement check, which `check` also runs: each beat of each
 * deliverable against the lab's own render of that beat.
 * `gate` submits the film stage and opens its gate for the owner, printing the page's url.
 */
import { execFile } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { type BeatFilm, type FormatId, HyperframesRunners } from "@framevise/spec";
import {
  type CheckReport,
  checkBlank,
  checkCueRange,
  checkJoins,
  checkLength,
  checkLoudness,
  checkPicture,
  checkSync,
  type Finding,
  type FormatFiles,
  type PublishedJoin,
} from "../../../src/checks/index.ts";
import { buildCues } from "../../../src/cues/index.ts";
import { type FilmFolder, readFilm } from "../../../src/film/index.ts";
import {
  createScheduler,
  DEFAULT_HEADROOM,
  frameFile,
  hyperframesRunner,
  pauseReason,
  readMachineLoad,
} from "../../../src/jobs/index.ts";
import { openJournal } from "../../../src/journal/index.ts";
import { readManifest } from "../../../src/manifest/index.ts";
import {
  assemble,
  type BeatRender,
  joins,
  localExec,
  mixJob,
  probe,
  runMix,
} from "../../../src/media/index.ts";
import { holdGpu } from "./gpu-lock.ts";
import {
  beatFrames,
  bestOffset,
  FORMATS,
  type LabFormat,
  labPin,
  PLACEMENT_FLOOR,
  PLACEMENT_OFFSETS,
  placedAtZero,
  publishedJoins,
  type RenderJob,
  renderJobs,
  unjudgedBeats,
} from "./plan.ts";

const REPO = resolve(import.meta.dirname, "..", "..", "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "main.ts");
const WORKER = join(REPO, "workers", "audio");

/** The beat folder parts a software master render leaves out: media the lab made, and scratch. */
const SKIP = new Set(["renders", "preview", "node_modules", "__pycache__", ".DS_Store"]);

/** AC5's loudness on the deliverable: -16.0 ± 0.5 LUFS, at most -2.0 dBTP. */
const LOUDNESS = { target: -16, maxDbtp: -2 };

/** How long a render waits after letting go of the GPU lock, so a lab job can take its turn. */
const LAB_TURN_MS = 1500;

/**
 * A banked beat's encode: lossless x264 (qp 0) in 4:4:4. A lossy one (crf 10) lost up to 0.009 SSIM
 * on the paper grain, most of AC5's margin.
 */
const BANK_ENCODE = ["-c:v", "libx264", "-qp", "0", "-preset", "medium", "-pix_fmt", "yuv444p"];
/** The lowest SSIM any frame of a banked beat may have against its PNGs; under it they are kept. */
const BANK_FLOOR = 0.995;
/** How long past its budget a render lets a started job run before it cancels it. */
const JOB_GRACE_MS = 120_000;
/** Renders stop when the disk has less free than this (the owner's call). */
const MIN_FREE_GB = 10;
/** The beat-placement check compares every this many frames. */
const PLACEMENT_STEP = 3;
const PLACEMENT = "beat placement (against the lab's beat renders)";

/** A check's report; the harness's own beat-placement check is not one of the engine's kinds. */
type Report = Omit<CheckReport, "kind"> & { kind: CheckReport["kind"] | "placement" };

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

/** Where a beat's frames are rendered, before the runner adds `.noindex`. */
const framesDir = (target: Target, beat: string, format: FormatId) =>
  join(run(), "frames", target, `${beat}-${format}`);
/** A beat's banked video. */
const bankFile = (target: Target, beat: string, format: FormatId) =>
  join(run(), "bank", target, `${beat}-${format}.mp4`);

/** Free disk space where the run writes, in GB. */
function freeGb(): number {
  const s = statfsSync(run());
  return (s.bavail * s.bsize) / 1e9;
}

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
  const frames = (beat: string, format: FormatId) => framesDir(target, beat, format);
  if (target === "film") {
    return renderJobs(
      film,
      HyperframesRunners.parse(film.runners),
      (beat) => join(dir, "beats", beat),
      frames,
    );
  }
  const pin = labPin(
    lab(),
    film.beats.map((b) => b.id),
  );
  return renderJobs(film, pin, masterBeats(film), frames);
}

/** The folder the runner writes a job's frames to. */
const folderOf = (job: RenderJob) => `${job.input.frames}.noindex`;

function rendered(target: Target, job: RenderJob): boolean {
  if (existsSync(bankFile(target, job.beat, job.format))) return true;
  for (let f = job.input.from; f < job.input.to; f++) {
    if (!existsSync(join(folderOf(job), frameFile(f)))) return false;
  }
  return true;
}

/**
 * Waits, holding no lock, until the engine's headroom lets heavy jobs run: undefined then, or the
 * reason they are paused when the deadline comes first.
 */
async function headroom(deadline: number): Promise<string | undefined> {
  for (;;) {
    const why = pauseReason(await readMachineLoad(), DEFAULT_HEADROOM);
    if (!why || Date.now() + DEFAULT_HEADROOM.recheckMs > deadline) return why;
    await new Promise((resolve) => setTimeout(resolve, DEFAULT_HEADROOM.recheckMs));
  }
}

async function render(target: Target, budgetS: number): Promise<number> {
  const deadline = Date.now() + budgetS * 1000;
  const jobs = jobsFor(target);
  const todo = jobs.filter((j) => !rendered(target, j));
  console.log(
    `${target}: ${jobs.length - todo.length} of ${jobs.length} jobs on disk, at hyperframes ${jobs[0]?.input.runners.hyperframes}`,
  );
  if (todo.length === 0) return 0;
  const { film } = imported();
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
      if (freeGb() < MIN_FREE_GB) {
        console.log(`only ${freeGb().toFixed(1)} GB free, under ${MIN_FREE_GB}: stopped`);
        return 4;
      }
      const what = `${job.beat} ${job.format} [${job.input.from}, ${job.input.to})`;
      const paused = await headroom(deadline);
      if (paused) {
        console.log(`${what}: ${paused} until the budget ran out; ${todo.length - i} jobs left`);
        return 3;
      }
      let release: () => void;
      try {
        release = await holdGpu({ waitMs: Math.max(1, deadline - Date.now()) });
      } catch (e) {
        console.log(`${what}: ${(e as Error).message}; ${todo.length - i} jobs left`);
        return 3;
      }
      const started = Date.now();
      try {
        const signal = AbortSignal.timeout(deadline + JOB_GRACE_MS - Date.now());
        const { job: done } = await scheduler.submit(
          { film: "hashmap", kind: "hyperframes", input: job.input },
          { signal },
        ).done;
        if (done.status === "cancelled") {
          console.log(
            `${what}: cancelled ${JOB_GRACE_MS / 1000} s past the budget; ${todo.length - i} jobs left`,
          );
          return 3;
        }
        if (done.status !== "done") {
          console.log(`${what}: ${done.status}: ${done.reason ?? "no reason"}`);
          return 1;
        }
      } finally {
        release();
      }
      console.log(`${what}: ${((Date.now() - started) / 1000).toFixed(1)} s`);
      await bankBeat(target, film, job.beat, job.format);
      // The lab's lock polls once a second: give a waiting lab job the slot before taking it back.
      await new Promise((resolve) => setTimeout(resolve, LAB_TURN_MS));
    }
    return 0;
  } finally {
    await scheduler.close();
    journal.close();
  }
}

async function ffmpeg(args: string[]): Promise<void> {
  const exit = await localExec(["ffmpeg", "-v", "error", "-y", ...args]);
  if (exit.code !== 0 || exit.error) {
    throw new Error(`ffmpeg ${args.join(" ")}: ${exit.error ?? exit.stderr.trim()}`);
  }
}

const megabytes = (bytes: number) => Math.round(bytes / 1e5) / 10;

/**
 * Banks a beat whose frames are all on disk (see the module comment); false when some are not.
 * A video that fails its check is removed and the PNGs are kept.
 */
async function bankBeat(
  target: Target,
  film: BeatFilm,
  beat: string,
  format: FormatId,
): Promise<boolean> {
  const out = bankFile(target, beat, format);
  if (existsSync(out)) return true;
  const folder = `${framesDir(target, beat, format)}.noindex`;
  const { frames } = beatFrames(film, beat);
  for (let f = 0; f < frames; f++) if (!existsSync(join(folder, frameFile(f)))) return false;
  mkdirSync(dirname(out), { recursive: true });
  const part = `${out}.part.mp4`;
  const stats = `${out}.ssim.txt`;
  const pngs = ["-framerate", String(film.fps), "-start_number", "0"];
  const pattern = join(folder, "frame_%06d.png");
  await ffmpeg([...pngs, "-i", pattern, "-frames:v", String(frames), ...BANK_ENCODE, part]);
  await ffmpeg([
    ...["-i", part, ...pngs, "-i", pattern],
    ...["-lavfi", `[0:v][1:v]ssim=stats_file=${stats}`, "-f", "null", "-"],
  ]);
  const scores = [...readFileSync(stats, "utf8").matchAll(/All:([\d.]+)/g)].map((m) =>
    Number(m[1]),
  );
  rmSync(stats);
  const min = Math.min(...scores);
  const v = (await probe(part)).video;
  const size = film.formats[format];
  const pngBytes = readdirSync(folder).reduce((sum, f) => sum + statSync(join(folder, f)).size, 0);
  const record = {
    target,
    beat,
    format,
    frames,
    video: { frames: v?.frames, w: v?.w, h: v?.h },
    ssim: {
      compared: scores.length,
      mean: scores.reduce((a, b) => a + b, 0) / scores.length,
      min,
      minAt: scores.indexOf(min),
    },
    pngMb: megabytes(pngBytes),
    bankMb: megabytes(statSync(part).size),
    ok:
      v?.frames === frames &&
      v.w === size?.w &&
      v.h === size?.h &&
      scores.length === frames &&
      min >= BANK_FLOOR,
  };
  appendFileSync(join(run(), "bank", "bank.jsonl"), `${JSON.stringify(record)}\n`);
  console.log(
    `banked ${target} ${beat} ${format}: ${record.ok ? "ok" : "FAILED, PNGs kept"}; ${frames} frames, ${record.pngMb} MB of PNG to ${record.bankMb} MB, SSIM mean ${record.ssim.mean.toFixed(5)}, min ${min.toFixed(5)} at frame ${record.ssim.minAt}`,
  );
  if (!record.ok) {
    rmSync(part);
    throw new Error(`${target} ${beat} ${format}: the banked video failed its check`);
  }
  renameSync(part, out);
  rmSync(folder, { recursive: true, force: true });
  return true;
}

/** Banks the target's beats whose frames are all on disk, smallest first, at most `max` of them. */
async function bank(target: Target, max = Number.POSITIVE_INFINITY): Promise<number> {
  const { film } = imported();
  const all = FORMATS.flatMap((format) =>
    film.beats.map((b) => ({ beat: b.id, format, frames: beatFrames(film, b.id).frames })),
  ).sort((a, b) => a.frames - b.frames);
  let banked = 0;
  let now = 0;
  for (const { beat, format } of all) {
    if (existsSync(bankFile(target, beat, format))) banked++;
    else if (now < max && (await bankBeat(target, film, beat, format))) {
      banked++;
      now++;
    }
  }
  console.log(`${target}: ${banked} of ${all.length} beats banked; ${freeGb().toFixed(1)} GB free`);
  return 0;
}

/** Each format's beat renders: the banked video, else the frame folder. */
function rendersOf(target: Target, film: BeatFilm, format: FormatId): Record<string, BeatRender> {
  return Object.fromEntries(
    film.beats.map((b) => {
      const video = bankFile(target, b.id, format);
      const render: BeatRender = existsSync(video)
        ? { video }
        : { frames: `${framesDir(target, b.id, format)}.noindex`, start: 0 };
      return [b.id, render];
    }),
  );
}

/** Assembles the target in `formats` (one per call keeps a call under the time limit). */
async function assembleTarget(target: Target, formats: FormatId[]): Promise<number> {
  const { dir, film, beats, words } = imported();
  const { table, issues } = buildCues({ film, beats, words });
  if (issues.length > 0)
    throw new Error(`the film's cues did not resolve: ${JSON.stringify(issues)}`);
  if (target === "masters") {
    const renders = Object.fromEntries(formats.map((f) => [f, rendersOf("masters", film, f)]));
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
  for (const format of formats) {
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
function text(r: Report, label: string = r.kind): string {
  const mark = (ok: boolean | null) => (ok === null ? "--  " : ok ? "ok  " : "FAIL");
  return `[${label}] ${r.ok ? "PASS" : "FAIL"}\n${r.findings
    .map((f) => `  ${mark(f.ok)} ${f.format ?? ""} ${f.subject}: ${f.message}`)
    .join("\n")}`;
}

/** The three deliverables. */
const deliverables = () =>
  Object.fromEntries(FORMATS.map((f) => [f, join(run(), "out", `hashmap-${f}.mp4`)])) as Record<
    LabFormat,
    string
  >;

/**
 * Mean SSIM of every third frame of `frames` frames of `file` from frame `from`, scaled to `size`,
 * against `reference` from frame `refFrom`.
 */
async function spanSsim(
  file: string,
  reference: string,
  size: { w: number; h: number },
  fps: number,
  span: { from: number; refFrom: number; frames: number },
): Promise<number> {
  const dir = mkdtempSync(join(tmpdir(), "fv-p3-place-"));
  try {
    const stats = join(dir, "ssim.txt");
    // Seeking half a frame early makes frame k the first one decoded.
    const at = (k: number) => (k === 0 ? "0" : ((k - 0.5) / fps).toFixed(6));
    const pick = `setpts=PTS-STARTPTS,select=not(mod(n\\,${PLACEMENT_STEP}))`;
    await ffmpeg([
      ...["-ss", at(span.from), "-i", file, "-ss", at(span.refFrom), "-i", reference],
      "-lavfi",
      `[0:v]scale=${size.w}:${size.h}:flags=area,${pick}[a];[1:v]${pick}[b];[a][b]ssim=stats_file=${stats}`,
      ...["-frames:v", String(Math.ceil(span.frames / PLACEMENT_STEP)), "-f", "null", "-"],
    ]);
    const scores = [...readFileSync(stats, "utf8").matchAll(/All:([\d.]+)/g)].map((m) =>
      Number(m[1]),
    );
    return scores.length === 0 ? Number.NaN : scores.reduce((a, b) => a + b, 0) / scores.length;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Each beat of each deliverable against the lab's own render of that beat, moved up to two frames
 * either way. The software masters come out of the same `assemble`, so comparing with them cannot
 * show a beat out of order, a frame off at a cut or a wrong format root (verify r5, N3). The lab
 * rendered on the GPU, so the scores sit under 1; what is judged is that each beat matches best at
 * its own frames. A lab render the lab replaced at a smaller size is compared with the film scaled
 * down to it.
 */
async function checkPlacement(film: BeatFilm, files: Record<LabFormat, string>): Promise<Report> {
  const findings: Finding[] = [];
  const spans: { beat: string; judged: boolean }[] = [];
  for (const { id } of film.beats) {
    const { start, frames } = beatFrames(film, id);
    for (const format of FORMATS) {
      const subject = `${id} [${start}, ${start + frames})`;
      const reference = join(lab(), "beats", id, "renders", `${id}-${format}.mp4`);
      const size = existsSync(reference) ? (await probe(reference)).video : undefined;
      spans.push({ beat: id, judged: size !== undefined });
      if (!size) {
        findings.push({ ok: null, subject, format, message: `no lab render at ${reference}` });
        continue;
      }
      const scan: { offset: number; ssim: number }[] = [];
      for (const offset of PLACEMENT_OFFSETS) {
        const from = Math.max(0, start + offset);
        const refFrom = from - start - offset;
        const span = { from, refFrom, frames: frames - refFrom };
        scan.push({ offset, ssim: await spanSsim(files[format], reference, size, film.fps, span) });
      }
      const own = film.formats[format];
      const scaled =
        size.w === own?.w && size.h === own?.h
          ? ""
          : `; the lab render is ${size.w}x${size.h}, so the film is scaled to it`;
      const scores = scan.map((s) => `${s.offset}: ${s.ssim.toFixed(4)}`).join(", ");
      const best = bestOffset(scan);
      findings.push({
        ok: placedAtZero(scan),
        subject,
        format,
        message: `SSIM by frame offset ${scores} (best at ${best}, floor ${PLACEMENT_FLOOR} at 0)${scaled}`,
      });
    }
  }
  for (const beat of unjudgedBeats(spans)) {
    findings.push({
      ok: false,
      subject: beat,
      message: `no span of beat ${beat} was judged: the lab has no render of it in any format`,
    });
  }
  return { kind: "placement", ok: findings.every((f) => f.ok !== false), findings };
}

async function place(): Promise<number> {
  const r = await checkPlacement(imported().film, deliverables());
  console.log(text(r, PLACEMENT));
  return r.ok ? 0 : 1;
}

async function check(): Promise<number> {
  const { film, beats, words } = imported();
  const { table } = buildCues({ film, beats, words });
  const files: FormatFiles = deliverables();
  // The software masters are the picture's reference (the software-raster decision, D44). The
  // lab's GPU masters were replaced with 720p files on Dec 20, outside T16, so nothing is
  // compared with them (D71).
  const pairs = Object.fromEntries(
    FORMATS.map((f) => [
      f,
      { candidate: files[f] as string, reference: join(run(), "masters-sw", `hashmap-${f}.mp4`) },
    ]),
  );
  const edl = publishedJoins(readFileSync(join(lab(), "film", "edl.md"), "utf8"));
  // The joins are judged against the software masters' own, measured at the edit list's cuts (the
  // owner's call, D75): the edit list's table was measured on the GPU raster.
  const masters: Partial<Record<FormatId, PublishedJoin[]>> = {};
  for (const f of FORMATS) {
    const measured = await joins(
      pairs[f]?.reference as string,
      edl[f].map((j) => j.frame),
    );
    masters[f] = measured.map((m) => ({ frame: m.frame, pct: m.pct }));
  }
  const required: [string, Report][] = [
    ["length", await checkLength({ film, files })],
    ["sync", checkSync({ film, table, words })],
    ["cue-range", checkCueRange({ film, table })],
    [
      "loudness",
      await checkLoudness({ files: Object.values(files) as string[], limits: LOUDNESS }),
    ],
    [
      "joins (against the software masters' joins)",
      await checkJoins({ files, published: masters }),
    ],
    ["blank", await checkBlank({ film, files })],
    ["picture (against the software masters)", await checkPicture({ pairs })],
    [PLACEMENT, await checkPlacement(film, deliverables())],
  ];
  const info: [string, CheckReport][] = [
    [
      "joins (against the edit list's published table, GPU raster; for information)",
      await checkJoins({ files, published: edl }),
    ],
  ];
  const lines = [
    "The engine's AC5 checks, run by the harness; the framevise check command does not exist yet (M1).",
    ...required.map(([label, r]) => text(r, label)),
    ...info.map(([label, r]) => text(r, label)),
  ];
  const ok = required.every(([, r]) => r.ok);
  const picture = required.find(([, r]) => r.kind === "picture")?.[1];
  if (picture && !picture.ok) {
    lines.push(
      "The picture misses the floor. Fallback, NOT taken: assemble from the existing beat renders.",
    );
  }
  lines.push(ok ? "AC5: PASS" : "AC5: FAIL");
  console.log(lines.join("\n"));
  writeFileSync(
    join(run(), "checks.json"),
    `${JSON.stringify({ required, info, masters, ok }, null, 2)}\n`,
  );
  return ok ? 0 : 1;
}

/**
 * The imported film stands at its build step, and the engine takes the stages in order: build and
 * assemble are the harness's own work; critique has no critic's work in it, and is submitted only
 * to reach the film stage, whose gate the owner decides.
 */
const TO_FILM = ["build", "assemble", "critique", "film"];

async function gate(): Promise<number> {
  for (const step of TO_FILM) {
    const submitted = await framevise(["submit", step, "--film", filmDir()]);
    console.log(submitted.out);
    if (submitted.code !== 0) return submitted.code;
  }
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
  if (command === "bank" && isTarget(target)) {
    const at = rest.indexOf("--max");
    return bank(target, at < 0 ? undefined : Number(rest[at + 1]));
  }
  if (command === "assemble" && isTarget(target)) {
    const at = rest.indexOf("--format");
    const format = rest[at + 1] as LabFormat;
    if (at >= 0 && !FORMATS.includes(format)) throw new Error(`no format ${format}`);
    return assembleTarget(target, at < 0 ? FORMATS : [format]);
  }
  if (command === "check") return check();
  if (command === "place") return place();
  if (command === "gate") return gate();
  console.error(
    "usage: harness.ts import | render <masters|film> [--budget <s>] | bank <masters|film> [--max <n>] | assemble <masters|film> [--format <id>] | check | place | gate",
  );
  return 2;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
