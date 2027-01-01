/**
 * Reads `show/<step>.json` and says everything that is wrong with it at once, each fault with the
 * line to write in its place. It checks the sheet alone; the files it names are `shown.ts`'s.
 */
import {
  FormatId,
  IdeasFile,
  inSeconds,
  lengthOf,
  type Miss,
  MOMENT_WORDS,
  NewIn,
  rowKind,
  Sheet,
  type SheetRow,
  STEP_NAMES,
  type StepId,
  VISIBLE,
  WEAK_MAX,
} from "@framevise/spec";
import { readFilmFile } from "../film/read.ts";
import { RefusalError } from "../process/refusal.ts";
import { MOMENT, STEPS } from "./order.ts";
import { SIZE_ROW } from "./size.ts";

/** The most a sheet may hold, in bytes. */
const SHEET_MAX = 256 * 1024;

type Field = keyof Sheet;
type Json = Record<string, unknown>;

const FIELDS = Object.keys(Sheet.shape) as Field[];
/** The fields of one step alone; the others belong to every step. */
const OWN: Partial<Record<Field, readonly StepId[]>> = {
  answers: ["intent", "explore", "plan", "looks", "moment"],
  found: ["explore"],
  pictures: ["intent"],
  rows: ["intent", "plan"],
  moments: ["plan"],
  sound: ["plan"],
  title: ["intent", "moment"],
  format: ["intent"],
  page: ["plan"],
  alsoMoment: ["looks"],
  file: ["cut"],
  silent: ["cut"],
  asked: ["cut"],
  credit: ["cut"],
  sounds: ["moment", "cut"],
  scenes: ["moment", "cut"],
  takes: ["plan", "moment", "cut"],
};

/** What agents write in place of a field, and the field. */
const MEANT: Record<string, string> = {
  options: "answers",
  choices: "answers",
  readings: "answers",
  question: "ask",
  text: "say",
  message: "say",
  summary: "say",
  weakness: "weak",
  doubt: "weak",
  unsure: "weak",
  risk: "weak",
  sources: "found",
  material: "found",
  url: "source",
  link: "source",
  license: "licence",
  path: "file",
  video: "file",
  clip: "file",
  image: "file",
  picture: "file",
  description: "line",
  sketches: "pictures",
  images: "pictures",
  settings: "rows",
  values: "others",
  sound: "file",
  name: "title",
  colors: "colours",
  palette: "colours",
  font: "letters",
  fonts: "letters",
  type: "letters",
  credits: "credit",
  requests: "asked",
  wishes: "asked",
  at: "time",
  second: "time",
  wish: "what",
  reason: "why",
  shots: "moments",
  scenes: "moments",
  beats: "moments",
  frames: "moments",
  sketch: "file",
  duration: "seconds",
  length: "seconds",
  secs: "seconds",
  wesee: "see",
  shows: "see",
  what: "see",
  wehear: "hear",
  itbecomes: "becomes",
  turnsinto: "becomes",
  next: "becomes",
  change: "new",
  changes: "newIn",
  difficult: "hard",
  song: "sound",
  music: "sound",
  audio: "sound",
};

const short = (value: unknown) => {
  const text = JSON.stringify(value) ?? "null";
  return text.length > 160 ? `${text.slice(0, 157)}…` : text;
};
const line = (field: string, value: unknown) => `"${field}": ${short(value)}`;
const write = (why: string, corrected: string): Miss => ({
  message: `${why} Write: ${corrected}`,
});

/**
 * The sheet of `step`, or the refusal that says how to write it. `again`: the user asked for a change
 * of this step, so what they had chosen may stand alone. `more`: what else this film asks of it.
 */
