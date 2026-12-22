/**
 * The mix through the audio worker (plan § 2.2, D4): the engine turns the Film Spec and its cue
 * table into the worker's `mix` job (S5, shaped as `workers/audio/README.md` documents it), runs
 * `uv run --project workers/audio mix`, and reads its result. Loudness is the worker's call: the
 * engine reads the result's `flags`, never compares levels itself. The job's shape is not yet a
 * schema in @framevise/spec, so it goes to the worker as built here, unchecked on this side.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AssetId,
  type Beat,
  type BeatFilm,
  type FormatId,
  voiceSource,
  WorkerResult,
} from "@framevise/spec";
import type { CueTable } from "../cues/index.ts";
import { type Exec, localExec } from "./exec.ts";
import { peakOffset, probe } from "./measure.ts";

export type Deliverable = "film" | "share" | "short";

export interface MixPlan {
  film: BeatFilm;
  /** Each beat's `beat.json`, parsed, keyed by beat id. */
  beats: Readonly<Record<string, Beat>>;
  /** The film's cue table (`buildCues`), with no issues left. */
  table: CueTable;
  /** Each asset id the film uses, as an absolute file path. */
  assets: Readonly<Record<AssetId, string>>;
  deliverable: Deliverable;
  /** The format this mix plays under: an effect on a cue that moves per format plays there. */
  format: FormatId;
  /** Where the worker writes `mix.wav` and the stems. */
  outDir: string;
}

/** One effect where the mix plays it, with the picture cue it belongs to. */
export interface PlacedEffect {
  beat: string;
  id: string;
  /** The picture cue in film seconds: the effect's mark, before its offset. */
  cue: number;
  /** Where the effect's sound starts, film seconds. */
  at: number;
  file: string;
  /** Seconds into the file. */
  in: number;
  /** Seconds played; null plays the file to its end. */
  dur: number | null;
  gainDb: number;
  pan: number;
}

/** The worker's `mix` output (`workers/audio/README.md`). */
export interface MixOutput {
  deliverable: Deliverable;
  targetLufs: number;
  lufs: number;
  dbtp: number;
  /** What the mix could not deliver; empty when it delivered everything. */
  flags: ("target-lufs-missed" | "clipped")[];
  samples: number;
  sampleRate: number;
  mix: string;
  stems: { voice: string; music: string; effects: string };
}

/** The film's length: its beats one after another. */
export function filmSeconds(film: BeatFilm): number {
  return film.beats.reduce((sum, b) => sum + b.dur, 0);
}

/** Where each beat starts on the film, in seconds. */
export function beatStarts(film: BeatFilm): Map<string, number> {
  const starts = new Map<string, number>();
  let t = 0;
  for (const b of film.beats) {
    starts.set(b.id, t);
    t += b.dur;
  }
  return starts;
}

function assetPath(plan: MixPlan, id: AssetId, what: string): string {
  const path = Object.hasOwn(plan.assets, id) ? plan.assets[id] : undefined;
  if (!path) throw new Error(`${what}: asset "${id}" has no file`);
  return path;
}

/**
 * Every effect of every beat, in film order, at its resolved time in the plan's format (its cue's
 * time there, else its single time). An effect aligned `peak+1f` moves so its attack peak lands
 * one frame after its cue, which means decoding its file. Refuses a format the film does not
 * declare.
 */
export async function placeEffects(plan: MixPlan, exec: Exec = localExec): Promise<PlacedEffect[]> {
  if (!Object.hasOwn(plan.film.formats, plan.format)) {
    throw new Error(`the film declares no ${plan.format} format to mix`);
  }
  const out: PlacedEffect[] = [];
  for (const ref of plan.film.beats) {
    const beat = Object.hasOwn(plan.beats, ref.id) ? plan.beats[ref.id] : undefined;
    for (const sfx of beat?.sfx ?? []) {
      const what = `beat ${ref.id} effect "${sfx.id}"`;
      const cue = plan.table.cues.find(
        (c) => c.kind === "sfx" && c.beat === ref.id && c.name === sfx.id,
      );
      if (!cue) throw new Error(`${what} has no resolved time in the cue table`);
      const t = cue.formats?.[plan.format] ?? cue.t;
      const offset = "mark" in sfx.at ? (sfx.at.offset ?? 0) : 0;
      const file = assetPath(plan, sfx.asset, what);
      const start = sfx.in ?? 0;
      const dur = sfx.dur ?? null;
      let at = t;
      if (sfx.align === "peak+1f") {
        at = t - offset + 1 / plan.film.fps - (await peakOffset(file, { start, dur }, exec));
      }
      out.push({
        beat: ref.id,
        id: sfx.id,
        cue: t - offset,
        at,
        file,
        in: start,
        dur,
        gainDb: sfx.gainDb,
        pan: sfx.pan ?? 0,
      });
    }
  }
  return out;
}

