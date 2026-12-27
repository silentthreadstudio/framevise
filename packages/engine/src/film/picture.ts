/**
 * What draws a part of a film in a format: the files of its composition's project folder and the
 * render's settings, listed and hashed. A render matches its kept frames against this hash.
 */
import { createHash } from "node:crypto";
import {
  type BigIntStats,
  constants,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
} from "node:fs";
import { open } from "node:fs/promises";
import { basename, dirname, join, posix, relative } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { type Film as FilmSpec, type FormatId, runnerOf } from "@framevise/spec";
import { toFrame } from "../cues/index.ts";
import { drawnWith, replacedSince } from "../jobs/fonts/record.ts";
import { askedAbout, CLIP_FRAME_FORMAT, frameFile } from "../jobs/hyperframes.ts";
import { renderOf } from "../jobs/scene-video.ts";
import type { Journal } from "../journal/index.ts";
import { readManifest } from "../manifest/index.ts";
import { beatSpans } from "../media/assemble.ts";
import { SOUND_ROOT } from "../media/sound.ts";
import { RefusalError } from "../process/index.ts";
import { filmPath, inside } from "./confine.ts";
import {
  ANIMATIC,
  BACKUP,
  CUE_LEFTOVER,
  DELIVERABLE_RENDERS,
  DRAWS,
  ENGINE_WRITES,
  gitName,
  inPlaces,
  namedBackups,
  SWAP,
} from "./fingerprint.ts";
import { readFilmFile, readFilmJson } from "./read.ts";

const refuse = (message: string) => new RefusalError({ error: "validation", message });

/** A beat or a window: what one render job can cover. */
export interface Part {
  id: string;
  /** The folder a beat keeps its composition in; a window has none. */
  dir?: string;
  roots: Partial<Record<FormatId, string>>;
  /** The number of its first frame in its composition, and how many it holds. */
  first: number;
  count: number;
  /** The film frame its composition's frame 0 falls on. */
  offset: number;
  /** Its composition counts the film's time: a window's, or a page that scenes share. */
  ofFilm?: true;
}

/** How often a film is read again when it moves while its stills are hashed. */
export const PASSES = 6;

/** The film's beats, or its windows, as parts a job can render. */
export function parts(spec: FilmSpec): Part[] {
  if ("composition" in spec) {
    return spec.composition.windows.map((w) => {
      const first = toFrame(w.from, spec.fps);
      const count = toFrame(w.to, spec.fps) - first;
      return { id: w.id, roots: spec.composition.roots, first, count, offset: 0, ofFilm: true };
    });
  }
  const spans = beatSpans(spec.beats, spec.fps);
  return spec.beats.map((beat, i) => {
    const offset = spans[i]?.from ?? 0;
    const count = toFrame(beat.dur, spec.fps);
    return { id: beat.id, dir: beat.dir, roots: {}, first: 0, count, offset };
  });
}

/** Whether a page lies in the folder of the beat it draws. */
const inOwnFolder = (dir: string, part: Part, root: string) =>
  part.dir ? inside(join(dir, part.dir), join(dir, root)) : false;

/**
 * One of the `parts` of the whole film with the pages that draw it, and the clock they keep: a
 * beat's from its `beat.json`, which `readFilm` has validated; a window has them already.
 *
 * Of the pages framevise draws itself, one in its scene's folder counts that scene's time, and one
 * that lies elsewhere, for several scenes to name, counts the film's, as a window's does. Its scene
 * then holds the frames the film's clock gives it (`beatSpans`), and not those of its length alone:
 * where a cut falls between two frames, the scenes else held or lost one there. A HyperFrames page
 * counts its scene's time wherever it lies.
 */