export function readSheet(
  dir: string,
  step: StepId,
  again = false,
  more: (sheet: Sheet) => Miss[] = () => [],
): Sheet {
  const path = `show/${step}.json`;
  const refuse = (misses: Miss[]) =>
    new RefusalError({
      error: "validation",
      message: `${STEP_NAMES[step]} cannot be shown yet: ${path} has to be corrected.`,
      misses,
    });
  let text: string;
  try {
    text = readFilmFile(dir, path, SHEET_MAX)
      .toString("utf8")
      .replace(/^\uFEFF/, "");
  } catch (e) {
    if (!(e instanceof RefusalError)) throw e;
    if (e.body.error !== "not_found") throw refuse([{ message: e.message }]);
    throw new RefusalError({
      error: "validation",
      message: `${path} is missing: it holds what the user will read. Write it, for example:\n${STEPS[step].example}`,
    });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw refuse([notJson(text, step)]);
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw refuse([write("The sheet is not one object in { }.", STEPS[step].example)]);
  }
  const parsed = Sheet.safeParse(raw);
  const misses = parsed.success ? [] : parsed.error.issues.flatMap((i) => faults(raw as Json, i));
  misses.push(...misplaced(raw as Json, step));
  if (misses.length === 0 && parsed.success) {
    misses.push(...counts(parsed.data, step, again), ...more(parsed.data));
  }
  if (misses.length > 0 || !parsed.success) throw refuse(misses);
  return parsed.data;
}

/** What is usually wrong with text that is no JSON, with the line put right when that is all. */
function notJson(text: string, step: StepId): Miss {
  const repairs = [
    (t: string) => t.replace(/,(\s*[}\]])/g, "$1"),
    (t: string) => t.replace(/[“”„]/g, '"'),
    // A line that ends where the next one starts another field, with no comma between.
    (t: string) => t.replace(/(["\d\]}]|true|false)([ \t]*\n\s*["{])/g, "$1,$2"),
    // A line broken inside a sentence.
    (t: string) =>
      t.replace(/"(?:[^"\\]|\\.)*"/gs, (s) => s.replace(/\r?\n/g, "\\n").replace(/\t/g, "\\t")),
  ];
  const tries = [...repairs, (t: string) => repairs.reduce((now, repair) => repair(now), t)];
  for (const repair of tries) {
    const mended = repair(text);
    try {
      JSON.parse(mended);
    } catch {
      continue;
    }
    const was = text.split("\n");
    const now = mended.split("\n");
    const at = now.findIndex((l, i) => l !== was[i]);
    const corrected = (now[at] ?? "").trim();
    return write(`Line ${at + 1} is not JSON.`, corrected.slice(0, 600));
  }
  return write("The sheet is not JSON.", STEPS[step].example);
}

type Issue = {
  code: string;
  path: PropertyKey[];
  message: string;
  keys?: string[];
  maximum?: number | bigint;
};

/** One schema issue as sentences that name the place and the line to write. */
function faults(raw: Json, issue: Issue): Miss[] {
  const path = issue.path.map(String);
  // One word of a list in a list, such as a colour: the whole list is written anew.
  if (issue.code !== "unrecognized_keys" && path.length > 2 && /^\d+$/.test(path.at(-1) ?? "")) {
    path.pop();
  }
  const inside = path.length > 1;
  const number = Number(path[1]) + 1;
  const at = !inside
    ? "There"
    : `In "${path[0]}"${Number.isNaN(number) ? "" : `, number ${number}`}: there`;
  const holder = path
    .slice(0, issue.code === "unrecognized_keys" ? undefined : -1)
    .reduce<unknown>((v, key) => (v as Json | undefined)?.[key], raw) as Json | undefined;
  if (issue.code === "unrecognized_keys") {
    const deeper = path[2] === "at" || path[2] === "lines" ? path[2] : "others";
    const known = inside ? (INSIDE[path.length > 2 ? deeper : (path[0] ?? "")] ?? []) : FIELDS;
    return (issue.keys ?? []).map((key) => {
      const meant = near(key, known);
      return meant
        ? write(`${at} is no "${key}".`, line(meant, holder?.[key]))
        : inside && (FIELDS as readonly string[]).includes(key)
          ? { message: `${at} is no "${key}": write it beside "${path[0]}", not inside it.` }
          : { message: `${at} is no "${key}": take it out. It may hold ${known.join(", ")}.` };
    });
  }
  const field = path.at(-1) ?? "";
  const value = holder?.[field];
  const said = value === undefined ? `"${field}" is missing.` : `"${field}" ${issue.message}.`;
  const scene = path[0] === "scenes" && field === "title" && typeof value === "string";
  const right = scene ? twoWords(value) : better(field, value, inside);
  const most = issue.code === "too_big" ? Number(issue.maximum) : undefined;
  const short = most && typeof right === "string" ? cutShort(right, most) : right;
  return [write(`${at.replace(/[Tt]here$/, "")}${said}`, line(field, short))];
}

