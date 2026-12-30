/**
 * The table of Explore: what the team saved in `finds/`, one small file for each thing, and what the
 * user said of it. Read whenever the app asks, and written down in the journal as it comes, so that
 * the first of them stays the first after a restart, and a file that goes away leaves its place.
 */
import { randomBytes } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { extname, join } from "node:path";
import {
  ANSWER_MAX,
  FIND_WORDS,
  Find,
  FindKind,
  type Note,
  QUESTION_MAX,
  type RoomFind,
  type RoomQuestion,
  type RoomTable,
  type ShownMedia,
  Slug,
  TextLine,
  WHY_MAX,
} from "@framevise/spec";
import { filmPath } from "../film/confine.ts";
import { readFilmFile } from "../film/read.ts";
import type { HostRow, Journal } from "../journal/index.ts";
import { probe } from "../media/index.ts";
import { type PictureOf, pictureOfPage } from "./preview.ts";
import { cutShort, near, oneLine } from "./sheet.ts";
import { KINDS } from "./shown.ts";
import { flat } from "./words.ts";

const FOLDER = "finds";
const PAGE = "explore.md";
/** Pictures of other people's pages: the name of the folder is what may be done with them. */
const PREVIEWS = `${FOLDER}/only-to-look-at`;
/** Kinds that he judges by looking. */
const LOOKED_AT: readonly FindKind[] = ["film", "inspiration", "picture", "test"];
/** Pages that are read at one time. */
const READING = 3;
/** Smaller is a sign of the site and no picture of the thing. */
const PREVIEW_MIN = 200;
/** A square one is, up to this. */
const SIGN_MAX = 420;
/** The most finds on one table, and the most a find's file may hold, in bytes. */
const FINDS_MAX = 200;
const FIND_MAX = 16 * 1024;

const FIELDS = Object.keys(Find.shape);
const KIND_WORDS: [RegExp, FindKind][] = [
  [/song|music|track|canci|músic/i, "song"],
  [/voice|voz|voces/i, "voice"],
  [/font|letter|typeface|typograph|tipograf|letras/i, "font"],
  [/picture|photo|image|foto|imagen/i, "picture"],
  [/fact|number|claim|dato/i, "fact"],
  [/test|tries|try|prob/i, "test"],
  [/ours|similar|competitor/i, "film"],
  [/inspir|reference/i, "inspiration"],
];
const wordKind = (words: string) => KIND_WORDS.find(([word]) => word.test(words))?.[1];

/** What a helper usually brings, where its brief does not say. */
const USUAL: Record<string, FindKind> = {
  "fv-researcher": "fact",
  "fv-scout": "inspiration",
  "fv-art-director": "test",
  "fv-animator": "test",
  "fv-sound-maker": "song",
};

/**
 * What a helper of Explore is to bring, and because of which find: its brief says it in a line
 * `Brings: song from ball`; else the task and who it is.
 */
export function broughtBy(
  agent: string,
  task: string,
  brief: string,
): { brings?: FindKind; from?: string } {
  const [, said = "", from] =
    /^[ \t]*Brings:[ \t]*([\w-]+)(?:[ \t,]+from[ \t]+([a-z0-9-]+))?/im.exec(brief) ?? [];
  const brings =
    FindKind.safeParse(said.toLowerCase()).data ??
    wordKind(said) ??
    (agent === "fv-scout" ? wordKind(task) : undefined) ??
    USUAL[agent];
  return {
    ...(brings ? { brings } : {}),
    ...(from && Slug.safeParse(from).success ? { from } : {}),
  };
}

/**
 * The last two parts of the file or folder that `source` names, without the home folder; undefined
 * where it names none. A first part with a dot is a site's name that lacks its https://.
 */
