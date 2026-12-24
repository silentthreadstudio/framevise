/**
 * An idea's sketch as the process knows it: its files, `sketch.json`, the round's copy, and what is
 * told of it at submit. Apart from `outputs.ts` so that the process does not load what assembles a
 * film, which loads the checks, which load the process: the engine could not start.
 */
import { createHash } from "node:crypto";
import {
  constants,
  copyFileSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { Concept, Film, type Miss, type Submission } from "@framevise/spec";
import { filmPath, inside } from "../film/confine.ts";
import { readFilmFile, readFilmJson } from "../film/read.ts";
import type { Journal } from "../journal/index.ts";
import { SKETCHES } from "./inputs.ts";
import { RefusalError } from "./refusal.ts";

/** Why `path` of the film folder is not there, or undefined when it is. A trailing `/` is a folder. */
export function absence(dir: string, path: string): string | undefined {
  const folder = path.endsWith("/");
  try {
    const real = realpathSync(join(dir, path));
    if (!inside(realpathSync(dir), real)) return "resolves outside the film folder";
    const stat = statSync(real);
    if (folder ? stat.isDirectory() : stat.isFile()) return undefined;
    return folder ? "is not a folder" : "is not a file";
  } catch {
    return "is missing";
  }
}

/** The JSON at `path`, or the miss that says why it cannot be read. */
export function readJson(dir: string, path: string): { value: unknown } | { miss: Miss } {
  try {
    return { value: readFilmJson(dir, path) };
  } catch (e) {
    if (!(e instanceof RefusalError)) throw e;
    return { miss: { path, message: e.message } };
  }
}

/** The files of an idea's sketch beside its page, `sketches/<idea>/`. */
export const SKETCH = { video: "sketch.mp4", strip: "strip.png", record: "sketch.json" } as const;
/** What a killed or half-done write may leave there, and what the engine writes: none is its page's. */
export const STRIP_TEMP = "strip.tmp.png";
const MADE = new Set<string>([...Object.values(SKETCH), STRIP_TEMP, `${SKETCH.record}.tmp`]);

export const sketchFile = (id: string, name: string) => `${SKETCHES}${id}/${name}`;

/** What `sketch.json` holds. */
export interface SketchRecord {
  /** `none`: the concept was submitted and this idea had no sketch. */
  status: "done" | "failed" | "none";
  reason?: string;
  /** How long it took to make, seconds. */
  seconds?: number;
  /** How long it plays, seconds. */
  length?: number;
  format: string;
  /** The hash of what it was drawn from, as `sketchSource` takes it. */
  source?: string;
  /** Submitted with a video its page, or another file of its folder, has changed since. */
  stale?: true;
}

export function readSketch(dir: string, id: string): Partial<SketchRecord> | undefined {
  try {
    const text = readFilmFile(dir, sketchFile(id, SKETCH.record)).toString("utf8");
    return (JSON.parse(text) as Partial<SketchRecord> | null) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Written beside and renamed over: a link at either name is never written through. */
export function writeSketchRecord(dir: string, id: string, record: Partial<SketchRecord>): void {
  const path = sketchFile(id, SKETCH.record);
  const temp = `${path}.tmp`;
  mkdirSync(dirname(filmPath(dir, path, { linkItself: true })), { recursive: true });
  rmSync(filmPath(dir, temp, { linkItself: true }), { force: true });
  writeFileSync(filmPath(dir, temp), `${JSON.stringify(record, null, 2)}\n`, { flag: "wx" });
  renameSync(filmPath(dir, temp), filmPath(dir, path));
}

/** A hash of the files a sketch is drawn from: all in its folder but what the engine writes. */
export function sketchSource(dir: string, id: string): string {
  const hash = createHash("sha256");
  const walk = (at: string) => {
    for (const entry of readdirSync(join(dir, at), { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : 1,
    )) {
      const path = `${at}/${entry.name}`;
      if (entry.name.startsWith(".") || MADE.has(path.slice(sketchFile(id, "").length))) continue;
      if (entry.isDirectory()) walk(path);
      else {
        const bytes = entry.isFile() ? readFilmFile(dir, path) : readlinkSync(join(dir, path));
        hash.update(`${JSON.stringify([path, bytes.length])}\n`).update(bytes);
      }
    }
  };
  try {
    walk(`${SKETCHES}${id}`);
  } catch {
    return "";
  }
  return hash.digest("hex");
}

/** The concept's round: the first, and one more each time the owner sent the ideas back. */
export function sketchRound(journal: Journal, film: string): number {
  const gates = new Set(
    journal.gates(film).flatMap((g) => (g.stage === "concept" ? [g.gate_id] : [])),
  );
  const sent = journal
    .decisions(film)
    .filter((d) => gates.has(d.gate_id) && d.decision.verdict === "changes");
  return sent.length + 1;
}

/** Keeps the page and what was made of it with the round, `.fv/sketches/r<n>/<idea>/`. */
export function keepSketch(dir: string, id: string, round: number, format: string): void {
  const kept = `.fv/sketches/r${round}/${id}`;
  // A link in the folder's place goes, and what it points at stays.
  rmSync(filmPath(dir, kept, { linkItself: true }), { recursive: true, force: true });
  mkdirSync(filmPath(dir, kept), { recursive: true });
  for (const name of [`${format}.html`, ...Object.values(SKETCH)]) {
    const from = sketchFile(id, name);
    if (!statSync(join(dir, from), { throwIfNoEntry: false })?.isFile()) continue;
    const to = filmPath(dir, `${kept}/${name}`);
    copyFileSync(filmPath(dir, from), to, constants.COPYFILE_EXCL);
  }
}

type Told = "fine" | "stale" | "failed" | "none" | "gone";

/** What is told of a sketch that could not be looked at: never that it is fine. */
export const toldUnlooked = (dir: string, id: string): Told =>
  absence(dir, sketchFile(id, SKETCH.video)) === undefined ? "stale" : "none";

/** What the card says of an idea's sketch comes of this much of its record. */
export function toldOf(dir: string, id: string): Told {
  const record = readSketch(dir, id);
  if (!record) return "gone";
  if (record.status === "failed") return "failed";
  if (record.stale === true) return "stale";
  return record.status === "none" ? "none" : "fine";
}

function ideasOf(dir: string): string[] {
  const concept = readJson(dir, "concept.json");
  if ("miss" in concept) return [];
  return Concept.safeParse(concept.value).data?.options.map((o) => o.id) ?? [];
}

/** `<idea>=<told>` of every idea, read from the records as they are now. */
export const sketchTold = (dir: string): string =>
  ideasOf(dir)
    .map((id) => `${id}=${toldOf(dir, id)}`)
    .join(",");

/**
 * What a submitted concept says of each idea's sketch that is missing, failed or older than its
 * page, with the command that answers it. It refuses nothing. The idea's record is marked the same
 * way, which is what the app reads, and the round keeps what the idea has. `live` names the gate
 * when it waits again as soon as this submission is in, so that no render can run. `unlooked`
 * gets the ideas whose sketch could not be looked at.
 */
export function sketchNotes(
  dir: string,
  stage: Submission,
  round: number,
  live?: string,
  unlooked: Set<string> = new Set(),
): string[] {
  if (!stage.expects.includes(SKETCHES)) return [];
  const concept = readJson(dir, "concept.json");
  const film = readJson(dir, "film.json");
  if ("miss" in concept || "miss" in film) return [];
  const options = Concept.safeParse(concept.value).data?.options ?? [];
  const [format] = Object.keys(Film.safeParse(film.value).data?.formats ?? {});
  if (format === undefined) return [];
  return options.flatMap(({ id }) => {
    const render = `run framevise render ${SKETCHES}${id}`;
    const command = live
      ? `no render runs while ${live} waits, and the card tells the owner: run framevise gate ` +
        `wait ${live}, and if he asks for changes, ${render}`
      : `${render}, then framevise submit ${stage.id}`;
    try {
      let said: ReturnType<typeof markSketch>;
      try {
        said = markSketch(dir, id, format);
      } catch (e) {
        unlooked.add(id);
        throw e;
      }
      keepSketch(dir, id, round, format);
      if (said === undefined) return [];
      const write = said === "none" && !live ? `write ${sketchFile(id, `${format}.html`)}, ` : "";
      // The same page fails the same way, so the reason is read and the page changed first.
      if (said === "failed") {
        const why = `the reason is in ${sketchFile(id, SKETCH.record)}, and rendering it again fails the same way until its page is changed`;
        const change = live ? "" : "change the page, then ";
        return [`idea ${id} has ${SAID.failed} (${why}): ${change}${command}`];
      }
      return [`idea ${id} has ${SAID[said]}: ${write}${command}`];
    } catch (e) {
      // A link where the engine writes, say: the submission stands.
      const why = e instanceof Error ? e.message : String(e);
      return [`idea ${id} has a sketch that could not be looked at (${why}): ${command}`];
    }
  });
}

const SAID = {
  none: "no sketch",
  failed: "a sketch whose last render failed",
  stale: "a sketch older than its page",
  unread:
    "a sketch older than its page, or a file in its folder that cannot be read (replace a hard " +
    "link with a copy)",
} as const;

/** Writes into the idea's record what the submission found, and answers it. */
function markSketch(dir: string, id: string, format: string): keyof typeof SAID | undefined {
  const record = readSketch(dir, id);
  if (record?.status === "failed") return "failed";
  const video = absence(dir, sketchFile(id, SKETCH.video)) === undefined;
  const { stale: _, ...rest } = record ?? {};
  // A folder that could not be read has no hash, and is never taken for unchanged.
  const source = sketchSource(dir, id);
  const found = !video
    ? "none"
    : source === ""
      ? ("unread" as const)
      : rest.source === source
        ? undefined
        : ("stale" as const);
  const marked: Partial<SketchRecord> =
    found === "none"
      ? { status: "none", format }
      : { ...rest, status: "done", format, ...(found ? { stale: true as const } : {}) };
  if (JSON.stringify(marked) !== JSON.stringify(record)) writeSketchRecord(dir, id, marked);
  return found;
}
