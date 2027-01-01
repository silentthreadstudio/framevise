/**
 * The whole film while it is made: it begins as the sketches of the plan, each held for its seconds,
 * and a scene that is ready takes the place of its sketch. Nobody registers anything: the files of
 * the scenes are looked at while somebody works and as soon as a job ends, and where one is another
 * the film is joined anew (`jobs/growing.ts`). What it is made of stands beside it, so that the next
 * engine goes on from there.
 */
import {
  lstatSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  type Stats,
  writeFileSync,
} from "node:fs";
import { basename } from "node:path";
import {
  FilePath,
  type Format,
  inSeconds,
  type NamedScene,
  type Note,
  type NoteWhere,
  type PageRunners,
  type RoomWork,
} from "@framevise/spec";
import type { Film, Films } from "../api/films.ts";
import { filmPath } from "../film/confine.ts";
import { readFilmJson } from "../film/read.ts";
import {
  GROWING,
  GROWING_KIND,
  type GrowingInput,
  type GrowingPiece,
  hasPiece,
  madeOf,
  pieceName,
} from "../jobs/growing.ts";
import type { Scheduler } from "../jobs/scheduler.ts";
import type { Journal } from "../journal/index.ts";
import { beatSpans } from "../media/assemble.ts";
import { probe } from "../media/index.ts";
import { isComment } from "./came.ts";
import type { HostMemory } from "./host.ts";
import { NO_MAKERS } from "./pictures.ts";
import { type Helper, helpersIn, stateOf } from "./work.ts";

/** A scene of it: a moment of the plan as the user left it. */
export interface GrowingScene extends NamedScene {
  /** Its sketch, by its path in the film. */
  sketch?: string | undefined;
  /** What the user said yes to before the film was begun, and when. */
  tried?: { path: string; from: number; seconds: number; at: string } | undefined;
}

export interface GrowingPlan {
  scenes: GrowingScene[];
  seconds: number;
  /** The sound of the plan, by its path in the film. */
  sound?: string | undefined;
}

export interface Growing {
  /** Something happened with `film`: its scenes are looked at, and again while somebody works. */
  look(film: string): void;
  of(film: Film): Pick<RoomWork, "growing">;
  close(): void;
}

export interface GrowingOptions {
  journal: Journal;
  films: Pick<Films, "byGate">;
  memory: Pick<HostMemory, "seen">;
  scheduler: () => Pick<Scheduler, "submit"> | undefined;
  /** Whether the file is all there. */
  whole(dir: string, path: string): boolean;
  /** Whether somebody works on it. */
  works(film: Film): boolean;
  /** Another film is there to play. */
  changed(film: string): void;
  log(message: string): void;
  lookMs?: number | undefined;
}

/** How often the scenes of a film at work are looked at, and how far two looks are apart. */
const LOOK_MS = 3_000;
const APART_MS = 200;
/** By how many seconds a scene may miss the length of its moment: the film holds or drops those. */
const FITS = 0.1;
/** The same for a sound and the whole film. */
const SOUND_FITS = 0.2;
/** Its short side in pixels, and the most pictures a second. */
const SHORT = 720;
const RATE = 30;
/** The films that are kept, so that an app still plays the last one while it takes the new one. */
const FILMS_KEPT = 5;

const SCENES = "film/scenes/";
const MIX = "film/mix.wav";
const sceneFile = (n: number) => `${SCENES}${n}.mp4`;

/** What the film on screen is made of. */
interface Made {
  path: string;
  /** The film's size and its scenes' seconds: in another plan nothing of it has a place. */
  shape: string;
  /** Each scene's piece; `at`: when it became ready, none of a sketch. */
  scenes: { piece: string; at?: string }[];
}
const MADE = `${GROWING}/now.json`;

/** The size of it, as the film in `dir` is now. */
export function growingSize(dir: string): Pick<GrowingInput, "w" | "h" | "fps" | "version"> {
  const { formats, fps, runners } = readFilmJson(dir, "film.json") as {
    formats: Record<string, Pick<Format, "w" | "h">>;
    fps: number;
    runners: PageRunners;
  };
  const [{ w, h } = { w: 0, h: 0 }] = Object.values(formats);
  const part = Math.min(1, SHORT / Math.min(w, h));
  const even = (n: number) => Math.round((n * part) / 2) * 2;
  return {
    ...{ w: even(w), h: even(h), version: runners.page },
    fps: fps > RATE ? fps / 2 : fps,
  };
}

const fits = (seconds: number, { from, to }: NamedScene) => Math.abs(seconds - (to - from)) <= FITS;

