/**
 * The `page-film` job: one scene of a page that framevise draws itself, as one video. The page's
 * folder is copied out of the film once the job's turn has come, the copy is filmed by the graphics
 * chip (`page-engine/film.ts`), and ffmpeg gives the packed pictures their times, with nothing
 * packed again. A clip is a film in itself, so its pictures are packed here as a finished film's
 * are, with its sound. It is kept in pieces (`pieces/`), so that a clip made again after a change
 * films only the pieces that changed. The video is written beside its place under a name of its own and then renamed, so
 * a job that is cancelled or fails leaves no file that counts.
 *
 * A page at fault stops at once, in a sentence that names the scene, the second and what to do. A
 * browser or a chip that gave up is no fault of the page: the scene is made once more, from its
 * start and in a new browser, and that is always said, in the answer and in the log.
 */
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { release } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import type { Drew, PageRunners } from "@framevise/spec";
import { VERSION } from "../client/shipped.ts";
import { filmPath } from "../film/confine.ts";
import { fileDigest } from "../film/fingerprint.ts";
import { packClip, packParts, partPacking } from "../media/assemble.ts";
import { type Exec, execSignal, run } from "../media/exec.ts";
import { probe } from "../media/measure.ts";
import { FONTS_ASKED } from "./fonts/record.ts";
import {
  DISK_MARGIN_GB,
  discard,
  diskOf,
  diskSpace,
  type FreeDisk,
  goneDuringRender,
  RENDER_STAMP,
  type Scene,
} from "./hyperframes.ts";
import { type FilmBorder, pageBase } from "./page-copy.ts";
import { BrowserGone, GaveUp, PageStopped, secondOf } from "./page-engine/browser.ts";
import { buildFor } from "./page-engine/chrome.ts";
import { drawPage } from "./page-engine/draw.ts";
import { type FilmedScene, filmDraft, filmScene, lookAt, type Seen } from "./page-engine/film.ts";
import { IN_PAGE } from "./page-engine/in-page.ts";
import { type Keep, type Kept, openKeep } from "./page-engine/keep.ts";
import { STAGE } from "./page-engine/stage.ts";
import { declared, PEAKS } from "./peaks.ts";
import { makePieces } from "./pieces/make.ts";
import { clearPieces, openPieces, piecesFolder, type Span } from "./pieces/store.ts";
import type { RunContext, Runner, RunResult } from "./runner.ts";
import { unpaintedCopy } from "./unpaint.ts";

export const PAGE_FILM_KIND = "page-film";

export interface PageFilmInput {
  /** The film folder, as the command found it: nothing outside it is copied. */
  film: FilmBorder;
  /** The folder of the page, in the film: the page can read all of it and nothing else. */
  project: string;
  /** The page in it. */
  composition: string;
  runners: PageRunners;
  w: number;
  h: number;
  fps: number;
  /** The pictures `[from, to)` of the page's own clock. */
  from: number;
  to: number;
  /** Where the video goes, by its path in the film. */
  path: string;
  /**
   * A film in itself, packed as a finished one, with its sound where it has one: `path` in the film
   * and the second of it that the first picture is shown at.
   */
  clip?: { sound?: { path: string; from: number } };
  /** Every piece of a clip is filmed, also where one of before is as good. */
  anew?: true;
  /** Half the size, at most 30 pictures a second and packed once: made to be looked at once. */
  draft?: true;
  /** One picture alone, `from`, which goes to `path` as a PNG, drawn as the checks draw it. */
  still?: true;
  /** The scene drawn, named in what is said of it. */
  scene: Scene;
  /** What the pictures are of, which the job's `drew` names; without it the job records no time. */
  of?: Drew["of"];
}

export interface PageFilmOutput {
  path: string;
  /** How many pictures it holds, at how many a second: a draft may have half of the film's. */
  frames: number;
  fps: number;
  /** What a person should know of a scene that was made: a second try, a picture to look at. */
  notes: string[];
  /**
   * The seconds `[from, to)` of the page that were filmed for a clip of which something was kept;
   * the rest is as it was.
   */
  again?: { from: number; to: number }[];
  /** Files of the page changed, and none of the pictures that were looked at. */
  unseen?: true;
}

