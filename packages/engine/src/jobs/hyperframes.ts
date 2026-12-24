/**
 * The HyperFrames render runner (plan § 2.2, A10): renders a composition's frames to a PNG
 * sequence through the HyperFrames CLI at the version the film pins, one chunk of at most 120
 * frames per process, in software raster so a frame renders the same every time. Frames land in a
 * `.noindex` folder as `frame_000000.png`, numbered by film frame. A chunk whose frames are all
 * there is not rendered again, but only when the folder's stamp shows they came from the same
 * project, pin, composition, fps and raster; otherwise the frames are cleared first, so a film is
 * never rendered with two versions or two rasters. The stamp names the composition,
 * not its content: after editing a composition, the caller clears its frame folder. A chunk's
 * frames are judged in the chunk's own output folder, before any of them joins the frame folder,
 * so the check never reads another chunk's frames. That folder is outside the film, under the
 * engine home, so a renderer at work writes no frame through a link that arrives in the film. A chunk whose
 * frames come out blank (white, or black outside the intended black; a GPU timeout once wrote
 * white frames while the render
 * reported success), or cannot all be read, is discarded and rendered once more, and a blank or
 * unreadable retry fails the job (D56). A clip in a composition is drawn from PNG frames that
 * HyperFrames extracts into its cache, so its pixels are the ones ffmpeg decodes. Those frames are
 * large: a job is refused before it draws only where the disk cannot even hold the frames it must
 * write, is stopped while it draws once the free disk falls under a margin, and fails in one
 * sentence where the disk filled up all the same. Web fonts are kept with the film (`fonts/`),
 * and the frames are stamped with the ffmpeg that drew them. Local work: 0 credits (A19).
 *
 * The CLI says nothing while it draws, so it is watched by the pictures it makes (`attended`): its
 * temporary folder is put inside the job's own, where its captured frames, Chrome's profile and
 * the rest can be seen and are removed with it. A chunk whose drawing stops is drawn again from
 * its first frame: the frames of finished chunks are kept, and none of an unfinished one.
 */
import {
  constants,
  copyFileSync,
  type Dirent,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_HYPERFRAMES_VERSION, Drew, type FormatId, Runners } from "@framevise/spec";
import { readRecord } from "../checks/run.ts";
import { filmPath, filmRelative, inside } from "../film/confine.ts";
import { TEXT_MAX_BYTES } from "../film/fingerprint.ts";
import {
  type Drawing,
  type Exec,
  localExec,
  run,
  type WatchOptions,
  withSignal,
} from "../media/exec.ts";
import { type Blanks, blanks, frames as decode, ShortReadError } from "../media/measure.ts";
import { allAsked, withFileNames } from "./fonts/heard.ts";
import { judge } from "./fonts/judge.ts";
import { FONT_PRELOAD } from "./fonts/preload.ts";
import { FONT_RECORD, FONTS_ASKED, recordDrawn } from "./fonts/record.ts";
import { type FontFetch, fontServer } from "./fonts/serve.ts";
import { type Chunk, chunks, frameFolder, inFrames, MAX_CHUNK_FRAMES } from "./frames.ts";
import { CopyRefused, copyProject, type FilmBorder } from "./page-copy.ts";
import { declared, PEAKS } from "./peaks.ts";
import type { Exit } from "./proc/index.ts";
import { childEnv } from "./proc/port.ts";
import type { RunContext, Runner, RunOptions, RunResult } from "./runner.ts";

export const HYPERFRAMES_KIND = "hyperframes";
/**
 * What a clip's frames are extracted as; the CLI's default, JPEG, moves pixels at hard edges. Part
 * of what a frame is known by, in the folder's stamp here and in the engine's picture hash.
 */
export const CLIP_FRAME_FORMAT = "png";
/** The version a new film pins, from the spec (one source); films keep their own pin. */
export { DEFAULT_HYPERFRAMES_VERSION };

/**
 * How long a drawing may make no new picture before it is taken to be stuck, however busy it is.
 * Ten minutes: over 30 times the slowest picture measured here (18 s for a snapshot of thousands
 * of blurred shadows, 25 s to a render's first frame on that page), 100 times the slowest HTML
 * frame on record (6 s), and twice what the pinned CLI itself allows one call at 1080p (at 4K it
 * allows 20 minutes, twice this). A browser that is idle as well can be stopped far sooner
 * (`QUIET_MS`).
 */
export const NO_PICTURE_MS = 600_000;

/** Loaded into the CLI: moves its temporary folder, and so its browser's, inside the job's own. */
const TMP_HOOK =
  "if (process.env.FRAMEVISE_RENDER_TMP) process.env.TMPDIR = process.env.FRAMEVISE_RENDER_TMP;\n";

/** `env` with each of `hooks` loaded first, whether node or Bun runs the CLI. */
// Bun splits its options at a space, so a path is quoted with its flag; node takes a file URL.
function preloaded(env: Record<string, string | undefined>, hooks: string[]) {
  const added = (name: string, flag: (hook: string) => string) =>
    [env[name], ...hooks.map(flag)].filter(Boolean).join(" ");
  return {
    NODE_OPTIONS: added("NODE_OPTIONS", (hook) => `--import=${pathToFileURL(hook)}`),
    BUN_OPTIONS: added("BUN_OPTIONS", (hook) => {
      const quote = hook.includes('"') ? "'" : '"';
      return `${quote}--preload=${hook}${quote}`;
    }),
  };
}

/** The PNG files below `dir`, only those in a folder named `folder` when given; no link is followed. */
function pictures(dir: string, folder?: string): number {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  const here = folder === undefined || basename(dir) === folder;
  return entries.reduce((sum, e) => {
    if (e.isDirectory()) return sum + pictures(join(dir, e.name), folder);
    return sum + (here && e.name.endsWith(".png") ? 1 : 0);
  }, 0);
}

/** The most of a hint of the CLI that is shown. */
const HINT_MAX = 600;
/** A path, a `file:` address or a way up out of a folder. */
const NAMES_A_PATH = /(^|[^\w.])(~|\.{1,2})?[/\\][\w.~@-]|\.\.[/\\]|file:|[A-Za-z]:\\/;

/**
 * A hint of the CLI, made safe to show. It is text from a program that read a stranger's page: one
 * line without control characters, paths below `roots` told from there, at most `HINT_MAX`
 * characters, and nothing at all when a path is left in it.
 */