/** What a maker reads of a clip at `path` that is to be a scene; undefined of any other. */
export function sceneLine(plan: GrowingPlan, path: string, seconds: number): string | undefined {
  if (!path.startsWith(SCENES)) return undefined;
  const at = plan.scenes.findIndex((_, i) => sceneFile(i + 1) === path);
  const scene = plan.scenes[at];
  if (!scene) {
    return `${path} is no scene of the film: save it as ${SCENES}<n>.mp4, with n its number in the plan, 1 to ${plan.scenes.length}.`;
  }
  const own = scene.to - scene.from;
  const named = `scene ${at + 1}, "${scene.title}"`;
  return fits(seconds, scene)
    ? `The user sees it in the film now, in the place of ${named}.`
    : `It is not taken into the film the user sees: it lasts ${inSeconds(seconds)}, and ${named}, lasts ${inSeconds(own)}. Make it that long.`;
}

/** The number of the scene at a second of the film, from 1. */
export const sceneAt = (scenes: readonly NamedScene[], second: number): number =>
  Math.max(1, scenes.findLastIndex(({ from }) => from <= second + 1e-6) + 1);

/** `0:08.9`, as the app writes the second a comment is on. */
const exact = (seconds: number): string => {
  const tenths = Math.round(seconds * 10);
  return `${Math.floor(tenths / 600)}:${((tenths % 600) / 10).toFixed(1).padStart(4, "0")}`;
};

const ofPicture = ({ w, h }: { w: number; h: number }) => `of a picture ${w} wide and ${h} high`;

/** Where a comment on scene `n` is, for the Director. */
export function onScene(
  { time, range, region, part, also = [] }: NoteWhere,
  n: number,
  title: string | undefined,
  size: () => { w: number; h: number },
): string {
  const box = ({ x, y, w: wide, h: high }: NonNullable<NoteWhere["region"]>) =>
    `in the box ${x}, ${y}, ${wide} wide and ${high} high`;
  const boxed = region ?? also.find((one) => one.region)?.region;
  return [
    `on scene ${n}${title ? `, "${title}"` : ""}`,
    ...(range
      ? [`${exact(range[0])} to ${exact(range[1])}`]
      : time === undefined
        ? []
        : [exact(time)]),
    ...(region ? [box(region)] : []),
    ...also.map(
      (one) => `and the same at ${exact(one.time)}${one.region ? ` ${box(one.region)}` : ""}`,
    ),
    ...(boxed ? [ofPicture(size())] : []),
    ...(part ? [part === "picture" ? "the picture alone" : "the sound"] : []),
  ].join(", ");
}

/** The scenes that the line `Brings:` of a brief names: `scene 3`, `scenes 3, 4` or `scenes 3 to 5`. */
export function scenesIn(brief: string): number[] {
  const [, many, list = ""] =
    /^[ \t]*Brings:[ \t]*scene(s)?[ \t]+((?:\d+|[ \t,&–-]|and\b|to\b)+)/im.exec(brief) ?? [];
  const named = [...list.matchAll(/(\d+)(?:\s*(?:-|–|to)\s*(\d+))?/g)].flatMap(([, from, to]) => {
    const [first, last] = [Number(from), Number(to ?? from)];
    return Array.from({ length: Math.min(99, Math.max(1, last - first + 1)) }, (_, i) => first + i);
  });
  return many ? [...new Set(named)] : named.slice(0, 1);
}

type State = NonNullable<RoomWork["growing"]>["scenes"][number];

/**
 * How each scene stands. `ready`: when it became so, by its place. `notes`: the comments on the film
 * that are open; `working`: the helpers at work in this step.
 */
export function statesOf(
  scenes: readonly NamedScene[],
  ready: readonly (string | undefined)[],
  notes: readonly Note[],
  working: readonly Helper[],
): Pick<State, "state" | "who" | "at">[] {
  // Who hears or watches every scene makes none of them, whatever his brief names.
  const helpers = working.filter(({ agent }) => !NO_MAKERS.has(agent));
  const made = helpers.flatMap(({ first, scenes: own = [] }) => {
    const n = own.find((one) => one <= scenes.length && ready[one - 1] === undefined);
    return n === undefined ? [] : [{ n, first }];
  });
  return scenes.map((_, i) => {
    const at = ready[i];
    if (at === undefined) {
      const maker = made.find(({ n }) => n === i + 1);
      return maker ? { state: "making", who: maker.first } : { state: "sketch" };
    }
    const asked = notes.flatMap(({ where: { time, range, also = [] }, sent }) => {
      const seconds = [range?.[0] ?? time, ...also.map((one) => one.time)];
      const here = seconds.some((one) => one !== undefined && sceneAt(scenes, one) === i + 1);
      return here && sent ? [Date.parse(sent)] : [];
    });
    if (asked.length === 0) return { state: "ready", at };
    // One that makes another scene now was called for this one before, and is not at it.
    const since = ({ since: called }: Helper) => Date.parse(called);
    const own = helpers
      .filter((h) => h.scenes?.includes(i + 1))
      .sort((a, b) => since(b) - since(a));
    const on =
      own.find((h) => since(h) >= Math.min(...asked)) ??
      own.find((h) => !made.some(({ first }) => first === h.first));
    const came = Date.parse(at);
    const again = Math.max(...asked) > came || (on !== undefined && since(on) > came);
    return again
      ? { state: "again", at, ...(on ? { who: on.first } : {}) }
      : { state: "ready", at };
  });
}