function onThisMac(source: string): string | undefined {
  const said = source.trim();
  if (!/^(?:file:\/\/|\/|~\/|\.{1,2}\/|[^./:\n]+\/)/.test(said)) return undefined;
  let path = said.replace(/^file:\/\//, "");
  if (path !== said) {
    try {
      path = decodeURIComponent(path);
    } catch {
      // A % that is part of the name.
    }
  }
  if (path.startsWith(`${homedir()}/`)) path = path.slice(homedir().length);
  const parts = path.split("/").filter((part) => !["", ".", "..", "~"].includes(part));
  return parts.slice(-2).join("/") || undefined;
}

/** Without these there is no find to show. */
const NEEDED = new Set(["kind", "title"]);

/**
 * The find that `text` holds, and what is wrong with it in sentences. A field under another name or a
 * line that is too long is put right and told, and a wrong field is left out and told; without a
 * find, `faults` says what to write. `long`:
 * what he would have to read on the table is too much for two seconds.
 */
export function readFind(text: string): { find?: Find; faults: string[]; long?: boolean } {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return { faults: [`it is not JSON. Write: ${EXAMPLE}`] };
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { faults: [`it is not one object in { }. Write: ${EXAMPLE}`] };
  }
  const faults: string[] = [];
  const find: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === null || value === "") continue;
    const name = FIELDS.includes(key) ? key : near(key, FIELDS);
    if (!name || (name !== key && name in raw)) {
      faults.push(`there is no "${key}"; it may hold ${FIELDS.join(", ")}.`);
      continue;
    }
    find[name] = value;
  }
  if (typeof find.kind === "string" && !FindKind.safeParse(find.kind).success) {
    find.kind = wordKind(find.kind) ?? find.kind;
  }
  if (Array.isArray(find.from)) find.from = find.from[0];
  if (typeof find.who === "string") find.who = find.who.split(":").at(-1);
  const most = { ...FIND_WORDS, title: find.kind === "fact" ? FIND_WORDS.fact : FIND_WORDS.title };
  let long = false;
  for (const field of ["title", "line"] as const) {
    const value = find[field];
    if (typeof value !== "string" || oneLine(value).length <= most[field]) continue;
    long = true;
    const said = oneLine(value);
    const what = field === "title" ? "a few words" : "one short line";
    faults.push(
      `"${field}" is read in a second: ${what}, at most ${most[field]} letters, and it has ${said.length}. What is longer goes into "text".`,
    );
    // Nothing that was written is lost: it is there when he opens the thing.
    find.text = [find.text, said].filter((one) => typeof one === "string").join("\n\n");
    const whole = said.slice(0, most[field]).replace(/\s+\S*$/, "");
    find[field] = `${whole.replace(/[\s,;:.(–—-]+$/, "")}…`;
  }
  if (typeof find.text === "string") find.text = find.text.slice(0, 1500);
  if (typeof find.question === "string") find.question = cutShort(find.question, QUESTION_MAX);
  for (const [field, most] of [
    ["by", 120],
    ["licence", 200],
    ["failed", 200],
  ] as const) {
    const value = find[field];
    if (typeof value !== "string") continue;
    const said = oneLine(value);
    find[field] = said.length > most ? `${said.slice(0, most - 1)}…` : said;
  }
  if (typeof find.source === "string" && !/^https?:/i.test(find.source.trim())) {
    // A site's name without https:// is no path, and the pattern would take it for one.
    find.source = onThisMac(find.source) ?? `//${find.source}`;
  }
  let parsed = Find.safeParse(find);
  if (parsed.success) return { find: parsed.data, faults, long };
  const wrong = new Map(
    parsed.error.issues.map(({ path, message }) => [String(path[0] ?? ""), message]),
  );
  const shown = [...wrong.keys()].every((field) => !NEEDED.has(field));
  for (const [field, message] of wrong) {
    const said =
      find[field] === undefined
        ? `"${field}" is missing`
        : field === "kind"
          ? `"kind" is one of ${FindKind.options.join(", ")}`
          : `"${field}" ${message}`;
    faults.push(shown ? `${said}: it is shown without "${field}".` : `${said}.`);
    if (shown) delete find[field];
  }
  parsed = Find.safeParse(find);
  return parsed.success ? { find: parsed.data, faults, long } : { faults };
}

/** One find, as a file of it is written. */
export const EXAMPLE =
  '{ "kind": "inspiration", "title": "A light that crosses a room", "line": "The light tells the time.", "text": "All else there is to say.", "source": "https://its-page", "by": "Its maker" }';

