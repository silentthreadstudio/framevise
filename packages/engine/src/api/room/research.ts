/**
 * The research approval's own rules: the three sections the research skill puts at the top of
 * `research/subject.md`, what counts as plain text, the reading order and the words. The app has
 * the same in `features/gate-board/research-rules.ts`, and a test holds the two together.
 */
import { isUtf8 } from "node:buffer";

export const IDEA = "idea.md";
export const SUBJECT = "research/subject.md";

export const SECTIONS = [
  { key: "summary", asked: "summary", title: "What was found" },
  {
    key: "disagree",
    asked: "where the idea and the evidence disagree",
    title: "Where your idea and the evidence disagree",
  },
  { key: "questions", asked: "questions for you", title: "Questions for you" },
] as const;

export type SectionKey = (typeof SECTIONS)[number]["key"];

export const WORDS = {
  idea: "Your idea",
  subject: "The subject",
  audience: "The audience",
  references: "References",
  measurements: "Measurements",
  others: "Other files",
  contents: "On this page",
  raw: "The raw numbers behind the findings. Scripts are shown as text and are not run.",
  answer: "To answer, write in the note by your decision. Your agent gets it with either choice.",
  starts:
    "Approving starts the ideas: your agent writes up to three from this research, and you " +
    "choose one before anything is built.",
  startsChosen:
    "You have already chosen an idea. Approving lets the film go on. You are asked about the " +
    "ideas again only if their files, or the research behind them, changed.",
  unshown:
    "This file cannot be shown here: it is not plain text, or there is too much to show. Open " +
    "it from the film folder, then tick the box by your decision.",
  unshownDecided:
    "This file cannot be shown here: it is not plain text, or there is too much to show. Open " +
    "it from the film folder.",
  script: "Script",
  output: "What it printed",
  record: "How it was run",
} as const;

interface Heading {
  line: number;
  level: number;
  title: string;
}

/** A line that holds one of these is not read as a heading. */
const BROKEN = /[\r\u2028\u2029]/;

/** `text` without the run of `ends` that closes it: a loop, so a long run costs one pass. */
function without(text: string, ends: string): string {
  let end = text.length;
  while (end > 0 && ends.includes(text.charAt(end - 1))) end--;
  return text.slice(0, end);
}

/** A heading as it is compared: no closing hashes, and no colon after it. */
const asAsked = (words: string) =>
  without(without(without(words, " \t#"), ":"), " \t")
    .trimStart()
    .toLowerCase();

/** A document's own first heading names it, so nothing is said twice. */
export function headed(body: string, title: string): { heading: string; body: string } {
  // Only the mark is matched: a pattern that also had to reach the line's end would try each start.
  const mark = /^\s*#{1,2}[ \t]+/.exec(body);
  const end = mark ? body.indexOf("\n", mark[0].length) : -1;
  const line = mark ? body.slice(mark[0].length, end < 0 ? body.length : end) : "";
  const words = end >= 0 && line.endsWith("\r") ? line.slice(0, -1) : line;
  const heading = BROKEN.test(words) ? "" : words.trim();
  return heading ? { heading, body: end < 0 ? "" : body.slice(end + 1) } : { heading: title, body };
}

