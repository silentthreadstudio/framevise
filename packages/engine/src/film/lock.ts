/**
 * The lock: what of a film can move something, as it was when the owner approved the grey film, and
 * what of that differs now. A submit of a step that shows its outputs keeps the fingerprint beside
 * it, and its approval makes that what later submits are compared with.
 *
 * It compares the film's instructions (`film.json`, the cue table and each scene's files) and never
 * the picture: a style in a scene's `look/` could still push a thing, and this does not see it. The
 * sources and the music are not here: the grey film's approval hashes them (`process/inputs.ts`),
 * and a change to one opens that approval again before anything is compared here.
 *
 * Which files a scene has is what a render of it would be served (`pictureInputs`), for its own
 * folder and for the folder of each page `beat.json` puts elsewhere. A clip kept there may be
 * large, so a submit hashes the files first (`hashedFiles`) and builds the fingerprint from those
 * hashes in one synchronous pass, which refuses a file changed or added in between.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, posix, relative } from "node:path";
import type { BeatFilm, FilmLock, FormatId, Stage } from "@framevise/spec";
import { buildCues } from "../cues/index.ts";
import type { Journal } from "../journal/index.ts";
import { beatSpans } from "../media/assemble.ts";
import { RefusalError } from "../process/refusal.ts";
import { inside } from "./confine.ts";
import { SWAP } from "./fingerprint.ts";
import {
  type Digests,
  fileDigest,
  identity,
  Moved,
  neverDrawn,
  PASSES,
  type Part,
  parts,
  pictureInputs,
} from "./picture.ts";
import { type FilmFolder, readFilm, readFilmFile } from "./read.ts";

/** The gate whose approval is the lock, on whichever step it is. */
export const GREY_GATE = "animatic";
/** The gates before the hardest scene: at these nothing moves, whatever the owner has said. */
const BEFORE_HARDEST = new Set(["look", "styleframes"]);

/** The fields of `film.json` that cannot move anything. */
const FREE = new Set([
  "title",
  "idea",
  "deliverables",
  "budget",
  "capabilities",
  "intendedBlack",
  "intendedStill",
]);
/** Those the grey film's approval hashes itself. */
const SOURCES = new Set(["sources", "timeline"]);

/** In a scene's folder, everything is movement but these. */
const NOT_MOVEMENT = ["look", "renders", "times.js"];
/** A page's folder outside its scene keeps a look apart too; a `times.js` there is not derived. */
const NOT_MOVEMENT_ELSEWHERE = ["look", "renders"];

/**
 * The film's top folders that a step after the grey film writes to: what the stages expect
 * (`stages.ts`), the gates' and notes' records (`gates/projection.ts`) and a `look/` of its own. A
 * page kept in one is served what is written there.
 */
const WRITTEN_LATER = new Set([
  "look",
  "styleframes",
  "looks",
  "film",
  "critique",
  "package",
  "publish",
  "decisions",
  "notes",
]);

const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

