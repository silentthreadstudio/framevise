/**
 * The makers' commands of a new film: a picture of a page, a clip of it with its sound, and a
 * spoken line. Each asks the lock first, starts one job
 * on the machine's one queue and answers its id; `wait` holds until it has ended and says what was
 * made, measured on the file. Size and rate come from `film.json`.
 */
import { randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
} from "node:fs";
import { dirname, extname, resolve, sep } from "node:path";
import {
  type ClipRequest,
  type Format,
  type Job,
  type Made,
  type MakeStarted,
  type MakeWaitRequest,
  type MakeWaitResponse,
  type PageRunners,
  type PictureRequest,
  RENDER_WAIT_MS,
  type SayRequest,
} from "@framevise/spec";
import { parseWords } from "../cues/index.ts";
import { filmPath, filmRelative } from "../film/confine.ts";
import { readFilm, readFilmJson } from "../film/read.ts";
import { clipJob } from "../jobs/clip.ts";
import {
  cannotSpeak,
  installHelp,
  type LocalVoiceInput,
  type LocalVoiceOptions,
  pendingRow,
  takeFolder,
  usedKeys,
  VOICE_KIND,
} from "../jobs/local-voice.ts";
import { AUDIO_WORKER } from "../jobs/mix.ts";
import { filmBorder } from "../jobs/page-copy.ts";
import type { PageFilmInput, PageFilmOutput } from "../jobs/page-film.ts";
import { inRow, PICTURE_KIND, type PictureInput } from "../jobs/picture.ts";
import type { JobHandle, Scheduler } from "../jobs/scheduler.ts";
import type { Journal } from "../journal/index.ts";
import { probe } from "../media/measure.ts";
import { RefusalError } from "../process/index.ts";
import { sceneLine } from "../steps/growing.ts";
import { heard } from "../steps/heard.ts";
import type { Making } from "../steps/making.ts";
import type { Film } from "./films.ts";

export interface Makers {
  picture(film: Film, request: PictureRequest): MakeStarted;
  clip(film: Film, request: ClipRequest): Promise<MakeStarted>;
  say(film: Film, request: SayRequest): MakeStarted;
  /** Holds until the job has ended, at most as long as asked. */
  wait(film: Film, request: MakeWaitRequest): Promise<MakeWaitResponse>;
}

/** The ended jobs whose answer is kept, for a command that asks again. */
const KEPT = 50;

const refuse = (message: string) => new RefusalError({ error: "validation", message });
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A length or a second as a person reads it. */
const short = (n: number) => String(Number(n.toFixed(2)));

/** The path in the film of `typed`, a file as it was named from `folder` or from the film's own. */
function named(film: Film, folder: string, typed: string): string {
  for (const from of [folder, film.dir]) {
    const path = filmRelative(film.dir, resolve(from, typed));
    if (path !== "" && path !== ".." && !path.startsWith(`..${sep}`)) return path;
  }
  throw refuse(`${typed} is not in the folder of the video, ${film.dir}: name a file in it`);
}

/** The film's folders no maker writes in, and why. */
const TAKEN: Record<string, string> = {
  show: "show/ belongs to the Director",
  shown: "shown/ holds what the user was shown",
  finished: "finished/ holds the film once it has its yes",
  ".fv": ".fv/ is framevise's own",
};

/** Where a file a maker asks for goes. */
function outOf(film: Film, folder: string, typed: string, ending: string): string {
  const path = named(film, folder, typed);
  if (extname(path).toLowerCase() !== ending) {
    throw refuse(`${typed} has to end in ${ending}: write ${typed.replace(/\.\w+$/, "")}${ending}`);
  }
  const why = TAKEN[path.split(sep)[0] ?? ""];
  if (why) throw refuse(`${path} cannot be written: ${why}. Put it in tests/ or film/`);
  if (lstatSync(filmPath(film.dir, path), { throwIfNoEntry: false })?.isDirectory()) {
    throw refuse(`${path} is a folder: give the file another name`);
  }
  return path;
}

