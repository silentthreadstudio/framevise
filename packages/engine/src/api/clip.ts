/**
 * The makers' commands of a new film: a picture of a page. Each asks the lock first, starts one job
 * on the machine's one queue and answers its id; `wait` holds until it has ended and says what was
 * made, measured on the file. Size and rate come from `film.json`.
 */
import { lstatSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import {
  type Format,
  type Job,
  type Made,
  type MakeStarted,
  type MakeWaitRequest,
  type MakeWaitResponse,
  type PageRunners,
  type PictureRequest,
  RENDER_WAIT_MS,
} from "@framevise/spec";
import { filmPath, filmRelative } from "../film/confine.ts";
import { readFilm } from "../film/read.ts";
import { filmBorder } from "../jobs/page-copy.ts";
import { inRow, PICTURE_KIND, type PictureInput } from "../jobs/picture.ts";
import type { JobHandle, Scheduler } from "../jobs/scheduler.ts";
import type { Journal } from "../journal/index.ts";
import { probe } from "../media/measure.ts";
import { RefusalError } from "../process/index.ts";
import type { Film } from "./films.ts";

export interface Makers {
  picture(film: Film, request: PictureRequest): MakeStarted;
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
}: {
  journal: Journal;
  scheduler: Scheduler;
}): Makers {
  const runs = new Map<string, Run>();

  /** Refuses a job that the film's open step does not have. */
  const open = (film: Film, kind: string) => {
    if (!film.steps) {
      throw new RefusalError({
        error: "bad_request",
        message: `${film.slug} was begun with an earlier framevise, which has other commands: run framevise next`,
      });
    }
    film.process.checkJob(kind);
  };

  /** Follows a job to its end: `made` says what a done one left. */
  const follow = (
    film: Film,
    handle: JobHandle,
    made: (output: unknown) => Promise<{ made: Made; lines: string[] }>,
  ): MakeStarted => {
    const ended = handle.done.then(async ({ job, output }): Promise<MakeWaitResponse> => {
      if (job.status !== "done") return unmade(job);
      try {
        return { status: "done", ...(await made(output)) };
      } catch (e) {
        return { status: "failed", message: messageOf(e) };
      }
    });
    runs.set(handle.id, { film: film.slug, ended });
    const [oldest] = runs.keys();
    if (runs.size > KEPT && oldest !== undefined) runs.delete(oldest);
    return { job: handle.id };
  };

  return {
    picture(film, { folder, page: typed, out, seconds }) {
      open(film, "picture");
      const page = pageOf(film, folder, typed);
      const path = outOf(film, folder, out, ".png");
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

/** What is said of a job that made nothing. */
function unmade({ status, reason }: Job): MakeWaitResponse {
  if (status === "cancelled") return { status, message: "It was stopped, and nothing was made." };
  return { status: "failed", message: reason ?? "It was not made, and no reason is known." };
}