type FindRow = Extract<HostRow, { what: "find" }>;

/** The finds and the empty places, in the order they first came. */
function findsIn(journal: Journal, slug: string): Map<string, RoomFind> {
  const finds = new Map<string, RoomFind>();
  for (const { row } of journal.host(slug)) {
    if (row.what === "find") {
      const { session: _, what: __, ...now } = row;
      const { first = placeOf(row), preview, find } = finds.get(row.id) ?? {};
      const kept = preview && find?.source === row.find.source ? { preview } : {};
      finds.set(row.id, { ...now, ...kept, first });
    } else if (row.what === "page") {
      const last = finds.get(row.id);
      if (last && last.find.source === row.source) {
        const { preview: _, ...rest } = last;
        finds.set(row.id, row.preview ? { ...rest, preview: row.preview } : rest);
      }
    } else if (row.what === "lost") {
      const last = finds.get(row.id);
      if (last) finds.set(row.id, { ...last, gone: true });
    }
  }
  return finds;
}

/** By what it keeps its place. */
const placeOf = ({ find, media }: FindRow): RoomFind["first"] => {
  const { w, h } = media.find((m) => m.w && m.h) ?? {};
  return { kind: find.kind, files: media.length, ...(w && h ? { w, h } : {}) };
};

/** What he last said of each find, among his notes. */
export function marksIn(notes: readonly Note[]): Map<string, { mark: string; note: Note }> {
  const marks = new Map<string, { mark: string; note: Note }>();
  for (const note of notes) {
    const { find, mark } = note.where.at ?? {};
    if (find && mark) marks.set(find, { mark, note });
  }
  return marks;
}

const bare = (text: string) => oneLine(text.replace(/[*_`]/g, ""));

/** The heading of `explore.md`, as the user reads it. */
function lookIn(page: string): string | undefined {
  const said = bare(/^#[ \t]+(.+)$/m.exec(page)?.[1] ?? "").replace(/^we look for:?\s*/i, "");
  if (/^explore\b/i.test(said) || !TextLine.max(200).safeParse(said).success) return undefined;
  return said.charAt(0).toUpperCase() + said.slice(1);
}

type Asked = Omit<RoomQuestion, "finds">;

/** The line under a question that puts it to the user, and says why. */
const FOR_HIM = /^\s*(?:[-*][ \t]+)?[*_]*for the user[*_]*[ \t]*:[*_]*[ \t]*(.*)$/i;

/**
 * The questions of `explore.md`: a small heading that asks, and the line under it, which answers. A
 * line `For the user: <why>` among them puts the question to him. `faults`: what is too long there.
 */
export function questionsIn(page: string): { asked: Asked[]; faults: string[] } {
  const lines = page.split(/\r?\n/);
  const faults: string[] = [];
  const asked = lines.flatMap((line, i): Asked[] => {
    const said = bare(/^##+[ \t]+(.+[?？])[ \t*_`]*$/.exec(line)?.[1] ?? "");
    if (!TextLine.safeParse(said).success) return [];
    const end = lines.findIndex((next, n) => n > i && /^\s*#/.test(next));
    const own = lines.slice(i + 1, end < 0 ? undefined : end).filter((next) => /\S/.test(next));
    const put = own.find((next) => FOR_HIM.test(next));
    const under = own.find((next) => next !== put) ?? "";
    const answer = /^\s*[|>]/.test(under) ? "" : bare(under.replace(/^\s*[-*][ \t]+/, ""));
    const why = bare(put?.match(FOR_HIM)?.[1] ?? "");
    const question = cutShort(said, QUESTION_MAX);
    const long = (what: string, text: string, most: number) => {
      if (text.length <= most) return;
      faults.push(
        `${what} "${question}" is cut in the app: it has ${text.length} letters, and at most ${most} are shown. Say it shorter; the rest stays further down on the page.`,
      );
    };
    long("the answer to", answer, ANSWER_MAX);
    long("the reason for", why, WHY_MAX);
    if (put && !why) {
      faults.push(`"${question}" is put to the user and does not say why: "For the user: <why>".`);
    }
    return [
      {
        question,
        ...(answer ? { answer: cutShort(answer, ANSWER_MAX) } : {}),
        ...(put ? { forHim: true } : {}),
        ...(why ? { why: cutShort(why, WHY_MAX) } : {}),
      },
    ];
  });
  return { asked, faults };
}

