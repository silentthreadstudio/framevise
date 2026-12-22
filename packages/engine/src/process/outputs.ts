/**
 * What a submitted step's outputs lack: each path the stage expects, the files that have a spec
 * schema (`film.json`, `concept.json`), and for a new film's paths, the user's words before research
 * and the fact check on the script.
 */
import { realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  Concept,
  ConceptMaterial,
  CRITIC_QUESTIONS,
  CRITIC_WHY_MAX,
  Film,
  filmSources,
  type GateOption,
  type Miss,
  type Submission,
  TextLine,
  VISIBLE,
  validateFilm,
} from "@framevise/spec";
import { inside } from "../film/confine.ts";
import { readFilmFile, readFilmJson } from "../film/read.ts";
import { MANIFEST, readManifest } from "../manifest/index.ts";
import { checkFacts } from "../research/index.ts";
import { RefusalError } from "./refusal.ts";

type ConceptIssues = NonNullable<ReturnType<typeof Concept.safeParse>["error"]>["issues"];

export function checkOutputs(dir: string, stage: Submission): Miss[] {
  // The script step also asks for the files of each source the film lists.
  const sources = stage.id === "script" ? sourceFiles(dir) : { paths: [], misses: [] };
  const missing: Miss[] = [...new Set([...stage.expects, ...sources.paths])].flatMap((path) => {
    const why = absence(dir, path);
    return why ? [{ path, message: `${path} ${why}` }] : [];
  });
  missing.push(...sources.misses);
  // A check that reads an output waits until every output is there.
  if (missing.length > 0) return missing;

  const misses: Miss[] = [];
  if (stage.expects.includes("film.json")) misses.push(...filmMisses(dir));
  if (stage.expects.includes("concept.json"))
    misses.push(...conceptMisses(dir, stage.options ?? []));
  // Only a new film's graph has these paths; an imported film keeps its own.
  if (stage.expects.includes("research/measurements/")) misses.push(...ideaMisses(dir));
  if (stage.expects.includes("script.md")) {
    misses.push(...checkFacts(dir).map(({ file, message }) => ({ path: file, message })));
  }
  return misses;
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

/** The film's own working files: notes about the film, not material it shows. */
const WORKING_FILES = [
  "idea.md",
  "concepts.md",
  "concept.json",
  "film.json",
  "research/subject.md",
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
function conceptMisses(dir: string, offered: readonly GateOption[]): Miss[] {
  const path = "concept.json";
  const read = readJson(dir, path);
  if ("miss" in read) return [read.miss];
  const parsed = Concept.safeParse(read.value);
  const misses = parsed.success ? [] : shapeMisses(path, read.value, parsed.error.issues);
  const options = valueAt(read.value, ["options"]);
  if (!Array.isArray(options)) return misses;
  options.forEach((option: unknown, i) => {
    const name = `${path} ${fieldName(read.value, ["options", i])}`;
    misses.push(...criticMisses(path, name, option), ...materialMisses(dir, path, name, option));
  });
  return [...misses, ...offeredMisses(path, options, offered)];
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
 * An offered option is one of the file's, under its id and with its sentence: the gate shows the
 * critic's word by id, beside the offered text.
 */
function offeredMisses(
  path: string,
  options: readonly unknown[],
  offered: readonly GateOption[],
): Miss[] {
  const sentences = new Map<unknown, string | undefined>(
    options.map((option) => {
      const sentence = TextLine.safeParse(valueAt(option, ["sentence"]));
      return [valueAt(option, ["id"]), sentence.data];
    }),
  );
  const flag = (id: unknown, sentence: string) =>
    `--option '${`${id}=${sentence}`.replaceAll("'", "'\\''")}'`;
  const all = [...sentences].flatMap(([id, s]) => (s === undefined ? [] : [flag(id, s)]));
  return offered.flatMap(({ id, line }) => {
    const sentence = sentences.get(id);
    let why: string;
    if (!sentences.has(id)) {
      why = `has no option with this id; offer its own: ${all.join(" ")}`;
    } else if (sentence !== undefined && sentence !== line) {
      why = `has another sentence for this id; offer ${flag(id, sentence)}`;
    } else return [];
    return [{ path, message: `--option ${id}: ${path} ${why}` }];
  });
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