function shown(hint: unknown, roots: readonly string[]): string | undefined {
  if (typeof hint !== "string") return undefined;
  let text = hint
    // biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point.
    .replace(/\u001b\[[0-9;]*m/g, "")
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
    // It is shown quoted: a double quote of its own would end the quotation early.
    .replaceAll('"', "'")
    .trim();
  for (const root of [...roots].sort((a, b) => b.length - a.length)) {
    text = text.replaceAll(`${root}/`, "");
  }
  if (text === "" || NAMES_A_PATH.test(text)) return undefined;
  if (text.length <= HINT_MAX) return text;
  return `${text.slice(0, HINT_MAX).replace(/\s+\S*$/, "")} ...`;
}

/** The folders of a job's own film, as given and as they really are. */
function ownFolders({ film, project }: HyperframesInput): string[] {
  const given = [film, project].flatMap((dir) => (dir === undefined ? [] : [resolve(dir)]));
  const real = given.flatMap((dir) => {
    try {
      return [realpathSync(dir)];
    } catch {
      return [];
    }
  });
  return [...new Set([...given, ...real])];
}

/**
 * The scene a page draws, as a person knows it. The caller's to say: neither the project's folder
 * nor the composition's name has to be it.
 */
export interface Scene {
  name: string;
  /** The page's format, where the film has more than one: said in the log line of a stuck one. */
  format?: FormatId;
  /** A window's page: its frames are counted from the start of the film, not of the scene. */
  ofFilm?: boolean;
}

const frameAt = (frame: number, fps: number, ofFilm?: boolean) =>
  `frame ${frame} (${(frame / fps).toFixed(1)} s)${ofFilm ? " of the film" : ""}`;

/** Where a drawing stands, in the words of a sentence; more than one scene may draw a frame. */
function stoppedAt(frame: number, fps: number, scenes: readonly Scene[]): string {
  const ofFilm = scenes[0]?.ofFilm;
  const at = `at ${frameAt(frame, fps, ofFilm)}`;
  const names = [...new Set(scenes.map((s) => s.name))];
  if (names.length === 0) return at;
  const named = `${names.length === 1 ? "scene" : "scenes"} ${names.join(" and ")}`;
  return ofFilm ? `${at}, in ${named}` : `${at} of ${named}`;
}

/** How long a drawing is let be before it is stopped; the defaults but in tests. */
export interface Limits {
  /** No output and no processor time (`QUIET_MS`). */
  quietMs?: number;
  /** No new picture (`NO_PICTURE_MS`). */
  noPictureMs?: number;
}

/** The owner's call: renders never send HyperFrames telemetry. Set over the inherited env. */
const NO_TELEMETRY = { HYPERFRAMES_NO_TELEMETRY: "1", DO_NOT_TRACK: "1" };

/** The CLI else keeps a history of what it draws in the person's own cache: every run sets this. */
const historyIn = (dir: string) => ({ HYPERFRAMES_HISTORY_ROOT: join(dir, "history") });

/**
 * HyperFrames keeps the frames it extracts from a video in a cache that tells files apart by path,
 * size and time only: kept between renders, a changed segment behind an unchanged playlist would
 * come back old. So each job has a new cache folder of its own, which its chunks share and which
 * is removed when the job ends. Its name holds the engine's process id, so the folder of a killed
 * engine is removed when the next one starts.
 */
const CACHE_PREFIX = "framevise-extract-";

/**
 * The size the job's cache is told to keep to: none it can reach. Over its size (2 GiB by default)
 * the CLI removes the entries idle for an hour that no live render holds, after a render's
 * extraction. The cache is this job's alone and every entry in it is one it draws from.
 */
const NO_CACHE_LIMIT_MB = String(Number.MAX_SAFE_INTEGER);

/**
 * Left free for the rest of the Mac: a job starts only with room over it, and is stopped under it.
 */
export const DISK_MARGIN_GB = 2;
/** How often a drawing job looks at the free disk; extraction writes well under the margin in it. */
const WATCH_MS = 2_000;
/**
 * No finished 1080p frame takes less as PNG. A clip's extracted frames are far larger, but how
 * many there are is not known without reading the composition, so they are left out: a job they
 * might not fit is drawn, and fails on the full disk if they do not.
 */
const LEAST_FRAME_BYTES = 4 * 1024;

const DISK_FULL = "the disk filled up during this render: free some space and render again";
/** How the pinned CLI, ffmpeg and the system say it. */
const SAYS_DISK_FULL =
  /ENOSPC|EDQUOT|no space left on device|disk quota exceeded|disk filled up|low disk space/i;

/** The free space, in GB, on the volume of a folder; NaN from a volume that reports nonsense. */
export async function freeGb(dir: string): Promise<number> {
  const s = await statfs(dir);
  return s.blocks > 0 && s.bavail >= 0 ? (s.bavail * s.bsize) / 1e9 : Number.NaN;
}

export type FreeDisk = (dir: string) => number | Promise<number>;

/** How long a volume has to say how much room it has; a network drive may never. */
const ANSWER_MS = 5_000;
/** A version is told at once: far less quiet than an encode is allowed. */
const VERSION_QUIET_MS = 10_000;

/**
 * Asks `read` without ever waiting on a volume that does not answer: undefined where it cannot be
 * read, answers nonsense, or has not answered in time.
 */
export function diskSpace(read: FreeDisk = freeGb) {
  const asking = new Map<string, Promise<number | undefined>>();
  return async (dir: string): Promise<number | undefined> => {
    // A volume that never answers is asked once: each question holds a thread until it does.
    let question = asking.get(dir);
    if (!question) {
      question = (async () => read(dir))()
        .then(
          (gb) => (Number.isFinite(gb) && gb >= 0 ? gb : undefined),
          () => undefined,
        )
        .finally(() => asking.delete(dir));
      asking.set(dir, question);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<undefined>((done) => {
      timer = setTimeout(() => done(undefined), ANSWER_MS);
    });
    return Promise.race([question, late]).finally(() => clearTimeout(timer));
  };
}

/** A disk mounted beside the startup one, by the name its path gives. */
const MOUNTED = /^\/Volumes\/([^/]+)/;

/**
 * The disk a folder is on, as Finder names it: the one mounted under `/Volumes`, else the startup
 * disk. Where neither is known (no Mac), the folder says it.
 */
export function diskOf(dir: string): string {
  let name = MOUNTED.exec(dir)?.[1];
  try {
    // The startup disk's entry is a link to the root; the others are never looked into.
    name ??= readdirSync("/Volumes", { withFileTypes: true }).find(
      (e) => e.isSymbolicLink() && readlinkSync(`/Volumes/${e.name}`) === "/",
    )?.name;
  } catch {}
  return name === undefined ? `the volume of ${dir}` : `the disk ${name}`;
}

/** What to say when the folder `at`, which a render works in, is no longer there. */
export function goneDuringRender(at: string): string {
  const mounted = MOUNTED.exec(at);
  return mounted && !existsSync(mounted[0])
    ? `the disk ${mounted[1]} was disconnected during this render: connect it and render again`
    : `${at} went away during this render: connect its disk, or put the folder back, and render again`;
}

/** The free GB to the tenth a sentence shows, never more than there is. */
const tenth = (gb: number) => (Math.floor(gb * 10) / 10).toFixed(1);

/** A volume reporting none at all may be wrong, so its owner is not sent to free space. */
const NONE_FREE =
  "reports no free space: if Finder shows room there, it is not telling how much, so keep the " +
  "film on another disk";

/**
 * Why a picture was not asked about, from what the preload wrote to `file`, and what to do about
 * that: a newer framevise or the tested HyperFrames only where the question could not be put to it.
 */
function notAsked(file: string, version: string): string {
  let lines: string[] = [];
  try {
    lines = readFileSync(file, "utf8").trim().split("\n");
  } catch {}
  const said = lines.flatMap((line) => {
    try {
      return [JSON.parse(line) as Partial<Record<"start" | "page" | "send", string>>];
    } catch {
      return [];
    }
  });
  const first = (kind: "start" | "page" | "send") =>
    said
      .find((s) => s[kind] !== undefined)
      ?.[kind]?.split("\n")[0]
      ?.slice(0, 200);
  const update =
    version === DEFAULT_HYPERFRAMES_VERSION
      ? "update framevise"
      : `update framevise, or pin HyperFrames ${DEFAULT_HYPERFRAMES_VERSION} in film.json`;
  const start = first("start");
  const page = first("page");
  const send = first("send");
  const reason =
    start !== undefined
      ? `this HyperFrames does not let framevise ask (${start}): ${update}`
      : page !== undefined
        ? `the question failed in the page (${page}): take out what its scripts change there`
        : send !== undefined
          ? `the renderer could not reach framevise on 127.0.0.1 (${send}): let programs on this ` +
            "Mac connect to it, then render again"
          : said.length > 0
            ? "framevise's measuring font did not load in the page: take out what its scripts " +
              "change about fonts"
            : `no picture was asked about: ${update}`;
  return `framevise could not check the fonts of this render, so it is not kept as done: ${reason}`;
}

/** The first line of `-version` of the ffmpeg the CLI draws with. */
async function ffmpegVersion(signal: AbortSignal): Promise<string> {
  const ffmpeg = process.env.HYPERFRAMES_FFMPEG_PATH || "ffmpeg";
  try {
    const { lines } = await withSignal(signal, () =>
      run((argv, o) => localExec(argv, { ...o, quietMs: VERSION_QUIET_MS }), [ffmpeg, "-version"]),
    );
    return lines[0] ?? "";
  } catch (e) {
    throw new Error(`${ffmpeg} did not tell its version: ${(e as Error).message}`);
  }
}

/** Removes a folder a process may still be writing in; what is left is never read again. */
function discard(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 10 });
  } catch {}
}