/** What one thing in a list may hold. */
const INSIDE: Record<string, readonly string[]> = {
  answers: [
    "id",
    "title",
    "line",
    "file",
    "suggested",
    "colours",
    "letters",
    "from",
    "weak",
    "name",
  ],
  found: ["title", "line", "file", "source", "licence"],
  pictures: ["title", "file"],
  rows: ["name", "value", "line", "file", "others", "kind", "size"],
  others: ["value", "line", "file", "size"],
  asked: ["time", "what", "done", "why"],
  came: ["note", "done", "what", "why", "at"],
  at: ["answer", "moment", "picture", "row", "time"],
  moments: [
    "title",
    "name",
    "seconds",
    "file",
    "see",
    "hear",
    "becomes",
    "new",
    "newIn",
    "big",
    "hard",
  ],
  sounds: ["voice", "music", "effects"],
  scenes: ["title", "from", "to", "moment"],
  takes: ["id", "title", "file", "part", "line", "lines"],
  lines: ["text", "from", "to"],
  ideas: ["id", "title", "file", "from", "to", "suggested"],
};

/** The field that `key` was meant for. */
export function near(key: string, known: readonly string[]): string | undefined {
  const plain = key.toLowerCase().replace(/[^a-z]/g, "");
  const meant = MEANT[plain];
  if (meant && known.includes(meant)) return meant;
  return known.find((k) => {
    const other = k.toLowerCase();
    return other === plain || other === `${plain}s` || `${other}s` === plain;
  });
}