export interface PageFilmOptions {
  log?: (message: string) => void;
  /** How long the page may stand still; the default but in tests. */
  limits?: { noPictureMs?: number };
  /** The free space, in GB, on the volume of a folder; read from the system by default. */
  freeDiskGb?: FreeDisk;
  /** How often a job looks at it, in milliseconds; 2000 by default. */
  watchMs?: number;
  /** The browsers that stay open, for drafts and for looking what changed; without it, none does. */
  keep?: Keep;
}

const WATCH_MS = 2_000;
/** How far a clip is once it is drawn; the rest is the last pack. */
export const DRAWN_SHARE = 0.7;
const DISK_FULL = "the disk filled up during this render: free some space and render again";

/** What a job the engine stopped left beside its video. */
const LEFT_BEHIND = /^\.(?:scene|clip|still)\.[0-9a-f-]+\.tmp\.(?:mp4|png)$/;

export function pageFilmRunner(options: PageFilmOptions = {}): Runner {
  const log = options.log ?? ((message) => console.error(`framevise engine: ${message}`));
  const free = diskSpace(options.freeDiskGb);
  const keep = options.keep ?? openKeep({ keepMs: 0 });
  return {
    kind: PAGE_FILM_KIND,
    resources: () => declared(PEAKS["page-film"]),
    async run(raw, ctx) {
      const input = raw as PageFilmInput;
      const { dir } = input.film;
      // Refused now where the video could not be put, and not after an hour of drawing.
      filmPath(dir, input.path);
      const scratch = mkdtempSync(join(pageBase(), "fv-film-"));
      const disk = diskWatch(free, [scratch, dir], options.watchMs ?? WATCH_MS);
      try {
        await disk.look();
        disk.short.throwIfAborted();
        return await made(input, ctx, scratch, disk.short);
      } catch (e) {
        // A stopped program says nothing of why.
        disk.short.throwIfAborted();
        if (!existsSync(dir)) throw new Error(goneDuringRender(dir));
        const full = /ENOSPC|EDQUOT|no space left on device/i.test(String(e));
        throw full ? new Error(DISK_FULL) : e;
      } finally {
        disk.close();
        discard(scratch);
      }
    },
  };

  async function made(
    input: PageFilmInput,
    ctx: RunContext,
    scratch: string,
    short: AbortSignal,
  ): Promise<RunResult> {
    const { path } = input;
    const { fps, from, to, draft } = taken(input);
    const scene = named(input);
    const copy = projectCopy(input, scratch);
    if (input.still) return drawnStill(input, ctx, scratch, copy, short, options.limits);
    const notes: string[] = [];
    let began = 0;
    let ms = 0;
    /** Runs what draws with a browser; once more, in a new one, when that gave up. */
    const drawn = async <T>(draw: (exec: Exec, turn: Promise<void>) => Promise<T>): Promise<T> => {
      const once = async () => {
        let turn = () => {};
        const begins = new Promise<void>((come) => {
          turn = come;
        });
        const exec: Exec = (argv, spawned) =>
          ctx.exec(argv, {
            ...spawned,
            signal: stoppedBy(short),
            beforeStart: () => {
              copy.make();
              began = performance.now();
              turn();
            },
          });
        const done = await draw(exec, begins);
        ms = performance.now() - began;
        return done;
      };
      const again = async (e: unknown) => {
        if (!(e instanceof BrowserGone || e instanceof GaveUp)) throw e;
        short.throwIfAborted();
        ctx.signal.throwIfAborted();
        const what = e instanceof GaveUp ? e.what : e.message;
        const cause = e.cause === undefined ? "" : ` (${e.cause})`;
        log(`${scene} is made once more, in a new browser: ${e.message}${cause}`);
        notes.push(`${scene} was made twice: ${what}`);
        return once().catch((twice) => {
          if (!(twice instanceof BrowserGone || twice instanceof GaveUp)) throw twice;
          throw new PageStopped(
            `${twice instanceof GaveUp ? twice.what : twice.message}, twice: try again, and if it ` +
              "stays so, make the page lighter or close other programs",
          );
        });
      };
      return once()
        .catch(again)
        .catch((e) => {
          throw said(e, input, copy);
        });
    };
    const { w, h, composition: page, runners } = input;
    const { limits } = options;
    /** Runs what draws in a browser that is kept, while the job holds its turn. */
    const inKept = <T>(draw: (kept: Kept) => Promise<T>): Promise<T> =>
      drawn(() =>
        ctx.hold(() => {
          began = performance.now();
          const { film, project } = input;
          const on = { film, project, page, version: runners.page, w, h, kind: PAGE_FILM_KIND };
          return keep.use({ ...on, limits }, AbortSignal.any([ctx.signal, short]), draw);
        }),
      );
    const wanted = { root: copy.root, page, version: runners.page, w, h, fps, scratch, limits };
    /** Films a stretch of the scene; its pictures have no times yet. */
    const filmed = async (
      span: Span,
      given: { out: string; marks?: true },
      progress: (part: number) => void,
    ): Promise<FilmedScene> => {
      const film = await drawn((exec, turn) =>
        filmScene({ ...wanted, ...span, ...given, draft, turn }, exec, progress),
      );
      notes.push(...film.notes.map((note) => `${scene}: ${note}`));
      return film;
    };
    const exec: Exec = (argv, spawned) => ctx.exec(argv, { ...spawned, signal: stoppedBy(short) });
    const { clip, of } = input;

    if (!clip || draft) {
      const raw = join(scratch, "scene.h264");
      const progress = (part: number) => ctx.progress(part);
      if (clip && draft) {
        await inKept((kept) =>
          filmDraft({ page, w, h, fps, limits, from, to, draft, out: raw }, kept, progress),
        );
      } else await filmed({ from, to }, { out: raw }, progress);
      await putInPlace(input, ctx.signal, async (file) => {
        if (!clip) return timed(input, raw, file, exec);
        const video = join(scratch, "scene.mp4");
        await timed(input, raw, video, exec);
        await packClip({ videos: [video], file, fps, sound: heard(input), scratch }, exec);
      });
      const output: PageFilmOutput = { path, frames: to - from, fps, notes };
      return {
        credits: 0,
        output,
        ...(of && { drew: { frames: to - from, ms: Math.round(ms), of } }),
      };
    }

    // Its turn has to come before the copy is made, and the copy tells which browser is needed.
    const packer = await run(
      (argv, spawned) =>
        ctx.exec(argv, { ...spawned, signal: stoppedBy(short), beforeStart: copy.make }),
      ["ffmpeg", "-version"],
    );
    const folder = piecesFolder(scratch);
    const pieces = openPieces(folder, [
      ...[input.film.root, relative(input.film.dir, input.project), page, w, h, fps],
      ...[runners.page, buildFor(runners.page), VERSION, STAGE, IN_PAGE, release()],
      ...[packer.lines[0], partPacking(fps)],
    ]);
    const { videos, again, unseen } = await makePieces({
      ...{ from, to, fps, pieces, anew: input.anew === true, root: copy.root, scratch },
      async film(span, progress) {
        const raw = join(scratch, "scene.h264");
        const video = join(scratch, "scene.mp4");
        const film = await filmed(span, { out: raw, marks: true }, progress);
        await timed({ ...input, ...span }, raw, video, exec);
        return { ...film, video };
      },
      look: (stretches: readonly Seen[]) =>
        inKept(async (kept) => {
          const looked = await lookAt({ page, w, h, fps, limits }, stretches, kept);
          // It read the film's files as they are by now, and what is made is made of the copy.
          const as = (root: string) =>
            Promise.all(looked.read.map((name) => fileDigest(join(root, name)).catch(() => "")));
          const [seen, ours] = await Promise.all([as(kept.root), as(copy.root)]);
          const one = seen.every((digest, i) => digest === ours[i]);
          return one ? looked : { ...looked, same: looked.same.map(() => false) };
        }),
      pack: (video, parts) => packParts({ video, fps, parts }, exec),
      progress: (pictures, packed) =>
        ctx.progress(DRAWN_SHARE * (pictures / (to - from)) + (1 - DRAWN_SHARE) * packed),
    });
    await putInPlace(input, ctx.signal, async (file) => {
      await packClip({ videos, file, fps, sound: heard(input), scratch }, exec);
    });
    clearPieces(folder);
    const output: PageFilmOutput = {
      ...{ path, frames: to - from, fps, notes },
      ...(unseen && { unseen }),
      ...(again && { again: again.map((span) => ({ from: span.from / fps, to: span.to / fps })) }),
    };
    return { credits: 0, output };
  }
}