interface Watched {
  timer?: NodeJS.Timeout | undefined;
  due: number;
  last: number;
  busy?: boolean;
  /** What could not be joined, which is not tried again. */
  failed?: string;
}

export function openGrowing(options: GrowingOptions): Growing {
  const { journal, films, memory, scheduler, whole, works, changed, log } = options;
  const { lookMs = LOOK_MS } = options;
  const apartMs = Math.min(APART_MS, lookMs / 2);
  const watched = new Map<string, Watched>();
  /** The seconds of a file, by what it was when it was measured. */
  const lengths = new Map<string, number | undefined>();
  let closed = false;

  /** How long the clip or sound at `path` is; undefined where it is not there or not whole. */
  const lengthAt = async (dir: string, path: string, stat: Stats) => {
    const key = `${dir} ${stampOf(path, stat)}`;
    if (!lengths.has(key) && whole(dir, path)) {
      const { duration } = (await probe(filmPath(dir, path)).catch(() => undefined)) ?? {};
      if (lengths.size > 500) lengths.clear();
      lengths.set(key, duration);
    }
    return lengths.get(key);
  };

  /** What the film of `plan` is made of now, and what is there of it from before. */
  const wanted = async (dir: string, plan: GrowingPlan) => {
    const size = growingSize(dir);
    const { fps } = size;
    const shape = madeOf(
      size,
      plan.scenes.map(({ from, to }) => [from, to]),
    );
    const before = madeIn(dir);
    const had = before?.shape === shape ? before.scenes : [];
    const spans = beatSpans(
      plan.scenes.map(({ from, to }) => ({ dur: to - from })),
      fps,
    );
    const pieces: GrowingPiece[] = [];
    const scenes: Made["scenes"] = [];
    for (const [i, scene] of plan.scenes.entries()) {
      const frames = spans[i]?.count ?? 0;
      const put = (shows: GrowingPiece["shows"], stat?: Stats, at?: string) => {
        const id = madeOf(size, frames, shows && stat && stampOf(shows.path, stat), shows?.from);
        pieces.push({ id, frames, ...(shows && stat ? { shows } : {}) });
        scenes.push({ piece: id, ...(at ? { at } : {}) });
      };
      const path = sceneFile(i + 1);
      const stat = fileAt(dir, path);
      const seconds = stat && (await lengthAt(dir, path, stat));
      const was = had[i];
      const { tried, sketch } = scene;
      const clip = tried && fits(tried.seconds, scene) ? fileAt(dir, tried.path) : undefined;
      if (stat && seconds !== undefined && fits(seconds, scene)) {
        put({ path, from: 0 }, stat, new Date(stat.mtimeMs).toISOString());
      } else if (was?.at && hasPiece(dir, was.piece)) {
        // What came in its place does not fit, or is being made: the scene stays as it is.
        pieces.push({ id: was.piece, frames });
        scenes.push(was);
      } else if (tried && clip) put(tried, clip, tried.at);
      else put(sketch ? { path: sketch } : undefined, sketch ? fileAt(dir, sketch) : undefined);
    }
    const mix = fileAt(dir, MIX);
    const mixed = mix && (await lengthAt(dir, MIX, mix));
    const own = mixed !== undefined && Math.abs(mixed - plan.seconds) <= SOUND_FITS;
    const sound = own ? MIX : plan.sound;
    const heard = sound === undefined ? undefined : fileAt(dir, sound);
    const key = madeOf(
      shape,
      pieces.map(({ id }) => id),
      sound && heard && stampOf(sound, heard),
    );
    const path = `${GROWING}/film-${key}.mp4`;
    const input: GrowingInput = {
      ...{ dir, ...size, pieces, path },
      ...(sound && heard ? { sound } : {}),
    };
    return { input, made: { path, shape, scenes } satisfies Made, before };
  };

  /** Brings the film up to what is there. */
  const check = async (film: Film, own: Watched): Promise<void> => {
    const { slug, dir, steps } = film;
    const plan = steps?.growing();
    if (!plan) {
      // It is done, and nobody plays this one any more.
      if (steps?.now().step === null) {
        rmSync(filmPath(dir, GROWING), { recursive: true, force: true });
      }
      return;
    }
    const { input, made, before } = await wanted(dir, plan);
    const { path } = made;
    const there = () => fileAt(dir, path) !== undefined;
    if (before?.path === path && there()) return;
    if (!there()) {
      const jobs = scheduler();
      if (closed || !jobs || own.failed === path) return;
      const { job } = await jobs.submit({ film: slug, kind: GROWING_KIND, input }).done;
      // The engine ends: the next one makes it.
      if (job.status === "cancelled") return;
      if (job.status !== "done") {
        own.failed = path;
        log(`${slug}: the film could not be joined as it is now: ${job.reason ?? job.status}`);
        return;
      }
    }
    const beside = filmPath(dir, `${GROWING}/.now.tmp`);
    writeFileSync(beside, JSON.stringify(made));
    renameSync(beside, filmPath(dir, MADE));
    tidy(dir, made);
    if (!closed) changed(slug);
  };

  const filmOf = (slug: string): Film | undefined => {
    try {
      return films.byGate(`${slug}.cut`);
    } catch {
      // Its folder is gone, and the list of films says so.
      return undefined;
    }
  };

  const run = async (slug: string, own: Watched) => {
    const film = filmOf(slug);
    if (!film) return;
    own.busy = true;
    try {
      await check(film, own);
      if (!closed && film.steps?.growing() && works(film)) later(slug, lookMs);
    } catch (e) {
      log(`the scenes of ${slug} were not looked at: ${e instanceof Error ? e.message : e}`);
    } finally {
      own.busy = false;
      own.last = Date.now();
    }
  };

  const later = (slug: string, ms: number) => {
    if (closed) return;
    const own: Watched = watched.get(slug) ?? { due: 0, last: 0 };
    watched.set(slug, own);
    const due = Math.max(Date.now() + ms, own.last + apartMs);
    if (own.timer && own.due <= due) return;
    clearTimeout(own.timer);
    own.due = due;
    own.timer = setTimeout(
      () => {
        own.timer = undefined;
        if (own.busy) later(slug, apartMs);
        else void run(slug, own);
      },
      Math.max(0, due - Date.now()),
    );
    own.timer.unref();
  };

  return {
    look: (slug) => later(slug, 0),
    of({ slug, dir, steps }) {
      const plan = steps?.growing();
      if (!plan) return {};
      later(slug, 0);
      const made = madeIn(dir);
      if (made?.scenes.length !== plan.scenes.length || !fileAt(dir, made.path)) return {};
      const notes = journal
        .notes(slug)
        .filter((n) => n.where.at?.step === "cut" && n.state === "open" && isComment(n));
      const helpers = helpersIn(journal.host(slug)).filter((h) => {
        const seen = h.id === undefined ? undefined : memory.seen.get(h.id);
        return h.step === "cut" && h.scenes && stateOf(h, seen).state === "working";
      });
      const ready = made.scenes.map(({ at }) => at);
      const states = statesOf(plan.scenes, ready, notes, helpers);
      const scenes = plan.scenes.map(({ title, name, from, to }, i) => ({
        ...{ title, ...(name ? { name } : {}), from, to },
        ...(states[i] as (typeof states)[number]),
      }));
      return { growing: { path: made.path, seconds: plan.seconds, scenes } };
    },
    close() {
      closed = true;
      for (const { timer } of watched.values()) clearTimeout(timer);
    },
  };
}

