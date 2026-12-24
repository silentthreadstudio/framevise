/**
 * What a submitted step's outputs lack: each path the stage expects, the files that have a spec
 * schema (`film.json`, `concept.json`), and for a new film's paths, the user's words before research,
 * the fact check on the script and, where the grey film is shown, beats that can be joined.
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
import { basename, dirname, join, resolve } from "node:path";
import {
  Beat,
  type BeatRef,
  Concept,
  ConceptMaterial,
  CRITIC_QUESTIONS,
  CRITIC_WHY_MAX,
  Film,
  filmSources,
  type GateOption,
  type Miss,
  Slug,
  type Submission,
  TextLine,
  VISIBLE,
  validateFilm,
} from "@framevise/spec";
import { toFrame } from "../cues/index.ts";
import { filmPath, inside } from "../film/confine.ts";
import { ANIMATIC, DRAWS, TEXT_MAX_BYTES } from "../film/fingerprint.ts";
import { readFilm, readFilmFile, readFilmJson } from "../film/read.ts";
import { ASSEMBLE_KIND } from "../jobs/assemble.ts";
import type { Journal } from "../journal/index.ts";
import { MANIFEST, readManifest } from "../manifest/index.ts";
import { beatSpans } from "../media/assemble.ts";
import { checkFacts } from "../research/index.ts";
import { SKETCHES } from "./inputs.ts";
import { RefusalError } from "./refusal.ts";

type ConceptIssues = NonNullable<ReturnType<typeof Concept.safeParse>["error"]>["issues"];

export function checkOutputs(dir: string, stage: Submission): Miss[] {
  // The script step also asks for the files of each source the film lists.
  const sources = stage.id === "script" ? sourceFiles(dir) : { paths: [], misses: [] };
  // What framevise makes is judged video by video (`api/submitted.ts`), which names the command
  // for each; and the beats of a grey film are told beat by beat what to write.
  const assembles = stage.allowedJobs.includes(ASSEMBLE_KIND);
  const rough = stage.expects.includes(`${ANIMATIC}/`);
  const toldLater = (path: string) =>
    (assembles && path.startsWith("film/")) || (path === "beats/" && (rough || keptElsewhere(dir)));
  const missing: Miss[] = [...new Set([...stage.expects, ...sources.paths])].flatMap((path) => {
    const why = path === SKETCHES || toldLater(path) ? undefined : absence(dir, path);
    return why ? [{ path, message: `${path} ${why}` }] : [];
  });
  missing.push(...sources.misses);
  if (rough && sources.misses.length === 0) missing.push(...beatMisses(dir, stage.id));
  // A check that reads an output waits until every output is there.
  if (missing.length > 0) return missing;

  const misses: Miss[] = [];
  if (stage.expects.includes("film.json")) misses.push(...filmMisses(dir));
  if (stage.expects.includes("concept.json"))
    misses.push(...conceptMisses(dir, stage.gate ? (stage.options ?? []) : undefined));
  // Only a new film's graph has these paths; an imported film keeps its own.
  if (stage.expects.includes("research/measurements/")) misses.push(...ideaMisses(dir));
  if (stage.expects.includes("script.md")) {
    misses.push(...checkFacts(dir).map(({ file, message }) => ({ path: file, message })));
  }
  return misses;
}

/** Whether every beat `film.json` lists has its folder where it says, one outside `beats/` too. */
function keptElsewhere(dir: string): boolean {
  const read = readJson(dir, "film.json");
  const film = "miss" in read ? undefined : Film.safeParse(read.value).data;
  if (!film || !("beats" in film)) return false;
  return film.beats.every((ref) => absence(dir, `${ref.dir.replace(/\/$/, "")}/`) === undefined);
}

/**
 * The files each listed source brings: a voice's words and take, a recording's tape. The misses say
 * what keeps them from being known.
 */
function sourceFiles(dir: string): { paths: string[]; misses: Miss[] } {
  const paths: string[] = [];
  const misses = filmMisses(dir);
  if (misses.length > 0) return { paths, misses };
  for (const source of filmSources(Film.parse(readFilmJson(dir, "film.json")))) {
    if (source.kind === "recording") {
      paths.push(source.tape);
      continue;
    }
    paths.push(source.words);
    try {
      const take = readManifest(dir).find((row) => row.id === source.take);
      if (take) paths.push(...take.files.map((file) => file.path));
      else {
        const message = `${MANIFEST} has no asset "${source.take}", the take of source ${source.id}`;
        misses.push({ path: MANIFEST, message });
      }
    } catch (e) {
      if (!(e instanceof RefusalError)) throw e;
      misses.push({ path: MANIFEST, message: e.message });
    }
  }
  return { paths, misses };
}

