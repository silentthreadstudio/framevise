/**
 * `framevise mix` and `framevise assemble`: the sound of the film, or one beat, and the video made
 * from rendered frames with that sound in it, in one format or all of them. `mix` writes sound only;
 * `assemble` alone writes videos. Only frames whose stamp is the hash of today's picture are used,
 * or, when they are gone, the picture of a video whose record says it is today's and no beat of
 * which is known to have a stand-in font; a film with sound takes only a mix of the sound it has
 * now. Anything else is refused by name before a job starts.
 * Nothing is written but by the jobs. Each video or mix is one job, after the film's renders in its
 * queue, and is answered as a render is: within 45 s, and the same request made again waits on it.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { delimiter, join, posix } from "node:path";
import {
  type AssembleOutput as AssembleOutputRow,
  type AssembleRequest,
  type AssembleResponse,
  type BeatFilm,
  type FormatId,
  type MadeFile,
  type Miss,
  type MixedFile,
  type MixRequest,
  type MixResponse,
  RENDER_WAIT_MS,
} from "@framevise/spec";
import { asLoudAsClicks } from "../checks/renders.ts";
import { filmPath } from "../film/confine.ts";
import { ANIMATIC, CUE_LEFTOVER, DELIVERABLE_RENDERS, fileDigest } from "../film/fingerprint.ts";
import { keptMix, madeRecord, pictureOf, recordOf, staleDraw, TO_BEATS } from "../film/made.ts";
import {
  beatRoots,
  type Digests,
  engineWritten,
  framesFolder,
  framesStamp,
  parts,
  pictureHash,
} from "../film/picture.ts";
import { readFilm } from "../film/read.ts";
import { ASSEMBLE_KIND, type AssembleJob, type AssembleOutput } from "../jobs/assemble.ts";
import { drawnWith, replacedSince } from "../jobs/fonts/record.ts";
import { askedAbout, frameFile } from "../jobs/hyperframes.ts";
import {
  AUDIO_WORKER,
  MIX_KIND,
  type MixJobInput,
  type MixJobOutput,
  type MixRunnerOptions,
} from "../jobs/mix.ts";
import type { Scheduler } from "../jobs/scheduler.ts";
import type { Journal } from "../journal/index.ts";
import type { BeatRender } from "../media/assemble.ts";
import { SILENT, soundFolder, soundOf, sounds, type VideoSound } from "../media/sound.ts";
import { RefusalError } from "../process/index.ts";
import type { Film } from "./films.ts";

export interface MakeOptions {
  journal: Journal;
  scheduler: Scheduler;
  /** Runs `task`, which never rejects, after whatever the film is already making. */
  queue: (film: string, task: () => Promise<void>) => Promise<void>;
  /** How the audio worker is run; its own folder and `uv` when absent. */
  mix?: MixRunnerOptions & { searchPath?: string };
}

export interface Make {
  assemble: (film: Film, request: AssembleRequest) => Promise<AssembleResponse>;
  mix: (film: Film, request: MixRequest) => Promise<MixResponse>;
}

/** Where one video lies, by the format and beat it is of. */
interface Place {
  format: FormatId;
  beat?: string;
  path: string;
}

interface Video extends Place {
  sound: VideoSound;
}

/** One video to make. */
interface Target extends Video {
  /** The film, or its one beat asked for. */
  spec: BeatFilm;
  picture: string;
  /** Its frames are gone, and the picture of the video at `path` is copied. */
  copy: boolean;
  /** The mix it takes; absent for a silent video. */
  mix?: readonly MadeFile[];
}

/** The videos or mixes of one request, made one after the other. */
interface Run<T> {
  film: string;
  total: number;
  job?: string;
  outputs: T[];
  notes: string[];
  misses: Miss[];
  settled: boolean;
  finished: Promise<void>;
}

const refuse = (message: string, misses?: Miss[]) =>
  new RefusalError({ error: "validation", message, ...(misses ? { misses } : {}) });

const there = (film: Film, path: string) =>
  lstatSync(join(film.dir, path), { throwIfNoEntry: false })?.isFile() === true;