/** The questions of the page, then those that only finds name, each with its finds. */
function byQuestion(asked: readonly Asked[], finds: Iterable<RoomFind>): RoomQuestion[] {
  const questions = new Map<string, RoomQuestion>();
  const at = (one: Asked) => {
    const key = flat(one.question);
    const known = questions.get(key) ?? { ...one, finds: [] };
    questions.set(key, known);
    return known;
  };
  for (const one of asked) at(one);
  for (const { id, find, gone } of finds) {
    if (find.question && !gone) at({ question: find.question }).finds.push(id);
  }
  return [...questions.values()];
}

export interface Finds {
  /** Looks at the folder and answers the table; undefined where nothing was ever saved. */
  table(): Promise<RoomTable | undefined>;
  /** The find of this id as it was last seen, one that is there. */
  known(id: string): RoomFind | undefined;
  /**
   * The question of the team that a helper works on: the one its brief names in a line `Answers:`,
   * else the one whose words the brief holds, else the one that the find it was called because of answers. Undefined where neither says it.
   */
  questionOf(brief: string, from?: string): string | undefined;
  /** What is wrong with the files and the page, each with its name. */
  faults(): string[];
  /** The questions that the page puts to the user, with what is known of the answer. */
  forHim(): Omit<RoomQuestion, "finds">[];
  /**
   * Of what the files say wrongly, the lines that nobody was told yet; with `name` and `faults`, of
   * that one file as it is about to be written. It reads the files as they are now.
   */
  untold(name?: string, faults?: readonly string[]): string[];
}