/** What is drawn, in the words of a sentence: a clip has no scene, so its page says which it is. */
const named = ({ clip, scene }: PageFilmInput) => (clip ? scene.name : `scene ${scene.name}`);

/**
 * The pictures to draw, on the page's clock. A draft of a film with more than 30 a second takes
 * every second one of the film's own, so that drafts of scenes that follow each other join as the
 * scenes do.
 */
function taken({ w, h, fps, from, to, draft }: PageFilmInput) {
  if (!draft) return { fps, from, to, draft: undefined };
  const each = fps > 30 ? 2 : 1;
  const first = Math.ceil(from / each);
  return {
    ...{ fps: fps / each, from: first, to: Math.max(first + 1, Math.ceil(to / each)) },
    // As the packing wants them: a width that divides by 4, a height that divides by 2.
    draft: { w: Math.max(4, Math.round(w / 8) * 4), h: Math.max(2, Math.round(h / 4) * 2) },
  };
}

/** A page that stopped, with its scene and what of the project its copy was made without. */
function said(e: unknown, input: PageFilmInput, copy: ReturnType<typeof projectCopy>) {
  if (!(e instanceof PageStopped)) return e;
  // A file the page asks for and does not get stops it, and may be there as one left out.
  const whole = [`${named(input)}: ${e.message}`, copy.leftOut()].filter(Boolean).join("; ");
  return new PageStopped(whole);
}