export function drawnPart(dir: string, spec: FilmSpec, part: Part): Part {
  if ("composition" in spec) return part;
  const file = `${part.dir?.replace(/\/?$/, "/")}beat.json`;
  const { roots } = readFilmJson(dir, file) as { roots: Part["roots"] };
  const own = { ...part, roots };
  if (runnerOf(spec.runners).kind === "hyperframes") return own;
  const pages = Object.values(roots);
  const shared = pages.filter((root) => !inOwnFolder(dir, part, root));
  if (shared.length === 0) return own;
  if (shared.length < pages.length) {
    throw refuse(
      `scene ${part.id} has pages in its own folder, which count its own time, and ` +
        `${shared.join(" and ")} elsewhere, which counts the film's: put them all in ${part.dir}, ` +
        "or all in one folder that is no scene's",
    );
  }
  const home = spec.beats.find((b) =>
    shared.some((root) => inside(join(dir, b.dir), join(dir, root))),
  );
  const alone = shared.find((root) => dirname(root) === ".");
  if (home || alone) {
    throw refuse(
      `scene ${part.id} is drawn by ${shared.join(" and ")}, ` +
        `${home ? `in the folder of scene ${home.id}` : "beside film.json"}: a page that scenes ` +
        "share needs a folder of its own, such as page/, so move it there",
    );
  }
  const spans = beatSpans(spec.beats, spec.fps);
  const count = spans[spec.beats.findIndex((b) => b.id === part.id)]?.count ?? part.count;
  return { ...own, first: part.offset, count, offset: 0, ofFilm: true };
}

/**
 * The HyperFrames project and composition of a part in a format: a beat's own folder when its root
 * lies in it, else the root's folder. The root must be a file inside the film folder, neither it
 * nor the beat's folder in a `.hyperframes/`, and the project's own `.hyperframes` not a link.
 */
export function sources(dir: string, part: Part, format: FormatId) {
  const root = part.roots[format];
  if (!root) throw refuse(`${part.id} has no root for ${format}`);
  readFilmFile(dir, root);
  for (const path of [part.dir, root]) {
    if (path !== undefined && inState(dir, path)) {
      throw refuse(`${path} is in .hyperframes/, the renderer's own state folder; move it out`);
    }
  }
  const own = inOwnFolder(dir, part, root) ? part.dir : undefined;
  const project = join(dir, own ?? dirname(root));
  // The renderer writes in the folder it is given.
  filmPath(dir, own ?? dirname(root), { insideLinks: true });
  // The CLI writes there: behind a link, every render would read as a change to the film.
  const state = join(project, ".hyperframes");
  if (lstatSync(state, { throwIfNoEntry: false })?.isSymbolicLink()) {
    const name = relative(dir, state);
    throw refuse(`${name} is a link; the renderer keeps its state there, so make it a folder`);
  }
  return { project, composition: own ? relative(project, join(dir, root)) : basename(root) };
}

/** Whether a path of the film is in a `.hyperframes/`, as written or where its links lead. */
function inState(dir: string, path: string): boolean {
  const real = relative(realpathSync(dir), realpathSync(join(dir, path)));
  return [path, real].some((p) => p.split(/[\\/]/).some((name) => /^\.hyperframes$/i.test(name)));
}

/** The film's intended black as frames of a composition that starts at film frame `offset`. */
export function blackFrames(spec: FilmSpec, offset: number): { from: number; to: number }[] {
  return (spec.intendedBlack ?? []).flatMap((s) => {
    const from = Math.max(0, toFrame(s.from, spec.fps) - offset);
    const to = toFrame(s.to, spec.fps) - offset;
    return to > from ? [{ from, to }] : [];
  });
}

/**
 * In a film that is one composition the project folder is the whole film. These files in it are
 * never drawn, by folder and type: the mixed sound and its parts, notes, decisions, the moments
 * asked for stills and what the engine writes (`ENGINE_WRITES`). A change to one redraws nothing,
 * so a composition that names one is refused; a picture or video in those folders redraws like any
 * other file. `.DS_Store` is never drawn in any project folder. Nor may such a composition name a
 * picture or video (by its extension) in `styleframes/`, there yet or not: the engine writes the
 * stills there as it draws them from that composition, and leaves them out of the hash. A font,
 * script or stylesheet kept there is in the hash, and is drawn like any other.
 *
 * The limit of that check: if a composition reads a note, record, sound or still through a path it cannot
 * see (built by a script, escaped, set by `<base>`, or listed in another kind of file such as
 * `.txt`), the old frame is kept, even for a moving picture stored as one (a video in a `sound/`
 * file, a Lottie `.json` in `notes/` or `decisions/`): write the path out, or keep the file
 * elsewhere. Nor may a file that is added, changed or swapped while its composition renders, and
 * put back exactly as it was before the engine next looks (when the render ends or, after the
 * engine was killed, when the render is asked for again), be seen: what was drawn meanwhile is kept.
 * And two engines, each with a home of its own, that render one film at once share its frames: one
 * may answer with a chunk the other drew from an older picture, which stays until the other looks
 * and marks the stamp, and for good if it is killed first. Render a film from one home at a time.
 */
