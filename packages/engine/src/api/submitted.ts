/**
 * What a submit judges of the videos a step shows, in a new film: each is one framevise made, of
 * the film as it is now, at the film's size and rate, and every format has one. A step that may
 * assemble is judged; which of its videos, its `expects` say.
 *
 * Hashing takes time and gives way, so the film is stamped before it and looked at again after:
 * a file that moved meanwhile is read again, and `then` follows the last look with nothing between.
 */
import { lstatSync, readdirSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import type { BeatFilm, FormatId, MadeFile, Miss, Stage } from "@framevise/spec";
import { inside } from "../film/confine.ts";
import { ANIMATIC, DELIVERABLE_RENDERS } from "../film/fingerprint.ts";
import { keptMix, madeRecord, madeTogether, pictureOf, recordOf, staleDraw } from "../film/made.ts";
import { type Digests, FRAMES, fileDigest, identity, Moved, PASSES } from "../film/picture.ts";
import { type FilmFolder, readFilm } from "../film/read.ts";
import { ASSEMBLE_KIND } from "../jobs/assemble.ts";
import type { Journal } from "../journal/index.ts";
import { probe } from "../media/measure.ts";
import { SILENT, soundFolder, soundOf } from "../media/sound.ts";
import { RefusalError } from "../process/index.ts";

/** A step whose submit judges videos: one that may make them. */
export const judgesMade = (stage: Stage) => stage.allowedJobs.includes(ASSEMBLE_KIND);

/** A video by its place: of the whole film, or of one beat. */
interface Video {
  path: string;
  format: FormatId;
  beat?: string;
}

const VIDEO = /\.(?:mp4|m4v|mov|webm|mkv|avi|ogv|mpe?g|gif)$/i;
/** What `assemble` writes beside a video while it encodes; never shown as one. */
const TEMPORARY = /^\..+\.[0-9a-f-]{36}\.tmp\.mp4$/;
/** The fewest frames a second a video may show, unless the film's own rate is lower. */
const LEAST_FPS = 30;

/** Calls `then` with what keeps the step's videos from being submitted. */
export async function withMadeMisses<T>(
  journal: Journal,
  film: { slug: string; dir: string },
  stage: Stage,
  then: (misses: Miss[]) => T,
  onRead: () => void = () => {},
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
      return then(failed(e, stage));
    }
    if (stamps(film.dir) === before) return then(misses);
  }
  const moving = "the film kept changing while its videos were checked";
  return then([{ message: `${moving}; submit ${stage.id} again once nothing writes to it` }]);
}

/** Why the film could not be judged, as misses. */
function failed(e: unknown, stage: Stage): Miss[] {
  if (!(e instanceof RefusalError) && typeof (e as { code?: unknown }).code !== "string") throw e;
  const own = e instanceof RefusalError ? e.body.misses : undefined;
  return (own ?? [{ message: (e as Error).message }]).map(({ message }) => ({
    message: `${message}; fix it, then run framevise submit ${stage.id}`,
  }));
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

/** The videos under `folder` of the film, links followed while they stay inside it. */
function videosUnder(dir: string, folder: string, keep: (path: string) => boolean): string[] {
  const root = realpathSync(dir);
  const found: string[] = [];
  const seen = new Set<string>();
  const walk = (at: string) => {
    let real: string;
    try {
      real = realpathSync(join(dir, at));
    } catch {
      return;
    }
    if (!inside(root, real)) return;
    if (!statSync(real).isDirectory()) {
      const name = posix.basename(at);
      if (VIDEO.test(name) && !name.startsWith("._") && !TEMPORARY.test(name) && keep(at)) {
        found.push(at);
      }
      return;
    }
    if (seen.has(real)) return;
    seen.add(real);
    for (const name of readdirSync(real).sort()) walk(`${at}/${name}`);
  };
  walk(folder);
  return found;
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
  const rendered = (path: string) => path.split("/").includes("renders");
  const shown = [
    ...new Set([
      ...(whole ? videosUnder(film.dir, whole, () => true) : []),
      ...(beats ? videosUnder(film.dir, "beats", rendered) : []),
      // A beat may keep its folder outside `beats/`: its videos are judged and counted all the same.
      ...own.flatMap((v) =>
        videosUnder(
          film.dir,
          posix.dirname(v.path),
          (p) => p.toLowerCase() === v.path.toLowerCase(),
        ),
      ),
    ]),
  ];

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
    const video = known.get(path.toLowerCase());
    const why = await fault(path, video);
    if (why === undefined) good.add(path.toLowerCase());
    else misses.push({ path, message: why });
  }
  const there = new Set(shown.map((p) => p.toLowerCase()));
  for (const video of wholes) {
    if (there.has(video.path.toLowerCase())) continue;
    const message = `the film has no video in ${video.format} at ${video.path}: run ${await make(video, true)}`;
    misses.push({ path: video.path, message });
  }
  // A step that shows the beats and no whole film asks for one beat, in every format.
  const complete = spec.beats.some((ref) =>
    own.filter((v) => v.beat === ref.id).every((v) => good.has(v.path.toLowerCase())),
  );
  if (beats && !whole && !complete && misses.length === 0) {
    const [ref] = spec.beats;
    const id = ref?.id ?? "";
    const video = own.find((v) => !good.has(v.path.toLowerCase()) && v.beat === id) as Video;
    const message =
      `no beat has a video in every format (${formats.join(", ")}): for the beat you built, such as ` +
      `${id}, run ${await make(video, true)}`;
    misses.push({ message });
  }
  return misses;

  /** Why the video at `path` is not one to show the owner; undefined when it is. */
  async function fault(path: string, video: Video | undefined): Promise<string | undefined> {
    const file = join(film.dir, path);
    const sized = await sizeFault(file, path, spec as BeatFilm, video);
    if (sized !== undefined) {
      return `${sized}: ${video ? `run ${await make(video, true)}` : `delete ${path}`}`;
    }
    if (!video) {
      return `${path} is no video of the film as it is now, which framevise makes under its own names: delete ${path}`;
    }
    const stat = statSync(file, { bigint: true });
    const sha256 = await fileDigest(file, identity(stat));
    onRead();
    const made = recordOf(madeRecord(journal, film.slug), video.path, sha256);
    if (!made) {
      return `framevise did not make ${path}, or it was changed since: run ${await make(video, true)}, or delete ${path}`;
    }
    const why = await stale(folder, video, made.from, sha256);
    // A beat's own video is not asked for: one that is out of date may simply go.
    return why && video.beat ? `${why}, or delete ${path}` : why;
  }

  /** Why a video framevise made is no longer the film's; undefined while it is. */
  async function stale(
    { film: spec }: FilmFolder,
    video: Video,
    from: MadeFile["from"],
    sha256: string,
  ): Promise<string | undefined> {
    const { path, format, beat } = video;
    const picture = await pictureOf(journal, film, spec, format, beat, digests);
    onRead();
    if (from?.picture !== picture) {
      return `${path} was made from an older picture: run ${await make(video, true)}`;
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
  video: Video | undefined,
): Promise<string | undefined> {
  const format =
    video?.format ?? (Object.keys(spec.formats) as FormatId[]).find((f) => path.includes(f));
  const size = format && spec.formats[format];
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
