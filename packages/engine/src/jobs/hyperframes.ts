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
 * HyperFrames extracts into its cache, so its pixels are the ones ffmpeg decodes; clips whose
 * frames would not fit that cache are refused by name before anything is drawn. Local work: 0
 * credits (A19).
 */
import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { DEFAULT_HYPERFRAMES_VERSION, Runners } from "@framevise/spec";
import { filmPath, filmRelative } from "../film/confine.ts";
import { type Blanks, blanks, ShortReadError } from "../media/measure.ts";
import { type Chunk, chunks, frameFolder, inFrames, MAX_CHUNK_FRAMES } from "./frames.ts";
import { declared, PEAKS } from "./peaks.ts";
import type { Exit } from "./proc/index.ts";
import { childEnv } from "./proc/port.ts";
import type { RunContext, Runner } from "./runner.ts";

export const HYPERFRAMES_KIND = "hyperframes";
/**
 * What a clip's frames are extracted as; the CLI's default, JPEG, moves pixels at hard edges. Part
 * of what a frame is known by, in the folder's stamp here and in the engine's picture hash.
 */
export const CLIP_FRAME_FORMAT = "png";
/** The version a new film pins, from the spec (one source); films keep their own pin. */
export { DEFAULT_HYPERFRAMES_VERSION };

/** The owner's call: renders never send HyperFrames telemetry. Set over the inherited env. */
const NO_TELEMETRY = { HYPERFRAMES_NO_TELEMETRY: "1", DO_NOT_TRACK: "1" };

/**
 * HyperFrames keeps the frames it extracts from a video in a cache that tells files apart by path,
 * size and time only: kept between renders, a changed segment behind an unchanged playlist would
 * come back old. So each job has a new cache folder of its own, which its chunks share and which
 * is removed when the job ends. Its name holds the engine's process id, so the folder of a killed
 * engine is removed when the next one starts.
 */
const CACHE_PREFIX = "framevise-extract-";

/** The size the job's cache is told to keep to: the pinned CLI's own default. */
const CACHE_BYTES = 2 * 1024 ** 3;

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
}