/** Draws the one picture asked for, twice as every picture a person judges, and saves it. */
async function drawnStill(
  input: PageFilmInput,
  ctx: RunContext,
  scratch: string,
  copy: ReturnType<typeof projectCopy>,
  short: AbortSignal,
  limits: PageFilmOptions["limits"],
): Promise<RunResult> {
  const { w, h, fps, from, path, runners, composition: page, of } = input;
  let began: number | undefined;
  let begin = () => {};
  const turn = new Promise<void>((come) => {
    begin = come;
  });
  const exec: Exec = (argv, spawned) =>
    ctx.exec(argv, {
      ...spawned,
      signal: stoppedBy(short),
      beforeStart: () => {
        copy.make();
        began ??= performance.now();
        begin();
      },
    });
  const wanted = { root: copy.root, page, version: runners.page, w, h, fps };
  const drawing = {
    ...wanted,
    seconds: [from / fps],
    unpaint: "none",
    scratch,
    limits,
    turn,
  } as const;
  const [drawn] = await drawPage(drawing, exec).catch((e) => {
    throw said(e, input, copy);
  });
  if (!drawn || "why" in drawn) {
    const why =
      `at ${secondOf(from / fps)} the picture came out different when it was drawn a second time: ` +
      "draw each second from the second alone, with no clock and no chance in it";
    throw said(new PageStopped(why), input, copy);
  }
  const film = input.film.dir;
  const folder = dirname(path);
  mkdirSync(filmPath(film, folder), { recursive: true });
  const temp = filmPath(film, join(folder, `.still.${randomUUID()}.tmp.png`));
  ctx.signal.throwIfAborted();
  try {
    writeFileSync(temp, drawn.png);
    renameSync(temp, filmPath(film, path));
  } finally {
    rmSync(temp, { force: true });
  }
  const output: PageFilmOutput = { path, frames: 1, fps, notes: [] };
  const ms = Math.round(performance.now() - (began ?? performance.now()));
  return { credits: 0, output, ...(of && { drew: { frames: 1, ms, of } }) };
}

