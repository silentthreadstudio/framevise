/**
 * What is there once the film has its last yes: `finished/` with the film under its own name and a
 * small copy for the phone. Both are of the round that got the yes, not of what the team went on
 * with, and both carry the second of that yes as their time, by which a later one makes them anew.
 */
import { execFile } from "node:child_process";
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
import { promisify } from "node:util";
import type { RoomFinished } from "@framevise/spec";
import type { Film } from "../api/films.ts";
import { filmPath } from "../film/confine.ts";
import { readFilmJson } from "../film/read.ts";
import { PHONE_KIND, type PhoneInput } from "../jobs/phone-copy.ts";
import type { Scheduler } from "../jobs/scheduler.ts";
import type { Journal } from "../journal/index.ts";
import { RefusalError } from "../process/refusal.ts";

export const FINISHED = "finished";

export interface FinishedOptions {
  journal: Journal;
  scheduler: () => Pick<Scheduler, "submit"> | undefined;
  log: (message: string) => void;
  /** Shows a file in the Finder; a test stands in for it. */
  reveal?: ((file: string) => Promise<void>) | undefined;
}

export interface Finished {
  /** Puts the files there that are not there yet. */
  make(film: Film): void;
  /** What is there; undefined while the film has no last yes. */
  of(film: Film): RoomFinished | undefined;
  reveal(film: Film, what: "film" | "phone"): Promise<void>;
}

const inFinder = async (file: string) => {
  await promisify(execFile)("open", ["-R", file]);
};

export function openFinished({ journal, scheduler, log, reveal }: FinishedOptions): Finished {
  /** The copies asked for by this engine: `making`, or `failed`, which is not tried again. */
  const phones = new Map<string, "making" | "failed">();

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
      film: `${FINISHED}/${name}.mp4`,
      phone: `${FINISHED}/${name}, small.mp4`,
      key: `${film.slug} ${at}`,
    };
  };

  /** The size of `path` when it is there and of this yes. */
  const there = ({ dir }: Film, path: string, at: number): number | undefined => {
    const stat = statSync(join(dir, path), { throwIfNoEntry: false });
    return stat?.isFile() && Math.floor(stat.mtimeMs / 1_000) === at ? stat.size : undefined;
  };

  return {
    make(film) {
      const one = approved(film);
      if (!one) return;
      const { from, at, key } = one;
      const { dir, slug } = film;
      const lost = !statSync(join(dir, from), { throwIfNoEntry: false })?.isFile();
      if (lost) return log(`${slug}: ${from} is gone, so its files cannot be made`);
      if (there(film, one.film, at) === undefined) {
        mkdirSync(filmPath(dir, FINISHED), { recursive: true });
        const temp = filmPath(dir, `${FINISHED}/.film.tmp.mp4`);
        rmSync(temp, { force: true });
        copyFileSync(filmPath(dir, from), temp, constants.COPYFILE_FICLONE);
        // The copy it is made from cannot be written; this one is his.
        chmodSync(temp, 0o644);
        utimesSync(temp, at, at);
        renameSync(temp, filmPath(dir, one.film));
      }
      const jobs = scheduler();
      if (!jobs || phones.has(key) || there(film, one.phone, at) !== undefined) return;
      const input: PhoneInput = { dir, from, path: one.phone, at };
      phones.set(key, "making");
      const { done } = jobs.submit({ film: slug, kind: PHONE_KIND, input });
      void done.then(({ job }) => {
        if (job.status === "done") phones.delete(key);
        else {
          phones.set(key, "failed");
          log(`${slug}: the small copy was not made: ${job.reason ?? job.status}`);
        }
      });
    },

    of(film) {
      const one = approved(film);
      const bytes = one && there(film, one.film, one.at);
      if (!one || bytes === undefined) return undefined;
      const { at, seconds } = one;
      const small = there(film, one.phone, at);
      const home = homedir();
      const folder = join(film.dir, FINISHED);
      return {
        folder: folder.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder,
        film: { path: one.film, bytes, ...(seconds === undefined ? {} : { seconds }) },
        phone:
          small === undefined
            ? (phones.get(one.key) ?? "making")
            : { path: one.phone, bytes: small },
      };
    },

    async reveal(film, what) {
      const one = approved(film);
      if (!one || there(film, one[what], one.at) === undefined) {
        throw new RefusalError({
          error: "not_found",
          message: "The file is not there any more. Open the film again, and it is made anew.",
        });
      }
      await (reveal ?? inFinder)(filmPath(film.dir, one[what]));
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