const onlyBeat = (beat: string | undefined) => (beat === undefined ? "" : ` --beat ${beat}`);
const nameOf = ({ beat, format }: { beat?: string; format: FormatId }) =>
  `${beat ? `beat ${beat}` : "the film"} in ${format}`;

/** Removes what an engine stopped while writing the cue table left behind, before the next write. */
export function clearCueLeftovers(dir: string): void {
  for (const file of readdirSync(dir)) {
    if (!CUE_LEFTOVER.test(file)) continue;
    rmSync(filmPath(dir, file, { linkItself: true }), { force: true });
  }
}

export function createMake({ journal, scheduler, queue, mix: audio = {} }: MakeOptions): Make {
  const digests: Digests = new Map();
  const hashes = new Map<string, string>();

  /**
   * The beats of `spec`, or the one `beat`, whose kept frames are not all there and of today's
   * picture. `spec` is the whole film: where a beat lies in it is part of its picture.
   */
  const unrendered = async (
    film: Film,
    spec: BeatFilm,
    format: FormatId,
    beat: string | undefined,
    /** What is wrong with the video there, when it was made before fonts were checked. */
    oldVideo = "",
  ): Promise<Miss[]> => {
    const written = engineWritten(journal, film, new Set());
    const misses: Miss[] = [];
    for (const part of parts(spec)) {
      if (beat !== undefined && part.id !== beat) continue;
      const own = { ...part, roots: beatRoots(film.dir, part) };
      const folder = framesFolder(part.id, format);
      const stamp = filmPath(film.dir, framesStamp(part.id, format));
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
      const replaced = replacedSince(film.dir, frames);
      const { standIns } = drawnWith(frames);
      const current = hash !== undefined && hash === stamped;
      const asked = askedAbout(frames);
      if (current && asked && replaced.length === 0 && standIns.length === 0) continue;
      const what = `beat ${part.id} in ${format}`;
      // Why, where the pages are as they were and only the fonts are not.
      const why = replaced.length > 0 ? `${replaced.join(" and ")} is now kept whole, ` : "";
      const run = `run framevise render ${part.id}`;
      const message =
        current && standIns.length > 0 && replaced.length === 0
          ? `${what} has a stand-in font, so render it again first: ${standIns.join("; ")}`
          : current && !asked
            ? `${what} has frames drawn before framevise checked fonts: ${run}`
            : `${what} has no frames of today's picture${oldVideo}: ${why}${run}`;
      misses.push({ message });
    }
    return misses;
  };

  /** The film, the beat and the formats a request names; refused when it has no such one. */
  const selection = (film: Film, request: MixRequest, command: "mix" | "assemble") => {
    const folder = readFilm(film.dir);
    const { film: spec } = folder;
    if ("composition" in spec) {
      const what = command === "mix" ? "mix mixes" : "assemble builds";
      throw refuse(`the film is one composition, and ${what} a film from its beats: ${TO_BEATS}`);
    }
    const declared = Object.keys(spec.formats) as FormatId[];
    if (request.format && !declared.includes(request.format)) {
      throw refuse(`the film has no format ${request.format}; it has ${declared.join(", ")}`);
    }
    const ref = spec.beats.find((b) => b.id === request.beat);
    if (request.beat !== undefined && !ref) {
      const ids = spec.beats.map((b) => b.id).join(", ");
      throw refuse(`${command} names no beat ${request.beat}; there are ${ids}`);
    }
    const formats = request.format ? [request.format] : declared;
    // A step that shows the grey film takes the whole film there, with no flag to say so.
    const rough = film.process.next()?.expects.includes(`${ANIMATIC}/`);
    const whole = rough ? ANIMATIC : DELIVERABLE_RENDERS;
    const videos = formats.map((format) => {
      const at = ref ? posix.join(ref.dir, "renders") : whole;
      return { format, path: `${at}/${ref?.id ?? spec.id}-${format}.mp4` };
    });
    return { folder, spec, ref, videos };
  };

  /** What the video sounds of now; a cue or an asset at fault is refused with the way on. */
  const soundNow = async (film: Film, beat: string | undefined, format: FormatId) => {
    try {
      return await soundOf(readFilm(film.dir), beat, format, hashes);
    } catch (e) {
      if (!(e instanceof RefusalError)) throw e;
      const message = `${e.message}, then run framevise mix${onlyBeat(beat)}`;
      throw new RefusalError({ ...e.body, message });
    }
  };

  /** Whether the video at `path` is there with a record of today's picture, so it can be copied. */
  const pictureKept = async (film: Film, path: string, picture: string) => {
    if (!lstatSync(filmPath(film.dir, path), { throwIfNoEntry: false })?.isFile()) return false;
    const sha256 = await fileDigest(filmPath(film.dir, path));
    return recordOf(madeRecord(journal, film.slug), path, sha256)?.from?.picture === picture;
  };

  /**
   * Whether the picture of the video at `path` may stand for frames that are not there: it is of
   * today's picture, and no beat in it is known to be drawn with a stand-in.
   */
  const copyable = async (film: Film, spec: BeatFilm, video: Place, picture: string) => {
    const { format, beat, path } = video;
    const standIn = parts(spec)
      .filter((part) => beat === undefined || part.id === beat)
      .some((part) => {
        const frames = filmPath(film.dir, framesFolder(part.id, format));
        return drawnWith(frames).standIns.length > 0;
      });
    return !standIn && (await pictureKept(film, path, picture));
  };

  /** Says so when the video at `path` was recorded by an engine that asked nothing of fonts. */
  const oldVideo = async (film: Film, spec: BeatFilm, video: Place) => {
    const { format, beat, path } = video;
    const before = await pictureOf(journal, film, spec, format, beat, digests, "unasked").catch(
      () => undefined,
    );
    if (before === undefined || !(await pictureKept(film, path, before))) return "";
    return `, and ${path} was made before framevise checked fonts`;
  };

  /** The mix of the video that is of its sound now; undefined when there is none. */
  const mixNow = async (film: Film, path: string, sound: VideoSound) => {
    const mix = await keptMix(journal, film.slug, film.dir, path);
    return mix?.hash === sound.hash ? mix.files : undefined;
  };

  const targetsOf = async (film: Film, request: AssembleRequest): Promise<Target[]> => {
    const { spec, ref, videos } = selection(film, request, "assemble");
    const own: BeatFilm = ref ? { ...spec, beats: [ref] } : spec;
    const beat = ref?.id;
    const targets: Target[] = [];
    const misses: Miss[] = [];
    const unmixed: Miss[] = [];
    for (const { format, path } of videos) {
      // Only looked at: a renders folder behind a link is refused where the video is written.
      if (lstatSync(join(film.dir, path), { throwIfNoEntry: false })?.isDirectory()) {
        const then = `move it elsewhere, then run framevise assemble${onlyBeat(beat)}`;
        throw refuse(`${path} is a folder, and assemble saves a video under that name: ${then}`);
      }
      const video: Place = { format, path, ...(beat ? { beat } : {}) };
      const missed = await unrendered(film, spec, format, beat);
      const picture = await pictureOf(journal, film, spec, format, beat, digests).catch((e) => {
        // A beat with no page to draw is one of the misses.
        if (missed.length > 0) return undefined;
        throw e;
      });
      const copy =
        missed.length > 0 && picture !== undefined && (await copyable(film, spec, video, picture));
      if (missed.length > 0 && !copy) {
        // Why the video there is not copied either, when it is one made before fonts were checked.
        const old = await oldVideo(film, spec, video);
        misses.push(...(old ? await unrendered(film, spec, format, beat, old) : missed));
      }
      const sound = await soundNow(film, beat, format);
      const mix = sound.hash === SILENT ? undefined : await mixNow(film, path, sound);
      if (sound.hash !== SILENT && !mix) {
        unmixed.push({
          message: `${nameOf({ ...(beat ? { beat } : {}), format })} has sound and no mix of it as it is now: run framevise mix${onlyBeat(beat)}`,
        });
      }
      targets.push({
        format,
        ...(beat ? { beat } : {}),
        spec: own,
        path,
        sound,
        picture: picture ?? "",
        copy,
        ...(mix ? { mix } : {}),
      });
    }
    if (misses.length > 0) {
      throw refuse("assemble uses only frames rendered from today's picture", [
        ...misses,
        ...unmixed,
      ]);
    }
    if (unmixed.length > 0) {
      throw refuse(
        `assemble makes no silent video of sound: run framevise mix${onlyBeat(beat)}`,
        unmixed,
      );
    }
    const provenance = { journal, slug: film.slug, lab: film.process.mode === "lab" };
    for (const { format } of targets) {
      const stale = await staleDraw(provenance, film.dir, spec, format, beat, digests);
      if (stale !== undefined) {
        throw refuse("assemble takes no beat that draws an old video", [{ message: stale }]);
      }
    }
    return targets;
  };

  const encode = async (film: Film, target: Target, run: Run<AssembleOutputRow>) => {
    const { format, beat, spec, path, picture, sound, copy, mix } = target;
    const renders = Object.fromEntries(
      parts(spec).map((part): [string, BeatRender] => [
        part.id,
        { frames: filmPath(film.dir, framesFolder(part.id, format)), start: part.first },
      ]),
    );
    const unchanged = async () => {
      const { film: now } = readFilm(film.dir);
      const same =
        !("composition" in now) &&
        (copy
          ? await copyable(film, now, target, picture)
          : (await unrendered(film, now, format, beat)).length === 0) &&
        (await pictureOf(journal, film, now, format, beat, digests)) === picture &&
        (await soundNow(film, beat, format)).hash === sound.hash &&
        (!mix || (await mixNow(film, path, sound)) !== undefined);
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
      ...(copy ? {} : { renders }),
      ...(mix
        ? {
            sound: {
              mix: `${soundFolder(path)}/mix.wav`,
              files: mix,
              limits: {
                target: spec.sound.mix.targetLufs.film,
                maxDbtp: spec.sound.mix.maxDbtp,
              },
              clicksOnly: !sounds({ film: spec, beats: {} }),
            },
          }
        : {}),
      path,
      from: { picture, sound: sound.hash },
      unchanged,
    };
    const handle = scheduler.submit({ film: film.slug, kind: ASSEMBLE_KIND, input });
    run.job = handle.id;
    const { job, output } = await handle.done;
    if (job.status !== "done") {
      throw new Error(
        `${nameOf(target)}: the assembly ${job.status}: ${job.reason ?? "no reason"}`,
      );
    }
    const { frames, gainDb, unmet } = output as AssembleOutput;
    for (const part of parts(spec).filter((p) => !beat || p.id === beat)) {
      const kept = drawnWith(filmPath(film.dir, framesFolder(part.id, format)));
      run.notes.push(...kept.notes.filter((note) => !run.notes.includes(note)));
    }
    if (gainDb) {
      run.notes.push(
        `the sound of ${nameOf(target)} was turned ${gainDb > 0 ? "up" : "down"} by ${Math.abs(gainDb)} dB so that the encoded file keeps to its limits`,
      );
    }
    if (unmet) run.notes.push(`${nameOf(target)} cannot meet its limits: ${unmet}`);
    run.outputs.push({ ...(beat ? { beat } : {}), format, path, frames });
  };

  /** Why `mix` cannot run here, in one sentence; undefined when it can. */
  const cannotMix = (): string | undefined => {
    if (audio.command) return undefined;
    const worker = audio.worker ?? AUDIO_WORKER;
    if (!existsSync(join(worker, "pyproject.toml"))) {
      return `framevise mix needs the audio worker's folder, and there is none at ${worker}: run the engine from a framevise checkout`;
    }
    const places = (audio.searchPath ?? process.env.PATH ?? "").split(delimiter);
    if (!places.some((place) => place !== "" && existsSync(join(place, "uv")))) {
      return "framevise mix needs uv to run the audio worker, and there is none on the engine's PATH: install uv and start the engine again";
    }
    return undefined;
  };

  /** What the person is told of a mix that did not deliver all it was asked for. */
  const said = (film: Film, video: Video, out: MixJobOutput): string[] => {
    const what = nameOf(video);
    const at = `${what} is mixed to ${out.lufs} LUFS`;
    const under = `${at}, under its target of ${out.targetLufs}`;
    const notes: string[] = [];
    const [worst, ...more] = out.tooLoud ?? [];
    const { film: spec, beats } = readFilm(film.dir);
    const clicks =
      !sounds({ film: spec, beats: {} }, video.beat) &&
      sounds({ film: spec, beats }, video.beat) &&
      asLoudAsClicks(out, { target: out.targetLufs, maxDbtp: spec.sound.mix.maxDbtp });
    if (clicks) {
      notes.push(`${at}, as loud as its clicks allow (the target is ${out.targetLufs})`);
    } else if (worst) {
      const rest = more.length > 0 ? `, and ${more.length} more are too loud too` : "";
      notes.push(
        `${under}: effect "${worst.id}" of beat ${worst.beat} is too loud for the music by ${worst.overDb} dB${rest}; lower its gainDb by that much`,
      );
    } else if (out.flags.includes("gain-capped")) {
      notes.push(
        `${under}: a mix is raised 30 dB at most and this sound is quieter than that, so use louder files or raise the effects' gainDb`,
      );
    } else if (out.flags.includes("target-lufs-missed")) {
      notes.push(`${at}, not its target of ${out.targetLufs}`);
    }
    if (out.flags.includes("clipped")) notes.push(`${what} clips: lower what is loudest in it`);
    return notes;
  };

  /**
   * The beats whose kept frames are not of the picture they have now, in any of `formats`: an
   * effect edited in `beat.json` is one way. A format whose video holds today's picture needs none.
   */
  const toDraw = async (film: Film, spec: BeatFilm, videos: readonly Video[]) => {
    const ids = new Set<string>();
    for (const { format, beat, path } of videos) {
      for (const part of parts(spec)) {
        if (beat !== undefined && part.id !== beat) continue;
        if ((await unrendered(film, spec, format, part.id)).length === 0) continue;
        const picture = await pictureOf(journal, film, spec, format, beat, digests).catch(() => "");
        const video: Place = { format, path, ...(beat ? { beat } : {}) };
        if (!(await copyable(film, spec, video, picture))) ids.add(part.id);
      }
    }
    return [...ids];
  };

  const mixOne = async (film: Film, video: Video, run: Run<MixedFile>) => {
    const { format, beat, sound, path } = video;
    const folder = soundFolder(path);
    const input: MixJobInput = {
      dir: film.dir,
      folder,
      plan: sound.plan as MixJobInput["plan"],
      sound: sound.hash,
      unchanged: async () => {
        if ((await soundNow(film, beat, format)).hash !== sound.hash) {
          throw new Error(
            "the film's sound changed while it was mixed, so this is not kept; run the command again",
          );
        }
      },
    };
    const handle = scheduler.submit({ film: film.slug, kind: MIX_KIND, input });
    run.job = handle.id;
    const { job, output } = await handle.done;
    if (job.status !== "done") {
      throw new Error(`${nameOf(video)}: the mix ${job.status}: ${job.reason ?? "no reason"}`);
    }
    const out = output as MixJobOutput;
    run.notes.push(...said(film, video, out));
    run.outputs.push({
      ...(beat ? { beat } : {}),
      format,
      path: folder,
      lufs: out.lufs,
      dbtp: out.dbtp,
    });
  };

  /**
   * The runs of one command: `make` is called for each of `targets`, and the answer is what is made
   * within the request's time. `made` names the file an output is, which must still be there.
   */
  const runner = <T extends object>(command: "mix" | "assemble", made: (output: T) => string) => {
    const runs = new Map<string, Run<T>>();
    return async <V>(
      film: Film,
      key: string,
      targets: readonly V[],
      make: (target: V, run: Run<T>) => Promise<void>,
      maxMs: number | undefined,
    ) => {
      let run = runs.get(key);
      // A file deleted since it was made, and before this was answered, is made again.
      if (run?.settled && !run.outputs.every((o) => there(film, made(o)))) run = undefined;
      if (!run) {
        for (const [other, r] of runs) {
          if (r.film === film.slug && r.settled) runs.delete(other);
        }
        const fresh: Run<T> = {
          film: film.slug,
          total: targets.length,
          outputs: [],
          notes: [],
          misses: [],
          settled: false,
          finished: Promise.resolve(),
        };
        fresh.finished = queue(film.slug, async () => {
          try {
            for (const target of targets) await make(target, fresh);
          } catch (e) {
            fresh.misses.push({ message: e instanceof Error ? e.message : String(e) });
          } finally {
            fresh.settled = true;
          }
        });
        run = fresh;
        runs.set(key, run);
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        run.finished,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, Math.min(maxMs ?? RENDER_WAIT_MS, RENDER_WAIT_MS));
        }),
      ]);
      clearTimeout(timer);
      if (run.settled) {
        runs.delete(key);
        const gone = run.outputs.filter((o) => !there(film, made(o)));
        const misses = [
          ...run.misses,
          ...gone.map((o) => ({
            message: `${made(o)} is not there: run framevise ${command} again`,
          })),
        ];
        return misses.length > 0
          ? { status: "failed" as const, misses, outputs: run.outputs }
          : { status: "done" as const, outputs: run.outputs, notes: run.notes };
      }
      const job = journal.jobs(run.film).find((j) => j.id === run.job);
      const reason = run.job ? job?.reason : "waiting behind other work on this film";
      return {
        status: "pending" as const,
        ...(run.job ? { job: run.job } : {}),
        ...(reason ? { reason } : {}),
        done: run.outputs.length,
        total: run.total,
      };
    };
  };

  const assembling = runner<AssembleOutputRow>("assemble", (o) => o.path);
  const mixing = runner<MixedFile>("mix", (o) => `${o.path}/mix.wav`);

  return {
    assemble: async (film, request) => {
      film.process.checkJob(ASSEMBLE_KIND);
      const targets = await targetsOf(film, request);
      const key = JSON.stringify([
        film.dir,
        targets.map((t) => [t.path, t.picture, t.sound.hash, t.mix?.map((f) => f.sha256)]),
      ]);
      const response = await assembling(
        film,
        key,
        targets,
        (target, run) => encode(film, target, run),
        request.maxMs,
      );
      if (response.status !== "done") return response;
      const silent = targets.filter((t) => t.sound.hash === SILENT).length;
      const note =
        silent === targets.length
          ? `${request.beat ? `beat ${request.beat}` : "the film"} has no sound, so the track is silent`
          : "the track holds the mix of the voice, music and effects";
      return {
        status: "done",
        outputs: response.outputs,
        note: [note, ...response.notes].join("; "),
      };
    },
    mix: async (film, request) => {
      film.process.checkJob(MIX_KIND);
      const { spec, ref, videos } = selection(film, request, "mix");
      const targets: Video[] = [];
      for (const { format, path } of videos) {
        const sound = await soundNow(film, ref?.id, format);
        if (sound.hash === SILENT) continue;
        targets.push({ format, ...(ref ? { beat: ref.id } : {}), path, sound });
      }
      const what = ref ? `beat ${ref.id}` : `the film ${spec.id}`;
      if (targets.length === 0) {
        const note = `${what} has no voice, music or effects, so there is nothing to mix: run framevise assemble${onlyBeat(ref?.id)} for its silent track`;
        return { status: "done", outputs: [], note };
      }
      const why = cannotMix();
      if (why !== undefined) throw refuse(why);
      const key = JSON.stringify([film.dir, targets.map((t) => [t.path, t.sound.hash])]);
      const response = await mixing(
        film,
        key,
        targets,
        (video, run) => mixOne(film, video, run),
        request.maxMs,
      );
      if (response.status !== "done") return response;
      const drawn = await toDraw(film, spec, targets);
      const put = `framevise assemble${onlyBeat(ref?.id)} to put the sound on the picture`;
      const next =
        drawn.length === 0
          ? `run ${put}`
          : `beat ${drawn.join(", ")} has no frames of the picture it has now (an effect edit in beat.json changes it): run ${drawn.map((id) => `framevise render ${id}`).join(", ")}, then ${put}`;
      const note = [...response.notes, next].join("; ");
      return { status: "done", outputs: response.outputs, note };
    },
  };
}