/** A hash of a value, the same however its objects' keys are ordered. */
const hashOf = (value: unknown): string =>
  sha(
    JSON.stringify(value ?? null, (_, v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
        : v,
    ),
  );

/**
 * The step whose approval is the lock. None in a film that draws its look first: such a film takes
 * today's gates too, and its scenes keep no `look/` apart, so nothing of it is compared.
 */
export function greyStep(stages: readonly Stage[]): Stage | undefined {
  const at = stages.findIndex((s) => s.gate === GREY_GATE);
  const look = stages.findIndex((s) => s.gate === "look");
  return at >= 0 && (look < 0 || at < look) ? stages[at] : undefined;
}

const refuse = (message: string) => new RefusalError({ error: "validation", message });

/** A movement file of a scene: by its path in the film, where it is and how it was found. */
interface Found {
  path: string;
  /** Where its bytes are, links followed; none for a link that leads nowhere. */
  real?: string;
  /** Its inode, size and times as listed. */
  id?: string;
}

/** A file's hash as known for the listing of it, or undefined for one changed or added since. */
type Known = (key: string) => string | undefined;

const keyOf = (real: string, id: string) => `${real}\0${id}`;

/** The film read, with each scene's movement files listed by stats alone. */
function listing(dir: string) {
  const folder = readFilm(dir);
  const { film } = folder;
  if (!("beats" in film)) {
    throw refuse(
      'film.json is one composition now, and the grey film has scenes: put "beats" back',
    );
  }
  const files = sceneFiles({ ...folder, film });
  return { ...folder, film, files };
}

/** The movement files of each scene, in the film's order. */
function sceneFiles({ dir: root, film, beats }: FilmFolder & { film: BeatFilm }): Found[][] {
  const folders = film.beats.map((ref) => posix.join(ref.dir, ".").replace(/\/$/, ""));
  const top = film.beats.find((_, i) => folders[i] === ".");
  if (top) throw atTop(`scene ${top.id}'s folder`);
  const movement = (path: string, served: string, own: string) => {
    const under = (at: string, names: string[]) =>
      names.some((n) => path === `${at}/${n}` || path.startsWith(`${at}/${n}/`));
    // A path is judged by the innermost scene folder that holds it.
    const [home] = folders
      .filter((f) => path.startsWith(`${f}/`))
      .sort((a, b) => b.length - a.length);
    if (home !== undefined && under(home, NOT_MOVEMENT)) return false;
    // A scene kept in another's `look/` is that scene's alone.
    if (home !== own && folders.some((f) => under(f, NOT_MOVEMENT))) return false;
    return folders.includes(served) || !under(served, NOT_MOVEMENT_ELSEWHERE);
  };

  return parts(film).map((part, i) => {
    const own = folders[i] as string;
    const found = new Map<string, Found>();
    const add = (path: string) => found.set(path, at(root, path));
    const pages = Object.entries(beats[part.id]?.roots ?? {}) as [FormatId, string][];
    // The scene's own folder, asked for by a file that is surely in it.
    const [format] = pages[0] ?? [];
    const asked: [served: string, format: FormatId, page: string][] = format
      ? [[own, format, `${own}/beat.json`]]
      : [];
    for (const [format, page] of pages) {
      if (!statSync(join(root, page), { throwIfNoEntry: false })?.isFile()) continue;
      const holder = lookOfAnother(root, page, folders, own);
      if (holder !== undefined) {
        const other = film.beats[folders.indexOf(holder)]?.id;
        throw refuse(
          `${part.id}'s page ${page} is in ${holder}/look/, where ${other} keeps its look: ` +
            `move it into ${own}/`,
        );
      }
      // A page it names counts wherever it lies, its scene's `look/` among them.
      add(page);
      if (page.startsWith(`${own}/`)) continue;
      const served = dirname(page);
      if (served === ".") throw atTop(`${part.id}'s page ${page}`);
      asked.push([served, format, page]);
    }
    for (const [served, format, page] of asked) {
      const later = writtenLater(root, served);
      if (later) {
        const what = served === own ? `folder ${own}` : `page ${page}`;
        throw refuse(
          `${part.id}'s ${what} is in ${later}/, which a later step writes to: ` +
            `move it into beats/${part.id}/`,
        );
      }
      for (const path of servedPaths(
        root,
        film,
        { ...part, roots: { [format]: page } },
        format,
        served,
      )) {
        if (movement(path, served, own)) add(path);
      }
    }
    return [...found.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
  });
}

const atTop = (what: string) =>
  refuse(
    `${what} is at the film's top folder, where a render is served every file of the film: ` +
      "move it into a folder of its own under beats/",
  );

/**
 * The other scene's folder whose `look/` holds `page`, as written or where its links lead. A look
 * changes freely, so a page another scene draws may not be kept in one.
 */
function lookOfAnother(
  root: string,
  page: string,
  folders: readonly string[],
  own: string,
): string | undefined {
  for (const path of [page, relative(root, realpathSync(join(root, page)))]) {
    // A path is judged by the innermost scene folder that holds it.
    const [home] = folders
      .filter((f) => path.startsWith(`${f}/`))
      .sort((a, b) => b.length - a.length);
    if (home === undefined || home === own) continue;
    if (
      path
        .slice(home.length + 1)
        .toLowerCase()
        .startsWith("look/")
    )
      return home;
  }
}

/** The folder a later step writes to that `folder` is in, as written or where its links lead. */
function writtenLater(root: string, folder: string): string | undefined {
  return [folder, relative(root, realpathSync(join(root, folder)))]
    .map((path) => path.split("/")[0] as string)
    .find((top) => WRITTEN_LATER.has(top.toLowerCase()));
}

/**
 * The paths a render of `part` would be served from its folder `folder`, as `picture.ts` lists
 * them, each link followed to what it leads to.
 */
function servedPaths(
  root: string,
  film: BeatFilm,
  part: Part,
  format: FormatId,
  folder: string,
): string[] {
  const { entries } = pictureInputs(root, film, part, format);
  // Listed by where the folder really is, which a link may put elsewhere in the film.
  const real = relative(root, realpathSync(join(root, folder)));
  if (real === "") throw atTop(folder);
  const named = (path: string) =>
    path.startsWith(`${real}/`) ? `${folder}${path.slice(real.length)}` : undefined;
  return entries.flatMap((entry) => {
    const path = named("link" in entry ? String(entry.link[0]) : entry.path);
    if (path === undefined) return [];
    return "link" in entry ? through(root, path) : [path];
  });
}

/** The files at and under a path that is a link: itself, or what its folder holds. */
function through(root: string, path: string, above = new Set<string>()): string[] {
  if (!statSync(join(root, path), { throwIfNoEntry: false })?.isDirectory()) return [path];
  const real = realpathSync(join(root, path));
  if (above.has(real)) return [];
  if (real !== root && !inside(root, real)) throw leadsOut(path);
  above.add(real);
  const found = readdirSync(real)
    .sort()
    .map((name) => posix.join(path, name))
    .filter((p) => !neverDrawn(p, false) && !SWAP.test(p))
    .flatMap((p) => through(root, p, above));
  above.delete(real);
  return found;
}

const leadsOut = (path: string) =>
  refuse(`${path} leads outside the film folder; put a copy of what it holds in its place`);

function at(root: string, path: string): Found {
  if (!statSync(join(root, path), { throwIfNoEntry: false })) return { path };
  const real = realpathSync(join(root, path));
  if (!inside(root, real)) throw leadsOut(path);
  const stat = statSync(real, { bigint: true });
  if (!stat.isFile()) throw refuse(`${path} is not a file; remove it`);
  return { path, real, id: identity(stat) };
}

/**
 * The hash of each of the film's movement files, read in chunks while the engine goes on, by where
 * it is and how it was found. `digests` keeps each until the file is touched.
 */
export async function hashedFiles(
  { dir }: { dir: string },
  digests: Digests,
): Promise<ReadonlyMap<string, string>> {
  for (let pass = 1; ; pass++) {
    try {
      const hashed = new Map<string, string>();
      for (const { real, id } of listing(dir).files.flat()) {
        if (real === undefined || id === undefined) continue;
        const key = keyOf(real, id);
        const digest = digests.get(key) ?? fileDigest(real, id);
        digests.set(key, digest);
        digest.catch(() => digests.delete(key));
        hashed.set(key, await digest);
      }
      return hashed;
    } catch (e) {
      if (!(e instanceof Moved) || pass === PASSES) throw e;
    }
  }
}

/** Reads a file here and now, for a caller that has hashed none. */
const readNow: Known = (key) => sha(readFileSync(key.slice(0, key.indexOf("\0"))));

/**
 * The film's fingerprint as it is now; refuses a film that cannot be read. With `hashed`, no file's
 * bytes are read here but `beat.json`'s, and a file it has no hash of is `Moved`.
 */
export function lockOf({ dir }: { dir: string }, hashed?: ReadonlyMap<string, string>): FilmLock {
  const { dir: root, film, beats, words, takes, files } = listing(dir);
  const known: Known = hashed ? (key) => hashed.get(key) : readNow;
  const { beats: refs, formats, world, sound, fps, ...rest } = film;
  const { tokens: _, text, ...otherWorld } = world;
  const { mix: __, music: ___, ...otherSound } = sound;
  const other = Object.entries({
    ...rest,
    ...prefixed("world", otherWorld),
    ...prefixed("sound", otherSound),
  }).filter(([name]) => !FREE.has(name) && !SOURCES.has(name));

  const { table } = buildCues({ film, beats, words, takes });
  const spans = beatSpans(refs, fps);
  const folders = new Set(refs.map((ref) => posix.join(ref.dir, "beat.json")));
  const hashOfFile = ({ path, real, id }: Found): string => {
    if (real === undefined || id === undefined) return "leads nowhere";
    if (folders.has(path)) return withoutEffects(readFilmFile(root, path));
    const digest = known(keyOf(real, id));
    if (digest === undefined) throw new Moved();
    return digest;
  };
  const scenes = refs.map((ref, i) => {
    const { id, dur, ...entry } = ref;
    const cues: Record<string, Record<string, number>> = {};
    for (const cue of table.cues) {
      if (cue.beat !== id || cue.kind === "sfx") continue;
      const nth = cue.index === undefined ? "" : ` ${cue.index + 1}`;
      const frames = Object.entries(cue.frames).map(([f, at]) => [f, at - (spans[i]?.from ?? 0)]);
      cues[`${cue.kind} "${cue.name}"${nth}`] = Object.fromEntries(frames);
    }
    return {
      id,
      dur,
      entry: hashes(entry),
      cues,
      files: Object.fromEntries((files[i] ?? []).map((f) => [f.path, hashOfFile(f)])),
    };
  });

  return {
    fps,
    formats: Object.fromEntries(
      Object.entries(formats).map(([id, { floors: _, ...format }]) => [id, hashOf(format)]),
    ),
    text: hashes(text),
    other: hashes(Object.fromEntries(other)),
    scenes,
    apart: {
      formats: Object.fromEntries(
        Object.entries(formats).map(([id, { floors: _, camera, ...size }]) => [
          id,
          { size: hashOf(size), camera: hashOf(camera) },
        ]),
      ),
      beats: Object.fromEntries(
        refs.flatMap((ref) => {
          const file = posix.join(ref.dir, "beat.json");
          const parts = partsOfBeat(readFilmFile(root, file));
          return parts ? [[ref.id, { file, ...parts }]] : [];
        }),
      ),
    },
  };
}

const hashes = (of: object) =>
  Object.fromEntries(Object.entries(of).map(([name, value]) => [name, hashOf(value)]));

const prefixed = (name: string, of: object) =>
  Object.fromEntries(Object.entries(of).map(([key, value]) => [`${name}.${key}`, value]));

/** A `beat.json` in the parts `FilmLock.apart` names; none for a file that cannot be read so. */
function partsOfBeat(bytes: Buffer): { times: string; notes: string; rest: string } | undefined {
  try {
    const beat = JSON.parse(bytes.toString("utf8"));
    const { sfx: _, takeSounds: __, cues, triggers, glanceAreas, text, ...rest } = beat;
    const shown = text?.map(({ glance, ...entry }: Noted) => ({ entry, glance }));
    return {
      times: hashOf({ cues, triggers }),
      notes: hashOf({
        glanceAreas,
        glances: shown?.flatMap((t: Shown) => (t.glance ? [[t.entry.id, t.glance]] : [])) ?? [],
      }),
      rest: hashOf({ ...rest, text: shown?.map((t: Shown) => t.entry) }),
    };
  } catch {
    return undefined;
  }
}
type Noted = { id?: unknown; glance?: unknown };
type Shown = { entry: Noted; glance?: unknown };

/** `beat.json` without its effects and key sounds, which are not timing. */
function withoutEffects(bytes: Buffer): string {
  try {
    const { sfx: _, takeSounds: __, ...beat } = JSON.parse(bytes.toString("utf8"));
    return hashOf(beat);
  } catch {
    return sha(bytes);
  }
}

/** What differs between the lock and the film at `dir` as it is now, each in words. */
export const moved = (lock: FilmLock, film: { dir: string }): string[] =>
  differences(lock, lockOf(film));

const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;

type How = "new" | "gone" | "changed";

/** The keys whose values differ between two records, with what happened to each. */
function changes<T>(was: Record<string, T>, is: Record<string, T>): [name: string, how: How][] {
  return [...new Set([...Object.keys(was), ...Object.keys(is)])].flatMap(
    (name): [string, How][] => {
      if (!Object.hasOwn(was, name)) return [[name, "new"]];
      if (!Object.hasOwn(is, name)) return [[name, "gone"]];
      return was[name] === is[name] ? [] : [[name, "changed"]];
    },
  );
}

/** A difference, with the scene it is of when it is of one. */
interface Difference {
  scene?: number;
  /** For the agent, naming files and fields; none for what only the owner's list says. */
  said?: string;
  /** For the owner, in plain words; none for a file, which his list says once for its scene. */
  owner?: string;
  /** His line saying that a scene's page or movement files differ. */
  moves?: true;
  /** His line saying that a scene's notes differ, which moves nothing. */
  note?: true;
}

/** A field of `film.json` that moves something, as the owner reads it. */
const FILM_FIELDS: Record<string, string> = {
  $schema: "the version of the film's file format",
  specVersion: "the version of the film's file format",
  id: "the film's short name",
  runners: "the version of the renderer the film uses",
  "world.seed": "the number behind the film's random choices",
  "world.ext": "the set of settings the film shares with its scenes",
  "sound.holds": "the list of the film's silences",
};

/** A field of a scene's entry in `film.json`, as the owner reads it. */
const SCENE_FIELDS: Record<string, (scene: string) => string> = {
  title: (scene) => `${scene}'s title`,
  dir: (scene) => `the folder named for ${scene}`,
  voice: (scene) => `${scene}'s part of the voice`,
  plays: (scene) => `what ${scene} plays of the voice and the recordings`,
  transitionIn: (scene) => `the transition into ${scene}`,
  carries: (scene) => `the list of what ${scene} hands to the next scene`,
  techniques: (scene) => `the list of ${scene}'s techniques`,
  edges: (scene) => `the setting for how ${scene} joins the scenes beside it`,
};

const FIELD_SAID = { new: "is new", gone: "was taken out", changed: "changed" };

/** The fields of a scene's entry that say how it moves and joins the scenes beside it. */
const MOVING_FIELDS = new Set(["transitionIn", "carries", "edges", "techniques"]);

/**
 * Every difference. The movement of a scene in `open`, its files, cues and those fields, is left
 * without its line for the agent, so nothing refuses it; the owner's line stays. A file that a
 * scene outside `open` is served too keeps the line of that scene.
 */
function compare(was: FilmLock, is: FilmLock, open: ReadonlySet<string> = new Set()): Difference[] {
  const lines: Difference[] = [];
  const add = (difference: Difference, scene?: number) =>
    lines.push({ ...difference, ...(scene === undefined ? {} : { scene }) });
  const say = (said: string, scene?: number, owner = said) => add({ said, owner }, scene);
  if (was.fps !== is.fps) say(`the film runs at ${is.fps} fps, not ${was.fps}`);
  for (const [id, how] of changes(was.formats, is.formats)) {
    const said = {
      new: `a new format ${id}`,
      gone: `format ${id} was taken out`,
      changed: `the size or safe zones of format ${id} changed`,
    }[how];
    if (how !== "changed") {
      say(said);
      continue;
    }
    add({ said });
    for (const owner of formatWords(was, is, id)) add({ owner });
  }
  const words = changes(was.text, is.text);
  for (const [id, how] of words) add({ said: `the words on screen "${id}" ${FIELD_SAID[how]}` });
  for (const owner of wordLines(words)) add({ owner });
  for (const [name, how] of changes(was.other, is.other)) {
    const owner = `${FILM_FIELDS[name] ?? "one of the film's settings"} ${FIELD_SAID[how]}`;
    say(`film.json's ${name} changed`, undefined, owner);
  }

  const byFile = (lock: FilmLock) =>
    new Map(Object.values(lock.apart?.beats ?? {}).map((b) => [b.file, b]));
  const parted = [byFile(was), byFile(is)] as const;
  /** Whether a part of a `beat.json` is as it was; unknown where a fingerprint kept none. */
  const same = (path: string, part: "times" | "notes" | "rest") => {
    const [old, now] = parted.map((of) => of.get(path)?.[part]);
    return old === undefined || now === undefined ? undefined : old === now;
  };

  const before = new Map(was.scenes.map((s) => [s.id, s]));
  const now = new Set(is.scenes.map((s) => s.id));
  for (const { id } of was.scenes) if (!now.has(id)) say(`scene "${id}" was taken out`);
  const order = (scenes: FilmLock["scenes"], other: { has(id: string): boolean }) =>
    JSON.stringify(scenes.map((s) => s.id).filter((id) => other.has(id)));
  if (order(was.scenes, now) !== order(is.scenes, before)) say("the scenes are in another order");
  /** A file two scenes are served is named once. */
  const named = new Set<string>();
  is.scenes.forEach((scene, i) => {
    const name = `scene ${i + 1}`;
    const old = before.get(scene.id);
    if (!old) {
      // The film's own line, though it has a number: a scene was added.
      say(`${name} ("${scene.id}") is new`);
      return;
    }
    if (old.dur !== scene.dur) {
      const by = Math.round(Math.abs(scene.dur - old.dur) * 1000) / 1000;
      say(`${name} is ${by} s ${scene.dur > old.dur ? "longer" : "shorter"}`, i);
    }
    const opened = open.has(scene.id);
    const cued = cueDifferences(old.cues, scene.cues, name);
    const moments = cueWords(old.cues, scene.cues, { was: was.fps, is: is.fps }, name);
    const changed = changes(old.files, scene.files);
    // A cue already named says what changed in its own file.
    const files = changed.filter(
      ([path, how]) => !(cued.length > 0 && path.endsWith("/beat.json") && how === "changed"),
    );
    /**
     * Whether a file that differs can move more than the moments tell. At another frame rate a
     * moment may be held back as rounding, so a `beat.json` with other times is told all the same.
     */
    const untold = ([path, how]: [string, How]) => {
      if (how !== "changed" || !path.endsWith("/beat.json")) return true;
      if (same(path, "rest") === false) return true;
      return same(path, "times") !== true && (moments.length === 0 || was.fps !== is.fps);
    };
    // Before the fields and cues, so that a cut line never leaves it out.
    if (changed.some(untold)) add({ owner: `${name}'s page or movement changed`, moves: true }, i);
    for (const [field, how] of changes(old.entry, scene.entry)) {
      const owner = SCENE_FIELDS[field]?.(name) ?? `one of ${name}'s settings`;
      if (opened && MOVING_FIELDS.has(field)) add({ owner: `${owner} ${FIELD_SAID[how]}` }, i);
      else
        say(`${name}'s ${field} in film.json ${FIELD_SAID[how]}`, i, `${owner} ${FIELD_SAID[how]}`);
    }
    for (const said of opened ? [] : cued) add({ said }, i);
    for (const owner of moments) add({ owner }, i);
    // Its own notes alone: a scene served another's file has none of its own in it.
    const own = is.apart?.beats[scene.id]?.file;
    if (own && changed.some(([path]) => path === own) && same(own, "notes") === false) {
      add({ owner: `${name}'s notes on what is seen and not read changed`, note: true }, i);
    }
    for (const [path, how] of opened ? [] : files) {
      const said = { new: "is new", gone: "is gone", changed: "changed" };
      const line = `${path} ${said[how]}`;
      if (named.has(line)) continue;
      named.add(line);
      add({ said: line }, i);
    }
  });
  return lines;
}

/**
 * What differs between two fingerprints, each in words that name the scene or the file. The scenes
 * in `open` may move: only what stays locked in them is told.
 */
export const differences = (was: FilmLock, is: FilmLock, open?: ReadonlySet<string>): string[] =>
  compare(was, is, open).flatMap((d) => d.said ?? []);

/** The most lines the page lists, and the most differences one line names. */
const LINES_MAX = 20;
const ON_LINE_MAX = 4;

const capped = (all: readonly string[], most: number) =>
  all.length > most ? [...all.slice(0, most), `and ${all.length - most} more`] : [...all];

/** A line of the owner's list: what it says, of which scene if of one. */
interface Line {
  said: string[];
  scene?: number;
  /** It says that a scene's page or movement changed. */
  moves?: true;
  /** That the scene's notes changed, said after the rest. */
  note?: string;
}

/** Numbers in their order, three or more in a row as one: "1 to 3, 5 and 6". */
function numbered(numbers: readonly number[]): string {
  const runs: number[][] = [];
  for (const n of numbers) {
    const run = runs.at(-1);
    if (run && run.at(-1) === n - 1) run.push(n);
    else runs.push([n]);
  }
  const words = runs.flatMap((run) =>
    run.length > 2 ? [`${run[0]} to ${run.at(-1)}`] : run.map(String),
  );
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : `${words[0]}`;
}

/** The lines that say only that a scene's page or movement changed, as one where the first was. */
function joined(lines: readonly Line[]): readonly Line[] {
  const plain = new Set(lines.filter((l) => l.moves && l.said.length === 1));
  if (plain.size < 2) return lines;
  const scenes = numbered([...plain].map((l) => (l.scene ?? 0) + 1));
  const one: Line = { said: [`the page or movement of scenes ${scenes} changed`], moves: true };
  const [first] = plain;
  return lines.flatMap((l) => (l === first ? [one] : plain.has(l) ? [] : [l]));
}

/**
 * The differences for the owner: one line for each scene, and one for each of the film's own. A
 * list too long takes the notes out of the scenes' lines into one line, which takes no place from
 * another, and joins the scenes of which only the page or movement changed. Neither a line of the
 * film's own nor one that says a page or movement changed is left out, however many there are.
 */
export function pageLines(was: FilmLock, is: FilmLock): string[] {
  let lines: readonly Line[] = [];
  const scenes = new Map<number, Line>();
  const ofFilm = new Set<string>();
  for (const { scene, owner, moves, note } of compare(was, is)) {
    // Two fields may read the same to him.
    if (owner === undefined || (scene === undefined && ofFilm.has(owner))) continue;
    if (scene === undefined) ofFilm.add(owner);
    let line = scene === undefined ? undefined : scenes.get(scene);
    if (!line) {
      line = { said: [], ...(scene === undefined ? {} : { scene }) };
      lines = [...lines, line];
      if (scene !== undefined) scenes.set(scene, line);
    }
    if (note) line.note = owner;
    else line.said.push(owner);
    if (moves) line.moves = true;
  }
  let notes: string[] = [];
  if (lines.length > LINES_MAX) {
    notes = notesLine(lines);
    for (const line of lines) delete line.note;
    lines = joined(lines.filter((line) => line.said.length > 0));
  }
  const must = (line: Line) => line.scene === undefined || line.moves === true;
  let spare = Math.max(0, LINES_MAX - lines.filter(must).length);
  const kept = lines.filter((line) => must(line) || spare-- > 0);
  const said = kept.map(({ said, note }) =>
    capped(note ? [...said, note] : said, ON_LINE_MAX).join("; "),
  );
  const left = lines.length - kept.length;
  return [...said, ...notes, ...(left > 0 ? [`and ${left} more`] : [])];
}

/** The scenes' notes as one line, or none. */
function notesLine(lines: readonly Line[]): string[] {
  const noted = lines.filter((line) => line.note !== undefined);
  if (noted.length < 2) return noted.flatMap((line) => line.note ?? []);
  const scenes = numbered(noted.map((line) => (line.scene ?? 0) + 1));
  return [`the notes on what is seen and not read changed in scenes ${scenes}`];
}

const WORDS_SAID = { new: "are new", gone: "were taken out", changed: "changed" };

/** The words on screen that differ, a line each; many new or removed ones are one line. */
function wordLines(words: readonly [id: string, how: How][]): string[] {
  return (["new", "gone", "changed"] as const).flatMap((kind) => {
    const ids = words.filter(([, how]) => how === kind).map(([id]) => `"${id}"`);
    if (kind === "changed" || ids.length <= ON_LINE_MAX) {
      return ids.map((id) => `the words on screen ${id} ${WORDS_SAID[kind]}`);
    }
    const some = capped(ids, ON_LINE_MAX);
    const named = `${some.slice(0, -1).join(", ")} ${some.at(-1)}`;
    return [`${ids.length} words on screen ${WORDS_SAID[kind]}: ${named}`];
  });
}

/** What changed of a format that is in both, as the owner reads it. */
function formatWords(was: FilmLock, is: FilmLock, id: string): string[] {
  const [old, now] = [was.apart?.formats[id], is.apart?.formats[id]];
  // A fingerprint kept before the two were told apart.
  if (!old || !now) return [`the settings of format ${id} changed`];
  return [
    ...(old.size === now.size ? [] : [`the size or safe zones of format ${id} changed`]),
    ...(old.camera === now.camera ? [] : [`the camera's limit in format ${id} changed`]),
  ];
}

/**
 * The cues as the owner reads them: each a moment by its name, and how far it comes later or
 * earlier in seconds, which another frame rate does not change.
 */
function cueWords(
  was: FilmLock["scenes"][number]["cues"],
  is: FilmLock["scenes"][number]["cues"],
  fps: { was: number; is: number },
  scene: string,
): string[] {
  // Another frame rate rounds a moment to another frame: a frame of each is no move.
  const rounding = (fps.was === fps.is ? 0 : 1 / fps.was + 1 / fps.is) + 1e-9;
  const words = [...new Set([...Object.keys(was), ...Object.keys(is)])].flatMap((cue) => {
    const [, name, nth] = /^\w+ "([\s\S]*)"(?: (\d+))?$/.exec(cue) ?? [];
    const what = `the moment "${name}"${nth ? ` (time ${nth})` : ""} in ${scene}`;
    const [old, now] = [was[cue], is[cue]];
    if (!old) return [`${what} is new`];
    if (!now) return [`${what} was taken out or has no time now`];
    const formats = Object.keys(now).filter((f) => old[f] !== undefined);
    const by = new Map<number, string[]>();
    for (const f of formats) {
      const d = (now[f] ?? 0) / fps.is - (old[f] ?? 0) / fps.was;
      const rounded = Math.round(d * 100) / 100;
      if (Math.abs(d) > rounding) by.set(rounded, [...(by.get(rounded) ?? []), f]);
    }
    return [...by].map(([d, moved]) => {
      const where = moved.length === formats.length ? "" : ` in ${moved.join(" and ")}`;
      return `${what} comes ${Math.abs(d)} s ${d > 0 ? "later" : "earlier"}${where}`;
    });
  });
  // A trigger and a cue may share a name and move alike.
  return [...new Set(words)];
}

function cueDifferences(
  was: FilmLock["scenes"][number]["cues"],
  is: FilmLock["scenes"][number]["cues"],
  scene: string,
): string[] {
  return [...new Set([...Object.keys(was), ...Object.keys(is)])].flatMap((cue) => {
    const [old, now] = [was[cue], is[cue]];
    if (!old) return [`${cue} of ${scene} is new`];
    if (!now) return [`${cue} of ${scene} is gone or names no time`];
    const formats = Object.keys(now).filter((f) => old[f] !== undefined);
    const by = new Map<number, string[]>();
    for (const f of formats) {
      const d = (now[f] ?? 0) - (old[f] ?? 0);
      if (d !== 0) by.set(d, [...(by.get(d) ?? []), f]);
    }
    return [...by].map(([d, moved]) => {
      const where = moved.length === formats.length ? "" : ` in ${moved.join(" and ")}`;
      return `${cue} of ${scene} is ${count(Math.abs(d), "frame")} ${d > 0 ? "later" : "earlier"}${where}`;
    });
  });
}

/**
 * What the owner has approved of the film since the grey film stands approved: `grey` as he saw it
 * there, `latest` as he saw it at the last approval since. Undefined when no approval of the grey
 * film stands, or it kept no fingerprint: then nothing is compared.
 */
export function approvedLocks(journal: Journal, slug: string) {
  const id = `${slug}.${GREY_GATE}`;
  const gate = journal.gates(slug).find((g) => g.gate_id === id);
  if (gate?.status !== "decided" || gate.decision.verdict !== "approve") return undefined;
  const decisions = journal.decisions(slug);
  const submissions = journal.submissions(slug);
  const since = decisions.findLast((d) => d.gate_id === id && d.decision.verdict === "approve");
  const approvals = decisions.filter(
    (d) => d.decision.verdict === "approve" && d.seq >= (since?.seq ?? 0),
  );
  const locks = approvals.flatMap((d) => {
    const seen = submissions.findLast(
      (s) => `${slug}.${s.stage.gate}` === d.gate_id && s.seq < d.seq,
    );
    return seen?.stage.lock ? [{ gate: d.gate_id, lock: seen.stage.lock }] : [];
  });
  const grey = locks.find((l) => l.gate === id)?.lock;
  const latest = locks.at(-1)?.lock;
  if (!grey || !latest) return undefined;
  /** Whether the owner sent `gate` back since: from the hardest scene on, that lets it move. */
  const noted = (gate: string) =>
    !BEFORE_HARDEST.has(gate) &&
    decisions.some(
      (d) =>
        d.gate_id === `${slug}.${gate}` &&
        d.decision.verdict === "changes" &&
        d.seq > (since?.seq ?? 0),
    );
  return { grey, latest, noted };
}
