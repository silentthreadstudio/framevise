/**
 * The `mix` job: the sound of one video, mixed by the audio worker into a folder of its own beside
 * its place, hashed, then swapped in whole. So the three parts and the mix are all there from one
 * run or none of them is: a job that fails, is cancelled or dies leaves the old set, and what it
 * made of a new one is cleared by the next.
 */
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, posix } from "node:path";
import { SHIPPED } from "../client/shipped.ts";
import { filmPath } from "../film/confine.ts";
import { fileDigest } from "../film/fingerprint.ts";
import { type MixOutput, type MixPlan, mixJob, placeEffects, runMix } from "../media/mix.ts";
import { SOUND_FILES } from "../media/sound.ts";
import { declared, MIX_GB_PER_MINUTE, PEAKS } from "./peaks.ts";
import type { Runner } from "./runner.ts";

export const MIX_KIND = "mix";

/** The audio worker as framevise brings it. An engine runs it from where `audioTools` says. */
export const AUDIO_WORKER = join(SHIPPED, "workers", "audio");

export interface MixRunnerOptions {
  /** The audio worker's folder; `AUDIO_WORKER` when absent. */
  worker?: string;
  /** What runs in place of the worker's `uv run …` command line; a stand-in in tests. */
  command?: (argv: readonly string[]) => readonly string[];
}

export interface MixJobInput {
  /** The film folder. */
  dir: string;
  /** The sound folder, by its path in the film. */
  folder: string;
  plan: Omit<MixPlan, "outDir">;
  /** The hash of what the sound is made from. */
  sound: string;
  /** Throws when the sound is no longer made from what `sound` says. */
  unchanged: () => Promise<void>;
}

export interface MixJobOutput {
  lufs: number;
  targetLufs: number;
  dbtp: number;
  flags: MixOutput["flags"];
  /** The effects that hold the mix under its target, the worst first. */
  tooLoud?: { beat: string; id: string; overDb: number }[];
}

export function mixRunner({ worker = AUDIO_WORKER, command }: MixRunnerOptions = {}): Runner {
  return {
    kind: MIX_KIND,
    resources: (input) => {
      const { plan } = input as MixJobInput;
      const mixed = plan.film.beats.filter((b) => plan.beat === undefined || b.id === plan.beat);
      const seconds = mixed.reduce((sum, b) => sum + b.dur, 0);
      const memGb = PEAKS.mix.memGb + (MIX_GB_PER_MINUTE * seconds) / 60;
      return { ...declared(PEAKS.mix), memGb: Math.ceil(memGb * 10) / 10 };
    },
    run: async (input, ctx) => {
      const { dir, folder, plan, sound, unchanged } = input as MixJobInput;
      const parent = posix.dirname(folder);
      const name = basename(folder);
      mkdirSync(filmPath(dir, parent), { recursive: true });
      for (const entry of readdirSync(filmPath(dir, parent))) {
        if (entry.startsWith(`.${name}.`) && /\.(tmp|old)$/.test(entry)) {
          rmSync(filmPath(dir, `${parent}/${entry}`, { linkItself: true }), {
            recursive: true,
            force: true,
          });
        }
      }
      const id = randomUUID();
      const temp = `${parent}/.${name}.${id}.tmp`;
      const old = `${parent}/.${name}.${id}.old`;
      const jobs = mkdtempSync(join(tmpdir(), "fv-mix-"));
      try {
        const job = await mixJob(ctx.job, { ...plan, outDir: filmPath(dir, temp) }, ctx.exec);
        const out = await runMix(job, {
          worker,
          dir: jobs,
          exec: (argv, options) =>
            ctx.exec(command && argv[0] === "uv" ? command(argv) : argv, options),
        });
        const tooLoud = await louder(plan, out, ctx.exec);
        const made = [];
        for (const file of SOUND_FILES) {
          const sha256 = await fileDigest(filmPath(dir, `${temp}/${file}`), { signal: ctx.signal });
          made.push({ path: `${folder}/${file}`, sha256, from: { sound } });
        }
        await unchanged();
        ctx.signal.throwIfAborted();
        if (lstatSync(filmPath(dir, folder), { throwIfNoEntry: false })) {
          renameSync(filmPath(dir, folder), filmPath(dir, old));
        }
        renameSync(filmPath(dir, temp), filmPath(dir, folder));
        const output: MixJobOutput = {
          lufs: out.lufs,
          targetLufs: out.targetLufs,
          dbtp: out.dbtp,
          flags: out.flags,
          ...(tooLoud.length > 0 ? { tooLoud } : {}),
        };
        return { credits: 0, output, made };
      } finally {
        for (const left of [temp, old]) {
          rmSync(filmPath(dir, left), { recursive: true, force: true });
        }
        rmSync(jobs, { recursive: true, force: true });
      }
    },
  };
}

/** The worker's too-loud effects by beat and id: its places are those `placeEffects` gives. */
async function louder(
  plan: Omit<MixPlan, "outDir">,
  { tooLoud }: MixOutput,
  exec: Parameters<typeof placeEffects>[1],
) {
  if (!tooLoud?.length) return [];
  const own = plan.beat
    ? { ...plan, beats: { [plan.beat]: plan.beats[plan.beat] as (typeof plan.beats)[string] } }
    : plan;
  const placed = await placeEffects({ ...own, outDir: "" }, exec);
  return tooLoud.flatMap(({ effect, overDb }) => {
    const e = placed[effect];
    return e ? [{ beat: e.beat, id: e.id, overDb }] : [];
  });
}