const NEVER_DRAWN =
  /^(?:sound\/.*\.(?:aac|aiff?|flac|m4a|mp3|ogg|opus|wav)|(?:notes|decisions)\/.*\.(?:json|md)|styleframes\/plan\.json)$/i;
const DS_STORE = /(?:^|\/)\.DS_Store$/i;
/** The folders that hold such files, walked through a link to them as any other folder. */
const HOLDS_NEVER_DRAWN = /^(?:sound|notes|decisions)(?:\/|$)/i;

/** Whether a file, by its path in the film, is one no composition is meant to draw. */
export function neverDrawn(path: string, wholeFilm: boolean): boolean {
  if (DS_STORE.test(path) || (wholeFilm && CUE_LEFTOVER.test(path))) return true;
  return wholeFilm && (NEVER_DRAWN.test(path) || ENGINE_WRITES.includes(path.toLowerCase()));
}

/** What macOS writes beside a file on a drive that cannot hold its attributes, such as exFAT. */
const APPLE_DOUBLE = /(^|\/)\._[^/]*$/;

/** The engine's frame cache, never walked: what is in it comes and goes during a render. */
export const FRAMES = ".fv/frames";
/** The fonts a render keeps with the film: `jobs/fonts/` says when they change a frame. */
const FETCHED = "fonts/kept";
/** Among the frames, so writing it is no change to the film; no beat's id starts with a dot. */
export const STILLS = `${FRAMES}/.stills`;
/** Where a beat's or window's frames in a format are kept. */
export const framesFolder = (part: string, format: string) => `${FRAMES}/${part}/${format}.noindex`;
/** The stamp beside them: the hash of the picture they were drawn from. */
export const framesStamp = (part: string, format: string) => `${FRAMES}/${part}/${format}.inputs`;

/**
 * `.hyperframes/` is the HyperFrames CLI's own state folder, which its renders rewrite, so nothing
 * under it enters the film's hash but what the pinned CLI (0.10.52) lets a composition draw or play
 * from it, and no render writes: its two studio JSON files, `prepared-assets/` (but `downloads/`,
 * which it refuses) and `requests/`. Names are compared without letter case, as the CLI does.
 */
const STATE = /(?:^|\/)\.hyperframes\/(.+)$/i;
const SERVED =
  /^(?:studio-(?:motion|manual-edits)\.json$|(?:prepared-assets(?!\/downloads(?:\/|$))|requests)(?:\/|$))/i;

/** Where a render puts a still: `styleframes/<moment>/<format>.png`. */
const STILL = /^styleframes\/[^/]+\/\d+x\d+\.png$/;
/** The same in any letter case: the gate shows a still whatever the case of its name. */
export const ANY_STILL = new RegExp(STILL.source, "i");

/** Whether a file is left out of the film's hash; `digest` reads it, only when that decides. */
export type Written = (path: string, digest: () => Promise<string>) => Promise<boolean>;

/**
 * Whether the engine itself writes `path` of the film, told by the file's own name and never by
 * the folder it is in: `ENGINE_WRITES`, its projection of the journal's gates and notes, the stills
 * the render asking is about to write (`own`), and a recorded still for as long as it holds its
 * recorded bytes.
 */
export function engineWritten(
  journal: Journal,
  { slug, dir }: { slug: string; dir: string },
  own: Set<string>,
): Written {
  const written = new Set([...ENGINE_WRITES, ...own]);
  for (const gate of journal.gates(slug)) {
    written.add(`decisions/${gate.gate_id.slice(slug.length + 1)}.json`);
  }
  for (const note of journal.notes(slug)) written.add(`notes/${note.id}.json`);
  const stills = new Map<string, string>();
  for (const row of readManifest(dir)) {
    if (!row.id.startsWith("styleframe-")) continue;
    for (const { path, sha256 } of row.files) if (STILL.test(path)) stills.set(path, sha256);
  }
  return async (path, digest) =>
    written.has(path) || (stills.has(path) && stills.get(path) === (await digest()));
}

export type Digests = Map<string, Promise<string>>;

const countsWhole = new WeakSet<Digests>();
const wholeOf = new WeakMap<Digests, Digests>();

/**
 * Digests under which `beat.json` counts whole in every hash taken with them: what an engine
 * before this recorded of a video is compared by it.
 */
