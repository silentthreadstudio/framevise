/**
 * What `submit build` and `submit critique` of a new film ask to find, so that neither step passes
 * with nothing done. Build: a render of every scene as its files are now. Critique: a check report
 * made on the present files, and a written judgement in `critique/` that names it, every format's
 * video, each kind it could not judge and each failed finding. Each refusal names every gap at once
 * and what to run. It reads only what the engine already records and keeps nothing of its own.
 */
import { lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, posix } from "node:path";
import { CheckSummary, Drew, type FormatId, type Miss, type Stage, VISIBLE } from "@framevise/spec";
import { CHECK_KINDS, CHECKS_VERSION, FORMAT_KINDS, find, readRecord } from "../checks/run.ts";
import { inside } from "../film/confine.ts";
import {
  ANIMATIC,
  CHECKS_REPORT,
  DELIVERABLE_RENDERS,
  FilmTooLarge,
  fileDigest,
  filmState,
} from "../film/fingerprint.ts";
import { GREY_GATE } from "../film/lock.ts";
import { LOOK_TEST } from "../film/look-test.ts";
import {
  beatRoots,
  contentHash,
  type Digests,
  engineWritten,
  framesStand,
  keptFrames,
  parts,
  pictureInputs,
} from "../film/picture.ts";
import { type FilmFolder, readFilm } from "../film/read.ts";
import { HYPERFRAMES_KIND } from "../jobs/index.ts";
import type { Journal } from "../journal/index.ts";
import { RefusalError } from "../process/index.ts";
import { REPORT_MAX_BYTES } from "./checks.ts";
import { cueMisses } from "./cues.ts";

/** The steps that are submitted only with evidence of their work. */
export const needsEvidence = (stage: Stage) => stage.id === "build" || stage.id === "critique";

/** The most of a judgement file that is read. */
export const JUDGEMENT_MAX_BYTES = 2 ** 20;
/** The most judgement files read, the most entries of `critique/` looked at to find them. */
export const JUDGEMENT_MAX_FILES = 20;
const JUDGEMENT_MAX_ENTRIES = 1000;
/** The most items of one kind a refusal lists by name. */
const LISTED = 10;
/** The most characters of failed findings a refusal lists; the report holds them all. */
const FINDINGS_LENGTH = 8000;

export interface Evidence {
  /** What is missing; none when the step may be submitted. */
  misses: Miss[];
  /** What is worth a look and refuses nothing. */
  remarks: string[];
}

interface Of {
  slug: string;
  dir: string;
}

/** Calls `then` with what the step's work lacks. */
export async function withEvidence<T>(
  journal: Journal,
  film: Of,
  stage: Stage,
  digests: Digests,
  then: (evidence: Evidence) => T,
): Promise<T> {
  let evidence: Evidence;
  try {
    const folder = readFilm(film.dir);
    evidence =
      stage.id === "build"
        ? await scenes(journal, film, folder, digests, cueMisses(film.dir, stage).length > 0)
        : { misses: await judgement(folder), remarks: [] };
  } catch (e) {
    if (!(e instanceof RefusalError) && typeof (e as { code?: unknown }).code !== "string") throw e;
    const own = e instanceof RefusalError ? e.body.misses : undefined;
    const misses = (own ?? [{ message: (e as Error).message }]).map(({ message }) => ({
      message: `${message}; fix it, then run framevise submit ${stage.id}`,
    }));
    evidence = { misses, remarks: [] };
  }
  return then(evidence);
}