const stampOf = (path: string, { size, mtimeMs }: Stats) => `${path} ${size} ${mtimeMs}`;
const fileAt = (dir: string, path: string): Stats | undefined => {
  const stat = lstatSync(filmPath(dir, path), { throwIfNoEntry: false });
  return stat?.isFile() && stat.size > 0 ? stat : undefined;
};

/** What the film on screen is made of; undefined before the first one. */
function madeIn(dir: string): Made | undefined {
  try {
    const made = JSON.parse(readFileSync(filmPath(dir, MADE), "utf8")) as Made;
    return FilePath.safeParse(made.path).success && Array.isArray(made.scenes) ? made : undefined;
  } catch {
    return undefined;
  }
}

/** Throws away the pieces that are in no film any more, and all but the last films. */
function tidy(dir: string, { path, scenes }: Made): void {
  const own = new Set([basename(MADE), ...scenes.map(({ piece }) => pieceName(piece))]);
  const at = (name: string) => filmPath(dir, `${GROWING}/${name}`);
  const names = readdirSync(filmPath(dir, GROWING));
  const old = names
    .filter((name) => name.startsWith("film-") && name !== basename(path))
    .map((name) => ({ name, at: lstatSync(at(name)).mtimeMs }))
    .sort((a, b) => b.at - a.at)
    .slice(0, FILMS_KEPT - 1);
  for (const name of [basename(path), ...old.map((one) => one.name)]) own.add(name);
  for (const name of names) if (!own.has(name)) rmSync(at(name), { force: true });
}
