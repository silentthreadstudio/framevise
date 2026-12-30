/**
 * The copies of a finished film that carry a watermark or end with the outro: what is chosen, which
 * file each choice is, and the jobs that make them. One is made only when somebody asks for it, and
 * the same choices are never made twice.
 */
import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ExportAdds,
  type ExportAddsAsked,
  type RoomCopy,
  type RoomExport,
  WatermarkDesign,
} from "@framevise/spec";
import { type AddedTo, LOOKS_KIND, looksOf } from "../jobs/film-adds.ts";
import { type CopyInput, PHONE_KIND, PUBLISH_KIND } from "../jobs/film-copy.ts";
import type { JobHandle, Scheduler } from "../jobs/scheduler.ts";
import type { Journal } from "../journal/index.ts";
import { OUTRO_SECONDS } from "./outro.ts";

export type Copy = "publish" | "send";
const KINDS = { publish: PUBLISH_KIND, send: PHONE_KIND } as const;

/** A film with its last yes, and the name of its files. */
export interface Approved extends AddedTo {
  slug: string;
  /** The path its files begin with: `finished/<title>`. */
  name: string;
}

/** What the app offers someone who never chose: there it is seen before it is exported. */
const OFFERED: ExportAdds = { watermark: "moving", corner: "auto", outro: true };
/** The command puts nothing on a film that nobody asked for. */
const NOTHING: ExportAdds = { watermark: "none", corner: "auto", outro: false };

export const carries = ({ watermark, outro }: ExportAdds): boolean => watermark !== "none" || outro;

/** What each copy is called; one with a watermark or an outro says so in its name. */
export function copyPath(name: string, copy: Copy, adds: ExportAdds = NOTHING): string {
  const { watermark, corner, outro } = adds;
  const place = corner === "auto" ? "" : ` ${corner.replace("-", " ")}`;
  const carried = [
    ...(watermark === "none" ? [] : [`${watermark} watermark${place}`]),
    ...(outro ? ["outro"] : []),
  ];
  const suffix = carried.length > 0 ? ` with ${carried.join(" and ")}` : "";
  return `${name}, ${copy === "publish" ? "to publish" : "small"}${suffix}.mp4`;
}

const COPIES = Object.keys(KINDS) as Copy[];
const everyChoice = (): ExportAdds[] =>
  ExportAdds.shape.watermark.options.flatMap((watermark) =>
    ExportAdds.shape.corner.options.flatMap((corner) =>
      [true, false].map((outro) => ({ watermark, corner, outro })),
    ),
  );

/** The size of a file that is there and carries the second of this yes. */
export function sizeAt(dir: string, path: string, at: number): number | undefined {
  const stat = statSync(join(dir, path), { throwIfNoEntry: false });
  return stat?.isFile() && Math.floor(stat.mtimeMs / 1_000) === at ? stat.size : undefined;
}

export interface ExportsOptions {
  /** The engine home, which keeps what was chosen for the next film. */
  home: string;
  journal: Pick<Journal, "jobs">;
  scheduler: () => Pick<Scheduler, "submit"> | undefined;
  log: (message: string) => void;
}

/** One that was begun; `why` once it came to nothing. */
interface Begun {
  handle: JobHandle;
  why?: string;
}

export type Exports = ReturnType<typeof openExports>;