/** The signal that ends a program: the one of what started it, or a disk that runs full. */
function stoppedBy(short: AbortSignal): AbortSignal {
  const asked = execSignal();
  return asked ? AbortSignal.any([asked, short]) : short;
}

/**
 * The copy of the page's folder, made when the first browser may start: the same that the checks
 * draw a picture of the page from (`unpaintedCopy`), so they judge what the film shows.
 */
function projectCopy({ film, project, composition, from }: PageFilmInput, scratch: string) {
  let made: ReturnType<typeof unpaintedCopy> | undefined;
  return {
    root: join(scratch, "project"),
    make() {
      made ??= unpaintedCopy({ film, project, composition, frame: from }, "none", scratch);
    },
    leftOut: () => made?.leftOut,
  };
}

/** Gives the packed pictures their times and a file, and looks at it. */
async function timed(input: PageFilmInput, raw: string, file: string, exec: Exec): Promise<void> {
  const { fps, from, to, draft } = taken(input);
  const { w, h } = draft ?? input;
  const each = `1/(${fps}*TB)`;
  await run(exec, [
    ...["ffmpeg", "-v", "error", "-y", "-f", "h264", "-framerate", String(fps), "-i", raw],
    ...["-c:v", "copy", "-bsf:v", `setts=ts=N*${each}:duration=${each}`],
    ...["-video_track_timescale", String(fps * 512), "-movflags", "+faststart", file],
  ]);
  const { video } = await probe(file, exec);
  if (video?.frames !== to - from || video.w !== w || video.h !== h) {
    throw new Error(
      `${basename(input.path)} came out as ${video?.frames ?? 0} pictures of ${video?.w} x ${video?.h}, ` +
        `and not as ${to - from} of ${w} x ${h}: render again`,
    );
  }
}

/** The sound of a clip, from where its first picture stands: a draft's may be the one after. */
function heard(input: PageFilmInput) {
  const { fps, from } = taken(input);
  const sound = input.clip?.sound;
  const late = from / fps - input.from / input.fps;
  return sound && { file: filmPath(input.film.dir, sound.path), from: sound.from + late };
}

/** Has the video written beside its place, and puts it there. */
async function putInPlace(
  input: PageFilmInput,
  signal: AbortSignal,
  write: (file: string) => Promise<void>,
): Promise<void> {
  const { path, runners, composition, clip } = input;
  const { fps, from, to, draft } = taken(input);
  const { w, h } = draft ?? input;
  const film = input.film.dir;
  const folder = dirname(path);
  mkdirSync(filmPath(film, folder), { recursive: true });
  for (const file of readdirSync(filmPath(film, folder))) {
    if (LEFT_BEHIND.test(file)) rmSync(filmPath(film, join(folder, file), { linkItself: true }));
  }
  const name = `.${clip ? "clip" : "scene"}.${randomUUID()}.tmp.mp4`;
  const temp = filmPath(film, join(folder, name));
  try {
    await write(temp);
    // Cancelled since the last program ended: the video there stays as it is.
    signal.throwIfAborted();
    if (!clip) {
      // Before the video is there, so none ever is without what it was drawn with.
      const stamp = { page: runners.page, composition, fps, from, to, w, h, fonts: FONTS_ASKED };
      writeFileSync(filmPath(film, join(folder, RENDER_STAMP)), JSON.stringify(stamp));
    }
    renameSync(temp, filmPath(film, path));
  } finally {
    rmSync(temp, { force: true });
  }
}

/** Looks at the room on the volumes of `dirs`; `short` aborts, with the reason, once it runs out. */
function diskWatch(free: ReturnType<typeof diskSpace>, dirs: string[], everyMs: number) {
  const short = new AbortController();
  const look = async () => {
    for (const dir of dirs) {
      const has = await free(dir);
      if (has === undefined || has >= DISK_MARGIN_GB) continue;
      const room = `${(Math.floor(has * 10) / 10).toFixed(1)} GB of free disk left on ${diskOf(dir)}`;
      short.abort(new Error(`this render stopped with ${room}: free some space and render again`));
    }
  };
  const watch = setInterval(look, everyMs);
  watch.unref();
  return { look, short: short.signal, close: () => clearInterval(watch) };
}