/** The headings of levels 1 and 2, outside fences. */
function headings(lines: readonly string[]): Heading[] {
  const found: Heading[] = [];
  let fenced = false;
  for (const [line, text] of lines.entries()) {
    if (/^\s*(```|~~~)/.test(text)) fenced = !fenced;
    const mark = !fenced && /^(#{1,2})[ \t]/.exec(text);
    if (!mark || BROKEN.test(text)) continue;
    found.push({ line, level: mark[1]?.length ?? 1, title: asAsked(text.slice(mark[0].length)) });
  }
  return found;
}

export interface Lifted {
  sections: { key: SectionKey; title: string; body: string }[];
  /** The document without what was lifted. */
  rest: string;
}

/**
 * The sections shown first, in their own order. One that is missing, empty or there twice is left
 * where it stands, so nothing is moved on a guess and nothing is lost.
 */
export function lifted(text: string): Lifted {
  const lines = text.split(/\r?\n/);
  const found = headings(lines);
  const gone = new Set<number>();
  const sections = SECTIONS.flatMap(({ key, asked, title }) => {
    const [at, again] = found.filter((h) => h.level === 2 && h.title === asked);
    if (!at || again) return [];
    const end = found.find((h) => h.line > at.line)?.line ?? lines.length;
    const body = lines.slice(at.line + 1, end).join("\n");
    if (!body.trim()) return [];
    for (let line = at.line; line < end; line++) gone.add(line);
    return [{ key, title, body }];
  });
  if (gone.size === 0) return { sections, rest: text };
  const rest = lines.filter((_, line) => !gone.has(line)).join("\n");
  return { sections, rest: `${rest.trimEnd()}\n` };
}

/** The most of one plain text file that is shown, in bytes. */
export const PLAIN_MAX = 2_000_000;

/**
 * Plain text: UTF-8 with no control character but tab, line feed, form feed and carriage return.
 * A longer file than `PLAIN_MAX` is judged by its start, which is all that is shown of it.
 */
export function isPlainText(bytes: Buffer): boolean {
  let end = Math.min(bytes.length, PLAIN_MAX);
  // A cut may fall inside a character: it is left out whole.
  if (end < bytes.length) while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end--;
  const start = bytes.subarray(0, end);
  return isUtf8(start) && !/(?![\t\n\f\r])\p{Cc}/u.test(start.toString("utf8"));
}

/** Whether the questions section asks anything: one line that begins with "None" does not. */
export function asks(body: string): boolean {
  const said = body.trim();
  return !/^none\b/i.test(said) || /[?\n]/.test(said);
}

/** Whether an idea is chosen: the last word on the film's concept was an approval. */
export function ideaChosen(
  decisions: readonly { gate_id: string; decision: { verdict: string } }[],
  film: string,
): boolean {
  const last = decisions.filter((d) => d.gate_id === `${film}.concept`).at(-1);
  return last?.decision.verdict === "approve";
}

export interface Measured {
  script?: string;
  output?: string;
  date?: string;
}

/** What `measurement.json` says of its files; nothing for one that does not say it. */
export function measurementOf(text: string): Measured {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {};
  }
  const of = Object(raw) as Record<string, unknown>;
  return Object.fromEntries(
    (["script", "output", "date"] as const).flatMap((key) =>
      typeof of[key] === "string" ? [[key, of[key]]] : [],
    ),
  );
}

const TITLES: Record<string, string> = {
  [SUBJECT]: WORDS.subject,
  "research/audience.md": WORDS.audience,
  "research/inspiration.md": WORDS.references,
};

/** A file's title when it gives none itself: what it is, or its name in words. */
export function titleOf(path: string): string {
  if (TITLES[path]) return TITLES[path];
  const name = path.slice(path.lastIndexOf("/") + 1).replace(/(?<=.)\.[^.]+$/, "");
  const spaced = name.replace(/[-_]+/g, " ").trim();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : name;
}

/** A picture, sound or video stands under its own title; the other loose files are data, folded. */
export const isMedia = (file: { kind: string }) => ["image", "audio", "video"].includes(file.kind);

export interface Plan<F> {
  idea: F | undefined;
  subject: F | undefined;
  /** The other documents to read, in order. */
  documents: F[];
  measurements: { id: string; files: F[] }[];
  others: F[];
}

const FIRST = ["research/audience.md", "research/inspiration.md", "research/references.md"];
const MEASURED = /^research\/measurements\/([^/]+)\//;

/** The reading order of a research submission. */
export function readingOrder<F extends { path: string }>(files: readonly F[]): Plan<F> {
  const rank = (file: F) => {
    const at = FIRST.indexOf(file.path);
    return at < 0 ? FIRST.length : at;
  };
  const measurements = new Map<string, F[]>();
  const documents: F[] = [];
  const others: F[] = [];
  let idea: F | undefined;
  let subject: F | undefined;
  for (const file of files) {
    const id = MEASURED.exec(file.path)?.[1];
    if (file.path === IDEA) idea = file;
    else if (file.path === SUBJECT) subject = file;
    else if (id !== undefined) measurements.set(id, [...(measurements.get(id) ?? []), file]);
    else if (/\.(md|txt)$/i.test(file.path)) documents.push(file);
    else others.push(file);
  }
  return {
    idea,
    subject,
    documents: documents.sort((a, b) => rank(a) - rank(b)),
    measurements: [...measurements].map(([id, list]) => ({ id, files: list })),
    others,
  };
}

/** A measurement's files: the script, what it printed, its record, then anything else. */
export function measuredFiles<F extends { path: string }>(
  files: readonly F[],
  { script, output }: Measured,
): { file: F; label: string | undefined }[] {
  const label = (path: string) => {
    const name = path.split("/").slice(3).join("/");
    if (name === script) return WORDS.script;
    if (name === output) return WORDS.output;
    return name === "measurement.json" ? WORDS.record : undefined;
  };
  const order: (string | undefined)[] = [WORDS.script, WORDS.output, WORDS.record, undefined];
  return files
    .map((file) => ({ file, label: label(file.path) }))
    .sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label));
}