export function openFinds({
  journal,
  slug,
  dir,
  pictureOf = pictureOfPage,
}: {
  journal: Journal;
  slug: string;
  dir: string;
  pictureOf?: PictureOf | undefined;
}): Finds {
  /** The lines that `untold` gave. */
  const said = new Set<string>();

  /** What is wrong with a file, as it was at that time. */
  const wrong = new Map<string, { at: string; faults: string[] }>();

  const stamp = (path: string) => {
    const stat = lstatSync(join(dir, path), { throwIfNoEntry: false });
    return stat?.isFile() && stat.size > 0 ? stat.mtimeMs : undefined;
  };

  const measured = async (path: string): Promise<ShownMedia | undefined> => {
    const kind = KINDS[extname(path).toLowerCase()];
    if (!kind || kind === "page") return undefined;
    if (kind === "font" || path.toLowerCase().endsWith(".svg")) return { path };
    const of = await probe(filmPath(dir, path)).catch(() => undefined);
    if (!of) return undefined;
    const { video, audio, duration } = of;
    const seconds = duration > 0 ? { seconds: duration } : {};
    if (kind === "sound") return audio ? { path, ...seconds } : undefined;
    if (!video?.w || !video.h) return undefined;
    const size = { path, w: video.w, h: video.h };
    return kind === "picture" ? size : { ...size, ...seconds, sound: Boolean(audio) };
  };

  const names = (): string[] => {
    try {
      if (!lstatSync(join(dir, FOLDER)).isDirectory()) return [];
      return readdirSync(join(dir, FOLDER)).filter((name) => /^[^.].*\.json$/i.test(name));
    } catch {
      return [];
    }
  };

  /** Reads one find again when it or a file of it changed since. */
  const read = async (id: string, last: RoomFind | undefined): Promise<void> => {
    const path = `${FOLDER}/${id}.json`;
    const own = stamp(path);
    if (own === undefined) return;
    const files = ({ file, more = [] }: Find) => [...new Set([...(file ? [file] : []), ...more])];
    const at = (find?: Find) =>
      new Date(
        Math.max(own, ...(find ? files(find).flatMap((one) => stamp(one) ?? []) : [])),
      ).toISOString();
    if (last && !last.gone && last.at === at(last.find) && !wrong.get(id)?.faults.length) return;
    let text: string;
    try {
      text = readFilmFile(dir, path, FIND_MAX).toString("utf8");
    } catch (e) {
      wrong.set(id, { at: at(), faults: [e instanceof Error ? e.message : String(e)] });
      return;
    }
    const { find, faults } = readFind(text);
    const now = at(find);
    if (wrong.get(id)?.at === now && (!find || last?.at === now)) {
      // Only a file that was missing may have come meanwhile, with an older date of its own.
      const there = find ? files(find).filter((one) => stamp(one) !== undefined).length : 0;
      if (there <= (last?.media.length ?? 0)) return;
    }
    if (find) {
      const media: ShownMedia[] = [];
      for (const file of files(find)) {
        const one = stamp(file) === undefined ? undefined : await measured(file);
        if (one) media.push(one);
        else
          faults.push(
            stamp(file) === undefined
              ? `${file} is not there. Save it first, or write its right name.`
              : `${file} does not open as a picture, a clip, a sound or a font.`,
          );
      }
      const row = { id, find, media, at: now };
      const { first: _, mark: __, preview: ___, gone, ...before } = last ?? { first: undefined };
      if (gone || JSON.stringify(before) !== JSON.stringify(row)) {
        journal.appendHost(slug, { session: "", what: "find", ...row });
      }
    }
    wrong.set(id, { at: now, faults });
  };

  /** Saves what the page of `source` shows of itself, and measures it. */
  const previewOf = async (id: string, source: string): Promise<ShownMedia | undefined> => {
    const got = await pictureOf(source);
    if (!got) return undefined;
    const path = `${PREVIEWS}/${id}${got.extension}`;
    mkdirSync(filmPath(dir, PREVIEWS), { recursive: true });
    const beside = filmPath(dir, `${PREVIEWS}/.${id}-${randomBytes(4).toString("hex")}`);
    writeFileSync(beside, got.bytes, { flag: "wx" });
    renameSync(beside, filmPath(dir, path));
    const one = await measured(path);
    const { w = 0, h = 0 } = one ?? {};
    const sign = Math.max(w, h) < SIGN_MAX && Math.abs(w - h) <= 0.1 * w;
    return w >= PREVIEW_MIN && !sign ? one : undefined;
  };

  /** The pages that are read now, each once: what came of it stays in the journal. */
  const reading = new Set<string>();
  const readPages = (finds: Iterable<RoomFind>): void => {
    const done = new Set<string>();
    for (const { row } of journal.host(slug)) {
      if (row.what === "page") done.add(`${row.id} ${row.source}`);
    }
    for (const { id, find, media, gone } of finds) {
      const { source, kind, failed } = find;
      if (!source || !/^https?:/.test(source)) continue;
      if (gone || failed || media.length > 0 || !LOOKED_AT.includes(kind)) continue;
      const page = `${id} ${source}`;
      if (done.has(page) || reading.has(page)) continue;
      if (reading.size >= READING) return;
      reading.add(page);
      void previewOf(id, source)
        .catch(() => undefined)
        .then((preview) => {
          const row = { session: "" as const, what: "page" as const, id, source };
          journal.appendHost(slug, preview ? { ...row, preview } : row);
        })
        // The engine may have stopped meanwhile: the page is read with the next one.
        .catch(() => {})
        .finally(() => reading.delete(page));
    }
  };

  /** What `explore.md` says that the team looks for, and its questions with their answers so far. */
  const look = (): { look?: string | undefined; questions: Asked[]; faults: string[] } => {
    let page: string;
    try {
      page = readFileSync(filmPath(dir, PAGE), "utf8");
    } catch {
      return { questions: [], faults: [] };
    }
    const { asked, faults } = questionsIn(page);
    return { look: lookIn(page), questions: asked, faults: faults.map((f) => `${PAGE}: ${f}`) };
  };

  const looked = async (): Promise<RoomTable | undefined> => {
    let finds = findsIn(journal, slug);
    const found = names().slice(0, FINDS_MAX);
    const ids = new Set<string>();
    // Of several that came at once, the oldest file is the first on the table.
    const byAge = found
      .map((name) => ({ name, age: stamp(`${FOLDER}/${name}`) ?? 0 }))
      .sort((a, b) => a.age - b.age || (a.name < b.name ? -1 : 1));
    for (const { name } of byAge) {
      const id = name.slice(0, -".json".length);
      if (!Slug.safeParse(id).success || !name.endsWith(".json")) {
        wrong.set(name, { at: "", faults: ["its name is small letters, digits and dashes."] });
        ids.add(name);
        continue;
      }
      ids.add(id);
      await read(id, finds.get(id));
    }
    for (const [id, { gone }] of finds) {
      if (!gone && !ids.has(id)) journal.appendHost(slug, { session: "", what: "lost", id });
    }
    for (const id of wrong.keys()) if (!ids.has(id)) wrong.delete(id);
    finds = findsIn(journal, slug);
    readPages(finds.values());
    const { look: heading, questions: asked } = look();
    const questions = byQuestion(asked, finds.values());
    if (finds.size === 0 && heading === undefined && questions.length === 0) return undefined;
    const marks = marksIn(journal.notes(slug));
    return {
      ...(heading === undefined ? {} : { look: heading }),
      ...(questions.length > 0 ? { questions } : {}),
      finds: [...finds.values()].map((find) => {
        const { mark, note } = marks.get(find.id) ?? {};
        // The team tried it again since.
        const over = mark === "again" && note?.read !== undefined && find.at > note.read;
        const stands = mark && mark !== "none" && !over;
        return stands ? { ...find, mark: mark as NonNullable<RoomFind["mark"]> } : find;
      }),
    };
  };

  let running: Promise<RoomTable | undefined> | undefined;
  const written = (name: string): string[] => {
    try {
      return readFind(readFilmFile(dir, `${FOLDER}/${name}`, FIND_MAX).toString("utf8")).faults;
    } catch {
      // Told with the table.
      return [];
    }
  };

  return {
    untold: (name, faults) => {
      const files = name === undefined ? names().slice(0, FINDS_MAX) : [name];
      const lines = files.flatMap((file) =>
        (faults ?? written(file)).map((fault) => `${FOLDER}/${file}: ${fault}`),
      );
      if (name === undefined) lines.push(...look().faults);
      const fresh = lines.filter((line) => !said.has(line));
      for (const line of fresh) said.add(line);
      return fresh;
    },
    table: () => {
      running ??= looked().finally(() => {
        running = undefined;
      });
      return running;
    },
    known: (id) => {
      const find = findsIn(journal, slug).get(id);
      return find?.gone ? undefined : find;
    },
    questionOf: (brief, from) => {
      const finds = findsIn(journal, slug);
      const questions = byQuestion(look().questions, finds.values()).map((q) => q.question);
      const bare = (words: string) =>
        flat(words)
          .replace(/[\s?¿.!]+$/, "")
          .replace(/^¿/, "");
      const [, answers = ""] = /^[ \t]*Answers:[ \t]*(.*\S)/im.exec(brief) ?? [];
      if (answers) {
        const line = questions.find((q) => bare(q) === bare(answers));
        // One that is not on the page yet is told as the brief words it.
        return line ?? cutShort(answers, QUESTION_MAX);
      }
      const said = flat(brief);
      const named = questions
        .filter((q) => bare(q) !== "" && said.includes(bare(q)))
        .sort((a, b) => b.length - a.length)[0];
      const own = from === undefined ? undefined : finds.get(from)?.find.question;
      return named ?? (own && questions.find((q) => flat(q) === flat(own)));
    },
    faults: () => {
      const ids = findsIn(journal, slug);
      return [
        ...[...wrong].flatMap(([id, { faults }]) =>
          faults.map((fault) => `${FOLDER}/${id.replace(/\.json$/, "")}.json: ${fault}`),
        ),
        ...[...ids.values()].flatMap(({ id, find: { from }, gone }) =>
          from && !gone && !ids.has(from)
            ? [`${FOLDER}/${id}.json: it is from "${from}", and there is no such find.`]
            : [],
        ),
        ...look().faults,
      ];
    },
    forHim: () => look().questions.filter((one) => one.forHim),
  };
}
