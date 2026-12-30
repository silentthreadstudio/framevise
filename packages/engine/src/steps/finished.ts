/**
 * What is there once the film has its last yes: `finished/` with the film under its own name, a much
 * smaller file to publish and a small one for the phone. All are of the round that got the yes, not
 * of what the team went on with, and carry the second of that yes as their time, by which a later
 * one makes them anew.
 */
import {
  chmodSync,
  constants,
  copyFileSync,
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { RoomCopy, RoomFinished } from "@framevise/spec";
import type { Film } from "../api/films.ts";
import { filmPath } from "../film/confine.ts";
import { readFilmJson } from "../film/read.ts";
import {
  type CopyInput,
  type CopySizes,
  PHONE_KIND,
  PUBLISH_KIND,
  SIZES_KIND,
  type SizesInput,
} from "../jobs/film-copy.ts";
import type { Scheduler } from "../jobs/scheduler.ts";
import type { Journal } from "../journal/index.ts";

export const FINISHED = "finished";

/** The files that are made from the film, and the job that makes each. */
const COPIES = { publish: PUBLISH_KIND, send: PHONE_KIND } as const;
type Copy = keyof typeof COPIES;
const NAMES = Object.keys(COPIES) as Copy[];

export interface FinishedOptions {
  journal: Journal;
  scheduler: () => Pick<Scheduler, "submit"> | undefined;
  log: (message: string) => void;
}

export interface Finished {
  /** Puts the files there that are not there yet. */
  make(film: Film): void;
  /** What is there; undefined while the film has no last yes. */
  of(film: Film): RoomFinished | undefined;
}

/** What this engine makes for one yes: the jobs of its copies, and what each will weigh. */
interface Making {
  busy: boolean;
  jobs: Partial<Record<Copy, string>>;
  /** Not tried again by this engine. */
  failed: Set<Copy>;
  about?: CopySizes;
}

export function openFinished({ journal, scheduler, log }: FinishedOptions): Finished {
  const makings = new Map<string, Making>();

  /** The film as it got its yes: what was shown, its names, and the second of the yes. */
  const approved = (film: Film) => {
    const gate = journal.gates(film.slug).find((g) => g.stage === "cut");
    if (!film.steps || gate?.status !== "decided" || gate.decision.verdict !== "approve") {
      return undefined;
    }
    const shown = journal.submissions(film.slug).findLast((s) => s.stage.id === "cut")?.stage.shown;
    const from = shown?.sheet.file;
    if (!from || !shown) return undefined;
    const { title } = readFilmJson(film.dir, "film.json") as { title?: unknown };
    const name = fileName(title) || film.slug;
    const at = Math.floor(Date.parse(gate.decision.at) / 1_000);
    return {
      ...{ from, at, seconds: shown.media.find(({ path }) => path === from)?.seconds },
      original: `${FINISHED}/${name}.mp4`,
      publish: `${FINISHED}/${name}, to publish.mp4`,
      send: `${FINISHED}/${name}, small.mp4`,
      key: `${film.slug} ${at}`,
    };
  };

  /** The size of `path` when it is there and of this yes. */
  const there = ({ dir }: Film, path: string, at: number): number | undefined => {
    const stat = statSync(join(dir, path), { throwIfNoEntry: false });
    return stat?.isFile() && Math.floor(stat.mtimeMs / 1_000) === at ? stat.size : undefined;
  };

  /** What the copies will weigh comes first, and then they are made, side by side. */
  const begin = async (
    jobs: Pick<Scheduler, "submit">,
    film: Film,
    making: Making,
    missing: readonly Copy[],
    { from, at, ...paths }: { from: string; at: number } & Record<Copy, string>,
  ) => {
    const { dir, slug } = film;
    const sizes: SizesInput = { dir, from };
    const measured = await jobs.submit({ film: slug, kind: SIZES_KIND, input: sizes }).done;
    if (measured.job.status === "done") making.about = measured.output as CopySizes;
    // The engine ends: the next one makes them.
    else if (measured.job.status === "cancelled") return;
    else log(`${slug}: what its files will weigh is not known: ${measured.job.reason ?? ""}`);
    await Promise.all(
      missing.map(async (copy) => {
        const input: CopyInput = { dir, from, path: paths[copy], at };
        const { id, done } = jobs.submit({ film: slug, kind: COPIES[copy], input });
        making.jobs[copy] = id;
        const { job } = await done;
        if (job.status === "done") return;
        making.failed.add(copy);
        log(`${slug}: the file to ${copy} was not made: ${job.reason ?? job.status}`);
      }),
    );
  };

  const copyOf = (film: Film, copy: Copy, path: string, one: { at: number; key: string }) => {
    const bytes = there(film, path, one.at);
    if (bytes !== undefined) return { path, bytes } satisfies RoomCopy;
    const making = makings.get(one.key);
    if (making?.failed.has(copy)) return { state: "failed" } satisfies RoomCopy;
    const about = making?.about?.[copy];
    const id = making?.jobs[copy];
    const job = id ? journal.jobs(film.slug).find((j) => j.id === id) : undefined;
    return {
      state: job && job.status !== "running" ? "waiting" : "making",
      ...(job?.progress === undefined ? {} : { done: job.progress }),
      ...(about === undefined ? {} : { about }),
    } satisfies RoomCopy;
  };

  return {
    make(film) {
      const one = approved(film);
      if (!one) return;
      const { from, at, key, original } = one;
      const { dir, slug } = film;
      const lost = !statSync(join(dir, from), { throwIfNoEntry: false })?.isFile();
      if (lost) return log(`${slug}: ${from} is gone, so its files cannot be made`);
      if (there(film, original, at) === undefined) {
        mkdirSync(filmPath(dir, FINISHED), { recursive: true });
        const temp = filmPath(dir, `${FINISHED}/.film.tmp.mp4`);
        rmSync(temp, { force: true });
        copyFileSync(filmPath(dir, from), temp, constants.COPYFILE_FICLONE);
        // The copy it is made from cannot be written; this one is his.
        chmodSync(temp, 0o644);
        utimesSync(temp, at, at);
        renameSync(temp, filmPath(dir, original));
      }
      const jobs = scheduler();
      const making = makings.get(key) ?? { busy: false, jobs: {}, failed: new Set() };
      if (!jobs || making.busy) return;
      // One that was there and is gone is made anew, and one that failed is not.
      const missing = NAMES.filter(
        (copy) => !making.failed.has(copy) && there(film, one[copy], at) === undefined,
      );
      if (missing.length === 0) return;
      makings.set(key, making);
      making.busy = true;
      void begin(jobs, film, making, missing, one)
        .catch((e: unknown) => {
          for (const copy of missing) making.failed.add(copy);
          log(`${slug}: its smaller files were not made: ${e instanceof Error ? e.message : e}`);
        })
        .finally(() => {
          making.busy = false;
        });
    },

    of(film) {
      const one = approved(film);
      const bytes = one && there(film, one.original, one.at);
      if (!one || bytes === undefined) return undefined;
      const { seconds } = one;
      const home = homedir();
      const folder = join(film.dir, FINISHED);
      return {
        folder: folder.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder,
        original: { path: one.original, bytes, ...(seconds === undefined ? {} : { seconds }) },
        publish: copyOf(film, "publish", one.publish, one),
        send: copyOf(film, "send", one.send, one),
      };
    },
  };
}

/** A title as the name of a file: what a folder cannot hold is left out. */
export const fileName = (title: unknown): string =>
  (typeof title === "string" ? title : "")
    .replace(/[/\\:\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+/, "")
    .slice(0, 80)
    .trim();