/** The worker job that mixes `plan`: `{id, task: "mix", input}`. */
export async function mixJob(
  id: string,
  plan: MixPlan,
  exec: Exec = localExec,
): Promise<{ id: string; task: "mix"; input: Record<string, unknown> }> {
  const { film, table } = plan;
  const voice = voiceSource(film);
  if (!voice) throw new Error("the mix needs a voice: a film without one is not mixed yet");
  const starts = beatStarts(film);
  const clips = film.beats.flatMap((b) =>
    b.voice
      ? [{ from: b.voice.slice[0], to: b.voice.slice[1], at: (starts.get(b.id) ?? 0) + b.voice.at }]
      : [],
  );
  const words = Object.entries(table.marks)
    .filter(([mark]) => mark.startsWith("voice:") && mark.endsWith(".start"))
    .map(([mark, start]) => ({ start: start.t, end: table.marks[`${mark.slice(0, -6)}.end`]?.t }))
    .filter((w): w is { start: number; end: number } => w.end !== undefined)
    .sort((a, b) => a.start - b.start);
  const { mix } = film.sound;
  const music = film.sound.music;
  return {
    id,
    task: "mix",
    input: {
      deliverable: plan.deliverable,
      targetLufs: mix.targetLufs,
      maxDbtp: mix.maxDbtp,
      ...(mix.voiceBus ? { voiceBus: mix.voiceBus } : {}),
      ...(mix.duck ? { duck: mix.duck } : {}),
      duration: filmSeconds(film),
      outDir: plan.outDir,
      voice: { file: assetPath(plan, voice.take, "the voice take"), clips, words },
      ...(music ? { music: { file: assetPath(plan, music.asset, "the music") } } : {}),
      effects: (await placeEffects(plan, exec)).map((e) => ({
        file: e.file,
        at: e.at,
        in: e.in,
        dur: e.dur,
        gainDb: e.gainDb,
        pan: e.pan,
      })),
      sections: film.beats.map((b) => {
        const from = starts.get(b.id) ?? 0;
        return { from, to: from + b.dur };
      }),
      holds: film.sound.holds ?? [],
    },
  };
}

export interface RunMixOptions {
  /** The audio worker's folder, `workers/audio`. */
  worker: string;
  /** Where `job.json` and `result.json` are written. */
  dir: string;
  exec?: Exec;
}

/**
 * Runs a mix job through the worker. Creates its out folder first, and refuses an effect whose
 * `in` lies past the end of its file (the worker would drop it without a word). Throws with the
 * worker's error when the job fails. A worker that was stopped, exited nonzero or was killed by a
 * signal does not count as done, whatever it wrote.
 */
export async function runMix(
  job: { id: string; task: "mix"; input: Record<string, unknown> },
  options: RunMixOptions,
): Promise<MixOutput> {
  const exec = options.exec ?? localExec;
  const input = job.input as {
    outDir: string;
    effects?: { file: string; in?: number }[];
  };
  for (const [i, e] of (input.effects ?? []).entries()) {
    const length = (await probe(e.file, exec)).duration;
    if ((e.in ?? 0) >= length) {
      throw new Error(
        `effect ${i} (${e.file}) starts ${e.in} s in, past the end of its ${length} s file`,
      );
    }
  }
  mkdirSync(input.outDir, { recursive: true });
  mkdirSync(options.dir, { recursive: true });
  const jobFile = join(options.dir, "job.json");
  const resultFile = join(options.dir, "result.json");
  writeFileSync(jobFile, `${JSON.stringify(job, null, 2)}\n`);
  rmSync(resultFile, { force: true });
  const exit = await exec(
    ["uv", "run", "--project", options.worker, "mix", "--in", jobFile, "--out", resultFile],
    {},
  );
  // A stopped worker can exit 0 and leave a whole result file: `error` alone says it was cut short.
  const how = exit.error ?? (exit.signal ? `signal ${exit.signal}` : `exit ${exit.code}`);
  const died = (what: string) =>
    new Error(`the mix worker ${what} (${how}): ${exit.stderr.trim() || "no output"}`);
  if (exit.error || !existsSync(resultFile)) {
    throw died(existsSync(resultFile) ? "did not finish" : "wrote no result");
  }
  const result = WorkerResult.parse(JSON.parse(readFileSync(resultFile, "utf8")));
  // The worker exits 1 with `ok: false`, whose error says more than the exit does.
  if (!result.ok) throw new Error(`the mix failed: ${result.error}`);
  // A killed worker has no code, so this refuses a signal too.
  if (exit.code !== 0) throw died("failed after writing its result");
  return result.output as MixOutput;
}