/** `a`, `a and b`, `a, b and c`. */
const listed = (names: readonly string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** The first few of `items`, and how many more there are. */
const some = (items: readonly string[], between: string) =>
  items.length <= LISTED
    ? items.join(between)
    : `${items.slice(0, LISTED).join(between)} and ${items.length - LISTED} more`;

/** Every failed finding, or as many as fit and where the rest stand. */
function everyFinding(findings: readonly string[]): string {
  let length = 0;
  const past = findings.findIndex((f) => {
    length += f.length + 2;
    return length > FINDINGS_LENGTH;
  });
  if (past < 0) return findings.join("; ");
  return (
    `${findings.slice(0, past).join("; ")} and ${findings.length - past} more. All of them must ` +
    `be named, and every one stands in ${CHECKS_REPORT}, in each report's findings with "ok": false`
  );
}

/** The picture each scene's last done render drew, by `<scene> <format>`, among `jobs`. */
export function drawnPictures(jobs: ReturnType<Journal["jobs"]>) {
  const drawn = new Map<string, string>();
  for (const job of jobs) {
    if (job.kind !== HYPERFRAMES_KIND || job.status !== "done") continue;
    const of = Drew.safeParse(job.drew).data?.of;
    if (of) drawn.set(`${of.beat} ${of.format}`, of.picture);
  }
  return drawn;
}

/** What a scene's render is compared by, as `submit build` compares it. */
export const sceneWritten = (journal: Journal, film: Of) =>
  engineWritten(journal, film, new Set([LOOK_TEST.video, LOOK_TEST.strip]));

/**
 * The scenes surely still as the grey film had them: drawn in every format as the render that went
 * into the first grey film, which was made before there was a look. A later grey film may hold
 * finished scenes, so it says nothing of them. Where that cannot be told, no scene is named: the
 * grey film is not approved, or the look was submitted before it was.
 */
export async function greyScenes(
  journal: Journal,
  film: Of,
  digests: Digests,
): Promise<ReadonlySet<string>> {
  const still = new Set<string>();
  const gate = `${film.slug}.${GREY_GATE}`;
  const approved = journal
    .gates(film.slug)
    .some((g) => g.gate_id === gate && g.status === "decided" && g.decision.verdict === "approve");
  const first = journal
    .decisions(film.slug)
    .find((d) => d.gate_id === gate && d.decision.verdict === "approve");
  const looked =
    first !== undefined &&
    journal.submissions(film.slug).some((s) => s.stage.id === "look" && s.seq < first.seq);
  if (!approved || looked) return still;
  const jobs = journal.jobs(film.slug).filter((j) => j.status === "done");
  const assembled = jobs.findIndex((j) => j.made?.some((f) => f.path.startsWith(`${ANIMATIC}/`)));
  const grey = drawnPictures(jobs.slice(0, Math.max(0, assembled)));
  if (grey.size === 0) return still;
  const { dir, film: spec } = readFilm(film.dir);
  const written = sceneWritten(journal, film);
  const formats = Object.keys(spec.formats) as FormatId[];
  for (const listedPart of parts(spec)) {
    const part =
      "beats" in spec ? { ...listedPart, roots: beatRoots(dir, listedPart) } : listedPart;
    let same = 0;
    for (const format of formats) {
      const before = grey.get(`${part.id} ${format}`);
      if (before === undefined) break;
      const inputs = pictureInputs(dir, spec, part, format);
      if ((await contentHash(inputs, written, digests)) === before) same++;
    }
    if (same === formats.length) still.add(part.id);
  }
  return still;
}

/** A scene is rendered when its kept frames stand in every format, as `assemble` asks. */
async function scenes(
  journal: Journal,
  film: Of,
  { dir, film: spec }: FilmFolder,
  digests: Digests,
  /** A scene's `times.js` is not the film's: building the cues changes what draws the scenes. */
  staleCues: boolean,
): Promise<Evidence> {
  const grey = await greyScenes(journal, film, digests);
  const own = engineWritten(journal, film, new Set());
  const formats = Object.keys(spec.formats) as FormatId[];

  const undrawn: { id: string; formats: FormatId[]; standIns: string[] }[] = [];
  const asGrey: string[] = [];
  for (const listedPart of parts(spec)) {
    const part =
      "beats" in spec ? { ...listedPart, roots: beatRoots(dir, listedPart) } : listedPart;
    const missing: FormatId[] = [];
    const standIns: string[] = [];
    for (const format of formats) {
      const kept = await keptFrames(dir, spec, part, format, own, digests);
      if (!framesStand(kept)) {
        missing.push(format);
        standIns.push(...kept.standIns);
      }
    }
    if (missing.length > 0) undrawn.push({ id: part.id, formats: missing, standIns });
    else if (grey.has(part.id)) asGrey.push(part.id);
  }

  const remarks = asGrey.map(
    (id) =>
      `scene ${id} is drawn as it was in the approved grey film: if that is not by design, put ` +
      `the look on it before framevise assemble, then run framevise render ${id}`,
  );
  if (undrawn.length === 0) return { misses: [], remarks };
  const scene = "beats" in spec ? "scene" : "window";
  const which = undrawn.map((u) => `${scene} ${u.id} (${u.formats.join(", ")})`);
  // Cues are built only when they must be: rewriting a `times.js` makes a drawn scene stale.
  const commands = [
    ...(staleCues ? ["framevise cues build"] : []),
    ...(staleCues || undrawn.length > LISTED
      ? ["framevise render all"]
      : undrawn.map((u) => `framevise render ${u.id}`)),
    "framevise submit build",
  ];
  const fonts = [...new Set(undrawn.flatMap((u) => u.standIns))];
  const why =
    fonts.length > 0 ? ` Frames in a stand-in font do not count: ${some(fonts, "; ")}.` : "";
  const message =
    `the build is not rendered: there is no render of the files as they are now of ` +
    `${which.length > LISTED ? some(which, ", ") : listed(which)}.${why} Run ` +
    commands.join(", then ");
  return { misses: [{ message }], remarks };
}

/** Whether `text` holds `name` as a whole name, not as a piece of a longer one. */
export function names(text: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const whole = `(?<![\\p{L}\\p{N}_.-])${escaped}(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}_])`;
  return new RegExp(whole, "iu").test(text);
}

/**
 * What stands where the critique writes and cannot be written over: `critique/` when it is no folder
 * of the film's, which also keeps it from being read, else the report or the judgement.
 */
function inTheWay(dir: string): { folder?: string; files: string[] } {
  const at = (path: string) => lstatSync(posix.join(dir, path), { throwIfNoEntry: false });
  const said = (path: string, is: string) => `${path} is ${is}: move it elsewhere`;
  const folder = at("critique");
  if (folder && !folder.isDirectory()) {
    if (!folder.isSymbolicLink()) return { folder: said("critique", "not a folder"), files: [] };
    let outside = true;
    try {
      outside = !inside(realpathSync(dir), realpathSync(posix.join(dir, "critique")));
    } catch {}
    const link = outside ? "a link that leads outside the film folder" : "a link";
    return { folder: said("critique", link), files: [] };
  }
  const files: string[] = [];
  const report = at(CHECKS_REPORT);
  if (report && !report.isFile()) {
    files.push(said(CHECKS_REPORT, report.isSymbolicLink() ? "a link" : "not a file"));
  }
  if (at("critique/judgement.md")?.isDirectory()) {
    files.push(said("critique/judgement.md", "a folder"));
  }
  return { files };
}

/** The judgement files' text, and a sentence for each that cannot be read as one. */
function written(dir: string): { text: string; files: number; faults: string[] } {
  const found: string[] = [];
  let entries = 0;
  const walk = (folder: string) => {
    const at = posix.join(dir, folder);
    if (!statSync(at, { throwIfNoEntry: false })?.isDirectory()) return;
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (++entries > JUDGEMENT_MAX_ENTRIES || found.length > JUDGEMENT_MAX_FILES) return;
      if (entry.name.startsWith(".")) continue;
      const path = `${folder}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (/\.(md|txt)$/i.test(entry.name)) found.push(path);
    }
  };
  walk("critique");

  const texts: string[] = [];
  const faults: string[] = [];
  if (found.length > JUDGEMENT_MAX_FILES || entries > JUDGEMENT_MAX_ENTRIES) {
    faults.push(
      `critique/ holds more than ${JUDGEMENT_MAX_FILES} .md and .txt files, or more than ` +
        `${JUDGEMENT_MAX_ENTRIES} things: keep the judgement in one file and take the rest out`,
    );
    return { text: "", files: found.length, faults };
  }
  for (const path of found.sort()) {
    const read = readRecord(dir, path, JUDGEMENT_MAX_BYTES);
    if (!read) faults.push(`${path} is a link that leads nowhere`);
    else if ("why" in read) faults.push(`${path} ${read.why}`);
    else {
      let text: string | undefined;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(read.bytes);
      } catch {}
      if (text === undefined || text.includes("\0")) faults.push(`${path} is not text`);
      else if (!VISIBLE.test(text)) faults.push(`${path} is empty`);
      else texts.push(text);
    }
  }
  return { text: texts.join("\n"), files: found.length, faults };
}

/**
 * A sentence for each video that no check can judge and no report can match: found as the check
 * finds a file (`find`), so the two agree. One too large to read is judged by neither.
 */
function refusedVideos(dir: string, videos: readonly string[]): Map<string, string> {
  return new Map(
    videos.flatMap((video) => {
      const found = find(dir, video);
      if (!found || !("why" in found) || found.why.startsWith("is larger")) return [];
      const why = found.why.split(";")[0] as string;
      const said =
        `${video} ${why}, so it cannot be judged: move it elsewhere (framevise makes it again ` +
        "at the film step) or put the real file in its place";
      return [[video, said] as const];
    }),
  );
}

/** The check report when it was made on the present files; else why it does not count. */
async function report(
  { dir, film: spec }: FilmFolder,
  videos: readonly string[],
): Promise<CheckSummary | { why: string }> {
  const read = readRecord(dir, CHECKS_REPORT, REPORT_MAX_BYTES);
  if (!read) return { why: `there is no check report at ${CHECKS_REPORT}` };
  let stored: CheckSummary | undefined;
  if (!("why" in read)) {
    try {
      stored = CheckSummary.safeParse(JSON.parse(read.bytes.toString("utf8"))).data;
    } catch {}
  }
  if (!stored) return { why: `${CHECKS_REPORT} is not a check report that can be read` };

  const formats = Object.keys(spec.formats);
  const cells = new Set(stored.reports.map((r) => `${r.kind} ${r.format ?? ""}`));
  const all = CHECK_KINDS.every((kind) =>
    (FORMAT_KINDS.has(kind) ? formats : [""]).every((f) => cells.has(`${kind} ${f}`)),
  );
  if (!all) return { why: "the check report does not cover every kind and format" };

  // A film too large to read is judged in nothing: its cells hold no file and no film's print.
  let fingerprint = "0".repeat(64);
  let tooLarge = false;
  try {
    fingerprint = (await filmState(dir)).fingerprint;
  } catch (e) {
    if (!(e instanceof FilmTooLarge)) throw e;
    tooLarge = true;
  }
  const old = { why: "the check report was made on other files than the film has now" };
  if (stored.reports.some((r) => r.version !== CHECKS_VERSION || r.fingerprint !== fingerprint)) {
    return old;
  }
  for (const video of tooLarge ? [] : videos) {
    // As the check reads one: nothing `find` refuses is opened.
    const found = find(dir, video);
    if (found && "why" in found) continue;
    const now = found ? await fileDigest(found.file) : null;
    const judged = stored.reports.flatMap((r) => r.files.filter((f) => f.path === video));
    if ((now !== null && judged.length === 0) || judged.some((f) => f.sha256 !== now)) return old;
  }
  return stored;
}

/** What keeps the critique from being submitted, all of it in one sentence. */
async function judgement(folder: FilmFolder): Promise<Miss[]> {
  const { dir, film: spec } = folder;
  const blocked = inTheWay(dir);
  if (blocked.folder) {
    const message =
      `the critique is not done: ${blocked.folder}. Next, see to that, then run ` +
      "framevise submit critique";
    return [{ path: "critique/", message }];
  }
  const videos = Object.keys(spec.formats).map(
    (format) => `${DELIVERABLE_RENDERS}/${spec.id}-${format}.mp4`,
  );
  const checked = await report(folder, videos);
  const { text, files, faults } = written(dir);
  const refused = refusedVideos(dir, videos);

  const wanted = videos.map((v) => basename(v)).filter((name) => !names(text, name));
  const needs = wanted.length > 0 ? [`each video: ${wanted.join(", ")}`] : [];
  if ("why" in checked) {
    needs.push("the report's at, each kind it could not judge and each failed finding's subject");
  } else {
    if (!names(text, checked.at)) needs.push(`the report's at: ${checked.at}`);
    const unjudged = new Set(
      checked.reports.filter((r) => r.verdict === "not judged").map((r) => r.kind),
    );
    const kinds = [...unjudged].filter((kind) => !names(text, kind));
    if (kinds.length > 0) needs.push(`each kind not judged: ${kinds.join(", ")}`);
    const failed = checked.reports.flatMap((r) =>
      r.findings
        .filter((f) => f.ok === false && !(names(text, r.kind) && names(text, f.subject)))
        .map((f) => `${r.kind} on ${f.subject}`),
    );
    if (failed.length > 0) {
      needs.push(`each failed finding, by kind and subject: ${everyFinding([...new Set(failed)])}`);
    }
  }
  const stale = "why" in checked;
  const bad = [...blocked.files, ...refused.values(), ...faults];
  if (!stale && needs.length === 0 && bad.length === 0 && files > 0) return [];

  const gaps = [
    ...(stale ? [checked.why] : []),
    some(bad, "; ") || [],
    files === 0
      ? "there is no written judgement, a .md or .txt file in critique/"
      : needs.length > 0
        ? "the judgement does not name all it must"
        : [],
  ].flat();
  const steps = [
    // Before the check: it reads the videos, and writes its report in critique/.
    ...(refused.size > 0 || blocked.files.length > 0 ? ["see to what is named above"] : []),
    ...(faults.length > 0 ? ["mend or remove the notes named"] : []),
    ...(stale ? ["run framevise check all"] : []),
    ...(needs.length > 0 || files === 0
      ? [
          `write in critique/judgement.md what you make of the videos, naming ${needs.join(", and ")}`,
        ]
      : []),
    "run framevise submit critique",
  ];
  const message =
    `the critique is not done: ${gaps.join("; ")}. Next, ${steps.join(", then ")}. Nothing ` +
    "renders at this step: name a video that is missing or out of date in the judgement, and " +
    "after this submit render and assemble it at the film step";
  return [{ path: "critique/", message }];
}