export function openExports({ home, journal, scheduler, log }: ExportsOptions) {
  const file = join(home, "export.json");
  const begun = new Map<string, Begun>();
  const keyOf = ({ slug, at }: Approved, what: string) => `${slug} ${at} ${what}`;

  const kept = (): ExportAdds | undefined => {
    try {
      return ExportAdds.safeParse(JSON.parse(readFileSync(file, "utf8"))).data;
    } catch {
      return undefined;
    }
  };
  const keep = (adds: ExportAdds) => {
    try {
      writeFileSync(`${file}.tmp`, `${JSON.stringify(adds)}\n`, { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    } catch (e) {
      log(`what was chosen for the export is not kept: ${e instanceof Error ? e.message : e}`);
    }
  };

  /** Submits a job where none of this key is under way. */
  const begin = (film: Approved, what: string, kind: string, input: unknown) => {
    const key = keyOf(film, what);
    const now = begun.get(key);
    const jobs = scheduler();
    if (!jobs || (now && now.why === undefined)) return;
    const one: Begun = { handle: jobs.submit({ film: film.slug, kind, input }) };
    begun.set(key, one);
    void one.handle.done.then(({ job }) => {
      if (job.status === "done") begun.delete(key);
      else one.why = job.status === "cancelled" ? "It was stopped." : (job.reason ?? job.status);
      if (one.why && job.status !== "cancelled") log(`${film.slug}: ${what}: ${one.why}`);
    });
  };
  const stateOf = (film: Approved, what: string) => {
    const one = begun.get(keyOf(film, what));
    if (!one) return undefined;
    if (one.why !== undefined) return { state: "failed" as const, why: one.why };
    const job = journal.jobs(film.slug).find(({ id }) => id === one.handle.id);
    return {
      state: job?.status === "running" ? ("making" as const) : ("waiting" as const),
      ...(job?.progress === undefined ? {} : { done: job.progress }),
    };
  };

  const looks = (film: Approved, { corner }: ExportAdds, again: boolean): RoomExport["looks"] => {
    const there = looksOf(film, corner);
    if (there) {
      return { marks: there.marks, outro: { path: there.outro, seconds: OUTRO_SECONDS } };
    }
    const what = `the looks in ${corner}`;
    const state = stateOf(film, what)?.state;
    if (!state || (again && state === "failed")) {
      const { dir, from, at } = film;
      begin(film, what, LOOKS_KIND, { dir, from, at, corner });
    }
    return stateOf(film, what) ?? { state: "waiting" };
  };

  return {
    /** What the command puts on a film where it was told this much, and whether that was kept. */
    asked(adds: ExportAddsAsked): { adds: ExportAdds; kept: boolean } {
      const all = ExportAdds.parse({ ...(kept() ?? NOTHING), ...adds });
      return { adds: all, kept: Object.keys(adds).length === 0 && carries(all) };
    },
    keep,

    /** One copy with these choices, as it stands. `plain` is the same copy without any. */
    copyOf(film: Approved, copy: Copy, adds: ExportAdds, plain: RoomCopy): RoomCopy {
      if (!carries(adds)) return plain;
      const path = copyPath(film.name, copy, adds);
      const bytes = sizeAt(film.dir, path, film.at);
      if (bytes !== undefined) return { path, bytes };
      const about = "path" in plain ? plain.bytes : plain.about;
      return {
        ...(stateOf(film, path) ?? { state: "unmade" }),
        ...(about === undefined ? {} : { about }),
      };
    },
    make(film: Approved, copy: Copy, adds: ExportAdds): void {
      if (!carries(adds)) return;
      const { dir, from, at } = film;
      const path = copyPath(film.name, copy, adds);
      if (sizeAt(dir, path, at) !== undefined) return;
      const input: CopyInput = { dir, from, path, at, adds };
      begin(film, path, KINDS[copy], input);
    },
    async stop(film: Approved, copy: Copy, adds: ExportAdds): Promise<void> {
      const { handle } = begun.get(keyOf(film, copyPath(film.name, copy, adds))) ?? {};
      handle?.cancel();
      await handle?.done;
    },

    /** What the app's page shows; it begins what is to be seen, and `again` after that failed. */
    page(film: Approved, again = false): Omit<RoomExport, Copy | "seconds"> {
      const before = kept();
      const chosen = before ?? OFFERED;
      return {
        watermarks: [...WatermarkDesign.options],
        corners: [...ExportAdds.shape.corner.options],
        ...{ chosen, looks: looks(film, chosen, again) },
        ...(before ? {} : { first: true as const }),
      };
    },
    /** He chose this much in the app. */
    choose(adds: ExportAddsAsked): void {
      keep(ExportAdds.parse({ ...(kept() ?? OFFERED), ...adds }));
    },

    /** Removes the copies that were made for an earlier yes: they show another film. */
    clear({ dir, name, at }: Approved): void {
      for (const adds of everyChoice().filter(carries)) {
        for (const copy of COPIES) {
          const path = copyPath(name, copy, adds);
          if (sizeAt(dir, path, at) === undefined) rmSync(join(dir, path), { force: true });
        }
      }
    },
  };
}