export function countingBeatWhole(digests: Digests): Digests {
  const own = wholeOf.get(digests) ?? (new Map() as Digests);
  countsWhole.add(own);
  wholeOf.set(digests, own);
  return own;
}

/** A file that, when read, was no longer the one listed. */
export class Moved extends RefusalError {
  constructor() {
    const message =
      "the film kept changing while it was read; run it again once nothing writes to it";
    super({ error: "validation", message });
  }
}

/**
 * A file's SHA-256, read in chunks, so a large one neither fills a buffer nor holds the engine.
 * With `listed`, its identity when it was listed, the open file is held to it before and after it
 * is read: another file at the same path, or a write meanwhile, is `Moved`.
 */
export async function fileDigest(path: string, listed?: string): Promise<string> {
  const hash = createHash("sha256");
  const chunk = Buffer.allocUnsafe(1 << 20);
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK).catch(
    (e: NodeJS.ErrnoException) => {
      if (listed !== undefined && (e.code === "ENOENT" || e.code === "ENOTDIR")) throw new Moved();
      throw e;
    },
  );
  const check = async () => {
    if (listed !== undefined && identity(await file.stat({ bigint: true })) !== listed) {
      throw new Moved();
    }
  };
  try {
    await check();
    for (;;) {
      const { bytesRead } = await file.read(chunk, 0, chunk.length, null);
      if (bytesRead === 0) break;
      hash.update(chunk.subarray(0, bytesRead));
    }
    await check();
    return hash.digest("hex");
  } finally {
    await file.close();
  }
}

