/**
 * `framevise assemble`: the film, or one beat, as a video made from rendered frames, in one format
 * or all of them. Only frames whose stamp is the hash of today's picture are used; any other beat
 * is refused by name before a job starts. The table of beats is computed here, in memory: nothing
 * but the videos is written. Each video is one job, after the film's renders in its queue, and is
 * answered as a render is: within 45 s, and the same request made again waits on it.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, posix } from "node:path";
import {
  type AssembleRequest,
  type AssembleResponse,
  type BeatFilm,
  type FormatId,
  type Miss,
  RENDER_WAIT_MS,
  voiceSource,
} from "@framevise/spec";
import { filmPath } from "../film/confine.ts";
import { DELIVERABLE_RENDERS } from "../film/fingerprint.ts";
import { pictureOf, staleDraw, TO_BEATS } from "../film/made.ts";
import { beatRoots, type Digests, engineWritten, parts, pictureHash } from "../film/picture.ts";
import { readFilm } from "../film/read.ts";
import { ASSEMBLE_KIND, type AssembleJob, type AssembleOutput } from "../jobs/assemble.ts";
import { frameFile } from "../jobs/hyperframes.ts";
import type { Scheduler } from "../jobs/scheduler.ts";
import type { Journal } from "../journal/index.ts";
import type { BeatRender } from "../media/assemble.ts";
import { RefusalError } from "../process/index.ts";
import type { Film } from "./films.ts";

export interface MakeOptions {
  journal: Journal;
  scheduler: Scheduler;
  /** Runs `task`, which never rejects, after whatever the film is already making. */
  queue: (film: string, task: () => Promise<void>) => Promise<void>;
}

export type Make = (film: Film, request: AssembleRequest) => Promise<AssembleResponse>;

/** One video to make. */
interface Target {
  format: FormatId;
  beat?: string;
  /** The film, or its one beat asked for. */
  spec: BeatFilm;
  path: string;
  picture: string;
}

interface Run {
  film: string;
  total: number;
  job?: string;
  outputs: Extract<AssembleResponse, { status: "done" }>["outputs"];
  misses: Miss[];
  settled: boolean;
  finished: Promise<void>;
}

const refuse = (message: string, misses?: Miss[]) =>
  new RefusalError({ error: "validation", message, ...(misses ? { misses } : {}) });

const framesOf = (beat: string, format: string) => `.fv/frames/${beat}/${format}.noindex`;

const there = (film: Film, path: string) =>
  lstatSync(join(film.dir, path), { throwIfNoEntry: false })?.isFile() === true;

/** Removes what an engine stopped while writing the cue table left behind, before the next write. */
export function clearCueLeftovers(dir: string): void {
  for (const file of readdirSync(dir)) {
    if (!/^\.cues\.json\.[^/]*\.tmp$/i.test(file)) continue;
    rmSync(filmPath(dir, file, { linkItself: true }), { force: true });
  }
}

