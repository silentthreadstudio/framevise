/**
 * The pictures and clips of the film that the open step makes, as the room shows them in the hands
 * of the team: which was saved last, by whom, which one it replaces, and who has it now. The files
 * are looked at while somebody works; what counts is written into the journal, so that the last
 * known state outlives the engine.
 */
import { lstatSync, readFileSync, type Stats } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import {
  FOUND_MAX,
  type RoomWork,
  type RoomWorkPicture,
  type StepId,
  TextLine,
  WORK_PICTURES_MAX,
} from "@framevise/spec";
import type { Film, Films } from "../api/films.ts";
import { realTarget } from "../film/confine.ts";
import { readFilmJson } from "../film/read.ts";
import type { HostRow, Journal } from "../journal/index.ts";
import { probe } from "../media/index.ts";
import type { HostMemory } from "./host.ts";
import { KINDS, svgSize } from "./shown.ts";
import { foldersIn, type Helper, helpersIn, stateOf } from "./work.ts";

type Rows = readonly { row: HostRow }[];
type PictureRow = Extract<HostRow, { what: "picture" }>;

/** How often the files of a film at work are looked at. */
const LOOK_MS = 3_000;
/** Two looks are at least this far apart, however much happens. */
const APART_MS = 500;
/** Where the team makes the film; what it found of others lies in `research/`. */
const FOLDERS = ["tried", "tests", "film"];
/** Folders of parts, and of the frames that a tool took out of a clip. */
const PARTS = /\/(?:assets|parts|sprites|frames)\//i;
/**
 * Several pictures in one, or a measurement, by the name of the file or of the page it was drawn
 * from; most of them have another shape than the film too.
 */
const SHEET =
  /(?:^|[^a-z])(?:sheet|strip|grid|contact|montage|tile|letter|bench|check)s?(?:[^a-z]|$)|[-_]all$/i;
/** The frames of a clip, numbered: a name of digits alone, or so many of one name. */
const FRAME = /^\d{3,}$/;
const FRAMES_MIN = 12;
/** How far a picture's shape may be from the film's: a small one is rounded to whole pixels. */
const SHAPE = 0.01;
/** One narrower than this part of the film is a thing in it. */
const SMALL = 1 / 4;
/** These two see and hear what others made, and make no picture. */
export const NO_MAKERS: ReadonlySet<string> = new Set(["fv-viewer", "fv-sound-maker"]);

/** One call of a tool by a helper, as far as it says which picture it makes. */
export interface Use {
  at: number;
  /** The folder it works in. */
  folder: string;
  /** What a maker's command writes, and from which page; `*` stands for what the shell fills in. */
  makes: { page: string; out: string }[];
  /** Every picture and clip that it names. */
  names: string[];
}

