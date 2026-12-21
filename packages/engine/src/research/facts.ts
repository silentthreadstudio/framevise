/**
 * The fact check (D57): every number the film narrates (`script.md`) or shows (`world.text`) needs
 * a fact in `research/facts.json` with a source, a valid measurement or a reason it claims nothing.
 */
import { realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { Fact, Measurement, World } from "@framevise/spec";
import { inside } from "../film/confine.ts";
import { readFilmFile, readFilmJson } from "../film/read.ts";
import { RefusalError } from "../process/refusal.ts";

export interface FactMiss {
  /** The file, relative to the film folder. */
  file: string;
  /** The line of an uncovered number. */
  line?: number;
  number?: string;
  message: string;
}

const FACTS = "research/facts.json";
const SCRIPT = "script.md";
/** A run of digits, with the separators that keep it one number: `1,000`, `3.5`, `0:05`. */
const NUMBER = /\p{N}+(?:[.,:/]\p{N}+)*/gu;
const WORD = /[\p{L}\p{N}]/u;

/** A stretch of text the film says or shows, and the line each of its characters is on. */
interface Passage {
  where: string;
  file: string;
  text: string;
  lineAt: (index: number) => number;
}

export function checkFacts(filmDir: string): FactMiss[] {
  const misses: FactMiss[] = [];
  const facts = readFacts(filmDir, misses);
  const measured = new Map<string, string | undefined>();
  const measurementFault = (id: string) => {
    if (!measured.has(id)) measured.set(id, faultOf(filmDir, id));
    return measured.get(id);
  };

  for (const passage of [...script(filmDir, misses), ...onScreen(filmDir, misses)]) {
    const spans = facts
      .filter((f) => f.where === passage.where)
      .flatMap((fact) => occurrences(passage.text, fact.claim).map((span) => ({ ...span, fact })));
    for (const match of passage.text.matchAll(NUMBER)) {
      const [number] = match;
      const end = match.index + number.length;
      const covering = spans.filter((s) => s.from <= match.index && end <= s.to);
      const faults: string[] = [];
      const covered = covering.some(({ fact }) => {
        if (fact.source || fact.notAClaim) return true;
        if (fact.measurement === undefined) return false;
        const fault = measurementFault(fact.measurement);
        if (fault) faults.push(fault);
        return !fault;
      });
      if (covered) continue;
      const line = passage.lineAt(match.index);
      const at = passage.where === SCRIPT ? "" : ` in ${passage.where}`;
      const why = faults.length > 0 ? ` (${faults.join("; ")})` : "";
      misses.push({
        file: passage.file,
        line,
        number,
        message: `${passage.file}:${line}: "${number}"${at} has no source or valid measurement${why}`,
      });
    }
  }
  return misses;
}

/** Where `claim` stands in `text` word for word, whatever the whitespace between its words. */
function occurrences(text: string, claim: string): { from: number; to: number }[] {
  const words = claim.trim().split(/\s+/);
  const pattern = new RegExp(
    words.map((w) => w.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")).join("\\s+"),
    "gu",
  );
  const found: { from: number; to: number }[] = [];
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const from = match.index;
    const to = from + match[0].length;
    const cut = (a: string | undefined, b: string | undefined) =>
      WORD.test(a ?? "") && WORD.test(b ?? "");
    if (!cut(text[from - 1], text[from]) && !cut(text[to - 1], text[to])) found.push({ from, to });
    pattern.lastIndex = from + 1;
  }
  return found;
}

/** The entries that parse; each that does not is a miss naming it. */
function readFacts(dir: string, misses: FactMiss[]): Fact[] {
  const raw = attempt(misses, FACTS, () => readFilmJson(dir, FACTS), "optional");
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    misses.push({ file: FACTS, message: `${FACTS}: must be a list of facts` });
    return [];
  }
  return raw.flatMap((entry, i) => {
    const fact = Fact.safeParse(entry);
    if (fact.success) return [fact.data];
    for (const issue of fact.error.issues) {
      const field = [i, ...issue.path].join("/");
      misses.push({ file: FACTS, message: `${FACTS}: entry ${field}: ${issue.message}` });
    }
    return [];
  });
}