/**
 * What keeps the film from being joined into a grey film, each in words that say what to write: a
 * film still one composition, a beat without its files, one too short to hold a picture, or beats
 * that draw each other.
 */
function beatMisses(dir: string, step: string): Miss[] {
  const read = readJson(dir, "film.json");
  if ("miss" in read) return [read.miss];
  const parsed = Film.safeParse(read.value);
  if (!parsed.success) return filmMisses(dir);
  const film = parsed.data;
  const formats = Object.keys(film.formats);
  const then = `then run framevise submit ${step}`;
  const at = (beat: string) =>
    JSON.stringify(Object.fromEntries(formats.map((f) => [f, `${beat}/${f}.html`])));
  const beatJson = (id: string, folder: string) =>
    `{"id": "${id}", "triggers": {}, "cues": {}, "sfx": [], "roots": ${at(folder)}}`;
  if ("composition" in film) {
    const message =
      'film.json is still one composition, and a film is joined from beats: in place of "composition" ' +
      'write "beats": [{"id": "b1", "dur": 3, "dir": "beats/b1"}], one entry for each beat in film ' +
      "order with its length in seconds, and for each write beats/b1/beat.json as " +
      `${beatJson("b1", "beats/b1")} with a page at each of those paths; ${then}`;
    return [{ path: "film.json", message }];
  }
  const spans = beatSpans(film.beats, film.fps);
  const misses = film.beats.flatMap((ref, i): Miss[] => {
    const folder = ref.dir.replace(/\/$/, "");
    const file = `${folder}/beat.json`;
    const frames = Math.min(toFrame(ref.dur, film.fps), spans[i]?.count ?? 0);
    const short: Miss[] =
      frames > 1
        ? []
        : [
            {
              path: "film.json",
              message:
                `beat ${ref.id} is ${ref.dur} s, ${frames} frame${frames === 1 ? "" : "s"} at ` +
                `${film.fps} fps: a beat holds at least 2 frames, so in film.json make its "dur" ` +
                `${Math.ceil(2000 / film.fps) / 1000} or more, or take it out of "beats"; ${then}`,
            },
          ];
    if (absence(dir, file) !== undefined) {
      const message = `beat ${ref.id} has no ${file}: write it as ${beatJson(ref.id, folder)}, with a page at each of those paths; ${then}`;
      return [...short, { path: file, message }];
    }
    const json = readJson(dir, file);
    const beat = "miss" in json ? undefined : Beat.safeParse(json.value).data;
    const pages = Object.entries(beat?.roots ?? {}).flatMap(([format, page]) =>
      formats.includes(format) && absence(dir, page) !== undefined
        ? [
            {
              path: file,
              message: `beat ${ref.id} names ${page} for ${format}, which is not there: write that page; ${then}`,
            },
          ]
        : [],
    );
    return [...short, ...pages];
  });
  if (misses.length > 0) return misses;
  // Every other rule of the film, such as a root missing for a format.
  try {
    readFilm(dir);
  } catch (e) {
    if (!(e instanceof RefusalError)) throw e;
    return (e.body.misses ?? [{ message: e.message }]).map(({ message }) => ({
      message: `${message}; fix it, ${then}`,
    }));
  }
  return mutualDraws(dir, film.beats, then);
}

/** The beats that draw each other's videos, directly or in a ring: none could ever be assembled. */
function mutualDraws(dir: string, beats: readonly BeatRef[], then: string): Miss[] {
  const draws = new Map(beats.map((ref) => [ref.id, drawnBeats(dir, ref, beats)]));
  const reaches = (from: string, to: string, seen = new Set<string>()): boolean =>
    [...(draws.get(from) ?? [])].some((next) => {
      if (next === to) return true;
      if (seen.has(next)) return false;
      seen.add(next);
      return reaches(next, to, seen);
    });
  const ring = beats.map((b) => b.id).filter((id) => reaches(id, id));
  if (ring.length === 0) return [];
  const message =
    `beats ${ring.join(" and ")} draw each other's videos, so none of them can be assembled: ` +
    `take out one of those draws, such as its link into another beat's renders/; ${then}`;
  return [{ message }];
}

/**
 * The other beats whose renders a beat draws: by a link in its folder, or by a name written in one
 * of its pages and the files beside them, there yet or not.
 */