/** A moment's title as the name of a scene: its first two words, without the article. */
export const twoWords = (title: string): string => {
  const name = title
    .trim()
    .replace(/^(?:the|an?)\s+(?=\S)/i, "")
    .split(/\s+/)
    .slice(0, 2)
    .join(" ")
    .slice(0, 30);
  return `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
};

/** The value put right where that can be told, else one to start from. */
function better(field: string, value: unknown, inside: boolean): unknown {
  const text = typeof value === "string" && VISIBLE.test(value) ? value : undefined;
  switch (field) {
    case "id": {
      const plain = (text ?? "")
        .normalize("NFD")
        .toLowerCase()
        .replace(/\p{M}/gu, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      return plain || "a";
    }
    case "title":
      return text
        ? oneLine(text).slice(0, inside ? 40 : 200)
        : inside
          ? "A short name"
          : "The film's name";
    case "line":
      return text ? oneLine(text) : "One sentence.";
    case "ask":
      return text ? oneLine(text) : "Which one?";
    case "licence":
      return text ? oneLine(text) : "CC BY 4.0";
    case "file":
      return (
        text
          ?.replace(/^\.\//, "")
          .replaceAll("\\", "/")
          .replace(/^(\/|\.\.\/).*\//, "tests/") ?? "tests/a.png"
      );
    case "source":
      return text && /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(text)
        ? `https://${text}`
        : "https://the.page/it-was-found-on";
    case "format": {
      const shape = text?.replace(/[^0-9]+/g, "x");
      return FormatId.safeParse(shape).success ? shape : "9x16";
    }
    case "page":
      return "plan.md";
    case "name":
      return text ? oneLine(text).slice(0, 40) : "Length";
    case "value":
      return text ? oneLine(text).slice(0, 60) : "60 seconds";
    case "kind":
      return "voice";
    case "from":
      if (Array.isArray(value) && value.length > 0) return value.slice(0, 4);
      return typeof value === "string" ? [value] : ["ball"];
    case "part":
    case "voice":
    case "music":
    case "effects":
      return field === "part" ? "voice" : `film/${field}.wav`;
    case "suggested":
    case "big":
    case "hard":
      return true;
    case "colours": {
      const found = JSON.stringify(value ?? "").match(/#[0-9a-f]{6}\b/gi) ?? [];
      return found.length > 1 ? found.slice(0, 8) : ["#1f35f2", "#fbf0dc"];
    }
    case "letters":
      return "tests/letters-a.png";
    case "seconds":
      return Number.parseFloat(String(value)) > 0 ? Number.parseFloat(String(value)) : 4;
    case "see":
      return text ? oneLine(text).slice(0, 300) : "What a camera would see.";
    case "hear":
    case "becomes":
      return text ? oneLine(text).slice(0, 300) : "In a few words.";
    case "new":
      return text ? oneLine(text).slice(0, MOMENT_WORDS.new) : "We are nearer now.";
    case "newIn": {
      const said = JSON.stringify(value ?? "");
      return NewIn.options.filter((one) => said.includes(one));
    }
    case "sound":
      return "tried/song-cut.wav";
    case "rows":
      return Array.isArray(value) && value.length > 0
        ? value.slice(0, 6)
        : [{ name: "Length", value: "60 seconds" }];
    case "others":
      return Array.isArray(value) && value.length > 0
        ? value.slice(0, 3)
        : [{ value: "Another one" }];
    case "pictures":
      return Array.isArray(value) && value.length > 0
        ? value.slice(0, 8)
        : [{ title: "Beginning", file: "tried/beginning.png" }];
    case "size":
      return "small";
    case "alsoMoment":
      return value === "true";
    case "say":
      return "What the user should read, in plain words.";
    case "weak":
      return inside ? DOUBT : "Second 4 is slow.";
    case "asked":
      return ASKED;
    case "came":
      return [{ note: "n-1234", done: true, what: "What you did" }];
    case "note":
      return text ?? "n-1234";
    case "own":
      return Array.isArray(value) ? value.slice(0, 10) : ["A new title"];
    case "what":
      return text ? oneLine(text).slice(0, 120) : "Less to read";
    case "why":
      return text ? oneLine(text).slice(0, 200) : "Lighter looked like plastic.";
    case "time":
      return Number.parseFloat(text ?? "") || 26;
    case "done":
      return false;
    case "credit":
      return text ? oneLine(text).slice(0, 300) : "Its song, who made it, its licence";
    case "silent":
      return "the user's own words that ask for no sound";
    default:
      return [];
  }
}

/** What the sheet says of each thing the user asked for. */
export const ASKED = [
  { time: 14, what: "Lighter honey", done: false, why: "Lighter looked like plastic." },
  { time: 26, what: "Less to read", done: true },
];

export const oneLine = (text: string) =>
  text.replace(/[\p{Cc}\p{Zl}\p{Zp}\s\u200b]+/gu, " ").trim();

/** `text` in one line of at most `most` letters, cut after a whole word. */
export function cutShort(text: string, most: number): string {
  const said = oneLine(text);
  if (said.length <= most) return said;
  const whole = said.slice(0, most - 1).replace(/\s+\S*$/, "");
  return `${whole.replace(/[\s,;:.(–—-]+$/, "")}…`;
}