export interface HyperframesOutput {
  /** The frame folder as created, ending in `.noindex`. */
  folder: string;
  frames: number;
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
  /** What one job's extracted video frames may take, in bytes; 2 GiB by default. */
  cacheBytes?: number;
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
  const move = options.rename ?? renameSync;
  const cacheBytes = options.cacheBytes ?? CACHE_BYTES;
  const known: Known = { sources: new Map(), weights: new Map() };
  discardDeadCaches();
  return {
    kind: HYPERFRAMES_KIND,
    resources(input) {
      parseInput(input);
      return declared(PEAKS.hyperframes);
    },
    async run(raw, ctx) {
      const input = parseInput(raw);
      const version = input.runners.hyperframes;
      const folder = frameFolder(resolve(input.frames), input.film);
      const own: Own = (name, options) => inFrames(folder, name, input.film, options);
      claim(own, folder, input);
      // Left in the frame folder by an engine killed before it could clear them.
      for (const entry of readdirSync(folder)) {
        if (entry.startsWith(".chunk-")) discard(own(entry, { linkItself: true }));
      }
      const list = chunks(input.from, input.to, input.chunkFrames ?? MAX_CHUNK_FRAMES);
      const cache = mkdtempSync(join(tmpdir(), `${CACHE_PREFIX}${process.pid}-`));
      const env = {
        ...childEnv(),
        ...NO_TELEMETRY,
        HYPERFRAMES_EXTRACT_CACHE_DIR: cache,
        HYPERFRAMES_EXTRACT_CACHE_MAX_MB: String(cacheBytes / 1024 ** 2),
      };
      /** Refuses a link that has arrived on the way to the frames or the project. */
      const beforeStart = () => {
        own("");
        askProject(input);
      };
      const renderIn = async (out: string, chunk: Chunk) => {
        const stdout: string[] = [];
        const exit = await ctx.exec([...cli(version), ...renderArgs(input, chunk, out)], {
          env,
          beforeStart,
          onLine: (line) => stdout.push(line),
        });
        if (exit.code !== 0) throw new Error(failure(chunk, exit, stdout));
        const files = written(out, chunk);
        const why = await blank(out, files, input, chunk, ctx);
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
        if (!list.every((chunk) => rendered(folder, chunk))) {
          await refuseLongClips(input, cacheBytes, known, ctx, beforeStart);
        }
        for (const [i, chunk] of list.entries()) {
          if (!rendered(folder, chunk) && (await render(chunk)) !== undefined) {
            const again = await render(chunk);
            if (again !== undefined) {
              throw new Error(
                `frames [${chunk.start}, ${chunk.end}) came out blank twice: ${again}`,
              );
            }
          }
          ctx.progress((i + 1) / list.length);
        }
      } finally {
        discard(cache);
      }
      const output: HyperframesOutput = { folder, frames: input.to - input.from };
      return { credits: 0, output };
    },
  };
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

const HIDDEN = /<!--[\s\S]*?(?:-->|$)|<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi;
const TAG = /<(\/?)([a-z][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const ATTRIBUTE = /([^\s"'=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

/** The file `src` names inside `project`, from the composition's folder or the project's. */
function clipFile(project: string, from: string, src: string): string | undefined {
  if (/^[a-z][a-z0-9+.-]+:/i.test(src)) return undefined;
  let path = src.split(/[?#]/)[0] ?? "";
  try {
    path = decodeURIComponent(path);
  } catch {}
  const bases = path.startsWith("/") ? [project] : [resolve(project, dirname(from)), project];
  for (const base of bases) {
    const file = join(base, path);
    if (!existsSync(file)) continue;
    // What leads out of the project is never drawn, so it is not read here either.
    const inside = relative(realpathSync(project), realpathSync(file));
    return inside === ".." || inside.startsWith(`..${sep}`) ? undefined : file;
  }
  return undefined;
}

/** A `<video>` a composition names in its markup. */
interface Video {
  /** The composition that names it, and the name it gives, for the refusal. */
  from: string;
  src: string;
  file: string;
  /** Where in the source it starts, in seconds. */
  start: number;
  /** When in its composition it starts. */
  at: number;
  /** Film seconds it is on screen, when the composition says. */
  shown: number | undefined;
  /** Source seconds per second of film. */
  rate: number;
}

/**
 * The videos a composition and its sub-compositions name in their markup. One a script adds is not
 * seen here.
 */
function videosOf(project: string, from: string, seen = new Set<string>()): Video[] {
  const path = clipFile(project, "index.html", from);
  if (path === undefined || seen.has(path)) return [];
  seen.add(path);
  const videos: Video[] = [];
  let total: number | undefined;
  /** A `<video>` with no `src` of its own, waiting for a `<source>`. */
  let open: Map<string, string> | undefined;
  const number = (text: string | undefined) => {
    const n = Number(text?.trim() || Number.NaN);
    return Number.isFinite(n) ? n : undefined;
  };
  const add = (tag: Map<string, string>, src: string) => {
    const file = clipFile(project, from, src);
    if (file === undefined) return;
    const at = number(tag.get("data-start")) ?? 0;
    const end = number(tag.get("data-end"));
    const bounds = [
      number(tag.get("data-duration")) ?? (end === undefined ? undefined : end - at),
      total === undefined ? undefined : total - at,
    ].filter((n): n is number => n !== undefined);
    const rate = number(tag.get("data-playback-rate")) ?? 1;
    videos.push({
      from,
      src,
      file,
      at,
      start: Math.max(
        0,
        number(tag.get("data-playback-start")) ?? number(tag.get("data-media-start")) ?? 0,
      ),
      shown: bounds.length > 0 ? Math.min(...bounds) : undefined,
      rate: rate > 0 ? Math.min(10, Math.max(0.1, rate)) : 1,
    });
  };
  const html = readFileSync(path, "utf8").replace(HIDDEN, "");
  for (const [, closing, name = "", rest = ""] of html.matchAll(TAG)) {
    const tag = name.toLowerCase();
    if (closing) {
      if (tag === "video") open = undefined;
      continue;
    }
    const attributes = new Map<string, string>();
    for (const [, key = "", a, b, c] of rest.matchAll(ATTRIBUTE)) {
      attributes.set(key.toLowerCase(), a ?? b ?? c ?? "");
    }
    if (attributes.has("data-composition-id")) total ??= number(attributes.get("data-duration"));
    const src = attributes.get("src");
    if (tag === "video") {
      open = src ? undefined : attributes;
      if (src) add(attributes, src);
    } else if (tag === "source" && open && src) {
      add(open, src);
      open = undefined;
    }
    const inner = attributes.get("data-composition-src");
    if (inner) videos.push(...videosOf(project, inner, seen));
  }
  return videos;
}

/** Local files only: a playlist must not send ffmpeg to the network. */
const LOCAL = ["-protocol_whitelist", "file,crypto,data"];

/** What weighing needs to know of a video file. */
interface Source {
  codec: string;
  /** The size its frames are extracted at. */
  width: number;
  height: number;
  /** The most bytes a pixel of them holds. */
  depth: number;
  seconds: number;
  /** When its picture starts, after the file does. */
  lead: number;
  /** Whether its frames are unevenly timed, which HyperFrames then does not snap. */
  uneven: boolean;
  /** The filters HyperFrames puts on them after sampling, which change what a frame weighs. */
  filters: string[];
  /**
   * Whether the file holds its own pictures, so that an answer about it holds as long as it is
   * not touched: a playlist's segments can change behind it.
   */
  whole: boolean;
}

/** What this engine has found out, by file and the file's identity; an unchanged file costs nothing. */
interface Known {
  sources: Map<string, Source>;
  /** The size of each extracted frame of a stretch of a file, in order. */
  weights: Map<string, number[]>;
}

const identity = (file: string) => {
  const s = statSync(file, { bigint: true });
  return `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;
};

/** Runs a program in the job's turn: true when it ended well. */
type Read = (argv: string[], onLine: (line: string) => void) => Promise<boolean>;

/** `file` as ffprobe finds it; undefined when it holds no picture that can be read. */
async function probe(file: string, read: Read): Promise<Source | undefined> {
  const lines: string[] = [];
  const probed = await read(
    [
      ...["ffprobe", "-v", "error", ...LOCAL, "-select_streams", "v:0", "-of", "json"],
      "-show_entries",
      "stream=codec_name,width,height,pix_fmt,sample_aspect_ratio,color_space,color_transfer" +
        ",r_frame_rate,avg_frame_rate,start_time,duration:format=duration,format_name,start_time",
      file,
    ],
    (line) => lines.push(line),
  );
  if (!probed) return undefined;
  const found = JSON.parse(lines.join("\n")) as {
    streams?: Partial<Record<string, string | number>>[];
    format?: { duration?: string; format_name?: string; start_time?: string };
  };
  const stream = found.streams?.[0] ?? {};
  const codec = String(stream.codec_name ?? "");
  let width = Number(stream.width);
  const height = Number(stream.height);
  const lead = Number(stream.start_time) - Number(found.format?.start_time) || 0;
  const own = Number(stream.duration);
  const seconds = own > 0 ? lead + own : Number(found.format?.duration);
  const rate = (text: unknown) => {
    const [num, den] = String(text ?? "").split("/");
    return Number(num) / Number(den) || 0;
  };
  const [nominal, mean] = [rate(stream.r_frame_rate), rate(stream.avg_frame_rate)];
  const uneven = Math.abs(nominal - mean) / Math.max(nominal, mean) > 0.1;
  if (!(width > 0 && height > 0 && seconds > 0)) return undefined;
  const filters: string[] = [];
  // HyperFrames stretches pixels that are not square.
  const [num, den] = String(stream.sample_aspect_ratio ?? "").split(":");
  const aspect = Number(num) / Number(den);
  if (aspect > 0 && Number.isFinite(aspect) && Math.abs(aspect - 1) >= 1e-3) {
    filters.push("scale=trunc(iw*sar/2)*2:ih", "setsar=1");
    width = Math.trunc((width * aspect) / 2) * 2;
  }
  const transfer = String(stream.color_transfer ?? "");
  if (transfer !== "smpte2084" && transfer !== "arib-std-b67") {
    const matrix = stream.color_space;
    if (!matrix || matrix === "unknown") {
      const hd = height >= 720 && codec !== "vp9" && codec !== "av1";
      filters.push(`setparams=colorspace=${hd ? "bt709" : "smpte170m"}`);
    }
    filters.push("setparams=color_primaries=bt709:color_trc=iec61966-2-1");
  }
  // 8 bits a channel makes 3 bytes a pixel, 4 with alpha; anything else is taken as the most a
  // PNG holds, 16-bit colour with alpha.
  const pixels = String(stream.pix_fmt ?? "");
  const eight = /^(yuv[ja]?4[0-4][0-4]p|nv12|nv21|rgb24|bgr24|rgba|bgra|argb|abgr|gray|pal8)$/;
  const alpha = /^(yuva|rgba|bgra|argb|abgr|pal8)/.test(pixels) || /^vp[89]$/.test(codec);
  const depth = eight.test(pixels) ? (alpha ? 4 : 3) : 8;
  const whole = /(^|,)(mov|matroska|avi)(,|$)/.test(found.format?.format_name ?? "");
  return { codec, width, height, depth, seconds, lead, uneven, filters, whole };
}

/**
 * The size of each frame HyperFrames would extract of a stretch of `file`; undefined if unread.
 * It seeks and times frames as HyperFrames 0.10.52 does: the frame on screen at the start is its
 * first, which a plain seek would pass over. `clips.test.ts` holds the two to the same bytes, and
 * is the test to run at each HyperFrames upgrade.
 */
async function weigh(
  file: string,
  source: Source,
  start: number,
  frames: number,
  fps: number,
  read: Read,
): Promise<number[] | undefined> {
  const sizes: number[] = [];
  // The decoder that keeps the alpha, as HyperFrames picks it.
  const decoder = { vp8: "libvpx", vp9: "libvpx-vp9" }[source.codec];
  const { lead } = source;
  const filters = [
    ...(source.uneven
      ? []
      : [
          "tpad=stop_mode=clone:stop=1",
          "settb=AVTB",
          `setpts=if(isnan(FR)\\,PTS\\,(${lead}+round((PTS*TB+${start}-${lead})*FR)/FR-${start})/TB)`,
        ]),
    "settb=intb/2",
    "setpts=PTS-lte(TB\\,0.001)",
    `fps=${fps}:start_time=0:round=up`,
    ...source.filters,
  ];
  const measured = await read(
    [
      ...["ffmpeg", "-v", "error", ...LOCAL, ...(decoder ? ["-c:v", decoder] : [])],
      ...["-noaccurate_seek", "-ss", String(start), "-i", file, "-map", "0:v:0"],
      ...["-t", String((frames + 1) / fps), "-frames:v", String(frames)],
      ...["-vf", filters.join(",")],
      ...["-c:v", CLIP_FRAME_FORMAT, "-compression_level", "1", "-f", "framecrc", "-"],
    ],
    (line) => {
      const bytes = line.startsWith("#") ? 0 : Number(line.split(",")[4]);
      if (bytes > 0) sizes.push(bytes);
    },
  );
  return measured ? sizes : undefined;
}

/**
 * Refuses the clips whose extracted frames would not fit the job's cache. HyperFrames extracts all
 * of a clip that is on screen, whatever range is drawn, and goes over its cache's size rather than
 * say so (0.10.52), so the frames are counted here. Where the clips could not reach the limit even
 * uncompressed, they are not decoded; else each frame is encoded as HyperFrames does and weighed,
 * once for each version of a file. A few sampled frames would bound nothing: the others can be
 * heavier.
 */
async function refuseLongClips(
  input: HyperframesInput,
  limit: number,
  known: Known,
  ctx: RunContext,
  beforeStart: () => void,
): Promise<void> {
  const read: Read = async (argv, onLine) =>
    (await ctx.exec(argv, { beforeStart, onLine })).code === 0;
  const clips: (Video & { source: Source; frames: number; version: string })[] = [];
  // Clips of the same stretch of a file share their frames.
  const seen = new Set<string>();
  for (const video of videosOf(input.project, input.composition ?? "index.html")) {
    const version = identity(video.file);
    const key = `${video.file}\0${version}`;
    // A file that cannot be read is HyperFrames' to report.
    const source = known.sources.get(key) ?? (await probe(video.file, read));
    if (!source) continue;
    if (source.whole) known.sources.set(key, source);
    // HyperFrames moves a clip that starts between two frames of the film to the second.
    const shift = Math.ceil(video.at * input.fps - 1e-6) / input.fps - video.at;
    const start = video.start + Math.max(0, shift) * video.rate;
    const shown = ((video.shown ?? Number.POSITIVE_INFINITY) - Math.max(0, shift)) * video.rate;
    const frames = Math.ceil(Math.min(source.seconds - start, shown) * input.fps - 1e-4);
    const stretch = JSON.stringify([video.file, start, frames]);
    if (!(frames > 0) || seen.has(stretch)) continue;
    seen.add(stretch);
    clips.push({ ...video, start, source, frames, version });
  }
  // The most a PNG frame can take: its pixels and a byte a row, and a little for its wrapping.
  const most = clips.reduce((sum, { source: { width, height, depth }, frames }) => {
    return sum + frames * ((width * depth + 1) * height * 1.01 + 4096);
  }, 0);
  if (most <= limit) return;
  let taken = 0;
  for (const { file, from, src, source, start, frames, rate, version } of clips) {
    const key = JSON.stringify([file, version, input.fps, start, frames]);
    let sizes = known.weights.get(key);
    if (!sizes) {
      sizes = await weigh(file, source, start, frames, input.fps, read);
      if (!sizes) continue;
      // Not kept for a file that was written while it was weighed.
      if (source.whole && identity(file) === version) known.weights.set(key, sizes);
    }
    const before = taken;
    let fit = 0;
    for (const [i, bytes] of sizes.entries()) {
      taken += bytes;
      if (taken <= limit) fit = i + 1;
    }
    if (taken <= limit) continue;
    const length = (n: number) => `${(Math.floor((n / input.fps / rate) * 10) / 10).toFixed(1)} s`;
    const gib = `${Number((limit / 1024 ** 3).toPrecision(2))} GiB`;
    const each = `${((taken - before) / sizes.length / 1024 ** 2).toPrecision(2)} MiB`;
    throw new Error(
      `the clip ${src} in ${from} is too long for HyperFrames' ${gib} frame cache: ` +
        `${length(sizes.length)} of it would be drawn and ${length(fit)} fit ` +
        `(${source.width}x${source.height}, ${each} a frame at ${input.fps} fps` +
        `${before > 0 ? ", after the clips before it" : ""}); ` +
        "shorten it, or share its length between beats",
    );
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

/**
 * Clears the folder's frames unless its stamp matches this render, then stamps it. An edit to the
 * composition's content does not change the stamp: clearing the folder after one is the caller's.
 */
function claim(own: Own, folder: string, input: HyperframesInput): void {
  const stamp = JSON.stringify({
    project: resolve(input.project),
    version: input.runners.hyperframes,
    composition: input.composition ?? null,
    fps: input.fps,
    // Frames from before the software raster (no `raster` here) came from the GPU: render again.
    raster: "software",
    // Nor do frames drawn from a clip's JPEG frames (no `clips` here).
    clips: CLIP_FRAME_FORMAT,
  });
  const path = own(RENDER_STAMP);
  if (existsSync(path) && readFileSync(path, "utf8") === stamp) return;
  for (const entry of readdirSync(folder)) {
    if (/^frame_\d+\.png$/.test(entry) || entry.startsWith(".chunk-")) {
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
  ctx: RunContext,
): Promise<string | undefined> {
  let found: Blanks;
  try {
    found = await blanks(
      join(out, "frame_%06d.png"),
      { start: Number(/\d+/.exec(files[0] ?? "")?.[0]), frames: files.length },
      (argv, options) => ctx.exec(argv, options),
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
      copyFileSync(from, own(part), constants.COPYFILE_EXCL);
      renameSync(own(part), own(name));
    }
  }
}

/** The CLI's own error (its `--json` envelope) when it printed one, else the stderr tail. */
function failure(chunk: Chunk, exit: Exit, stdout: string[]): string {
  const where = `hyperframes failed on frames [${chunk.start}, ${chunk.end})`;
  if (exit.error) return `${where}: ${exit.error}`;
  for (const line of stdout.toReversed()) {
    try {
      const message = (JSON.parse(line) as { error?: { message?: unknown } }).error?.message;
      if (typeof message === "string") return `${where}: ${message}`;
    } catch {}
  }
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
  ].filter(Boolean);
  if (bad.length > 0) throw new Error(`hyperframes input: bad or missing ${bad.join(", ")}`);
  return i as unknown as HyperframesInput;
}