function drawnBeats(dir: string, own: BeatRef, beats: readonly BeatRef[]): Set<string> {
  const drawn = new Set<string>();
  const others = beats
    .filter((b) => b.id !== own.id)
    .map((b) => ({
      id: b.id,
      renders: join(dir, b.dir, "renders"),
      named: new RegExp(`(?<![\\w-])${basename(b.dir).replaceAll(".", "\\.")}/renders/`),
    }));
  const text = (path: string) => {
    try {
      if (!DRAWS.test(path) || statSync(join(dir, path)).size > TEXT_MAX_BYTES) return;
      const written = readFilmFile(dir, path).toString("utf8");
      for (const o of others) if (o.named.test(written)) drawn.add(o.id);
    } catch {
      // What cannot be read draws nothing here; a render refuses it by name.
    }
  };
  const walk = (folder: string) => {
    for (const entry of readdirSync(join(dir, folder), { withFileTypes: true })) {
      const path = `${folder}/${entry.name}`;
      if (entry.isSymbolicLink()) {
        const to = resolve(dirname(join(dir, path)), readlinkSync(join(dir, path)));
        for (const o of others) if (`${to}/`.startsWith(`${o.renders}/`)) drawn.add(o.id);
      } else if (entry.isDirectory()) {
        if (entry.name !== "renders") walk(path);
      } else text(path);
    }
  };
  walk(own.dir.replace(/\/$/, ""));
  const json = readJson(dir, `${own.dir.replace(/\/$/, "")}/beat.json`);
  if (!("miss" in json)) {
    for (const page of Object.values(Beat.safeParse(json.value).data?.roots ?? {})) text(page);
  }
  return drawn;
}

/** The film's own working files: notes about the film, not material it shows. */
const WORKING_FILES = [
  "idea.md",
  "concepts.md",
  "concept.json",
  "film.json",
  "research/subject.md",
  "research/references.md",
];

/** Why `path`, a file that is there, is not material: it is a working file, by any spelling. */
function ownFile(dir: string, path: string): string | undefined {
  const id = (name: string) => {
    const stat = statSync(join(dir, name), { throwIfNoEntry: false });
    return stat && `${stat.dev}:${stat.ino}`;
  };
  const found = id(path);
  return WORKING_FILES.some((name) => id(name) === found)
    ? "is the film's own working file, not material it will show"
    : undefined;
}