function pageOf(film: Film, folder: string, typed: string): string {
  const path = named(film, folder, typed);
  if (!lstatSync(resolve(film.dir, path), { throwIfNoEntry: false })?.isFile()) {
    throw refuse(
      `There is no page ${path} in ${film.dir}. Write it first, or give its right name.`,
    );
  }
  if (!/\.html?$/i.test(path)) {
    throw refuse(`${path} is no page: name the .html file that sets window.ready and window.draw`);
  }
  return path;
}

/** The size, rate and engine of the film's pages. */
function sizeOf(film: Film): Pick<Format, "w" | "h"> & { fps: number; runners: PageRunners } {
  const { formats, fps, runners } = readFilm(film.dir).film;
  const [format] = Object.values(formats);
  if (!format || !("page" in runners)) {
    throw refuse(`${film.slug} has no pages that framevise draws: see film.json, "runners"`);
  }
  return { w: format.w, h: format.h, fps, runners };
}

interface Run {
  film: string;
  ended: Promise<MakeWaitResponse>;
}

export function createMakers({
  journal,
  scheduler,
  voice: speaking = {},
  making,
}: {
  journal: Journal;
  scheduler: Scheduler;
  /** How the local voice is run. */
  voice?: LocalVoiceOptions | undefined;
  /** Counts the seconds of the whole film while it is made. */
  making?: Making | undefined;
}): Makers {
  const runs = new Map<string, Run>();

  /** Refuses a job that the film's open step does not have. */
  const open = (film: Film, kind: string, path: string) => {
    if (!film.steps) {
      throw new RefusalError({
        error: "bad_request",
        message: `${film.slug} was begun with an earlier framevise, which has other commands: run framevise next`,
      });
    }
    film.process.checkJob(kind, path);
  };

  /** Follows a job to its end: `made` says what a done one left. */
  const follow = (
    film: Film,
    handle: JobHandle,
    made: (output: unknown) => Promise<{ made: Made; lines: string[] }>,
    /** Removes what the job worked with. */
    clear: () => void = () => {},
    /** Why it failed, in words for a maker. */
    said: (reason: string | undefined) => string | undefined = (reason) => reason,
  ): MakeStarted => {
    const ended = handle.done.then(async ({ job, output }): Promise<MakeWaitResponse> => {
      try {
        if (job.status !== "done") return unmade({ ...job, reason: said(job.reason) });
        const done = await made(output);
        // The step on screen may wait for it.
        await film.steps?.fill();
        return { status: "done", ...done };
      } catch (e) {
        return { status: "failed", message: messageOf(e) };
      } finally {
        clear();
      }
    });
    runs.set(handle.id, { film: film.slug, ended });
    const [oldest] = runs.keys();
    if (runs.size > KEPT && oldest !== undefined) runs.delete(oldest);
    return { job: handle.id };
  };

  return {
    picture(film, { folder, page: typed, out, seconds }) {
      const path = outOf(film, folder, out, ".png");
      open(film, "picture", path);
      const page = pageOf(film, folder, typed);
      const { w, h, fps, runners } = sizeOf(film);
      const border = filmBorder(film.dir);
      const input: PictureInput = { film: border, page, runners, w, h, fps, seconds, path };
      const handle = scheduler.submit({ film: film.slug, kind: PICTURE_KIND, input });
      return follow(film, handle, async () => {
        const { video } = await probe(filmPath(film.dir, path));
        const size = video ? { w: video.w, h: video.h } : {};
        const across = inRow(seconds.length, { w, h });
        const order = across < seconds.length ? ", from left to right, then down" : "";
        const what =
          seconds.length === 1
            ? `second ${seconds.map(short).join("")}`
            : `a strip of the seconds ${seconds.map(short).join(", ")}${order}`;
        return {
          made: { path, ...size },
          lines: [`${path}: ${what}, ${video?.w} x ${video?.h} pixels.`],
        };
      });
    },

    async clip(film, { folder, page: typed, out, from, to, sound: heardAt, draft, anew }) {
      const path = outOf(film, folder, out, ".mp4");
      open(film, "clip", path);
      const page = pageOf(film, folder, typed);
      const sound = heardAt === undefined ? undefined : named(film, folder, heardAt);
      if (sound && !lstatSync(resolve(film.dir, sound), { throwIfNoEntry: false })?.isFile()) {
        throw refuse(
          `There is no sound ${sound} in ${film.dir}. Make it first, or give its right name.`,
        );
      }
      const size = sizeOf(film);
      const { kind, input } = await clipJob({
        ...{ film: filmBorder(film.dir), page, from, to, path, ...size },
        ...(sound === undefined ? {} : { sound: { path: sound, from } }),
        ...(draft ? { draft } : {}),
        ...(anew ? { anew } : {}),
      }).catch((e) => {
        throw refuse(messageOf(e));
      });
      const length = sound && (await probe(filmPath(film.dir, sound))).duration;
      // Asked again: the user may have been shown the step while the sound was looked at.
      open(film, "clip", path);
      const whole: PageFilmInput = { ...input, project: film.dir, composition: page };
      const handle = scheduler.submit({ film: film.slug, kind, input: whole });
      // Of the whole film, not of a piece of it, a scene or a draft to look at.
      const all = /^film\/(?!scenes\/)/.test(path) && from === 0 && !draft;
      if (all && film.steps?.now().step === "cut") making?.begins(film.slug, handle.id, to);
      return follow(film, handle, async (output) => {
        const { notes, fps, again, unseen } = output as PageFilmOutput;
        const file = filmPath(film.dir, path);
        const { video, audio, duration } = await probe(file);
        const { silent, lines } = audio
          ? await heard(file, duration)
          : { silent: false, lines: [] };
        const wide = video ? { w: video.w, h: video.h } : {};
        const grows = film.steps?.growing();
        const scene = grows && sceneLine(grows, path, duration);
        return {
          made: { path, ...wide, seconds: duration },
          lines: [
            `${path}: ${short(duration)} s, second ${short(from)} to ${short(to)} of ${page}, ` +
              `${video?.w} x ${video?.h} at ${fps} pictures a second` +
              `${draft ? ", a draft" : ""}${audio ? "" : ", without sound"}.`,
            ...(scene ? [scene] : []),
            ...(unseen ? [UNSEEN] : filmedAgain(again, to - from)),
            ...(silent ? [`Its sound is silent from start to end: look at ${sound}.`] : []),
            ...lines.map((line) => `Sound: ${line}`),
            ...(length && length < to - 1 / fps
              ? [`${sound} ends at second ${short(length)}: the rest of the clip is silent.`]
              : []),
            ...notes,
          ],
        };
      });
    },

    say(film, { folder, out, text, voice = "af_heart", spoken }) {
      const path = outOf(film, folder, out, ".wav");
      open(film, "say", path);
      const why = cannotSpeak(speaking);
      if (why !== undefined) throw refuse(noVoice(why, speaking));
      const used = usedKeys([text], spoken ?? {});
      const idle = Object.keys(spoken ?? {}).find((word) => !used.has(word));
      if (idle !== undefined) {
        throw refuse(
          `The text does not hold ${JSON.stringify(idle)}: write it in --as as it stands in the text.`,
        );
      }
      const take = `say-${randomBytes(4).toString("hex")}`;
      const input: LocalVoiceInput = {
        ...{ dir: film.dir, take, lines: [text], voice, speed: 1, settings: take },
        ...(spoken === undefined ? {} : { spoken }),
      };
      const handle = scheduler.submit({ film: film.slug, kind: VOICE_KIND, input });
      const own = takeFolder(take);
      const clear = () => {
        rmSync(filmPath(film.dir, own), { recursive: true, force: true });
        rmSync(filmPath(film.dir, pendingRow(take)), { force: true });
        const folder = filmPath(film.dir, dirname(own));
        if (existsSync(folder) && readdirSync(folder).length === 0) rmdirSync(folder);
      };
      return follow(
        film,
        handle,
        async () => {
          const words = parseWords(readFilmJson(film.dir, `${own}/words.json`));
          mkdirSync(filmPath(film.dir, dirname(path)), { recursive: true });
          renameSync(filmPath(film.dir, `${own}/take.wav`), filmPath(film.dir, path));
          const { duration } = await probe(filmPath(film.dir, path));
          const times = words.map((w) => `${w.text} ${short(w.start)}`).join(", ");
          return {
            made: { path, seconds: duration },
            lines: [
              `${path}: ${short(duration)} s, the voice ${voice}.`,
              `Each word and its second: ${times}`,
              "Nobody has heard it yet: let the user listen.",
            ],
          };
        },
        clear,
        (reason) => reason && inSay(noVoice(reason, speaking), out, voice),
      );
    },

    async wait(film, { job: id, maxMs }) {
      const run = runs.get(id);
      const job = journal.jobs(film.slug).find((j) => j.id === id);
      if (run?.film !== film.slug) {
        // Its engine has ended since, and the job with it.
        if (job && job.status !== "done") return unmade(job);
        throw new RefusalError({
          error: "not_found",
          message: "The work is over and its answer is gone. Look for the file, or make it again.",
        });
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const held = new Promise<undefined>((come) => {
        timer = setTimeout(
          () => come(undefined),
          Math.min(maxMs ?? RENDER_WAIT_MS, RENDER_WAIT_MS),
        );
      });
      const ended = await Promise.race([run.ended, held]);
      clearTimeout(timer);
      if (ended) return ended;
      const now = journal.jobs(film.slug).find((j) => j.id === id);
      return {
        status: "pending",
        ...(now?.progress === undefined ? {} : { progress: now.progress }),
        ...(now?.reason === undefined ? {} : { reason: now.reason }),
      };
    },
  };
}

/** What is said where a change was looked for and not found: it may be too small or too short. */
const UNSEEN =
  "Files of the page changed, but its pictures look the same, so none was filmed: if you changed " +
  "something small or short, make the clip again with --anew.";

/** Which seconds of a clip of `seconds` were filmed, where a part of it was there already. */
function filmedAgain(again: PageFilmOutput["again"], seconds: number): string[] {
  if (!again) return [];
  if (again.length === 0) return ["No picture was filmed: they are all as they were."];
  const filmed = again.reduce((sum, { from, to }) => sum + to - from, 0);
  if (filmed > seconds - 1e-6) return ["Filmed all of it again."];
  const which = again.map(({ from, to }) => `${short(from)} to ${short(to)}`).join(", ");
  return [`Filmed ${which} again, the rest is as it was.`];
}

/** Why the voice cannot speak; one that is not installed needs the user, and says so. */
function noVoice(why: string, { worker = AUDIO_WORKER }: LocalVoiceOptions): string {
  if (!/not installed|install group|fetch-models/.test(why)) {
    return why.replace("framevise job run voice", "framevise say");
  }
  return `The free English voice is not installed, and nothing was downloaded. Ask the user first; ${installHelp(worker)}`;
}

/** Why a text was not spoken, with the command that gives a refused word its sound. */
function inSay(why: string, out: string, voice: string): string {
  const refused = [
    ...why.matchAll(/(?<!\()the word (?:'([^']+)'|"([^"]+)") (?:would be silent|cannot be)/g),
  ]
    .map(([, plain, quoted]) => plain ?? quoted ?? "")
    .filter((word) => /[\p{L}\d]/u.test(word));
  const shell = (arg: string) => `'${arg.replaceAll("'", "'\\''")}'`;
  const sounds = refused.map((word) => `--as ${shell(`${word}=<how it sounds>`)}`).join(" ");
  const command = `framevise say "<the same text>" ${shell(out)} --voice ${voice} ${sounds}`;
  // A sound written as no English word: the voice cannot read it either.
  const unread = /the spoken form .* cannot be said \(/.test(why)
    ? ". A sound is common English words, as in --as 'nginx=engine X'"
    : "";
  const told = why
    .replace(
      "give its spoken form in input.spoken",
      () => `say how it sounds in common English words, as in 'nginx=engine X': ${command}`,
    )
    .replace(/\{"([^"]+)": "([^"]+)"\}/g, (_, word, form) => `--as '${word}=${form}'`)
    .replace("in input.spoken, give", "with --as, give")
    .replaceAll("input.spoken", "--as")
    .replaceAll("in the script", "in the text");
  return told + unread;
}

/** What is said of a job that made nothing. */
function unmade({
  status,
  reason,
}: Pick<Job, "status"> & { reason?: string | undefined }): MakeWaitResponse {
  if (status === "cancelled") return { status, message: "It was stopped, and nothing was made." };
  return { status: "failed", message: reason ?? "It was not made, and no reason is known." };
}