/** The fields that belong to another step. */
function misplaced(raw: Json, step: StepId): Miss[] {
  return Object.entries(OWN).flatMap(([field, steps]) => {
    if (raw[field] === undefined || steps.includes(step)) return [];
    const where = steps.map((s) => STEP_NAMES[s]).join(", ");
    if (step === "plan" && field === "scenes" && raw.moments === undefined) {
      return [write('There is no "scenes".', line("moments", raw.scenes))];
    }
    const instead =
      step === "cut" && field === "answers" ? ' The film stands in "file": "film/film.mp4".' : "";
    return [
      {
        message: `"${field}" belongs to ${where}, not to ${STEP_NAMES[step]}: take it out.${instead}`,
      },
    ];
  });
}

/** What keeps a row from saying how big the film is, whichever of its values the user takes. */
function sizeFaults(rows: readonly SheetRow[]): Miss[] {
  const sized = rows.filter((row) => [row, ...(row.others ?? [])].some(({ size }) => size));
  if (sized.length > 1)
    return [{ message: 'Two rows have a "size". One says how big the film is.' }];
  const [row] = sized;
  const { size, others = [] } = row ?? {};
  if (!row || (size && others.length === 1 && others[0]?.size && others[0].size !== size))
    return [];
  return [
    write(
      `The row "${row.name}" says how big the film is: it has one of the two sizes, and the other one in "others", each with its "size".`,
      SIZE_ROW,
    ),
  ];
}

/** What Intent shows: ways to choose from, each with its picture, or one question in words. */
function intentFaults(sheet: Sheet): Miss[] {
  const { answers = [], rows = [], pictures, ask, format } = sheet;
  const misses: Miss[] = [];
  const pictured = answers.some((a) => a.file);
  const suggested = answers.filter((a) => a.suggested).length;
  if (answers.length === 1) {
    misses.push(
      write(
        "Intent shows two or three ways to choose from, or one question with two or three answers; here is one answer.",
        `"answers": [${["a", "b", "c"].map((id) => example(id, `tried/${id}.png`)).join(", ")}]`,
      ),
    );
  } else if (pictured) {
    if (rows.length > 0 || pictures) {
      misses.push({
        message:
          'With ways to choose from there is no film yet, so no "rows" and no "pictures": take them out.',
      });
    }
    if (suggested > 1) {
      misses.push({
        message: 'Only one of the ways has "suggested": true, the one you would take.',
      });
    }
  } else if (answers.length > 0 && suggested !== 1) {
    misses.push({
      message:
        `Are these the answers to one question? Then ${suggested === 0 ? "one" : "only one"} of them has "suggested": true, the one you would take. ` +
        `Are they ways to tell a raw idea? Then each has its picture, such as "file": "tried/${answers[0]?.id}.png".`,
    });
  } else if (answers.length > 0 && ask === undefined) {
    misses.push(
      write("The question to these answers is missing.", line("ask", "How should it end?")),
    );
  }
  for (const [i, row] of rows.entries()) {
    if (rowKind(row) !== "shape") continue;
    if (format === undefined) {
      misses.push(write("A row with the shape needs the film's format.", line("format", "16x9")));
    }
    if (row.others) {
      misses.push({
        message: `In "rows", number ${i + 1}: the app offers the shapes by itself. Take "others" out.`,
      });
    }
  }
  return misses;
}

/** Where each answer may have its own doubt under its words. */
const DOUBTED: readonly StepId[] = ["explore", "looks", "moment"];
const DOUBT = "Its turn is hard to show in a sketch.";

/** What an idea looks like in the file of `framevise answer --ideas`. */
export const IDEA =
  '{ "id": "thin", "title": "Thin bones", "file": "tried/thin.mp4", "from": 11, "to": 16 }';