/** Why `path` of the film folder is not there, or undefined when it is. A trailing `/` is a folder. */
function absence(dir: string, path: string): string | undefined {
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
function readJson(dir: string, path: string): { value: unknown } | { miss: Miss } {
  try {
    return { value: readFilmJson(dir, path) };
  } catch (e) {
    if (!(e instanceof RefusalError)) throw e;
    return { miss: { path, message: e.message } };
  }
}

function filmMisses(dir: string): Miss[] {
  const read = readJson(dir, "film.json");
  if ("miss" in read) return [read.miss];
  return validateFilm({ film: read.value })
    .filter((issue) => issue.rule === "shape" || issue.rule === "source")
    .map((issue) => ({
      path: "film.json",
      message: `film.json ${issue.path || "/"}: ${issue.message}`,
    }));
}

/** Every option's faults at once: a shape error in one hides nothing about another. */
/** `offered` is undefined on a stage with no gate, which can offer nothing. */
function conceptMisses(dir: string, offered: readonly GateOption[] | undefined): Miss[] {
  const path = "concept.json";
  const read = readJson(dir, path);
  if ("miss" in read) return [read.miss];
  const parsed = Concept.safeParse(read.value);
  const misses = parsed.success ? [] : shapeMisses(path, read.value, parsed.error.issues);
  const options = valueAt(read.value, ["options"]);
  if (!Array.isArray(options)) return misses;
  options.forEach((option: unknown, i) => {
    const name = `${path} ${fieldName(read.value, ["options", i])}`;
    misses.push(
      ...feelingMisses(path, name, option),
      ...criticMisses(path, name, option),
      ...materialMisses(dir, path, name, option),
    );
  });
  return offered ? [...misses, ...offeredMisses(path, options, offered)] : misses;
}

const CRITIC_SHAPE =
  '{"by": "critic" or "author" (who judged), "failed": [] when it passed, else one ' +
  '{"question", "why"} for each question it failed}, where "question" is one of ' +
  `${CRITIC_QUESTIONS.join(", ")} and "why" is one line of at most ${CRITIC_WHY_MAX} characters`;

/**
 * A submitted option says what was said of it. The engine cannot prove that a critic ran: it only
 * makes the claim explicit.
 */
function criticMisses(path: string, name: string, option: unknown): Miss[] {
  if (typeof option !== "object" || option === null || valueAt(option, ["critic"]) !== undefined) {
    return [];
  }
  return [{ path, message: `${name}, field critic: is missing: add ${CRITIC_SHAPE}` }];
}

/** The schema takes an older option without a feeling; a submitted one says it. */
function feelingMisses(path: string, name: string, option: unknown): Miss[] {
  if (typeof option !== "object" || option === null || valueAt(option, ["feeling"]) !== undefined) {
    return [];
  }
  const message =
    `${name}, field feeling: is missing: add "feeling": one plain sentence, on one line, ` +
    "on what the viewer should feel";
  return [{ path, message }];
}

function materialMisses(dir: string, path: string, name: string, option: unknown): Miss[] {
  const list = valueAt(option, ["material"]);
  if (!Array.isArray(list)) return [];
  return list.flatMap((item: unknown, i) => {
    const material = ConceptMaterial.safeParse(item);
    if (!material.success || material.data.path === undefined) return [];
    const file = material.data.path;
    const why = absence(dir, file) ?? ownFile(dir, file);
    return why ? [{ path, message: `${name}, field material/${i}/path: ${file} ${why}` }] : [];
  });
}

/**
 * The gate offers the file's options one to one, each once and in its own sentence. The board shows
 * the critic's word by id beside the offered text, so an option left out, or offered as another,
 * would reach the owner unjudged.
 */
function offeredMisses(
  path: string,
  options: readonly unknown[],
  offered: readonly GateOption[],
): Miss[] {
  // An option with no id to read cannot be offered: the shape miss names it by its place.
  const file = new Map<string, string | undefined>();
  for (const option of options) {
    const id = Slug.safeParse(valueAt(option, ["id"]));
    if (id.success) file.set(id.data, TextLine.safeParse(valueAt(option, ["sentence"])).data);
  }
  const words = (text: string) => text.normalize("NFC").trim();
  const ids = offered.map(({ id }) => id);
  const say = (what: string, which: string[]) =>
    which.length > 0 ? [`${what}: ${[...new Set(which)].join(", ")}`] : [];
  const reworded = offered.filter(({ id, line }) => {
    const sentence = file.get(id);
    return sentence !== undefined && words(sentence) !== words(line);
  });
  const wrong =
    offered.length === 0 && file.size > 0
      ? ["none is offered"]
      : [
          ...say(
            "left out",
            [...file.keys()].filter((id) => !ids.includes(id)),
          ),
          ...say(
            "offered twice",
            ids.filter((id, i) => ids.indexOf(id) !== i),
          ),
          ...say(
            "not in the file",
            ids.filter((id) => !file.has(id)),
          ),
          ...say(
            "other words for",
            reworded.map(({ id }) => id),
          ),
        ];
  if (wrong.length === 0) return [];
  const flags = [...file].flatMap(([id, sentence]) =>
    sentence === undefined ? [] : [`--option '${`${id}=${sentence}`.replaceAll("'", "'\\''")}'`],
  );
  // The list comes last: whatever follows it is copied with it into the last sentence.
  const use = flags.length > 0 ? ` Offer: ${flags.join(" ")}` : "";
  const message =
    `--option: offer every option of ${path} once, by its id and sentence ` +
    `(${wrong.join("; ")}). If you take an option out of ${path}, name it to the owner with ` +
    `the reason: never drop one in silence.${use}`;
  return [{ path, message }];
}

/** One miss per field, naming its option and the field; an unknown key is a field of its own. */
function shapeMisses(path: string, value: unknown, issues: ConceptIssues): Miss[] {
  const fields = new Map<string, Miss>();
  for (const issue of issues) {
    const unknown = issue.code === "unrecognized_keys";
    for (const at of unknown ? issue.keys.map((key) => [...issue.path, key]) : [issue.path]) {
      const name = fieldName(value, at);
      if (fields.has(name)) continue;
      const why = unknown
        ? "is not a field"
        : valueAt(value, at) === undefined
          ? "is missing"
          : issue.message;
      const shape = at[2] === "critic" ? `; write "critic": ${CRITIC_SHAPE}` : "";
      fields.set(name, { path, message: `${path} ${name}: ${why}${shape}` });
    }
  }
  return [...fields.values()];
}

/** `option <id>, field <f>`, or the option's position when it has no id to read. */
function fieldName(value: unknown, at: readonly PropertyKey[]): string {
  const [root, index, ...field] = at.map((key) => (typeof key === "number" ? key : String(key)));
  if (root !== "options" || typeof index !== "number") {
    return at.length > 0 ? `field ${at.map(String).join("/")}` : "/";
  }
  const id = TextLine.safeParse(valueAt(value, ["options", index, "id"]));
  const option = `option ${id.success ? id.data : `#${index + 1}`}`;
  return field.length > 0 ? `${option}, field ${field.join("/")}` : option;
}

function valueAt(value: unknown, path: readonly PropertyKey[]): unknown {
  return path.reduce<unknown>(
    (at, key) => (at as Record<PropertyKey, unknown> | null | undefined)?.[key],
    value,
  );
}

function ideaMisses(dir: string): Miss[] {
  const path = "idea.md";
  try {
    if (VISIBLE.test(readFilmFile(dir, path).toString("utf8"))) return [];
    return [{ path, message: `${path} is blank: put the user's own words in it` }];
  } catch (e) {
    if (!(e instanceof RefusalError)) throw e;
    return [{ path, message: e.message }];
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
