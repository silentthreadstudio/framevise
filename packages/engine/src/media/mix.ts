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
  /** One beat alone, on its own clock: its voice, its effects and the music from its own place. */
  beat?: string;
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
  flags: ("target-lufs-missed" | "clipped" | "gain-capped")[];
  /**
   * With music and no voice, the effects that hold the whole mix under its target, the worst
   * first: each by its place in the job's `effects`, and how many dB too loud it is.
   */
  tooLoud?: { effect: number; overDb: number }[];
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

/** A film window `[from, to)` on the clock of one that starts at `from`; empty ones are dropped. */
function within<T extends { from: number; to: number }>(
  spans: readonly T[],
  start: number,
  dur: number,
): { from: number; to: number }[] {
  return spans.flatMap((s) => {
    const from = Math.max(0, s.from - start);
    const to = Math.min(dur, s.to - start);
    return to > from ? [{ ...s, from, to }] : [];
  });
}

/** What a mix of `film` or of one of its beats speaks, on that mix's own clock. */
export function voicePlan(film: BeatFilm, table: CueTable, beat?: string) {
  if (!voiceSource(film)) return undefined;
  const starts = beatStarts(film);
  const only = beat === undefined ? undefined : film.beats.find((b) => b.id === beat);
  const from = beat === undefined ? 0 : (starts.get(beat) ?? 0);
  const clips = film.beats.flatMap((b) =>
    b.voice && (beat === undefined || b.id === beat)
      ? [
          {
            from: b.voice.slice[0],
            to: b.voice.slice[1],
            at: (starts.get(b.id) ?? 0) - from + b.voice.at,
          },
        ]
      : [],
  );
  if (clips.length === 0) return undefined;
  const words = Object.entries(table.marks)
    .filter(([mark]) => mark.startsWith("voice:") && mark.endsWith(".start"))
    .map(([mark, start]) => ({ start: start.t, end: table.marks[`${mark.slice(0, -6)}.end`]?.t }))
    .filter((w): w is { start: number; end: number } => w.end !== undefined)
    .sort((a, b) => a.start - b.start);
  // The worker ducks the music under words; slices that hold none are held to be spoken whole.
  const spoken = clips.map((c) => ({ start: c.at, end: c.at + (c.to - c.from) }));
  if (!only) return { clips, words: words.length > 0 ? words : spoken };
  const own = words.flatMap((w) => {
    const start = Math.max(0, w.start - from);
    const end = Math.min(only.dur, w.end - from);
    return end > start ? [{ start, end }] : [];
  });
  return { clips, words: own.length > 0 ? own : spoken };
}

/**
 * The most AAC has been measured to add to the true peak of clicks, dB (twelve click sounds at
 * three ceilings, 2026-12-23: +0.2 for a 5 kHz tick). A mix of effects alone, whose peaks stand at
 * the ceiling, is mixed this far under it, so that the file keeps to the ceiling, and the loudness
 * check allows the same over it for a click that encodes worse than those measured.
 */
export const ENCODER_ROOM = 0.2;

/** The worker job that mixes `plan`: `{id, task: "mix", input}`. */
export async function mixJob(
  id: string,
  plan: MixPlan,
  exec: Exec = localExec,
): Promise<{ id: string; task: "mix"; input: Record<string, unknown> }> {
  const { film, table, beat } = plan;
  const source = voiceSource(film);
  const voice = voicePlan(film, table, beat);
  const starts = beatStarts(film);
  const only = beat === undefined ? undefined : film.beats.find((b) => b.id === beat);
  if (beat !== undefined && !only) throw new Error(`the film has no beat ${beat} to mix`);
  const from = beat === undefined ? 0 : (starts.get(beat) ?? 0);
  const duration = only ? only.dur : filmSeconds(film);
  const { mix } = film.sound;
  const music = film.sound.music;
  const placed = await placeEffects(
    only ? { ...plan, beats: { [only.id]: plan.beats[only.id] as Beat } } : plan,
    exec,
  );
  if (!voice && !music && placed.length === 0) {
    throw new Error(`${beat ? `beat ${beat}` : "the film"} has no voice, music or effects to mix`);
  }
  const holds = film.sound.holds ?? [];
  return {
    id,
    task: "mix",
    input: {
      deliverable: plan.deliverable,
      targetLufs: mix.targetLufs,
      maxDbtp: voice || music ? mix.maxDbtp : mix.maxDbtp - ENCODER_ROOM,
      ...(mix.voiceBus ? { voiceBus: mix.voiceBus } : {}),
      ...(mix.duck ? { duck: mix.duck } : {}),
      duration,
      outDir: plan.outDir,
      ...(voice && source
        ? { voice: { file: assetPath(plan, source.take, "the voice take"), ...voice } }
        : {}),
      ...(music
        ? {
            music: {
              file: assetPath(plan, music.asset, "the music"),
              ...(from > 0 ? { from } : {}),
            },
          }
        : {}),
      effects: placed.map((e) => ({
        file: e.file,
        at: e.at - from,
        in: e.in,
        dur: e.dur,
        gainDb: e.gainDb,
        pan: e.pan,
      })),
      sections: only
        ? [{ from: 0, to: duration }]
        : film.beats.map((b) => {
            const at = starts.get(b.id) ?? 0;
            return { from: at, to: at + b.dur };
          }),
      holds: only ? within(holds, from, duration) : holds,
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
