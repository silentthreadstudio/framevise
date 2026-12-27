/**
 * The table of Explore: what the team saved in `finds/`, one small file for each thing, and what the
 * user said of it. Read whenever the app asks, and written down in the journal as it comes, so that
 * the first of them stays the first after a restart, and a file that goes away leaves its place.
 */
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import {
  Find,
  FindKind,
  type Note,
  type RoomFind,
  type RoomTable,
  type ShownMedia,
  Slug,
  TextLine,
} from "@framevise/spec";
import { filmPath } from "../film/confine.ts";
import { readFilmFile } from "../film/read.ts";
import type { HostRow, Journal } from "../journal/index.ts";
import { probe } from "../media/index.ts";
import { near, oneLine } from "./sheet.ts";
import { KINDS } from "./shown.ts";

const FOLDER = "finds";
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
 * The find that `text` holds, and what is wrong with it in sentences. A field under another name or a
 * line that is too long is put right and told; without a find, `faults` says what to write.
 */
export function readFind(text: string): { find?: Find; faults: string[] } {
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
  for (const [field, most] of [
    ["title", 120],
    ["line", 300],
    ["by", 120],
    ["licence", 200],
    ["failed", 200],
  ] as const) {
    const value = find[field];
    if (typeof value !== "string") continue;
    const said = oneLine(value);
    find[field] = said.length > most ? `${said.slice(0, most - 1)}…` : said;
  }
  const parsed = Find.safeParse(find);
  if (parsed.success) return { find: parsed.data, faults };
  for (const { path, message } of parsed.error.issues) {
    const field = String(path[0] ?? "");
    const said =
      find[field] === undefined
        ? `"${field}" is missing`
        : field === "kind"
          ? `"kind" is one of ${FindKind.options.join(", ")}`
          : `"${field}" ${message}`;
    faults.push(`${said}.`);
  }
  return { faults };
}

/** One find, as a file of it is written. */
export const EXAMPLE =
  '{ "kind": "inspiration", "title": "What it shows", "file": "research/it.mp4", "by": "Its maker", "source": "https://…" }';

type FindRow = Extract<HostRow, { what: "find" }>;

/** The finds and the empty places, in the order they first came. */
function findsIn(journal: Journal, slug: string): Map<string, RoomFind> {
  const finds = new Map<string, RoomFind>();
  for (const { row } of journal.host(slug)) {
    if (row.what === "find") {
      const { session: _, what: __, ...now } = row;
      finds.set(row.id, { ...now, first: finds.get(row.id)?.first ?? placeOf(row) });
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

export interface Finds {
  /** Looks at the folder and answers the table; undefined where nothing was ever saved. */
  table(): Promise<RoomTable | undefined>;
  /** The find of this id as it was last seen, one that is there. */
  known(id: string): RoomFind | undefined;
  /** What is wrong with the files, each with its name. */
  faults(): string[];
}

export function openFinds({
  journal,
  slug,
  dir,
}: {
  journal: Journal;
  slug: string;
  dir: string;
}): Finds {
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
      const { first: _, mark: __, gone, ...before } = last ?? { first: undefined };
      if (gone || JSON.stringify(before) !== JSON.stringify(row)) {
        journal.appendHost(slug, { session: "", what: "find", ...row });
      }
    }
    wrong.set(id, { at: now, faults });
  };

  const look = (): string | undefined => {
    try {
      const page = readFileSync(filmPath(dir, "explore.md"), "utf8");
      const heading = /^#[ \t]+(.+)$/m.exec(page)?.[1]?.replace(/[*_`]/g, "").trim() ?? "";
      const said = oneLine(heading).replace(/^we look for:?\s*/i, "");
      if (/^explore\b/i.test(said) || !TextLine.max(200).safeParse(said).success) return undefined;
      return said.charAt(0).toUpperCase() + said.slice(1);
    } catch {
      return undefined;
    }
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
    const heading = look();
    if (finds.size === 0 && heading === undefined) return undefined;
    const marks = marksIn(journal.notes(slug));
    return {
      ...(heading === undefined ? {} : { look: heading }),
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
  return {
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
      ];
    },
  };
}
