/**
 * What `submit build` and `submit critique` of a new film ask to find, so that neither step passes
 * with nothing done. Build: a render of every scene as its files are now. Critique: a check report
 * made on the present files, and a written judgement in `critique/` that names it, every format's
 * video, each kind it could not judge and each failed finding. Each refusal names every gap at once
 * and what to run. It reads only what the engine already records and keeps nothing of its own.
 */
import { readdirSync, statSync } from "node:fs";
import { basename, posix } from "node:path";
import { CheckSummary, Drew, type FormatId, type Miss, type Stage, VISIBLE } from "@framevise/spec";
import { CHECK_KINDS, CHECKS_VERSION, FORMAT_KINDS, readRecord } from "../checks/run.ts";
import {
  ANIMATIC,
  CHECKS_REPORT,
  DELIVERABLE_RENDERS,
  FilmTooLarge,
  fileDigest,
  filmState,
} from "../film/fingerprint.ts";
import { LOOK_TEST } from "../film/look-test.ts";
import {
  beatRoots,
  contentHash,
  type Digests,
  engineWritten,
  framesStamp,
  hashInputs,
  type Part,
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

/**
 * A scene is rendered when a done render job drew its picture as it is now, by content, or when the
 * frames kept for it are stamped with it: a render that found every frame drawn records no job row.
 */
async function scenes(
  journal: Journal,
  film: Of,
  { dir, film: spec }: FilmFolder,
  digests: Digests,
  /** A scene's `times.js` is not the film's: building the cues changes what draws the scenes. */
  staleCues: boolean,
): Promise<Evidence> {
  const jobs = journal.jobs(film.slug);
  /** The jobs up to the one that last made a grey film's video drew the grey film. */
  const grey = jobs.findLastIndex(
    (j) => j.status === "done" && j.made?.some((f) => f.path.startsWith(`${ANIMATIC}/`)),
  );
  const drew = jobs.map((j) =>
    j.status === "done" && j.kind === HYPERFRAMES_KIND
      ? Drew.safeParse(j.drew).data?.of
      : undefined,
  );
  const written = engineWritten(journal, film, new Set([LOOK_TEST.video, LOOK_TEST.strip]));
  const stamped = engineWritten(journal, film, new Set());
  const formats = Object.keys(spec.formats) as FormatId[];

  const rendered = async (part: Part, format: FormatId, picture: string) => {
    if (drew.some((d) => d?.beat === part.id && d.format === format && d.picture === picture)) {
      return true;
    }
    const stamp = readRecord(dir, framesStamp(part.id, format), 1024);
    if (!stamp || "why" in stamp) return false;
    const inputs = pictureInputs(dir, spec, part, format);
    return stamp.bytes.toString("utf8") === (await hashInputs(inputs, stamped, digests));
  };

  const undrawn: { id: string; formats: FormatId[] }[] = [];
  const asGrey: string[] = [];
  for (const own of parts(spec)) {
    const part = "beats" in spec ? { ...own, roots: beatRoots(dir, own) } : own;
    const missing: FormatId[] = [];
    let unchanged = 0;
    for (const format of formats) {
      const inputs = pictureInputs(dir, spec, part, format);
      const picture = await contentHash(inputs, written, digests);
      if (!(await rendered(part, format, picture))) missing.push(format);
      const before = drew
        .slice(0, Math.max(0, grey))
        .findLast((d) => d?.beat === part.id && d.format === format);
      if (before?.picture === picture) unchanged++;
    }
    if (missing.length > 0) undrawn.push({ id: part.id, formats: missing });
    else if (unchanged === formats.length) asGrey.push(part.id);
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
    ...(staleCues
      ? ["framevise cues build", "framevise render all"]
      : undrawn.map((u) => `framevise render ${u.id}`)),
    "framevise submit build",
  ];
  const message =
    `the build is not rendered: there is no render of the files as they are now of ` +
    `${listed(which)}. Run ${commands.join(", then ")}`;
  return { misses: [{ message }], remarks };
}

/** Whether `text` holds `name` as a whole name, not as a piece of a longer one. */
export function names(text: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const whole = `(?<![\\p{L}\\p{N}_.-])${escaped}(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}_])`;
  return new RegExp(whole, "iu").test(text);
}

/** The judgement files' text, and a sentence for each that cannot be read as one. */
function written(dir: string): { text: string; files: number; faults: string[] } {
  const found: string[] = [];
  const walk = (folder: string) => {
    const at = posix.join(dir, folder);
    if (!statSync(at, { throwIfNoEntry: false })?.isDirectory()) return;
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const path = `${folder}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (/\.(md|txt)$/i.test(entry.name)) found.push(path);
    }
  };
  walk("critique");

  const texts: string[] = [];
  const faults: string[] = [];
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
    // Only a file is opened: opening a pipe would not return.
    const there = statSync(posix.join(dir, video), { throwIfNoEntry: false });
    const now = there?.isFile() ? await fileDigest(posix.join(dir, video)) : null;
    const judged = stored.reports.flatMap((r) => r.files.filter((f) => f.path === video));
    if ((now !== null && judged.length === 0) || judged.some((f) => f.sha256 !== now)) return old;
  }
  return stored;
}

/** What keeps the critique from being submitted, all of it in one sentence. */
async function judgement(folder: FilmFolder): Promise<Miss[]> {
  const { dir, film: spec } = folder;
  const videos = Object.keys(spec.formats).map(
    (format) => `${DELIVERABLE_RENDERS}/${spec.id}-${format}.mp4`,
  );
  const checked = await report(folder, videos);
  const { text, files, faults } = written(dir);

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
      needs.push(`each failed finding, by kind and subject: ${[...new Set(failed)].join("; ")}`);
    }
  }
  const stale = "why" in checked;
  if (!stale && needs.length === 0 && faults.length === 0 && files > 0) return [];

  const gaps = [
    ...(stale ? [checked.why] : []),
    ...faults,
    files === 0
      ? "there is no written judgement, a .md or .txt file in critique/"
      : needs.length > 0
        ? "the judgement does not name all it must"
        : [],
  ].flat();
  const steps = [
    ...(stale ? ["run framevise check all"] : []),
    needs.length > 0 || files === 0
      ? `write in critique/judgement.md what you make of the videos, naming ${needs.join(", and ")}`
      : "mend or remove the files named",
    "run framevise submit critique",
  ];
  const message =
    `the critique is not done: ${gaps.join("; ")}. Next, ${steps.join(", then ")}. Nothing ` +
    "renders at this step: name a video that is missing or out of date in the judgement, and " +
    "after this submit render and assemble it at the film step";
  return [{ path: "critique/", message }];
}