export const identity = (s: BigIntStats) => `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;

/** An entry of a folder's walk: a link's line, or a file whose digest is still to be read. */
type Entry =
  | { link: string[] }
  /** `aside` counts only once a file of the project names it, `name` being what it says. */
  | { path: string; full: string; id: string; aside?: true; name?: string };

/**
 * Every file and link in a project folder of the film but `FRAMES`, the kept sound (`SOUND_ROOT`),
 * the never-drawn files and the CLI's own state (`STATE`), as they are now, by their paths in the film. What a link leads to
 * counts wherever it lies, one of those among them. Stats only, and all at once: an edit made after
 * it returns cannot enter it. `left` is given the paths of the never-drawn files passed over. What is
 * in `places`, where framevise saves videos, or in `.git`, is listed as `aside`, and so are backups
 * and `._` files.
 */
function projectEntries(
  dir: string,
  project: string,
  places: readonly string[],
  left?: string[],
): Entry[] {
  const entries: Entry[] = [];
  const root = realpathSync(dir);
  const top = realpathSync(project);
  const file = (path: string, full: string, stat: BigIntStats) => {
    const git = gitName(path);
    const aside =
      git !== undefined
        ? ({ aside: true, name: git } as const)
        : // A renderer draws a `~` backup like any file, so it counts once a file names it.
          inPlaces(path, places) || BACKUP.test(path) || APPLE_DOUBLE.test(path)
          ? ({ aside: true } as const)
          : {};
    entries.push({ path, full, id: identity(stat), ...aside });
  };
  // Where the project's own path goes through a link, pointing it elsewhere is a change.
  let step = dir;
  for (const name of relative(dir, project).split("/").filter(Boolean)) {
    step = join(step, name);
    const entry = lstatSync(step, { bigint: true });
    if (entry.isSymbolicLink()) {
      entries.push({ link: [name, identity(entry), "->", readlinkSync(step)] });
    }
  }
  // The lists are about the film's own folders, so they are read from its root.
  const wholeFilm = top === root;
  const ownState = (path: string) => {
    const state = STATE.exec(path)?.[1];
    return state !== undefined && !SERVED.test(state);
  };
  /** Folders walked through a link, so a loop of links ends. */
  const followed = new Set<string>();
  const walk = (folder: string) => {
    for (const name of readdirSync(join(root, folder)).sort()) {
      const path = folder ? `${folder}/${name}` : name;
      if (ownState(path) || SWAP.test(path)) continue;
      const full = join(root, path);
      const entry = lstatSync(full, { bigint: true, throwIfNoEntry: false });
      if (entry?.isSymbolicLink()) {
        entries.push({ link: [path, identity(entry), "->", readlinkSync(full)] });
        // What it leads to inside the project is walked where it is. Else a file is read through
        // the link, as is a folder that holds what is left out where it is; a folder outside the
        // project is drawn by nothing.
        const target = statSync(full, { bigint: true, throwIfNoEntry: false });
        if (!target) continue;
        const real = realpathSync(full);
        const within = inside(top, real);
        // A still is left out by its name (`Written`), which a link to it does not have.
        const to = relative(root, real);
        // So is one a link draws from where framevise saves videos.
        const saved = inPlaces(`${to}/`, places) || gitName(to) !== undefined;
        const unread =
          !within || saved || ownState(to) || neverDrawn(to, wholeFilm) || STILL.test(to);
        const hides = saved || ownState(to) || (wholeFilm && HOLDS_NEVER_DRAWN.test(to));
        if (target.isFile() && unread) file(path, full, target);
        else if (target.isDirectory() && within && hides && !followed.has(real)) {
          followed.add(real);
          walk(path);
        }
      } else if (entry?.isDirectory()) {
        // Nor the sound `mix` keeps: a page at the film root must not be drawn again for it.
        if (![FRAMES, FETCHED, SOUND_ROOT].includes(path.toLowerCase())) walk(path);
      } else if (entry?.isFile()) {
        if (neverDrawn(path, wholeFilm)) left?.push(path);
        else file(path, full, entry);
      }
    }
  };
  // By the path `film.json` writes where only letter case differs: Bun's realpath answers with the
  // disk's spelling, and a folder renamed in case alone holds the same film.
  const spelled = relative(dir, project);
  const at = relative(root, top);
  walk(at.toLowerCase() === spelled.toLowerCase() ? spelled : at);
  return entries;
}

/** The folders framevise saves a film's videos in: none of them is drawn unless a page says so. */
function savedIn(spec: FilmSpec): string[] {
  const beats = "composition" in spec ? [] : spec.beats;
  return [DELIVERABLE_RENDERS, ANIMATIC, ...beats.map((b) => join(b.dir, "renders"))];
}

/**
 * The entries that count: all but those set aside that no file of the project names, told by the
 * name, as `fingerprint.ts` tells an editor's backup.
 */
async function counted(entries: readonly Entry[]): Promise<readonly Entry[]> {
  const aside: { path: string; full: string; name?: string }[] = [];
  const sources: string[] = [];
  for (const entry of entries) {
    if ("link" in entry) continue;
    if (entry.aside) aside.push(entry);
    else if (DRAWS.test(entry.path)) sources.push(entry.full);
  }
  if (aside.length === 0) return entries;
  const named = new Set(await namedBackups(aside, sources, undefined));
  return entries.filter((e) => "link" in e || !e.aside || named.has(e));
}

/** The files a part's render may draw, by their full paths. */
export async function drawnFiles(inputs: ReturnType<typeof pictureInputs>): Promise<string[]> {
  return (await counted(inputs.entries)).flatMap((e) => ("link" in e ? [] : [e.full]));
}

/** What draws a part in a format, as stats find it: the settings, then the files to be read. */
export function pictureInputs(
  dir: string,
  spec: FilmSpec,
  part: Part,
  format: FormatId,
  left?: string[],
) {
  const { project, composition } = sources(dir, part, format);
  const { w, h } = spec.formats[format] ?? { w: 0, h: 0 };
  const black = blackFrames(spec, part.offset);
  const { runners } = spec;
  // A version alone, as every frame kept before there was another kind of page is known by.
  const pin = "page" in runners ? runners : runners.hyperframes;
  // One video holds a whole scene, so which frames of the page it holds is part of it: a page that
  // scenes share is drawn again when the scene moves. HyperFrames' frames are kept by their number.
  const held = "page" in runners ? [part.first, part.count] : [];
  const served = relative(dir, project);
  return {
    /** Each scene's `beat.json`, by its path in the film. */
    beatFiles: "beats" in spec ? spec.beats.map((b) => posix.join(b.dir, "beat.json")) : [],
    settings: [
      ...[format, w, h, spec.fps, black, pin, served, composition],
      ...[CLIP_FRAME_FORMAT, ...held],
    ],
    entries: projectEntries(dir, project, savedIn(spec), left),
  };
}

/** A file's bytes, held to its identity when it was listed, as `fileDigest` holds it. */
async function listedBytes(path: string, listed: string): Promise<Buffer> {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK).catch(
    (e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT" || e.code === "ENOTDIR") throw new Moved();
      throw e;
    },
  );
  const check = async () => {
    if (identity(await file.stat({ bigint: true })) !== listed) throw new Moved();
  };
  try {
    await check();
    const bytes = await file.readFile();
    await check();
    return bytes;
  } finally {
    await file.close();
  }
}

/** Where the JSON value that begins at `at` ends, in a text that parses. */
function valueEnd(text: string, at: number): number {
  let depth = 0;
  let quoted = false;
  for (let i = at; i < text.length; i++) {
    const c = text[i] as string;
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') {
        quoted = false;
        if (depth === 0) return i + 1;
      }
    } else if (c === '"') quoted = true;
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") {
      if (depth === 0) return i;
      if (--depth === 0) return i + 1;
    } else if (depth === 0 && /[,\s]/.test(c)) return i;
  }
  return text.length;
}

/**
 * A `beat.json` without its `glanceAreas`: that member and the comma that joined it are cut from
 * the text, and every other byte stays. The cut is kept only when it parses to the file without
 * that key; else, as for a key written twice or bytes that are no UTF-8, the file stays whole.
 */
export function withoutAreas(bytes: Buffer): Buffer {
  const text = bytes.toString("utf8");
  if (!text.includes('"glanceAreas"') || !Buffer.from(text).equals(bytes)) return bytes;
  const parsed = parsedObject(text);
  if (!parsed) return bytes;
  const past = (at: number) => {
    let i = at;
    while (/\s/.test(text[i] ?? "")) i++;
    return i;
  };
  const members: { from: number; to: number; areas: boolean }[] = [];
  for (let at = past(past(0) + 1); text[at] === '"'; ) {
    const key = valueEnd(text, at);
    const to = valueEnd(text, past(past(key) + 1));
    members.push({ from: at, to, areas: JSON.parse(text.slice(at, key)) === "glanceAreas" });
    const next = past(to);
    at = text[next] === "," ? past(next + 1) : next;
  }
  const i = members.findIndex((m) => m.areas);
  const own = members[i];
  if (!own || members.findLastIndex((m) => m.areas) !== i) return bytes;
  const before = members[i - 1];
  const [from, to] = before ? [before.to, own.to] : [own.from, members[i + 1]?.from ?? own.to];
  const cut = text.slice(0, from) + text.slice(to);
  const { glanceAreas: _, ...rest } = parsed;
  return isDeepStrictEqual(parsedObject(cut), rest) ? Buffer.from(cut) : bytes;
}

/** The object a JSON text holds; undefined for any other text. */
function parsedObject(text: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(text);
    return value && Object.getPrototypeOf(value) === Object.prototype ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The `beat.json` files whose `glanceAreas` can change no pixel: all of them, unless a file of the
 * project that draws names `glanceAreas`, and so may read them. The limit: a page that reads the
 * areas without writing that word, one that draws all of `beat.json`'s text or builds or escapes
 * the name, is not seen, and keeps its old frames after an edit of an area.
 */
async function areasApart(
  beatFiles: readonly string[],
  entries: readonly Entry[],
  digests: Digests,
): Promise<ReadonlySet<string>> {
  const own = new Set(beatFiles);
  for (const entry of entries) {
    if ("link" in entry || own.has(entry.path) || !DRAWS.test(entry.path)) continue;
    const { full, id } = entry;
    const key = `names areas\0${full}\0${id}`;
    const known =
      digests.get(key) ??
      listedBytes(full, id).then((bytes) => (bytes.includes("glanceAreas") ? "yes" : ""));
    digests.set(key, known);
    known.catch(() => digests.delete(key));
    if (await known) return new Set();
  }
  return own;
}

/**
 * A hash of what draws a part in a format (`pictureInputs`), which kept frames are matched against
 * (`framesMatch`): the settings and every file but the ones the engine writes. A file counts with
 * its inode and times as well as its bytes, so an edit later undone still changes the hash, and a
 * link with where it points. `digests` keeps each file's digest until the file is touched.
 *
 * A scene's `beat.json` counts by its bytes without its `glanceAreas` (`areasApart`) and without
 * its identity, which any edit changes: what a viewer need not read is checked, never drawn.
 * With `whole` it counts as any other file, as engines before this counted it.
 */
export async function hashInputs(
  { beatFiles, settings, entries }: ReturnType<typeof pictureInputs>,
  written: Written,
  digests: Digests,
  /** Whether a file counts with its inode and times, and a link with its own. */
  identified = true,
  whole = false,
): Promise<string> {
  const hash = createHash("sha256");
  const add = (entry: unknown[]) => hash.update(`${JSON.stringify(entry)}\n`);
  add(settings);
  const drawn = await counted(entries);
  const apart =
    whole || countsWhole.has(digests)
      ? new Set<string>()
      : await areasApart(beatFiles, drawn, digests);
  for (const entry of drawn) {
    if ("link" in entry) {
      // A link's line is its path, its identity, the arrow and where it points.
      add(identified ? entry.link : entry.link.filter((_, i) => i !== 1));
      continue;
    }
    const { path, full, id } = entry;
    const digest = () => {
      const key = `${full}\0${id}`;
      const known = digests.get(key) ?? fileDigest(full, id);
      digests.set(key, known);
      known.catch(() => digests.delete(key));
      return known;
    };
    if (apart.has(path)) {
      const key = `without areas\0${full}\0${id}`;
      const known =
        digests.get(key) ??
        listedBytes(full, id).then((bytes) =>
          createHash("sha256").update(withoutAreas(bytes)).digest("hex"),
        );
      digests.set(key, known);
      known.catch(() => digests.delete(key));
      add([path, await known]);
    } else if (!(await written(path, digest))) {
      add(identified ? [path, id, await digest()] : [path, await digest()]);
    }
  }
  return hash.digest("hex");
}

/**
 * What a video was made from: `hashInputs` by content alone, so that a touch, a re-save or a copy
 * of the film changes nothing. It reads the list a render reads.
 */
export const contentHash = (
  inputs: ReturnType<typeof pictureInputs>,
  written: Written,
  digests: Digests,
) => hashInputs(inputs, written, digests, false);

/**
 * Why a part's kept frames, or its kept video, in a format may not stand for its picture; all good
 * when they may.
 */
export interface KeptFrames {
  /** The render of the part is all there, and it is stamped with the picture the part has now. */
  current: boolean;
  /** Drawn with their pages asked about their fonts. */
  asked: boolean;
  /** Fonts they were drawn letter by letter from, which the film has since got whole. */
  replaced: string[];
  /** A sentence for each font a stand-in was drawn for. */
  standIns: string[];
}

export const framesStand = (k: KeptFrames) =>
  k.current && k.asked && k.replaced.length === 0 && k.standIns.length === 0;

/**
 * The frames or the video (`renderOf`) kept for `part` (with its roots) in `format`. `assemble` and
 * `submit build` both ask for a render by this. A still is one frame of many, and so no render of a
 * part.
 */
export async function keptFrames(
  dir: string,
  spec: FilmSpec,
  part: Part,
  format: FormatId,
  written: Written,
  digests: Digests,
): Promise<KeptFrames> {
  const folder = filmPath(dir, framesFolder(part.id, format));
  const stamp = filmPath(dir, framesStamp(part.id, format));
  const stamped = lstatSync(stamp, { throwIfNoEntry: false })?.isFile()
    ? readFileSync(stamp, "utf8")
    : undefined;
  const render = renderOf({ dir, film: spec }, part, format);
  const video = "video" in render;
  const files = video
    ? [render.video]
    : Array.from({ length: part.count }, (_, f) => join(folder, frameFile(part.first + f)));
  const whole = files.every((file) => existsSync(file));
  const now = whole
    ? await pictureHash(dir, spec, part, format, written, digests, undefined)
    : undefined;
  return {
    current: now !== undefined && (stamped === now.hash || stamped === now.whole),
    // framevise's own pages get no font from outside the film: one that is missing stops them.
    asked: video || askedAbout(folder),
    replaced: replacedSince(dir, folder),
    standIns: drawnWith(folder).standIns,
  };
}

/**
 * `hashInputs` of a part as it is now, listed again while its files move under the reading. `whole`
 * counts every byte of `beat.json`: what was kept by an engine before this is matched against it,
 * and a render holds the film to it while it draws.
 */
export async function pictureHash(
  dir: string,
  spec: FilmSpec,
  part: Part,
  format: FormatId,
  written: Written,
  digests: Digests,
  onListed: (() => void) | undefined,
): Promise<{ hash: string; whole: string }> {
  for (let pass = 1; ; pass++) {
    try {
      const inputs = pictureInputs(dir, spec, part, format);
      onListed?.();
      const hash = await hashInputs(inputs, written, digests);
      return { hash, whole: await hashInputs(inputs, written, digests, true, true) };
    } catch (e) {
      if (!(e instanceof Moved) || pass === PASSES) throw e;
    }
  }
}