export function createMake({ journal, scheduler, queue }: MakeOptions): Make {
  const runs = new Map<string, Run>();
  const digests: Digests = new Map();

  /**
   * The beats of `spec`, or the one `beat`, whose kept frames are not all there and of today's
   * picture. `spec` is the whole film: where a beat lies in it is part of its picture.
   */
  const unrendered = async (
    film: Film,
    spec: BeatFilm,
    format: FormatId,
    beat: string | undefined,
  ): Promise<Miss[]> => {
    const written = engineWritten(journal, film, new Set());
    const misses: Miss[] = [];
    for (const part of parts(spec)) {
      if (beat !== undefined && part.id !== beat) continue;
      const own = { ...part, roots: beatRoots(film.dir, part) };
      const folder = framesOf(part.id, format);
      const stamp = filmPath(film.dir, `.fv/frames/${part.id}/${format}.inputs`);
      const stamped = lstatSync(stamp, { throwIfNoEntry: false })?.isFile()
        ? readFileSync(stamp, "utf8")
        : undefined;
      const frames = filmPath(film.dir, folder);
      const whole = Array.from({ length: part.count }, (_, f) => frameFile(f)).every((file) =>
        existsSync(join(frames, file)),
      );
      const hash = whole
        ? await pictureHash(film.dir, spec, own, format, written, digests, undefined)
        : undefined;
      if (hash !== undefined && hash === stamped) continue;
      misses.push({
        message: `beat ${part.id} in ${format} has no frames of today's picture: run framevise render ${part.id}`,
      });
    }
    return misses;
  };

  const targetsOf = async (film: Film, request: AssembleRequest): Promise<Target[]> => {
    const { film: spec } = readFilm(film.dir);
    if ("composition" in spec) {
      throw refuse(
        `the film is one composition, and assemble builds a film from its beats: ${TO_BEATS}`,
      );
    }
    const declared = Object.keys(spec.formats) as FormatId[];
    if (request.format && !declared.includes(request.format)) {
      throw refuse(`the film has no format ${request.format}; it has ${declared.join(", ")}`);
    }
    const ref = spec.beats.find((b) => b.id === request.beat);
    if (request.beat !== undefined && !ref) {
      const ids = spec.beats.map((b) => b.id).join(", ");
      throw refuse(`assemble names no beat ${request.beat}; there are ${ids}`);
    }
    const own: BeatFilm = ref ? { ...spec, beats: [ref] } : spec;
    const formats = request.format ? [request.format] : declared;
    const misses: Miss[] = [];
    for (const format of formats) {
      misses.push(...(await unrendered(film, spec, format, ref?.id)));
    }
    if (misses.length > 0) {
      throw refuse("assemble uses only frames rendered from today's picture", misses);
    }
    const provenance = { journal, slug: film.slug, lab: film.process.mode === "lab" };
    for (const format of formats) {
      const stale = await staleDraw(provenance, film.dir, spec, format, ref?.id, digests);
      if (stale !== undefined) {
        throw refuse("assemble takes no beat that draws an old video", [{ message: stale }]);
      }
    }
    const targets: Target[] = [];
    for (const format of formats) {
      const folder = ref ? posix.join(ref.dir, "renders") : DELIVERABLE_RENDERS;
      targets.push({
        format,
        ...(ref ? { beat: ref.id } : {}),
        spec: own,
        path: `${folder}/${ref?.id ?? spec.id}-${format}.mp4`,
        picture: await pictureOf(journal, film, spec, format, ref?.id, digests),
      });
    }
    return targets;
  };

  const encode = async (film: Film, target: Target, run: Run) => {
    const { format, beat, spec, path, picture } = target;
    const renders = Object.fromEntries(
      parts(spec).map((part): [string, BeatRender] => [
        part.id,
        { frames: filmPath(film.dir, framesOf(part.id, format)), start: part.first },
      ]),
    );
    const unchanged = async () => {
      const { film: now } = readFilm(film.dir);
      const same =
        !("composition" in now) &&
        (await unrendered(film, now, format, beat)).length === 0 &&
        (await pictureOf(journal, film, now, format, beat, digests)) === picture;
      if (!same) {
        throw new Error(
          "the film changed while it was assembled, so this is not kept; run the command again",
        );
      }
    };
    const input: AssembleJob = {
      dir: film.dir,
      spec,
      format,
      renders,
      path,
      from: { picture },
      unchanged,
    };
    const handle = scheduler.submit({ film: film.slug, kind: ASSEMBLE_KIND, input });
    run.job = handle.id;
    const { job, output } = await handle.done;
    if (job.status !== "done") {
      const what = `${beat ? `beat ${beat}` : "the film"} in ${format}`;
      throw new Error(`${what}: the assembly ${job.status}: ${job.reason ?? "no reason"}`);
    }
    const { frames } = output as AssembleOutput;
    run.outputs.push({ ...(beat ? { beat } : {}), format, path, frames });
  };

  const start = (film: Film, targets: Target[]): Run => {
    const run: Run = {
      film: film.slug,
      total: targets.length,
      outputs: [],
      misses: [],
      settled: false,
      finished: Promise.resolve(),
    };
    run.finished = queue(film.slug, async () => {
      try {
        for (const target of targets) await encode(film, target, run);
      } catch (e) {
        run.misses.push({ message: e instanceof Error ? e.message : String(e) });
      } finally {
        run.settled = true;
      }
    });
    return run;
  };

  /** What the answer says of the sound: no sound is mixed yet, so every track is silent. */
  const note = (film: Film) => {
    const { film: spec, beats } = readFilm(film.dir);
    const sounded =
      voiceSource(spec) !== undefined ||
      spec.sound.music !== undefined ||
      Object.values(beats).some((b) => b.sfx.length > 0);
    return sounded
      ? "the track is silent: this build mixes no sound yet, so the film's voice, music and effects are not in it"
      : "the film has no sound, so the track is silent";
  };

  const answer = (film: Film, run: Run): AssembleResponse => {
    const { outputs, total } = run;
    if (run.settled) {
      const gone = outputs.filter((o) => !there(film, o.path));
      const misses = [
        ...run.misses,
        ...gone.map((o) => ({ message: `${o.path} is not there: run framevise assemble again` })),
      ];
      return misses.length > 0
        ? { status: "failed", misses, outputs }
        : { status: "done", outputs, note: note(film) };
    }
    const job = journal.jobs(run.film).find((j) => j.id === run.job);
    const reason = run.job ? job?.reason : "waiting behind other work on this film";
    return {
      status: "pending",
      ...(run.job ? { job: run.job } : {}),
      ...(reason ? { reason } : {}),
      done: outputs.length,
      total,
    };
  };

  return async (film, request) => {
    film.process.checkJob(ASSEMBLE_KIND);
    const targets = await targetsOf(film, request);
    const key = JSON.stringify([film.dir, targets.map((t) => [t.path, t.picture])]);
    let run = runs.get(key);
    // A video deleted since it was made, and before this was answered, is made again.
    if (run?.settled && !run.outputs.every((o) => there(film, o.path))) run = undefined;
    if (!run) {
      for (const [other, r] of runs) {
        if (r.film === film.slug && r.settled) runs.delete(other);
      }
      run = start(film, targets);
      runs.set(key, run);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      run.finished,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, Math.min(request.maxMs ?? RENDER_WAIT_MS, RENDER_WAIT_MS));
      }),
    ]);
    clearTimeout(timer);
    const response = answer(film, run);
    if (response.status !== "pending") runs.delete(key);
    return response;
  };
}