const NAMED = /[^\s"'`=:;,()[\]{}|&<>]+\.(?:png|jpe?g|webp|gif|svg|mp4|mov|webm)(?![\w-])/gi;
const MAKES =
  /\b(?:framevise|fv)\s+(?:picture|clip)\s+("[^"]*"|'[^']*'|\S+)\s+("[^"]*"|'[^']*'|\S+)/g;

/** What a shell's `command`, or a tool that writes the file `writes`, says of pictures. */
export function useOf(cwd: string, command: string, writes?: string, at = Date.now()): Use {
  const to = /^\s*(?:mkdir[^;&\n]*(?:;|&&)\s*)?cd\s+("[^"]*"|'[^']*'|[^\s;&|]+)/.exec(command)?.[1];
  const folder = real(resolve(cwd, bare(to ?? ".")));
  const inside = (path: string) => resolve(folder, path);
  const makes = [...command.matchAll(MAKES)].map(([, page = "", out = ""]) => ({
    page: bare(page),
    out: inside(bare(out).replace(/\$\{?\w+\}?/g, "*")),
  }));
  const names = [...command.matchAll(NAMED)].map(([name]) => inside(name));
  return { at, folder, makes: writes ? [{ page: "", out: writes }] : makes, names };
}

const bare = (word: string) => word.replace(/^["']|["']$/g, "");

function real(path: string): string {
  try {
    return realTarget(path);
  } catch {
    return path;
  }
}

/** Whether `made`, with its `*`, is the file `path`. */
function fits(made: string, path: string): boolean {
  const parts = made.split("*").map((part) => part.replace(/[.\\+?^$()[\]{}|]/g, "\\$&"));
  return new RegExp(`^${parts.join("[^/]*")}$`).test(path);
}

type Uses = ReadonlyMap<string, readonly Use[]>;

/** The last command of `helper` up to `at` that writes `file`, and from which page. */
function orderOf(file: string, at: number, helper: Helper, uses: Uses) {
  const own = helper.id === undefined ? [] : (uses.get(helper.id) ?? []);
  for (const { at: when, makes } of own.toReversed()) {
    const made = when <= at ? makes.findLast(({ out }) => fits(out, file)) : undefined;
    if (made) return { helper, at: when, page: made.page };
  }
  return undefined;
}

/** Whose command wrote `file`, the last one of them all. */
export const orderedBy = (file: string, at: number, helpers: readonly Helper[], uses: Uses) =>
  helpers.flatMap((h) => orderOf(file, at, h, uses) ?? []).sort((a, b) => b.at - a.at)[0];

/**
 * Who saved `file` at the time `at`: whose command writes it, else the only one at work, else the
 * only one whose commands name it or whose last one works in its folder. Undefined where that is not
 * one alone.
 */
export function savedBy(
  file: string,
  at: number,
  helpers: readonly Helper[],
  uses: Uses,
  seen: ReadonlyMap<string, number>,
): Helper | undefined {
  const makers = helpers.filter(({ agent }) => !NO_MAKERS.has(agent));
  // What it renders goes on after the host said that it ended.
  const ordered = orderedBy(file, at, makers, uses);
  if (ordered) return ordered.helper;
  const own = (h: Helper) =>
    (h.id === undefined ? [] : (uses.get(h.id) ?? [])).filter((use) => use.at <= at);
  const busy = makers.filter(({ id, since, until }) => {
    if (Date.parse(since) > at) return false;
    const last = Math.max(until === undefined ? at : Date.parse(until), seen.get(id ?? "") ?? 0);
    return last + 1_000 >= at;
  });
  const signs: ((h: Helper) => boolean | undefined)[] = [
    () => true,
    (h) => own(h).some(({ names }) => names.includes(file)),
    (h) => own(h).at(-1)?.folder === dirname(file),
  ];
  for (const sign of signs) {
    const [one, ...others] = busy.filter(sign);
    if (one && others.length === 0) return one;
  }
  return undefined;
}

/** What two versions of one thing have in common: the name without its ending and `-v2`. */
const thing = (path: string) =>
  path.slice(0, path.length - extname(path).length).replace(/[-_.]v\d+$/i, "");

/** The pictures of `step`, each thing in its last version, the one saved last first. */
export function picturesIn(rows: Rows, step: StepId): RoomWorkPicture[] {
  const all = new Map<string, RoomWorkPicture>();
  for (const { row } of rows) {
    if (row.what === "picture" && row.step === step) {
      const { session: _, what: __, step: ___, ...picture } = row;
      const { handed } = all.get(thing(row.path)) ?? {};
      // Written down only after it was handed over.
      const after = handed && Date.parse(handed.at) > Date.parse(row.at);
      all.set(thing(row.path), after ? { ...picture, handed } : picture);
    } else if (row.what === "called" && row.step === step) {
      for (const { path, ...hands } of row.handed ?? []) {
        const picture = all.get(thing(path));
        if (picture) picture.handed = { ...hands, at: row.at };
      }
    } else if (row.what === "removed" && all.get(thing(row.path))?.path === row.path) {
      all.delete(thing(row.path));
    }
  }
  return [...all.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** The words of the line `Found:` in a brief; empty where it has none, undefined without the line. */
export const foundIn = (brief: string): string | undefined =>
  /^[ \t]*Found:[ \t]*(.*?)\s*$/im.exec(brief)?.[1]?.replace(/^["“](.*)["”]$/, "$1");

/**
 * What a call with `brief` hands over to `agent`, the helper whose first call was `to`, and what a
 * viewer found that it is to mend.
 */
export function handedIn(
  rows: Rows,
  step: StepId,
  { to, agent, brief }: { to: string; agent: string; brief: string },
  seen: ReadonlyMap<string, number>,
): Pick<Extract<HostRow, { what: "called" }>, "handed" | "found"> {
  const helpers = helpersIn(rows).filter((h) => h.step === step);
  const back = (h: Helper) =>
    stateOf(h, h.id === undefined ? undefined : seen.get(h.id)).state === "back";
  const names = [...brief.matchAll(NAMED)]
    .map(([name]) => name.replace(/^(?:\.{1,2}\/)+/, ""))
    .filter((name) => !SHEET.test(basename(name, extname(name))));
  const is = (name: string, path: string) =>
    `/${name}`.endsWith(`/${path}`) || (name.includes("/") && path.endsWith(`/${name}`));
  const pictures = picturesIn(rows, step);
  const given = pictures
    .filter(({ path }) => names.some((name) => is(name, path)))
    .flatMap(({ path, by, handed }) => {
      const from = handed?.to ?? by;
      return from !== undefined && from !== to && helpers.some((h) => h.first === from && back(h))
        ? [{ path, from, to }]
        : [];
    });
  // A maker that is told of a thing of its own too may only be told to mind the other one.
  const other = names.some((name) => !given.some(({ path }) => is(name, path)));
  const handed = agent === "fv-viewer" || !other ? given : [];
  const line = foundIn(brief);
  const words = TextLine.max(FOUND_MAX).safeParse(line).data;
  const viewers = helpers.filter((h) => h.agent === "fv-viewer" && back(h));
  const found = line !== undefined &&
    viewers.length > 0 && {
      ...viewerOf(viewers, new Set(given.map(({ from }) => from))),
      ...(words ? { words } : {}),
    };
  return { ...(handed.length > 0 ? { handed } : {}), ...(found ? { found } : {}) };
}

/** Which of `viewers` it was: the one who had the picture, else the only one of the last round. */
function viewerOf(viewers: readonly Helper[], held: ReadonlySet<string>): { by?: string } {
  const last = Math.max(...viewers.map(({ since }) => Date.parse(since)));
  const round = viewers.filter(({ until }) => Date.parse(until ?? "") >= last);
  for (const some of [viewers.filter(({ first }) => held.has(first)), round]) {
    if (some[0] && some.length === 1) return { by: some[0].first };
  }
  return {};
}

export interface Pictures {
  /** Something happened with `film`: its files are looked at, and again while somebody works. */
  look(film: string): void;
  /** What the room tells of the pictures of its open step, and of what a viewer found. */
  of(film: Film): Pick<RoomWork, "pictures" | "found">;
  close(): void;
}

export interface PicturesOptions {
  journal: Journal;
  films: Pick<Films, "byGate">;
  memory: Pick<HostMemory, "seen" | "uses">;
  /** Whether the file is all there. */
  whole(dir: string, path: string): boolean;
  /** Whether somebody works on it. */
  works(film: Film): boolean;
  log(message: string): void;
  lookMs?: number | undefined;
}

interface Watched {
  timer?: NodeJS.Timeout | undefined;
  due: number;
  last: number;
  busy?: boolean;
  /** By path: the file as it was first seen so, and when. */
  fresh: Map<string, { stamp: string; seen: number }>;
  /** By path: the file as it was when it was looked into, whether it counted or not. */
  passed: Map<string, string>;
}

export function openPictures(options: PicturesOptions): Pictures {
  const { journal, films, memory, whole, works, log, lookMs = LOOK_MS } = options;
  /** How long a file has to stay the same before it counts. */
  const stillMs = lookMs / 2;
  const watched = new Map<string, Watched>();
  let closed = false;

  const helpersOf = (slug: string, step: StepId) =>
    helpersIn(journal.host(slug)).filter((h) => h.step === step);

  /** Looks at the files once; whether one has yet to stay the same. */
  const check = async ({ slug, dir }: Film, step: StepId, own: Watched): Promise<boolean> => {
    const approved = journal.decisions(slug).findLast((d) => d.decision.verdict === "approve");
    const began = approved ? Date.parse(approved.decision.at) : 0;
    for (const { path } of picturesIn(journal.host(slug), step)) {
      if (fileAt(dir, path)) continue;
      journal.appendHost(slug, { session: "", what: "removed", path });
      own.passed.delete(path);
    }
    const known = new Map<string, Pick<PictureRow, "at" | "bytes">>();
    for (const { row } of journal.host(slug)) {
      if (row.what === "picture" || row.what === "sheet") known.set(row.path, row);
      else if (row.what === "removed") known.delete(row.path);
    }
    const ripe: { path: string; at: number; stat: Stats }[] = [];
    let waits = false;
    const there = new Set<string>();
    for (const { path, stat } of candidates(dir)) {
      const at = Math.min(stat.mtimeMs, Date.now());
      const last = known.get(path);
      if (at < began || (last && last.at === iso(at) && last.bytes === stat.size)) continue;
      const stamp = stampOf(stat);
      if (own.passed.get(path) === stamp) continue;
      there.add(path);
      const before = own.fresh.get(path);
      if (before?.stamp !== stamp) own.fresh.set(path, { stamp, seen: Date.now() });
      else if (Date.now() - before.seen >= stillMs) ripe.push({ path, at, stat });
      waits = true;
    }
    for (const path of own.fresh.keys()) if (!there.has(path)) own.fresh.delete(path);
    ripe.sort((a, b) => a.at - b.at);
    for (const { path, at, stat } of ripe) {
      const stamp = stampOf(stat);
      const { page = "" } =
        orderedBy(join(dir, path), at, helpersOf(slug, step), memory.uses) ?? {};
      // Only the command told of the page, and commands are forgotten when the engine ends.
      if (SHEET.test(basename(page, extname(page)))) {
        const file = { path, bytes: stat.size, at: iso(at) };
        journal.appendHost(slug, { session: "", what: "sheet", ...file });
        own.fresh.delete(path);
        continue;
      }
      const size = whole(dir, path) ? await sizeOf(dir, path) : undefined;
      if (closed) return false;
      const now = fileAt(dir, path);
      if (!now || stampOf(now) !== stamp) continue;
      own.fresh.delete(path);
      own.passed.set(path, stamp);
      if (!size) continue;
      const helpers = helpersOf(slug, step);
      const by = savedBy(join(dir, path), at, helpers, memory.uses, memory.seen);
      const before = picturesIn(journal.host(slug), step).find(
        (p) => thing(p.path) === thing(path),
      );
      journal.appendHost(slug, {
        ...{ session: "", what: "picture", step, path, bytes: stat.size, at: iso(at) },
        ...size,
        ...(by ? { by: by.first } : {}),
        ...(before && Date.parse(before.at) < at
          ? { replaces: { path: before.path, at: before.at } }
          : {}),
      });
    }
    return waits;
  };

  const run = async (slug: string, own: Watched) => {
    own.busy = true;
    try {
      const film = films.byGate(`${slug}.intent`);
      const { step } = film.steps?.now() ?? {};
      if (!step) return;
      const waits = await check(film, step, own);
      if (!closed && (waits || works(film))) later(slug, waits ? stillMs : lookMs);
    } catch (e) {
      // Its folder may be gone, and the list of films says so.
      log(`the pictures of ${slug} were not looked at: ${e instanceof Error ? e.message : e}`);
    } finally {
      own.busy = false;
      own.last = Date.now();
    }
  };

  const later = (slug: string, ms: number) => {
    if (closed) return;
    const own: Watched = watched.get(slug) ?? {
      due: 0,
      last: 0,
      fresh: new Map(),
      passed: new Map(),
    };
    watched.set(slug, own);
    const due = Math.max(Date.now() + ms, own.last + Math.min(APART_MS, stillMs));
    if (own.timer && own.due <= due) return;
    clearTimeout(own.timer);
    own.due = due;
    own.timer = setTimeout(() => {
      own.timer = undefined;
      if (own.busy) later(slug, stillMs);
      else void run(slug, own);
    }, due - Date.now());
    own.timer.unref();
  };

  return {
    look: (slug) => later(slug, 0),
    of: ({ slug, dir, steps }) => {
      const { step } = steps?.now() ?? {};
      if (!step) return {};
      later(slug, 0);
      const rows = journal.host(slug);
      const pictures = picturesIn(rows, step)
        .filter(({ path, at, bytes }) => {
          const now = fileAt(dir, path);
          const same = now && now.size === bytes && iso(now.mtimeMs) === at;
          // Being saved again it is still there for the eye, but not while it is half a file.
          return same || (now !== undefined && whole(dir, path));
        })
        .slice(0, WORK_PICTURES_MAX);
      const call = rows.findLast(
        ({ row }) => row.what === "called" && row.step === step && row.found,
      )?.row;
      return {
        ...(pictures.length > 0 ? { pictures } : {}),
        ...(call?.what === "called" ? { found: { at: call.at, ...call.found } } : {}),
      };
    },
    close: () => {
      closed = true;
      for (const { timer } of watched.values()) clearTimeout(timer);
    },
  };
}

const iso = (ms: number) => new Date(ms).toISOString();
const stampOf = ({ ino, size, mtimeMs }: Stats) => `${ino}:${size}:${mtimeMs}`;
const fileAt = (dir: string, path: string): Stats | undefined => {
  const stat = lstatSync(join(dir, path), { throwIfNoEntry: false });
  return stat?.isFile() && stat.size > 0 ? stat : undefined;
};

/** The files that can be a picture of the film, by their place and name. */
function candidates(dir: string): { path: string; stat: Stats }[] {
  return [...foldersIn(dir, FOLDERS)].flatMap((files) => {
    const media = files.filter(({ path }) => /^(?:picture|clip)$/.test(kindOf(path) ?? ""));
    const like = (path: string) => basename(path).replace(/\d+/g, "#");
    const many = new Map<string, number>();
    for (const { path } of media) many.set(like(path), (many.get(like(path)) ?? 0) + 1);
    return media.filter(({ path }) => {
      const name = basename(path, extname(path));
      if (PARTS.test(path) || SHEET.test(name) || FRAME.test(name)) return false;
      // A plan has as many sketches as moments, and draws them as .svg.
      return (many.get(like(path)) ?? 0) < FRAMES_MIN || path.toLowerCase().endsWith(".svg");
    });
  });
}

const kindOf = (path: string) => KINDS[extname(path).toLowerCase()];

/** The kind and measures of a picture or clip in the film's shape; undefined of any other. */
async function sizeOf(
  dir: string,
  path: string,
): Promise<Pick<RoomWorkPicture, "kind" | "w" | "h" | "seconds"> | undefined> {
  const { formats = {} } = readFilmJson(dir, "film.json") as {
    formats?: Record<string, { w: number; h: number }>;
  };
  const clip = kindOf(path) === "clip";
  let size: { w?: number; h?: number; seconds?: number } | undefined;
  if (path.toLowerCase().endsWith(".svg")) size = svgSize(readFileSync(join(dir, path), "utf8"));
  else {
    const { video, duration } = (await probe(join(dir, path)).catch(() => undefined)) ?? {};
    if (clip && !(duration && duration > 0)) return undefined;
    size = video && { w: video.w, h: video.h, ...(clip ? { seconds: duration as number } : {}) };
  }
  const { w = 0, h = 0, ...length } = size ?? {};
  const own = Object.values(formats).some(
    (f) => w >= f.w * SMALL && Math.abs((w * f.h) / (h * f.w) - 1) <= SHAPE,
  );
  return own ? { kind: clip ? "video" : "image", w, h, ...length } : undefined;
}
