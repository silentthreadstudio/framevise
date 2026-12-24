/**
 * What a submit judges of the videos a step shows, in a new film: each is one framevise made, of
 * the film as it is now, at the film's size and rate, and every format has one. A step that may
 * assemble is judged; which of its videos, its `expects` say.
 *
 * Hashing takes time and gives way, so the film is stamped before it and looked at again after:
 * a file that moved meanwhile is read again, and `then` follows the last look with nothing between.
 */
import { existsSync, lstatSync, readdirSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import {
  type BeatFilm,
  Drew,
  type FormatId,
  type MadeFile,
  type Miss,
  type Stage,
} from "@framevise/spec";
import { printable } from "../client/registry.ts";
import { inside } from "../film/confine.ts";
import { ANIMATIC, DELIVERABLE_RENDERS } from "../film/fingerprint.ts";
import { LOOK_TEST } from "../film/look-test.ts";
import { keptMix, madeRecord, madeTogether, pictureOf, staleDraw } from "../film/made.ts";
import {
  beatRoots,
  contentHash,
  countingBeatWhole,
  type Digests,
  engineWritten,
  FRAMES,
  identity,
  Moved,
  PASSES,
  parts,
  pictureInputs,
} from "../film/picture.ts";
import { type FilmFolder, readFilm } from "../film/read.ts";
import { ASSEMBLE_KIND } from "../jobs/assemble.ts";
import { HYPERFRAMES_KIND } from "../jobs/index.ts";
import type { Journal } from "../journal/index.ts";
import { probe } from "../media/measure.ts";
import { SILENT, soundFolder, soundOf } from "../media/sound.ts";
import { RefusalError } from "../process/index.ts";
import { greyScenes } from "./process.ts";
import { isScratch, madeHere } from "./room/submission.ts";

/** A step whose submit judges videos: one that may make them. */
export const judgesMade = (stage: Stage) => stage.allowedJobs.includes(ASSEMBLE_KIND);

/** A video by its place: of the whole film, or of one beat. */
interface Video {
  path: string;
  format: FormatId;
  beat?: string;
}

/** The misses that taking a file away again answers: nothing has to be made for them. */
export const takenAway = new WeakSet<Miss>();
/**
 * What cures a miss while its gate waits and nothing can be made: putting a file back as it was, or
 * doing what the miss says in the folder. A miss with neither needs something made again.
 */
export const cures = new WeakMap<Miss, "put back" | "in the folder">();
const cured = (miss: Miss, by: "put back" | "in the folder") => {
  cures.set(miss, by);
  return miss;
};
/** The miss of a film that was still being written: it says all there is to do. */
export const unsettled = new WeakSet<Miss>();

/** What a person saves beside a scene by hand: a note, an idea, a picture. */
const SAVED = /\.(?:md|txt|rtf|json|png|jpe?g|webp|gif|svg)$/i;
/** The most documents of a scene's folder looked at to find the ones saved since its render. */
const SAVED_MAX = 40;

/** The picture each scene's last render drew, by `<scene> <format>`, among `jobs`. */
function drawnPictures(jobs: ReturnType<Journal["jobs"]>): Map<string, string> {
  const drawn = new Map<string, string>();
  for (const job of jobs) {
    if (job.kind !== HYPERFRAMES_KIND || job.status !== "done") continue;
    const of = Drew.safeParse(job.drew).data?.of;
    if (of) drawn.set(`${of.beat} ${of.format}`, of.picture);
  }
  return drawn;
}

/** What a scene's render is compared by, as `submit build` compares it. */
const sceneWritten = (journal: Journal, film: { slug: string; dir: string }) =>
  engineWritten(journal, film, new Set([LOOK_TEST.video, LOOK_TEST.strip]));

/**
 * The documents saved in a scene's folder since the scene of `video` was drawn: without them it is
 * the picture its last render drew. Undefined when they are not what changed it.
 */
async function savedSince(
  journal: Journal,
  film: { slug: string; dir: string },
  spec: BeatFilm,
  { format, beat }: Video,
  digests: Digests,
): Promise<{ beat: string; files: string[] } | undefined> {
  const drawn = drawnPictures(journal.jobs(film.slug));
  const written = sceneWritten(journal, film);
  for (const part of parts(spec)) {
    if (beat !== undefined && part.id !== beat) continue;
    const last = drawn.get(`${part.id} ${format}`);
    if (last === undefined) continue;
    const own = { ...part, roots: beatRoots(film.dir, part) };
    const inputs = pictureInputs(film.dir, spec, own, format);
    if ((await contentHash(inputs, written, digests)) === last) continue;
    const documents = inputs.entries
      .flatMap((e) => ("link" in e ? [] : [e.path]))
      .filter((p) => SAVED.test(p) && posix.basename(p) !== "beat.json")
      .slice(0, SAVED_MAX);
    for (const files of [...documents.map((d) => [d]), documents]) {
      const entries = inputs.entries.filter((e) => "link" in e || !files.includes(e.path));
      if ((await contentHash({ ...inputs, entries }, written, digests)) === last) {
        return { beat: part.id, files };
      }
    }
  }
  return undefined;
}

/** The fewest frames a second a video may show, unless the film's own rate is lower. */
const LEAST_FPS = 30;

/** A step whose gate shows videos framevise makes: its approval asks for them again. */
export const showsVideo = (stage: Stage) => {
  const { whole, beats } = places(stage);
  return judgesMade(stage) && (whole !== undefined || beats);
};

/** Whether the scene has a video in every format, as it lies now. */
const hasVideos = (dir: string, ref: BeatFilm["beats"][number], formats: readonly string[]) =>
  formats.every((f) => existsSync(join(dir, ref.dir, "renders", `${ref.id}-${f}.mp4`)));

/**
 * Of the videos `gone`, those a submit cannot do without: the whole film's, and a scene's once no
 * scene has a video in every format. A spare scene's video may simply go.
 */
export function neededVideos(dir: string, stage: Stage, gone: readonly string[]): string[] {
  const videos = gone.filter((path) => path.endsWith(".mp4"));
  const { whole, beats } = places(stage);
  if (whole) return videos.filter((path) => path.startsWith(`${whole}/`));
  if (!beats) return [];
  try {
    const { film } = readFilm(dir);
    if (!("beats" in film)) return videos;
    const formats = Object.keys(film.formats);
    return film.beats.some((ref) => hasVideos(dir, ref, formats)) ? [] : videos;
  } catch (e) {
    if (!(e instanceof RefusalError)) throw e;
    return videos;
  }
}

/** Calls `then` with what keeps the step's videos from being submitted. */
export async function withMadeMisses<T>(
  journal: Journal,
  film: { slug: string; dir: string },
  stage: Stage,
  then: (misses: Miss[]) => T,
  onRead: () => void = () => {},
  /** An approval is being made: a submit is refused while its gate waits, so none is sent to it. */
  approving = false,
): Promise<T> {
  const digests: Digests = new Map();
  for (let pass = 1; pass <= PASSES; pass++) {
    let misses: Miss[];
    let before: string;
    try {
      before = stamps(film.dir);
      misses = await judge(journal, film, stage, digests, onRead);
    } catch (e) {
      if (e instanceof Moved) continue;
      return then(failed(e, stage, approving));
    }
    if (stamps(film.dir) === before) return then(misses);
  }
  const moving = "the film kept changing while its videos were checked";
  const again = approving ? "press approve again" : `submit ${stage.id} again`;
  const miss = { message: `${moving}; ${again} once nothing writes to it` };
  unsettled.add(miss);
  return then([miss]);
}

/** Why the film could not be judged, as misses. */
function failed(e: unknown, stage: Stage, approving: boolean): Miss[] {
  if (!(e instanceof RefusalError) && typeof (e as { code?: unknown }).code !== "string") throw e;
  const own = e instanceof RefusalError ? e.body.misses : undefined;
  const then = approving ? "press approve again" : `run framevise submit ${stage.id}`;
  return (own ?? [{ message: (e as Error).message }]).map(({ message }) => {
    const miss = { message: `${message}; fix it, then ${then}` };
    return approving ? cured(miss, "in the folder") : miss;
  });
}

/** Which file each path of the film leads to and as it is now, the engine's frames left out. */
function stamps(dir: string): string {
  const lines: string[] = [];
  const walk = (folder: string) => {
    for (const name of readdirSync(join(dir, folder)).sort()) {
      const path = folder ? `${folder}/${name}` : name;
      if (path === FRAMES) continue;
      const full = join(dir, path);
      const entry = lstatSync(full, { bigint: true, throwIfNoEntry: false });
      if (!entry) continue;
      if (entry.isDirectory()) {
        walk(path);
        continue;
      }
      lines.push(`${path}\0${identity(entry)}`);
      if (!entry.isSymbolicLink()) continue;
      const to = statSync(full, { bigint: true, throwIfNoEntry: false });
      lines.push(`${readlinkSync(full)}\0${to ? identity(to) : ""}`);
    }
  };
  walk("");
  return lines.join("\n");
}

/** What lies in a folder framevise saves videos in, by its path in the film. */
function entries(dir: string, folder: string): string[] {
  try {
    const real = realpathSync(join(dir, folder));
    if (!inside(realpathSync(dir), real)) return [];
    return readdirSync(real)
      .sort()
      .flatMap((name) => (isScratch(name) ? [] : [`${folder}/${name}`]));
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return [];
    throw e;
  }
}

/**
 * The videos a step shows that framevise makes, and the folders they lie in: the grey film's, the
 * finished film's, or the beats'. `film/` shows the finished film: the grey film in it was judged
 * at its own step, and no later step can make it again.
 */
function places(stage: Stage) {
  const shows = (path: string) => stage.expects.includes(path);
  const rough = shows(`${ANIMATIC}/`);
  return {
    whole: rough
      ? ANIMATIC
      : shows(`${DELIVERABLE_RENDERS}/`) || shows("film/")
        ? DELIVERABLE_RENDERS
        : undefined,
    beats: shows("beats/"),
  };
}

async function judge(
  journal: Journal,
  film: { slug: string; dir: string },
  stage: Stage,
  digests: Digests,
  onRead: () => void,
): Promise<Miss[]> {
  const folder = readFilm(film.dir);
  const spec = folder.film;
  if (!("beats" in spec)) {
    const message = `the film is one composition, so it has no video to show: in film.json put \`beats\` in place of \`composition\`, each with a \`beat.json\` and a page, then run framevise submit ${stage.id}`;
    return [{ path: "film.json", message }];
  }
  const { whole, beats } = places(stage);
  const formats = Object.keys(spec.formats) as FormatId[];
  const wholes: Video[] = whole
    ? formats.map((format) => ({ format, path: `${whole}/${spec.id}-${format}.mp4` }))
    : [];
  const own: Video[] = beats
    ? spec.beats.flatMap((ref) =>
        formats.map((format) => ({
          format,
          beat: ref.id,
          path: posix.join(ref.dir, "renders", `${ref.id}-${format}.mp4`),
        })),
      )
    : [];
  const known = new Map([...wholes, ...own].map((v) => [v.path.toLowerCase(), v]));
  // Only a beat's own `renders/` is framevise's: the rest of its folder is the person's.
  const folders = [
    ...(whole ? [whole] : []),
    ...(beats ? spec.beats.map((ref) => posix.join(ref.dir, "renders")) : []),
  ];
  const shown = [...new Set(folders)]
    .flatMap((folder) => entries(film.dir, folder))
    .filter((path) => !stage.expects.includes(path));

  const sounding = new Map<string, string>();
  const soundNow = async (video: Video) => {
    const key = `${video.format} ${video.beat ?? ""}`;
    let hash = sounding.get(key);
    if (hash === undefined) {
      hash = (await soundOf(folder, video.beat, video.format)).hash;
      sounding.set(key, hash);
      onRead();
    }
    return hash;
  };
  /** The commands that make the video as the film is now, as this step takes them. */
  const make = async (video: Video, drawn: boolean) => {
    const only = video.beat ? ` --beat ${video.beat}` : "";
    const mix = (await soundNow(video)) === SILENT ? [] : [`framevise mix${only}`];
    const render = drawn ? [`framevise render ${video.beat ?? "all"}`] : [];
    return [...render, ...mix, `framevise assemble${only}`].join(", then ");
  };

  const misses: Miss[] = [];
  const good = new Set<string>();
  for (const path of shown) {
    // No answer may carry such a name as a path, so the sentence shows it with a mark in its place.
    if (printable(path) !== path) {
      const folder = printable(posix.dirname(path));
      const message = `a file in ${folder} has a hidden character in its name, shown here as ? in ${printable(posix.basename(path))} (a folder with its own picture gets one named Icon): rename it or move it elsewhere`;
      misses.push(cured({ message }, "in the folder"));
      continue;
    }
    const video = known.get(path.toLowerCase());
    const why = await fault(path, video);
    if (why === undefined) {
      good.add(path.toLowerCase());
      continue;
    }
    const miss = typeof why === "string" ? cured({ path, message: why }, "put back") : why;
    // One file saved beside a scene puts every format of its video out: it is told once.
    if (misses.some((m) => m.message === miss.message)) continue;
    misses.push(miss);
  }
  const there = new Set(shown.map((p) => p.toLowerCase()));
  for (const video of wholes) {
    if (there.has(video.path.toLowerCase())) continue;
    const message = `the film has no video in ${video.format} at ${video.path}: run ${await make(video, true)}`;
    misses.push(cured({ path: video.path, message }, "put back"));
  }
  // A step that shows the beats and no whole film asks for one beat, in every format.
  const complete = spec.beats
    .filter((ref) =>
      own.filter((v) => v.beat === ref.id).every((v) => good.has(v.path.toLowerCase())),
    )
    .map((ref) => ref.id);
  if (beats && !whole && complete.length > 0 && misses.length === 0) {
    const grey = await greyScenes(journal, film, digests);
    onRead();
    if (complete.every((id) => grey.has(id))) {
      const [id = ""] = complete;
      const video = own.find((v) => v.beat === id) as Video;
      const message = `scene ${id} is drawn as it was in the approved grey film, so its video does not show the hardest scene finished: put the approved look on it, then run ${await make(video, true)}`;
      misses.push({ message });
    }
  }
  if (beats && !whole && complete.length === 0 && misses.length === 0) {
    const [ref] = spec.beats;
    const id = ref?.id ?? "";
    const video = own.find((v) => !good.has(v.path.toLowerCase()) && v.beat === id) as Video;
    const message =
      `no beat has a video in every format (${formats.join(", ")}): for the beat you built, such as ` +
      `${id}, run ${await make(video, true)}`;
    misses.push({ message });
  }
  return misses;

  /** Why what lies at `path` is not to be shown to the owner; undefined when it is. */
  async function fault(path: string, video: Video | undefined): Promise<string | Miss | undefined> {
    const inFolder = (message: string) => cured({ path, message }, "in the folder");
    const file = join(film.dir, path);
    const found = await madeHere(film.dir, path, madeRecord(journal, film.slug));
    onRead();
    if (!found) {
      const what = lstatSync(file).isSymbolicLink() ? "a link" : "a folder";
      const again = video ? `, then run ${await make(video, true)}` : "";
      const message = `${path} is ${what}, and framevise puts only the videos it makes there: move it elsewhere${again}`;
      // In a video's own place, that video is what is missing.
      return video ? message : inFolder(message);
    }
    const { sha256, made } = found;
    // Only a file framevise recorded making is said to be one to delete.
    const keep = made ? "" : "move it elsewhere to keep it, then ";
    if (!video) {
      const away = made ? `delete ${path}` : "move it elsewhere";
      return inFolder(
        `${path} is no video of the film as it is now, which framevise makes under its own names: ${away}`,
      );
    }
    const sized = await sizeFault(file, path, spec as BeatFilm, video);
    if (sized !== undefined) return `${sized}: ${keep}run ${await make(video, true)}`;
    if (!made) {
      return `framevise did not make ${path}, or it was changed since: ${keep}run ${await make(video, true)}`;
    }
    // The gate's page does not serve such a file, so it is not sent to the owner either. Only of
    // framevise's own: another's second name may be the only one a person knows it by.
    if (lstatSync(file).nlink > 1) {
      return inFolder(
        `${path} is also saved somewhere else under a second name (a hard link), so framevise cannot show it. Removing the other name is enough; or else delete ${path}, then run ${await make(video, true)}`,
      );
    }
    const why = await stale(folder, video, made.from, sha256);
    if (typeof why === "object") return why;
    // A beat's own video is not asked for: one that is out of date may simply go.
    // Only a spare one: with no other scene's video there, the step would have none.
    const spare =
      video.beat !== undefined &&
      (spec as BeatFilm).beats.some(
        (ref) => ref.id !== video.beat && hasVideos(film.dir, ref, formats),
      );
    return why && spare ? `${why}, or delete ${path}` : why;
  }

  /** Why a video framevise made is no longer the film's; undefined while it is. */
  async function stale(
    { film: spec }: FilmFolder,
    video: Video,
    from: MadeFile["from"],
    sha256: string,
  ): Promise<string | Miss | undefined> {
    const { path, format, beat } = video;
    const picture = await pictureOf(journal, film, spec, format, beat, digests);
    onRead();
    // One recorded before this counted `beat.json` whole, its areas among it.
    const whole = countingBeatWhole(digests);
    if (
      from?.picture !== picture &&
      from?.picture !== (await pictureOf(journal, film, spec, format, beat, whole))
    ) {
      const saved = await savedSince(journal, film, spec as BeatFilm, video, digests);
      if (!saved) return `${path} was made from an older picture: run ${await make(video, true)}`;
      const [was, them] = saved.files.length > 1 ? ["were", "them"] : ["was", "it"];
      // A file's name may hold a newline, and the sentence stays one line.
      const files = saved.files.map(printable).join(" and ");
      const message = `${files} ${was} saved in the folder of scene ${saved.beat} after the video was made, so the video no longer counts: move ${them} out of that folder, or to keep ${them} there run ${await make(video, true)}`;
      const miss = cured({ path, message }, "in the folder");
      takenAway.add(miss);
      return miss;
    }
    const sound = await soundNow(video);
    if ((from.sound ?? SILENT) !== sound) {
      return `${path} does not have the film's sound as it is now: run ${await make(video, false)}`;
    }
    if (sound !== SILENT) {
      // A new mix of the same sound is not the one in the video until it is assembled again.
      const mix = await keptMix(journal, film.slug, film.dir, path);
      const heard = madeTogether(journal, film.slug, path, sha256);
      const held = mix?.files.every(
        (f) =>
          !f.path.startsWith(`${soundFolder(path)}/`) ||
          heard.some((h) => h.path === f.path && h.sha256 === f.sha256),
      );
      if (mix?.hash === sound && !held) {
        const only = beat ? ` --beat ${beat}` : "";
        return `${path} holds an older mix than the one kept: run framevise assemble${only}`;
      }
    }
    const provenance = { journal, slug: film.slug, lab: false };
    return staleDraw(provenance, film.dir, spec, format, beat, digests);
  }
}

/** The size and rate a video at `path` misses, naming both numbers; undefined when it keeps them. */
async function sizeFault(
  file: string,
  path: string,
  spec: BeatFilm,
  { format }: Video,
): Promise<string | undefined> {
  const size = spec.formats[format];
  if (!size) return undefined;
  const found = await probe(file).then(
    (p) => p.video,
    () => undefined,
  );
  if (!found) return `${path} is no video that can be read`;
  const least = Math.min(LEAST_FPS, spec.fps);
  if (found.w !== size.w || found.h !== size.h) {
    return `${path} is ${found.w}x${found.h} and the film's ${format} is ${size.w}x${size.h}`;
  }
  // A rate is a fraction: 29.97 is under 30.
  if (found.fps < least - 1e-6) {
    return `${path} shows ${Math.round(found.fps * 100) / 100} fps and a video of this film shows at least ${least}`;
  }
  return undefined;
}