/** The ideas in `path`, a file of the film; else the refusal that says how to write them. */
export function readIdeas(dir: string, path: string): IdeasFile {
  const list = `[${IDEA}, { "id": "whole", …, "suggested": true }]`;
  const refuse = (...misses: Miss[]) =>
    new RefusalError({
      error: "validation",
      message: `Nothing was sent yet: ${path} has to be corrected.`,
      misses,
    });
  let raw: unknown;
  try {
    raw = JSON.parse(readFilmFile(dir, path, SHEET_MAX).toString("utf8"));
  } catch (e) {
    if (!(e instanceof RefusalError)) throw refuse(write("The ideas are not JSON.", list));
    if (e.body.error !== "not_found") throw refuse({ message: e.message });
    throw refuse({ message: `${path} is not in the folder of the film. Write it: ${list}` });
  }
  // Some write the list as a sheet writes one.
  const held = (raw as { ideas?: unknown } | null)?.ideas;
  const ideas = held ?? raw;
  if (!Array.isArray(ideas) || ideas.length < 2 || ideas.length > 3) {
    throw refuse(write("The ideas are a list of two or three.", list));
  }
  const parsed = IdeasFile.safeParse(ideas);
  if (!parsed.success) {
    throw refuse(
      ...parsed.error.issues.flatMap((i) =>
        faults({ ideas }, { ...i, path: ["ideas", ...i.path] }),
      ),
    );
  }
  const misses: Miss[] = twice(parsed.data, "ideas");
  if (parsed.data.filter((one) => one.suggested).length !== 1) {
    misses.push({ message: 'One of the ideas has "suggested": true, the one you would take.' });
  }
  if (misses.length > 0) throw refuse(...misses);
  return parsed.data;
}

/** The ids that stand for two things of one list. */
const twice = (list: readonly { id: string }[], name: string): Miss[] => {
  const ids = list.map(({ id }) => id);
  return ids.flatMap((id, i) =>
    ids.indexOf(id) < i ? [write(`Two ${name} have the id "${id}".`, line("id", `${id}-2`))] : [],
  );
};

const example = (id: string, file: string) =>
  `{ "id": "${id}", "title": "A short name", "line": "One sentence."${file ? `, "file": "${file}"` : ""} }`;

/** The longest sentence that is read as a headline. */
const HEADLINE = 160;

/** What keeps the plan from being the film in moments. */
function planFaults(sheet: Sheet): Miss[] {
  const { say, moments, rows = [], answers = [], ask, page } = sheet;
  if (!moments) {
    return [
      write(
        "The film plan is the film in moments, each with a quick grey sketch.",
        `"moments": [${MOMENT}, …]`,
      ),
      ...(page ? [{ message: 'Take "page" out: framevise writes plan.md from the moments.' }] : []),
    ];
  }
  const misses: Miss[] = [];
  if (page) {
    misses.push({ message: 'Take "page" out: framevise writes plan.md from the moments.' });
  }
  if (oneLine(say).length > HEADLINE) {
    misses.push({
      message: `"say" is the film in one sentence, at most ${HEADLINE} letters, and it has ${oneLine(say).length}. What happens in a moment goes into its "see".`,
    });
  }
  const big = moments.filter((one) => one.big).length;
  if (big !== 1) {
    misses.push({
      message: `One of the moments is the big one and has "big": true; here ${big === 0 ? "none has" : `${big} have`} it.`,
    });
  }
  const files = moments.map(({ file }) => file);
  for (const [i, file] of files.entries()) {
    if (files.indexOf(file) === i) continue;
    misses.push({
      message: `The moments ${files.indexOf(file) + 1} and ${i + 1} have the same sketch, ${file}. Each has its own.`,
    });
  }
  const all = lengthOf(moments);
  const row = rows.find((one) => rowKind(one) === "length");
  const said = Number(/\d+(?:[.,]\d+)?/.exec(row?.value ?? "")?.[0]?.replace(",", "."));
  if (!row) {
    misses.push(
      write(
        "The film's length is missing in the rows.",
        `"rows": [{ "name": "Length", "value": "${inSeconds(all)}" }, …]`,
      ),
    );
  } else if (said !== all) {
    misses.push(
      write(
        `The moments last ${inSeconds(all)} together, and "${row.name}" says ${row.value}.`,
        line("value", row.value.replace(/\d+(?:[.,]\d+)?/, String(all))),
      ),
    );
  }
  for (const [i, song] of rows.entries()) {
    if (rowKind(song) !== "sound" || !song.others) continue;
    for (const { value, line: kind, file } of [song, ...song.others]) {
      // One with neither is no song: "No music".
      if ((kind === undefined) === (file === undefined)) continue;
      const own = {
        value,
        line: kind ?? "Slow piano, one deep drum",
        file: file ?? "tried/song-1.wav",
      };
      misses.push(
        write(
          `In "rows", number ${i + 1}: the user hears "${value}" and reads what kind of song it is, so it has both "line" and "file".`,
          JSON.stringify(own),
        ),
      );
    }
  }
  if (answers.some((a) => a.file)) {
    misses.push({
      message: 'The answers on the film plan are words. Take "file" out of them.',
    });
  }
  if (answers.length > 0 && answers.filter((a) => a.suggested).length !== 1) {
    misses.push({ message: 'One of the answers has "suggested": true, the one you would take.' });
  }
  if ((ask !== undefined || answers.length > 0) && (ask === undefined || answers.length < 2)) {
    misses.push({
      message:
        'A question has "ask" and two or three "answers"; else it has neither. For example: ' +
        '"ask": "What are the last words?", "answers": [{ "id": "a", "title": "Bring your mess.", ' +
        '"line": "It invites.", "suggested": true }, { "id": "b", "title": "None", "line": "Only the logo." }]',
    });
  }
  return misses;
}