/** Removes the cache folders of engines that are gone; an engine starts whether or not it can. */
function discardDeadCaches(): void {
  try {
    for (const name of readdirSync(tmpdir())) {
      if (!name.startsWith(CACHE_PREFIX)) continue;
      const pid = Number.parseInt(name.slice(CACHE_PREFIX.length), 10);
      if (pid > 0 && !alive(pid)) discard(join(tmpdir(), name));
    }
  } catch {}
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

export interface HyperframesInput {
  /** The HyperFrames project folder. */
  project: string;
  /** A composition file inside it; the project's `index.html` when absent. */
  composition?: string;
  /** The film's pins (`film.runners`); renders at `hyperframes`, `MAJOR.MINOR.PATCH`. */
  runners: Runners;
  fps: number;
  /** Film frames `[from, to)` to render. */
  from: number;
  to: number;
  /** Where the frames go; created with a `.noindex` name. */
  frames: string;
  /**
   * The film folder `frames` and `project` lie in, when they do: no link below it is then written
   * or deleted through, one that arrives while the job waits or renders included.
   */
  film?: string;
  /** Frames per chunk, at most 120 (the default). */
  chunkFrames?: number;
  /** Film frames `[from, to)` where a black picture is intended (the film's `intendedBlack`). */
  intendedBlack?: { from: number; to: number }[];
  /**
   * What the frames are of, which the job's `drew` names; without it the job records no time. A
   * value that does not read is left out: it never fails the render.
   */
  of?: Drew["of"];
  /** The scene drawn, named when the drawing stops. */
  scene?: Scene;
}

export interface HyperframesOutput {
  /** The frame folder as created, ending in `.noindex`. */
  folder: string;
  frames: number;
  /** What the drawing found of web fonts; absent with no film to keep them in. */
  fonts?: {
    /** A sentence for each font a stand-in was drawn for. */
    standIns: string[];
    notes: string[];
    /** The families this job made a whole copy of. */
    whole: string[];
  };
}

export interface HyperframesOptions {
  /** The command that runs the CLI at a version; `bunx hyperframes@<version>` by default. */
  cli?: (version: string) => string[];
  /**
   * The folder each chunk is drawn in, outside any film: the engine gives one in its home. The
   * system's temporary folder when absent.
   */
  scratch?: string;
  /** How a judged frame moves into the frame folder; `renameSync` by default. */
  rename?: (from: string, to: string) => void;
  /** The free space, in GB, on the volume of a folder; read from the system by default. */
  freeDiskGb?: FreeDisk;
  /** How a web font is downloaded; `fetch` by default. */
  fontFetch?: FontFetch;
  /**
   * Whether a picture nothing asked the page about fails the render: by default where the CLI is
   * the real one, since a stand-in `cli` draws no page.
   */
  askPage?: boolean;
  /** How often a drawing job reads it, in milliseconds; 2000 by default. */
  watchMs?: number;
  /** The drawing clock, in milliseconds, which never goes back; `performance.now` by default. */
  now?: () => number;
  /** When a drawing that stopped is ended. */
  limits?: Limits;
}

/** The chunk folders' place in the engine home; `.noindex` keeps Spotlight off the frames. */
export const CHUNKS_DIR = "chunks.noindex";

/** A film frame's file name in the frame folder. */
export function frameFile(frame: number): string {
  return `frame_${String(frame).padStart(6, "0")}.png`;
}

export function hyperframesRunner(options: HyperframesOptions = {}): Runner {
  const cli = options.cli ?? ((version) => ["bunx", `hyperframes@${version}`]);
  const base = options.scratch ?? tmpdir();
  pageScratch = options.scratch ?? pageScratch;
  const move = options.rename ?? renameSync;
  const now = options.now ?? (() => performance.now());
  const free = diskSpace(options.freeDiskGb);
  const mustAsk = options.askPage ?? options.cli === undefined;
  discardDeadCaches();
  return {
    kind: HYPERFRAMES_KIND,
    resources(input) {
      parseInput(input);
      return declared(PEAKS.hyperframes);
    },
    async run(raw, ctx) {
      const input = parseInput(raw);
      try {
        return await draw(input, ctx);
      } catch (e) {
        const at = input.film ?? dirname(resolve(input.frames));
        throw existsSync(at) ? e : new Error(goneDuringRender(at));
      }
    },
  };

  async function draw(input: HyperframesInput, ctx: RunContext): Promise<RunResult> {
    const version = input.runners.hyperframes;
    const folder = frameFolder(resolve(input.frames), input.film);
    const own: Own = (name, options) => inFrames(folder, name, input.film, options);
    claim(own, folder, input, await ffmpegVersion(ctx.signal));
    // Left in the frame folder by an engine killed before it could clear them.
    for (const entry of readdirSync(folder)) {
      if (entry.startsWith(".chunk-")) discard(own(entry, { linkItself: true }));
    }
    const list = chunks(input.from, input.to, input.chunkFrames ?? MAX_CHUNK_FRAMES);
    const undrawn = list
      .filter((chunk) => !rendered(folder, chunk))
      .reduce((frames, chunk) => frames + chunk.end - chunk.start, 0);
    // The cache, the chunks and the finished frames may each be on a volume of their own.
    const volumes = [tmpdir(), base, folder];
    if (undrawn > 0) {
      mkdirSync(base, { recursive: true, mode: 0o700 });
      await askRoom(free, volumes, undrawn);
    }
    const cache = mkdtempSync(join(tmpdir(), `${CACHE_PREFIX}${process.pid}-`));
    // Fonts are asked for only when there are frames to draw, and kept only with a film.
    const fonts =
      input.film && undrawn > 0
        ? await fontServer(input.film, options.fontFetch ?? fetch).catch((e: unknown) => {
            discard(cache);
            throw e;
          })
        : undefined;
    const inherited = childEnv();
    /** Hosts asked directly, whatever proxy is set: the job's server is on this Mac. */
    const direct = [inherited.NO_PROXY, inherited.no_proxy, "127.0.0.1"].filter(Boolean).join(",");
    const unasked = join(cache, "framevise-unasked");
    const hook = join(cache, "framevise-preload.mjs");
    const tmpHook = join(cache, "framevise-tmp.mjs");
    /** The CLI's temporary folder, new for each try. */
    const temp = join(cache, "tmp");
    const clearTemp = () => {
      discard(temp);
      mkdirSync(temp, { recursive: true });
    };
    const env = {
      ...inherited,
      // An empty cache of the job's own: the renderer asks for every font, and the film answers.
      ...preloaded(inherited, fonts ? [tmpHook, hook] : [tmpHook]),
      FRAMEVISE_RENDER_TMP: temp,
      ...(fonts && {
        FRAMEVISE_FONT_PROXY: fonts.address,
        FRAMEVISE_FONT_WHY: unasked,
        NO_PROXY: direct,
        no_proxy: direct,
        HYPERFRAMES_FONT_CACHE_DIR: join(cache, "fonts"),
        HYPERFRAMES_FONT_SEED_CACHE_DIR: "",
      }),
      ...NO_TELEMETRY,
      ...historyIn(cache),
      HYPERFRAMES_EXTRACT_CACHE_DIR: cache,
      HYPERFRAMES_EXTRACT_CACHE_MAX_MB: NO_CACHE_LIMIT_MB,
    };
    const standIns = new Set<string>();
    const notes = new Set<string>();
    /** Aborts, with the reason, once a volume the job writes to is short of the margin. */
    const short = new AbortController();
    const look = async () => {
      for (const dir of volumes) {
        const has = await free(dir);
        if (has === undefined || has >= DISK_MARGIN_GB) continue;
        const why =
          has === 0
            ? `this render was stopped: ${diskOf(dir)} ${NONE_FREE}`
            : `this render was stopped with ${tenth(has)} GB of free disk left on ${diskOf(dir)}: ` +
              "the clip or the film needs more, so free some space and render again";
        short.abort(new Error(why));
        return;
      }
    };
    let watch: ReturnType<typeof setInterval> | undefined;
    /*
     * The drawing clock of the job's `drew`: how long its processes lived, each from when its turn
     * had come to its exit. So it holds the browser's start, the loading of fonts, the writing of
     * frames, the blank check and a blank chunk drawn again, which drawing the whole film pays
     * too. It holds no wait for a turn, before the first process or between two, so that a busy
     * queue reads as no slow drawing, and no video encoding, which is the `assemble` job's.
     */
    let ms = 0;
    const exec: RunContext["exec"] = async (argv, spawned) => {
      let since: number | undefined;
      const watched: RunOptions & WatchOptions = {
        ...spawned,
        signal: short.signal,
        beforeStart: () => {
          spawned?.beforeStart?.();
          since = now();
        },
        // A try that was stopped for standing still is not part of what drawing takes.
        onRetry: () => {
          spawned?.onRetry?.();
          since = now();
        },
      };
      const exit = await ctx.exec(argv, watched);
      if (since !== undefined) ms += now() - since;
      return exit;
    };
    /** Frames drawn by this job: a chunk it kept is not among them. */
    let frames = 0;
    /**
     * Refuses a link that has arrived on the way to the frames or the project, and starts the
     * watch when the job's first turn comes: a job still waiting writes nothing.
     */
    const beforeStart = () => {
      own("");
      askProject(input);
      if (watch !== undefined) return;
      void look();
      watch = setInterval(look, options.watchMs ?? WATCH_MS);
      watch.unref();
    };
    const renderIn = async (out: string, chunk: Chunk) => {
      const stdout: string[] = [];
      /**
       * The most pictures seen of the try that runs: a CLI that gives up removes its own before
       * it ends, or before it is stopped.
       */
      let most = 0;
      const look = () => {
        most = Math.max(most, pictures(temp, "captured-frames"), pictures(out));
      };
      /** The first frame of the chunk not seen drawn. */
      const reached = () => {
        look();
        return Math.min(chunk.start + most, chunk.end - 1);
      };
      /** What a try starts from: nothing an earlier one drew or asked. */
      const fresh = () => {
        most = 0;
        stdout.length = 0;
        discard(out);
        clearTemp();
        fonts?.begin();
        rmSync(unasked, { force: true });
      };
      const drawing: Drawing = {
        // Frames a clip is taken apart into, in the job's cache, are work too.
        pictures: () => {
          look();
          return pictures(cache) + pictures(out);
        },
        limitMs: options.limits?.noPictureMs ?? NO_PICTURE_MS,
        where: () => stoppedAt(reached(), input.fps, input.scene ? [input.scene] : []),
        format: input.scene?.format,
      };
      const spawned: RunOptions & WatchOptions = {
        env,
        beforeStart,
        onLine: (line) => stdout.push(line),
        onRetry: fresh,
        drawing,
        ...(options.limits?.quietMs && { quietMs: options.limits.quietMs }),
      };
      fresh();
      const exit = await exec([...cli(version), ...renderArgs(input, chunk, out)], spawned);
      // A stopped process says nothing of why, and may even have exited 0.
      short.signal.throwIfAborted();
      if (exit.hung) throw new Error(exit.error);
      if (exit.code !== 0) {
        const named = input.scene ? `scene ${input.scene.name}` : "the page";
        const at = frameAt(reached(), input.fps, input.scene?.ofFilm);
        const stopped = `${named} stopped at ${at}`;
        throw new Error(failure(chunk, exit, stdout, stopped, ownFolders(input)));
      }
      const files = written(out, chunk);
      const drawn = files.map((file) => join(out, file));
      if (fonts && mustAsk && !allAsked(drawn, fonts.asked())) {
        throw new Error(notAsked(unasked, version));
      }
      const why = await blank(out, files, input, chunk, exec);
      short.signal.throwIfAborted();
      // Before its frames are placed, so none is there without what it was drawn with.
      if (why === undefined && fonts) {
        const asked = fonts.asked();
        const said = withFileNames(asked.said, input.project);
        const verdict = judge({ ...asked, said, ...fonts.use() });
        for (const family of verdict.broken) fonts.drop(family);
        for (const sentence of verdict.standIns) standIns.add(sentence);
        for (const sentence of verdict.notes) notes.add(sentence);
        const { standIns: drawn, notes: told } = verdict;
        recordDrawn(folder, { letters: fonts.use().letters, standIns: drawn, notes: told });
      }
      if (why === undefined) place(own, move, out, files, chunk);
      return why;
    };
    const render = async (chunk: Chunk) => {
      mkdirSync(base, { recursive: true, mode: 0o700 });
      const scratch = mkdtempSync(join(base, "fv-chunk-"));
      try {
        return await renderIn(join(scratch, `.chunk-${chunk.start}`), chunk);
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    };
    try {
      if (fonts) writeFileSync(hook, FONT_PRELOAD);
      writeFileSync(tmpHook, TMP_HOOK);
      for (const [i, chunk] of list.entries()) {
        if (!rendered(folder, chunk)) {
          if ((await render(chunk)) !== undefined) {
            const again = await render(chunk);
            if (again !== undefined) {
              throw new Error(
                `frames [${chunk.start}, ${chunk.end}) came out blank twice: ${again}`,
              );
            }
          }
          frames += chunk.end - chunk.start;
        }
        ctx.progress((i + 1) / list.length);
      }
    } catch (e) {
      const { code } = e as NodeJS.ErrnoException;
      throw code === "ENOSPC" || code === "EDQUOT" ? new Error(DISK_FULL) : e;
    } finally {
      clearInterval(watch);
      fonts?.close();
      discard(cache);
    }
    const output: HyperframesOutput = {
      folder,
      frames: input.to - input.from,
      ...(fonts && {
        fonts: { standIns: [...standIns], notes: [...notes], whole: fonts.use().whole },
      }),
    };
    const of = Drew.shape.of.safeParse(input.of).data;
    const drew = of && frames > 0 ? { frames, ms: Math.round(ms), of } : undefined;
    return { credits: 0, output, ...(drew && { drew }) };
  }
}

function renderArgs(input: HyperframesInput, chunk: Chunk, out: string): string[] {
  return [
    "render",
    // Absolute, so a project path can never read as a flag.
    resolve(input.project),
    ...(input.composition ? ["--composition", input.composition] : []),
    "--format",
    "png-sequence",
    "--fps",
    String(input.fps),
    "--start",
    String(chunk.start / input.fps),
    "--end",
    String(chunk.end / input.fps),
    // One headless browser per render, as every lab lane ran; the declared peak assumes it.
    "--workers",
    "1",
    // Software raster (SwiftShader), the owner's call (Q4): on a Mac's GPU, Chrome draws an SVG
    // filter such as the hash map's boil one of two ways from launch to launch (DEBT-10), so a
    // frame would not render the same twice.
    "--no-browser-gpu",
    "--video-frame-format",
    CLIP_FRAME_FORMAT,
    // Nothing from outside the project folder, whatever the user's settings allow: a frame is
    // kept for what is in that folder. The flag is hidden in the CLI's help; `work.test.ts` holds
    // it to its word with the real CLI, and is the test to run at each HyperFrames upgrade.
    "--refuse-outside-files",
    "--json",
    "--output",
    out,
  ];
}

/** Refuses a job whose frames cannot fit on one of the volumes of `dirs`, before it draws. */
async function askRoom(
  free: (dir: string) => Promise<number | undefined>,
  dirs: string[],
  frames: number,
): Promise<void> {
  // To the tenth the sentence shows, so what it says is there is never what it says is needed.
  const needs = Math.ceil((DISK_MARGIN_GB + (frames * LEAST_FRAME_BYTES) / 1e9) * 10) / 10;
  const room = await Promise.all(dirs.map(free));
  for (const [i, dir] of dirs.entries()) {
    const has = room[i];
    if (has === undefined || has >= needs) continue;
    const found =
      has === 0
        ? `${diskOf(dir)} ${NONE_FREE}`
        : `there is ${tenth(has)} GB on ${diskOf(dir)}: free some space and render again`;
    throw new Error(`this render needs at least ${needs.toFixed(1)} GB of free disk and ${found}`);
  }
}

/** `inFrames` for one job's frame folder. */
type Own = (name: string, options?: { linkItself?: boolean }) => string;

/** Refuses the project folder, or its renderer state, when a link has led it out of the film. */
function askProject({ film, project }: HyperframesInput): void {
  if (film === undefined) return;
  const under = filmRelative(film, resolve(project));
  const folder = filmPath(film, under, { insideLinks: true });
  filmPath(folder, ".hyperframes");
}

/** The file in a frame folder that says how its frames were rendered. */
export const RENDER_STAMP = ".render.json";

/** Whether the frames in `folder` were drawn with their pages asked about their fonts. */
export function askedAbout(folder: string): boolean {
  try {
    const stamp = readFileSync(join(folder, RENDER_STAMP), "utf8");
    return (JSON.parse(stamp) as { fonts?: unknown } | null)?.fonts === FONTS_ASKED;
  } catch {
    return false;
  }
}

/**
 * Clears the folder's frames unless its stamp matches this render, then stamps it. An edit to the
 * composition's content does not change the stamp: clearing the folder after one is the caller's.
 */
function claim(own: Own, folder: string, input: HyperframesInput, ffmpeg: string): void {
  const stamp = JSON.stringify({
    project: resolve(input.project),
    version: input.runners.hyperframes,
    composition: input.composition ?? null,
    fps: input.fps,
    // Frames from before the software raster (no `raster` here) came from the GPU: render again.
    raster: "software",
    // Nor do frames drawn from a clip's JPEG frames (no `clips` here).
    clips: CLIP_FRAME_FORMAT,
    // Nor do frames of another ffmpeg, which may decode a clip another way.
    ffmpeg,
    // Nor do frames no page was asked about the fonts of (no `fonts` here).
    fonts: FONTS_ASKED,
  });
  const path = own(RENDER_STAMP);
  if (existsSync(path) && readFileSync(path, "utf8") === stamp) return;
  for (const entry of readdirSync(folder)) {
    if (/^frame_\d+\.png$/.test(entry) || entry.startsWith(".chunk-") || entry === FONT_RECORD) {
      rmSync(own(entry, { linkItself: true }), { recursive: true, force: true, maxRetries: 10 });
    }
  }
  writeFileSync(own(RENDER_STAMP), stamp);
}

function rendered(folder: string, chunk: Chunk): boolean {
  for (let f = chunk.start; f < chunk.end; f++) {
    if (!existsSync(join(folder, frameFile(f)))) return false;
  }
  return true;
}

/**
 * Where a chunk, judged in its own output folder `out` before it is placed, came out blank or
 * could not be read, or undefined when it did neither.
 */
async function blank(
  out: string,
  files: string[],
  input: HyperframesInput,
  chunk: Chunk,
  exec: RunContext["exec"],
): Promise<string | undefined> {
  let found: Blanks;
  try {
    found = await blanks(
      join(out, "frame_%06d.png"),
      { start: Number(/\d+/.exec(files[0] ?? "")?.[0]), frames: files.length },
      exec,
    );
  } catch (e) {
    // A frame ffmpeg could not decode (a write that died) is skipped or ends the read, or, as the
    // first frame, fails it outright: as blank either way.
    if (e instanceof ShortReadError) return `only ${e.read} of ${e.expected} frames could be read`;
    const why = (e instanceof Error ? e.message : String(e)).split("\n")[0];
    return `its frames could not be read: ${why}`;
  }
  const film = (k: number) => chunk.start + k;
  const white = found.white.map(film);
  const black = found.black
    .map(film)
    .filter((f) => !(input.intendedBlack ?? []).some((s) => s.from <= f && f < s.to));
  if (white.length === 0 && black.length === 0) return undefined;
  return [
    white.length > 0 && `white at frames ${white.join(", ")}`,
    black.length > 0 && `black at frames ${black.join(", ")}`,
  ]
    .filter(Boolean)
    .join("; ");
}

/** A chunk's frames in its output folder, as the CLI numbered them (from 1), in order. */
function written(out: string, chunk: Chunk): string[] {
  const files = readdirSync(out)
    .filter((f) => /^frame_\d+\.png$/.test(f))
    .sort();
  const expected = chunk.end - chunk.start;
  if (files.length !== expected) {
    throw new Error(
      `chunk [${chunk.start}, ${chunk.end}) rendered ${files.length} frames, expected ${expected}`,
    );
  }
  return files;
}

/**
 * Moves a chunk's judged frames to their film frame names in the frame folder. Where `out` is on
 * another volume than the film, each is copied under another name first, so a frame there is
 * always whole.
 */
function place(
  own: Own,
  move: (from: string, to: string) => void,
  out: string,
  files: string[],
  chunk: Chunk,
): void {
  for (const [i, file] of files.entries()) {
    const from = join(out, file);
    const name = frameFile(chunk.start + i);
    try {
      move(from, own(name));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
      const part = `.chunk-part-${file}`;
      rmSync(own(part, { linkItself: true }), { force: true });
      try {
        copyFileSync(from, own(part), constants.COPYFILE_EXCL);
        renameSync(own(part), own(name));
      } catch (failed) {
        rmSync(own(part, { linkItself: true }), { force: true });
        throw failed;
      }
    }
  }
}

/** How the CLI says that the page's script did not return, in its error's hint. */
const PAGE_BUSY = /^\[Render\] The composition's script kept the page busy for (\d+) ?ms/;

/**
 * The CLI's own error (its `--json` envelope) when it printed one, else the stderr tail. A script
 * that never returns is said for a person, after where it `stopped`; any other hint is passed on.
 */
function failure(
  chunk: Chunk,
  exit: Exit,
  stdout: string[],
  stopped: string,
  roots: readonly string[],
): string {
  const where = `hyperframes failed on frames [${chunk.start}, ${chunk.end})`;
  if (exit.error) return `${where}: ${exit.error}`;
  for (const line of stdout.toReversed()) {
    try {
      const { error } = JSON.parse(line) as { error?: { message?: unknown; hint?: unknown } };
      // A full disk is named in the hint under a message as bare as "Render failed".
      if (SAYS_DISK_FULL.test(`${error?.message} ${error?.hint}`)) return DISK_FULL;
      const busy = PAGE_BUSY.exec(`${error?.hint}`) ?? PAGE_BUSY.exec(`${error?.message}`);
      if (busy) {
        return (
          `${stopped}: its script ran for ` +
          `${Math.round(Number(busy[1]) / 1000)} s without an end. Look for a loop that never ` +
          "ends there, or work too heavy for one frame"
        );
      }
      if (typeof error?.message === "string") {
        const hint = shown(error.hint, roots);
        const said = hint === undefined ? "" : `. The renderer says: "${hint}"`;
        return `${where}: ${error.message}${said}`;
      }
    } catch {}
  }
  if (SAYS_DISK_FULL.test(exit.stderr)) return DISK_FULL;
  const how = exit.signal ? `signal ${exit.signal}` : `exit ${exit.code}`;
  return `${where} (${how}): ${exit.stderr.trim() || "no output"}`;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point.
const CONTROL = /[\u0000-\u001f\u007f]/;

/** Every key the input may hold, checked complete against `HyperframesInput`. */
const INPUT_KEYS: Record<keyof HyperframesInput, true> = {
  project: true,
  composition: true,
  runners: true,
  fps: true,
  from: true,
  to: true,
  frames: true,
  film: true,
  chunkFrames: true,
  intendedBlack: true,
  of: true,
  scene: true,
};

/** A list of frame spans `{ from, to }`, each of whole frames ending after it starts. */
function spans(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every((s) => {
      const keys = typeof s === "object" && s !== null ? Object.keys(s) : [];
      const { from, to } = (s ?? {}) as Record<string, unknown>;
      return (
        keys.length === 2 &&
        Number.isInteger(from) &&
        (from as number) >= 0 &&
        Number.isInteger(to) &&
        (to as number) > (from as number)
      );
    })
  );
}

function parseInput(input: unknown): HyperframesInput {
  const i = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  // A key this runner does not read is a caller out of step with it, such as the old `version`.
  const unknown = Object.keys(i).filter((key) => !Object.hasOwn(INPUT_KEYS, key));
  if (unknown.length > 0) {
    throw new Error(`hyperframes input: unknown key ${unknown.join(", ")}`);
  }
  const text = (key: string) => typeof i[key] === "string" && i[key] !== "";
  // A path that reaches the CLI's argv: no NUL or other control character, and no leading `-`
  // that the CLI would read as a flag (`--include-outside-files`).
  const path = (key: string) =>
    text(key) && !CONTROL.test(i[key] as string) && !(i[key] as string).startsWith("-");
  const whole = (key: string) => Number.isInteger(i[key]) && (i[key] as number) >= 0;
  const bad = [
    !path("project") && "project",
    i.composition !== undefined && !path("composition") && "composition",
    !Runners.safeParse(i.runners).success &&
      "runners.hyperframes (MAJOR.MINOR.PATCH, the film's pin)",
    !(typeof i.fps === "number" && i.fps > 0) && "fps",
    !whole("from") && "from",
    !(whole("to") && (i.to as number) > (i.from as number)) && "to (after from)",
    !path("frames") && "frames",
    i.film !== undefined && !path("film") && "film",
    i.chunkFrames !== undefined && !whole("chunkFrames") && "chunkFrames",
    i.intendedBlack !== undefined && !spans(i.intendedBlack) && "intendedBlack",
    i.scene !== undefined &&
      typeof (i.scene as Partial<Scene> | null)?.name !== "string" &&
      "scene",
  ].filter(Boolean);
  if (bad.length > 0) throw new Error(`hyperframes input: bad or missing ${bad.join(", ")}`);
  return i as unknown as HyperframesInput;
}

/**
 * A frame's page drawn again with one thing left unpainted: its pixels, and what the CLI's element
 * list says stands on it (boxes as fractions of the frame).
 */
export interface PageCopy {
  rgb: Uint8Array;
  w: number;
  h: number;
  elements: { kind: string; tag: string; label: string | null; box: number[] }[];
  /** What of the project the copy was made without, in sentences that say how to mend it. */
  leftOut?: string;
}

/**
 * What a copy leaves unpainted; `pictures` hides every canvas, picture and video, and `none` draws
 * the page as it is.
 */
export type Unpaint = "text" | "shapes" | "pictures" | "none";

/**
 * Draws the pages of `frames` again, numbered as the judged file numbers them; for each, the copy,
 * or why there is none.
 */
export type PageCopies = (
  unpaint: Unpaint,
  frames: readonly number[],
  exec?: Exec,
) => Promise<(PageCopy | { why: string })[]>;

/** Where a frame of the judged file is drawn: a composition, and the frame's number in it. */
export interface PageFrame {
  /** The film folder, as the command found it: nothing outside it is copied. */
  film: FilmBorder;
  project: string;
  composition: string;
  frame: number;
  /** The scene of the page, named when its drawing stops. */
  scene?: Scene;
}

/*
 * Only paint is taken away, never layout, so a script that measures text finds what it found. Text
 * is unpainted by its fill, not by `color`, which borders and shapes may take theirs from.
 */
const TEXT_STYLE =
  "*,*::before,*::after{-webkit-text-fill-color:transparent!important;" +
  "-webkit-text-stroke-color:transparent!important;text-shadow:none!important;" +
  "text-decoration-color:transparent!important;text-emphasis-color:transparent!important;" +
  "caret-color:transparent!important;transition:none!important}" +
  "::marker{color:transparent!important}" +
  "text,text *{fill:transparent!important;stroke:transparent!important}";

/*
 * Boxes and simple shapes, by what is allowed rather than by a list of tricks: one goes only when
 * nothing can give what it paints another outline or picture. So not under a clip, a mask or a
 * filter, on itself or above it; not with a background image, a border image, a url() paint or more
 * than one shadow, on itself or an ancestor short of a ground (a quarter of the frame or more); and
 * not around anything clipped or masked, which could take its colour from it. Whatever stays is
 * seen in the copy and "could not tell". A ground keeps its colour, so that what survives is still
 * seen against it; paths, polygons, pictures and canvases are never unpainted.
 *
 * The marks are taken off and set again each frame, as what a film clips may change.
 */
const BARE_STYLE =
  "[data-fv-bare]{transition:none!important}" +
  '[data-fv-bare~="edge"]{border-color:transparent!important;outline-color:transparent!important}' +
  '[data-fv-bare~="box"]{background-color:transparent!important;box-shadow:none!important}' +
  '[data-fv-bare~="shape"]{fill:transparent!important;stroke:transparent!important}';

const SHAPES_RUN = `const none = (v) => !v || v === "none";
const cuts = (s) => !none(s.clipPath) || !none(s.maskImage) || !none(s.webkitMaskImage) ||
  !none(s.webkitMaskBoxImageSource) || !none(s.filter) || !none(s.backdropFilter);
const paints = (s) => !none(s.backgroundImage) || !none(s.borderImageSource) ||
  s.boxShadow.replace(/\\([^)]*\\)/g, "").includes(",") ||
  String(s.fill).startsWith("url") || String(s.stroke).startsWith("url");
const pseudo = (e, test) => ["::before", "::after"].some((part) => {
  const s = getComputedStyle(e, part);
  return s.content !== "none" && s.content !== "normal" && test(s);
});
const ground = (e) => {
  const r = e.getBoundingClientRect();
  return r.width * r.height >= innerWidth * innerHeight / 4;
};
// Pictures the CLI's element list leaves out, so nothing can ask whether one was hidden: what lies
// under one is not unpainted, and a line that it may draw stays in the copy.
const UNLISTED = "image,use,input[type=image],iframe,object,embed," +
  ":is([data-composition-id=captions],.caption-layer,#caption-stage) :is(canvas,img,video)";
const shadowed = (root) => [...root.querySelectorAll("*")].flatMap((e) => e.shadowRoot
  ? [...e.shadowRoot.querySelectorAll("canvas,img,video,image,use,input[type=image]"), ...shadowed(e.shadowRoot)]
  : []);
const run = () => {
  const unlisted = [...document.querySelectorAll(UNLISTED), ...shadowed(document)]
    .filter((e) => getComputedStyle(e).visibility !== "hidden")
    .map((e) => e.getBoundingClientRect());
  const under = (e) => {
    const r = e.getBoundingClientRect();
    return unlisted.some((p) =>
      p.left < r.right && r.left < p.right && p.top < r.bottom && r.top < p.bottom);
  };
  const all = [...document.querySelectorAll("body *")]
    .filter((e) => e.localName !== "script" && e.localName !== "style" && e.style);
  for (const e of all) e.removeAttribute("data-fv-bare");
  const around = new Set();
  for (const e of all) {
    if (!cuts(getComputedStyle(e)) && !pseudo(e, cuts)) continue;
    for (let n = e.parentElement; n; n = n.parentElement) around.add(n);
  }
  const plain = (e) => {
    if (around.has(e) || pseudo(e, (s) => cuts(s) || paints(s))) return false;
    for (let n = e; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (cuts(s) || ((n === e || !ground(n)) && paints(s))) return false;
    }
    return true;
  };
  const marks = all.map((e) => {
    if (under(e)) return false;
    if (e instanceof HTMLElement) return plain(e) && (ground(e) ? "edge" : "edge box");
    const shape = /^(circle|ellipse|rect|line)$/.test(e.localName) &&
      !e.closest("defs,symbol,clipPath,mask,pattern,marker") && !used(e);
    return shape && !ground(e) && plain(e) && "shape";
  });
  for (const [i, e] of all.entries()) if (marks[i]) e.setAttribute("data-fv-bare", marks[i]);
};`;

// Hidden, not removed, so that nothing moves; said in the sheet and again each frame on the element.
// A film can still write over both after this runs, so the reader does not take it on trust: it asks
// the copy's element list whether a canvas, picture or video stayed.
const PICTURE_STYLE = "canvas,img,video{visibility:hidden!important;transition:none!important}";

const PICTURES_RUN = `const run = () => {
  for (const e of document.querySelectorAll("canvas,img,video")) {
    e.style.setProperty("visibility", "hidden", "important");
  }
};`;

// Text painted by its background is text: that background goes with it.
const TEXT_RUN = `const run = () => {
  for (const e of document.querySelectorAll("body *")) {
    if (e.localName === "script" || e.localName === "style" || !e.style) continue;
    const s = getComputedStyle(e);
    if (String(s.backgroundClip || s.webkitBackgroundClip).includes("text")) {
      e.style.setProperty("background", "none", "important");
    }
  }
};`;

/*
 * The plain copy changes nothing but this, which the text copy does too: a drawing caught midway in
 * a transition would else stand elsewhere in the text copy alone, and be taken for text.
 */
const PLAIN_STYLE = "<style>*,*::before,*::after{transition:none!important}</style>";

/** What is added to a copy of a page: it runs again each frame, after whatever the film sets. */
function unpainting(unpaint: Exclude<Unpaint, "none">): string {
  const [style, run] = {
    text: [TEXT_STYLE, TEXT_RUN],
    shapes: [BARE_STYLE, SHAPES_RUN],
    pictures: [PICTURE_STYLE, PICTURES_RUN],
  }[unpaint];
  return `<style>${style}</style><script>(() => {
const used = (e) => [...document.querySelectorAll("use")].some((u) => {
  const id = (u.getAttribute("href") || u.getAttribute("xlink:href") || "").slice(1);
  return id && e.closest("[id='" + CSS.escape(id) + "']");
});
${run}
// The element list leaves out what carries either mark, and what it leaves out cannot be asked about.
const listed = () => {
  for (const e of document.querySelectorAll("[data-layout-ignore]")) {
    e.removeAttribute("data-layout-ignore");
  }
  for (const e of document.querySelectorAll("[data-layout-check='ignore']")) {
    e.removeAttribute("data-layout-check");
  }
};
const each = () => { listed(); run(); };
const again = () => { each(); requestAnimationFrame(again); };
addEventListener("DOMContentLoaded", each);
again();
})();</script>`;
}

/**
 * Where page copies are made: the scratch folder of the engine's runner, which every engine start
 * empties, so a crash leaves a copy of the film no longer than until then.
 */
let pageScratch: string | undefined;

/** That folder while its engine home is there, else the system's temporary folder. */
function pageBase(): string {
  if (!pageScratch || !existsSync(dirname(pageScratch))) return tmpdir();
  mkdirSync(pageScratch, { recursive: true, mode: 0o700 });
  return pageScratch;
}

/**
 * Copies of the pages a film's frames are drawn from, taken with the pinned CLI's `snapshot`, which
 * draws as its render does. The project is copied out of the film first, so the film is only read.
 * The frames of one composition share one run of the CLI.
 */
export function pageCopies(
  at: (frame: number) => PageFrame | { why: string },
  input: { version: string; fps: number },
  cli: (version: string) => string[] = (version) => ["bunx", `hyperframes@${version}`],
  limits: Limits = {},
): PageCopies {
  return async (unpaint, asked, exec = localExec) => {
    const out: (PageCopy | { why: string })[] = asked.map(() => ({ why: "no page draws it" }));
    const pages = new Map<string, { page: PageFrame; frames: Wanted[] }>();
    for (const [i, frame] of asked.entries()) {
      const page = at(frame);
      if ("why" in page) {
        out[i] = page;
        continue;
      }
      const key = `${page.film.ino}\0${page.project}\0${page.composition}`;
      const known = pages.get(key) ?? { page, frames: [] };
      known.frames.push([i, page.frame, page.scene]);
      pages.set(key, known);
    }
    for (const { page, frames } of pages.values()) {
      const copies = await drawCopy(page, frames, unpaint, input, cli, exec, limits).catch((e) => {
        const said = e instanceof Error ? e.message : String(e);
        const why = /ENOSPC|no space left/i.test(said)
          ? "the disk is full: free some space and check again"
          : // A refusal, or a drawing that stuck, is said whole: its end says what to do.
            e instanceof CopyRefused || e instanceof Stuck
            ? said
            : said.split("\n")[0]?.slice(0, 200);
        return frames.map(() => ({ why: `its page could not be drawn again (${why})` }));
      });
      for (const [k, [i]] of frames.entries()) out[i] = copies[k] ?? { why: "no frame was drawn" };
    }
    return out;
  };
}

/** A copy asked for: its place in the answer, its frame of the page and the scene that draws it. */
type Wanted = [at: number, frame: number, scene: Scene | undefined];

/** A snapshot that stopped drawing twice; its message is the sentence for a person. */
class Stuck extends Error {}

/** The most a page's element list may hold, bytes: room for thousands of frames of a full page. */
const ELEMENTS_MAX_BYTES = 64 * 2 ** 20;

/** The text of a file of the copy, or of the renderer's answer about it, read to `max` bytes. */
function readLimited(dir: string, path: string, max: number, what: string): string {
  const found = readRecord(dir, path, max);
  if (!found) throw new Error(`${what} is not there`);
  if ("why" in found) throw new Error(`${what} ${found.why}`);
  return found.bytes.toString("utf8");
}

async function drawCopy(
  { film, project, composition }: PageFrame,
  frames: readonly Wanted[],
  unpaint: Unpaint,
  { version, fps }: { version: string; fps: number },
  cli: (version: string) => string[],
  exec: Exec,
  limits: Limits,
): Promise<PageCopy[]> {
  const scratch = mkdtempSync(join(pageBase(), "fv-page-"));
  try {
    const copy = join(scratch, "project");
    const held = realpathSync.native(scratch);
    const leftOut = copyProject(film, { project, composition }, copy, held);
    const file = join(copy, composition);
    // The one write into the copy goes to a real path inside the scratch folder, or not at all.
    if (!inside(held, join(realpathSync.native(dirname(file)), basename(file)))) {
      throw new Error(`${composition} is not inside the project`);
    }
    const html = readLimited(copy, composition, TEXT_MAX_BYTES, composition);
    const added = unpaint === "none" ? PLAIN_STYLE : unpainting(unpaint);
    const end = html.lastIndexOf("</body>");
    writeFileSync(file, end < 0 ? html + added : html.slice(0, end) + added + html.slice(end));
    const times = [...new Set(frames.map(([, f]) => f))].sort((a, b) => a - b);
    const shots = join(scratch, "shots");
    const listed = join(scratch, "elements.json");
    const temp = join(scratch, "tmp");
    mkdirSync(temp);
    const tmpHook = join(scratch, "framevise-tmp.mjs");
    writeFileSync(tmpHook, TMP_HOOK);
    const inherited = childEnv();
    const env = {
      ...inherited,
      ...preloaded(inherited, [tmpHook]),
      FRAMEVISE_RENDER_TMP: temp,
      ...NO_TELEMETRY,
      ...historyIn(scratch),
    };
    /** Where the frame not yet drawn stands: the scene of that frame, not of the run's first. */
    const stuckAt = () => {
      const frame = times[Math.min(pictures(shots), times.length - 1)] ?? 0;
      const scenes = frames.flatMap(([, f, scene]) => (f === frame && scene ? [scene] : []));
      return stoppedAt(frame, fps, scenes);
    };
    const spawned: WatchOptions = {
      env,
      // What a stopped try drew must not be taken for the next one's.
      onRetry: () => {
        discard(shots);
        rmSync(listed, { force: true });
      },
      drawing: {
        pictures: () => pictures(shots),
        limitMs: limits.noPictureMs ?? NO_PICTURE_MS,
        where: stuckAt,
        // One caller draws one format's pages.
        format: frames[0]?.[2]?.format,
      },
      ...(limits.quietMs && { quietMs: limits.quietMs }),
    };
    const exit = await exec(
      [
        ...cli(version),
        "snapshot",
        composition === "index.html" ? copy : file,
        "--at",
        times.map((f) => String(f / fps)).join(","),
        "--no-end",
        "--no-browser-gpu",
        "--output",
        shots,
        "--elements",
        listed,
      ],
      spawned,
    );
    if (exit.hung) throw new Stuck(exit.error);
    if (exit.code !== 0 || exit.error) {
      throw new Error(exit.error ?? (exit.stderr.trim() || `snapshot exit ${exit.code}`));
    }
    const list = JSON.parse(
      readLimited(scratch, basename(listed), ELEMENTS_MAX_BYTES, "the element list"),
    ) as {
      frames: { path: string; elements: PageCopy["elements"] }[];
    };
    if (list.frames.length !== times.length) throw new Error("not every frame was drawn");
    const drawn = new Map<number, PageCopy>();
    for (const [i, frame] of times.entries()) {
      const shot = list.frames[i] as (typeof list.frames)[number];
      const picture = await decode(shot.path, [0], exec);
      try {
        const rgb = picture.read(0).slice();
        const { elements } = shot;
        drawn.set(frame, {
          rgb,
          w: picture.w,
          h: picture.h,
          elements,
          ...(leftOut === undefined ? {} : { leftOut }),
        });
      } finally {
        picture.close();
      }
    }
    return frames.map(([, f]) => drawn.get(f) as PageCopy);
  } finally {
    discard(scratch);
  }
}