/** Why the measurement `id` backs no number, or undefined when it is whole. */
function faultOf(dir: string, id: string): string | undefined {
  const folder = `research/measurements/${id}`;
  const misses: FactMiss[] = [];
  const raw = attempt(misses, folder, () => readFilmJson(dir, `${folder}/measurement.json`));
  if (raw === undefined) return misses[0]?.message;
  const parsed = Measurement.safeParse(raw);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    return `${folder}/measurement.json ${issue?.path.join("/")}: ${issue?.message}`;
  }
  for (const field of ["script", "output"] as const) {
    const name = parsed.data[field];
    try {
      const real = realpathSync(join(dir, folder, name));
      if (inside(realpathSync(join(dir, folder)), real) && statSync(real).isFile()) continue;
      return `${folder}: its ${field} ${name} is not a file of its own folder`;
    } catch {
      return `${folder}: its ${field} ${name} does not exist`;
    }
  }
  return undefined;
}

function script(dir: string, misses: FactMiss[]): Passage[] {
  const text = attempt(misses, SCRIPT, () => readFilmFile(dir, SCRIPT).toString("utf8"));
  if (text === undefined) return [];
  const lineAt = (index: number) => text.slice(0, index).split("\n").length;
  return [{ where: SCRIPT, file: SCRIPT, text, lineAt }];
}

function onScreen(dir: string, misses: FactMiss[]): Passage[] {
  const file = "film.json";
  const source = attempt(misses, file, () => readFilmFile(dir, file).toString("utf8"));
  const film = attempt(misses, file, () => readFilmJson(dir, file)) as
    | { world?: unknown }
    | undefined;
  if (source === undefined || film === undefined) return [];
  const text = World.shape.text.safeParse((film.world as { text?: unknown } | undefined)?.text);
  if (!text.success) {
    misses.push({ file, message: `${file}: world.text is not text by id and language` });
    return [];
  }
  const lines = stringLines(source);
  return Object.entries(text.data).flatMap(([key, langs]) =>
    Object.entries(langs).map(([lang, value]) => {
      const line = lines.get(JSON.stringify(["world", "text", key, lang])) ?? 1;
      return { where: `world.text.${key}`, file, text: value, lineAt: () => line };
    }),
  );
}

/** The line of each string value in valid JSON `source`, by its path. */
function stringLines(source: string): Map<string, number> {
  const tokens = [...source.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\]:,]|[^\s{}[\]:,"]+/g)];
  const lines = new Map<string, number>();
  let at = 0;
  const next = () => tokens[at++]?.[0] ?? "";
  const value = (path: (string | number)[]) => {
    const start = tokens[at]?.index ?? 0;
    const token = next();
    if (token.startsWith('"')) {
      lines.set(JSON.stringify(path), source.slice(0, start).split("\n").length);
    }
    if (token !== "{" && token !== "[") return;
    const close = token === "{" ? "}" : "]";
    for (let i = 0; at < tokens.length && tokens[at]?.[0] !== close; i++) {
      let key: string | number = i;
      if (token === "{") {
        key = JSON.parse(next()) as string;
        next();
      }
      value([...path, key]);
      if (tokens[at]?.[0] === ",") next();
    }
    next();
  };
  value([]);
  return lines;
}

/** `read`, or a miss for `file` when the film folder refuses it; an optional file may be absent. */
function attempt<T>(
  misses: FactMiss[],
  file: string,
  read: () => T,
  optional?: "optional",
): T | undefined {
  try {
    return read();
  } catch (e) {
    if (!(e instanceof RefusalError)) throw e;
    if (optional && e.body.error === "not_found") return undefined;
    const message = `${file}: ${e.body.message}`;
    if (!misses.some((m) => m.message === message)) misses.push({ file, message });
    return undefined;
  }
}