/** How many answers a step takes, and what else it cannot be shown without. */
function counts(sheet: Sheet, step: StepId, again: boolean): Miss[] {
  const { answers = [] } = sheet;
  const misses: Miss[] = [];
  const said = answers.length === 1 ? "one answer" : `${answers.length || "no"} answers`;
  if (step === "intent") misses.push(...intentFaults(sheet));
  misses.push(...sizeFaults(sheet.rows ?? []));
  if (step === "moment" && (answers.length < 1 || answers.length > 2)) {
    misses.push(
      write(
        `The big moment is shown in one or two versions; here are ${said}.`,
        `"answers": [${["a", "b"].map((id) => example(id, `tests/${id}.mp4`)).join(", ")}]`,
      ),
    );
  }
  const several = step === "explore" || step === "looks";
  if (several && answers.length < (again ? 1 : 2)) {
    const file = (id: string) => (step === "explore" ? "" : `tests/${id}.png`);
    misses.push(
      write(
        `${STEP_NAMES[step]} shows two or three answers to choose from; here ${answers.length === 1 ? "is" : "are"} ${said}.`,
        `"answers": [${["a", "b"].map((id) => example(id, file(id))).join(", ")}]`,
      ),
    );
  }
  if (step === "explore" && answers.filter((a) => a.suggested).length > 1) {
    misses.push({
      message: 'Only one of the directions has "suggested": true, the one you would take.',
    });
  }
  const ids = answers.map((a) => a.id);
  for (const [i, id] of ids.entries()) {
    if (ids.indexOf(id) < i) {
      const free = ["a", "b", "c"].find((other) => !ids.includes(other)) ?? `${id}-2`;
      misses.push(write(`Two answers have the id "${id}".`, line("id", free)));
    }
  }
  const ways = step === "intent" && answers.length > 1 && answers.some((a) => a.file);
  const byEye = step === "looks" || step === "moment";
  if (byEye && answers.filter((a) => a.suggested).length > 1) {
    misses.push({
      message: 'Only one answer has "suggested": the one you would take. Take the others out.',
    });
  }
  for (const [i, a] of answers.entries()) {
    for (const field of ["colours", "letters"] as const) {
      if (step === "looks" || a[field] === undefined) continue;
      misses.push({
        message: `In "answers", number ${i + 1}: "${field}" belongs to Look, not to ${STEP_NAMES[step]}: take it out.`,
      });
    }
    if (a.weak && !DOUBTED.includes(step)) {
      misses.push({
        message: `In "answers", number ${i + 1}: "weak" belongs to ${DOUBTED.map((s) => STEP_NAMES[s]).join(", ")}, not to ${STEP_NAMES[step]}: take it out.`,
      });
    }
    for (const field of ["from", "name"] as const) {
      if (step === "explore" || a[field] === undefined) continue;
      misses.push({
        message: `In "answers", number ${i + 1}: "${field}" belongs to Explore. Take it out.`,
      });
    }
    if (a.line === undefined && step !== "plan" && (step !== "intent" || ways)) {
      misses.push(
        write(`In "answers", number ${i + 1}: "line" is missing.`, line("line", "One sentence.")),
      );
    }
  }
  const [first] = answers;
  if (first && answers.length > 1 && DOUBTED.includes(step)) {
    const length = oneLine(sheet.weak ?? "").length;
    if (length > WEAK_MAX) {
      misses.push(
        write(
          `"weak" is about all the answers together, at most ${WEAK_MAX} letters, and it has ${length}. What you doubt about one answer stands in that answer, in one short line, and "weak" goes out of the sheet.`,
          `{ "id": "${first.id}", "title": ${JSON.stringify(first.title)}, …, "weak": "${DOUBT}" }, and so in each answer you doubt.`,
        ),
      );
    }
  }
  const needsFile = ways || byEye;
  for (const [i, a] of needsFile ? answers.entries() : []) {
    if (a.file !== undefined) continue;
    const ext = step === "moment" ? "mp4" : "png";
    const what = step === "moment" ? "clip" : step === "looks" ? "picture or clip" : "picture";
    misses.push(
      write(
        `In "answers", number ${i + 1}: its ${what} is missing.`,
        line("file", `${ways ? "tried" : "tests"}/${a.id}.${ext}`),
      ),
    );
  }
  misses.push(...twice(sheet.takes ?? [], "takes"));
  for (const [i, { from }] of (sheet.scenes ?? []).entries()) {
    const before = sheet.scenes?.[i - 1];
    if (!before || from >= before.to) continue;
    misses.push(
      write(
        `In "scenes", number ${i + 1} begins before number ${i} has ended.`,
        line("from", before.to),
      ),
    );
  }
  if (step === "plan") misses.push(...planFaults(sheet));
  if (step === "cut" && sheet.file === undefined) {
    misses.push(write("The film itself is missing.", line("file", "film/film.mp4")));
  }
  const letters = oneLine(sheet.say).length;
  if (step === "cut" && letters > HEADLINE) {
    misses.push(
      write(
        `"say" stands beside the film: two short sentences, at most ${HEADLINE} letters, and it has ${letters}. The rest belongs in the chat.`,
        line("say", "The whole film with its song. Look at second 8, where the crust opens."),
      ),
    );
  }
  return misses;
}

/** The pages a user may bring along, by step; the other steps are always shown. */
export const PAGES: Partial<Record<StepId, string>> = {
  intent: "intent.md",
  explore: "explore.md",
  plan: "plan.md",
};

const RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/;
const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||(?<!\\)\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim());

/** The rows of the first table in Markdown `text`, its head left out; none when it has no table. */
export function tableRows(text: string): { head: string[]; rows: string[][]; at: number } {
  const all = text.split(/\r?\n/);
  const rule = all.findIndex((l, i) => i > 0 && RULE.test(l) && (all[i - 1] ?? "").includes("|"));
  if (rule < 0) return { head: [], rows: [], at: 0 };
  const rows: string[][] = [];
  for (const l of all.slice(rule + 1)) {
    if (!l.includes("|") || l.trim() === "") break;
    rows.push(cells(l));
  }
  return { head: cells(all[rule - 1] ?? ""), rows, at: rule + 2 };
}
