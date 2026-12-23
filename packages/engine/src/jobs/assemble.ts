/**
 * The `assemble` job: one video of a film or of a beat, in one format, encoded from rendered
 * frames, or, when those are gone, the picture of the video already there copied, with the mix
 * muxed in or a silent track. It is written beside its place under a name of its own, hashed, then
 * renamed, so a job that is killed or fails leaves no file that counts; what it made is in the
 * job's `made`, the video with the sound parts that are in it.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, posix } from "node:path";
import type { BeatFilm, FormatId, MadeFile } from "@framevise/spec";
import { CORRECTION_STEP, judgeSound, LOUDNESS_TOLERANCE } from "../checks/renders.ts";
import { filmPath } from "../film/confine.ts";
import { fileDigest } from "../film/fingerprint.ts";
import { assembleFormat, type BeatRender, replaceTrack } from "../media/assemble.ts";
import type { Exec } from "../media/exec.ts";
import { loudness } from "../media/measure.ts";
import { declared, PEAKS } from "./peaks.ts";
import type { Runner } from "./runner.ts";

export const ASSEMBLE_KIND = "assemble";

export interface AssembleJob {
  /** The film folder. */
  dir: string;
  /** The film, or the one beat of it, that is encoded. */
  spec: BeatFilm;
  format: FormatId;
  /** Each beat's frames; absent, the picture of the video at `path` is copied. */
  renders?: Readonly<Record<string, BeatRender>>;
  /**
   * The mix the video takes, with the parts it is the sum of, by their paths in the film, and
   * what the encoded track is held to.
   */
  sound?: {
    mix: string;
    files: readonly MadeFile[];
    limits: { target: number; maxDbtp: number };
    clicksOnly: boolean;
  };
  /** Where the video goes, by its path in the film. */
  path: string;
  from: NonNullable<MadeFile["from"]>;
  /** Throws when what the video was encoded from is no longer what `from` says. */
  unchanged: () => Promise<void>;
}

export interface AssembleOutput {
  path: string;
  frames: number;
  /** The gain the mix took so that the encoded track meets its limits, dB; absent for none. */
  gainDb?: number;
  /** Which limit the encoded track misses all the same, and what a person can do. */
  unmet?: string;
}

/** What the engine stopped while encoding left beside `name`. */
const leftBehind = (file: string, name: string) =>
  file.startsWith(`.${name}.`) && file.endsWith(".tmp.mp4");

/** The most encodes of one video's track. */
const PASSES = 3;
/**
 * The most a correction raises a mix, dB: the encoder takes under 2 dB off a peak, and more would
 * raise what the mixer's own cap on its gain keeps down.
 */
const MOST_RAISED = 3;

/** The gain to try after `gainDb` gave `measured`: the ceiling wins over the loudness. */
function nextGain(
  { lufs, dbtp }: { lufs: number; dbtp: number },
  { target, maxDbtp }: { target: number; maxDbtp: number },
  gainDb: number,
): number {
  const want = Math.abs(lufs - target) <= LOUDNESS_TOLERANCE ? 0 : target - lufs;
  const room = maxDbtp - CORRECTION_STEP - dbtp;
  const step =
    dbtp > maxDbtp ? Math.min(want, room) : want > 0 ? Math.max(0, Math.min(want, room)) : want;
  return Math.round(Math.min(MOST_RAISED, gainDb + step) * 100) / 100;
}

/** One encode of a video, and what its track measures. */
interface Pass {
  file: string;
  gainDb: number;
  measured: { lufs: number; dbtp: number };
}

/** Under the ceiling and nearest the target; with none under it, the lowest peak. */
function best(passes: readonly Pass[], { target, maxDbtp }: { target: number; maxDbtp: number }) {
  const rank = ({ measured: { lufs, dbtp } }: Pass): [number, number] =>
    dbtp > maxDbtp ? [1, dbtp] : [0, Math.abs(lufs - target)];
  return [...passes].sort((a, b) => rank(a)[0] - rank(b)[0] || rank(a)[1] - rank(b)[1])[0] as Pass;
}

/**
 * Holds the track of the video just encoded to its limits, measured on the file: outside them,
 * the track is encoded again from the mix with one gain, the picture copied, three encodes at most.
 */
async function corrected(
  first: string,
  another: () => string,
  sound: NonNullable<AssembleJob["sound"]> & { wav: string },
  fps: number,
  exec: Exec,
): Promise<{ file: string; gainDb: number; unmet?: string }> {
  const { limits, clicksOnly, wav } = sound;
  const passes: Pass[] = [{ file: first, gainDb: 0, measured: await loudness(first, exec) }];
  for (;;) {
    const last = passes[passes.length - 1] as Pass;
    if (judgeSound(last.measured, limits, clicksOnly).ok) {
      return { file: last.file, gainDb: last.gainDb };
    }
    const gainDb = nextGain(last.measured, limits, last.gainDb);
    if (passes.length === PASSES || gainDb === last.gainDb) break;
    const file = another();
    await replaceTrack({ video: first, file, mix: wav, gainDb }, fps, exec);
    passes.push({ file, gainDb, measured: await loudness(file, exec) });
  }
  const kept = best(passes, limits);
  const { unmet } = judgeSound(kept.measured, limits, clicksOnly);
  return { file: kept.file, gainDb: kept.gainDb, ...(unmet ? { unmet } : {}) };
}

/** Records beside the kept mix the gain its encoded track took; with none, there is no record. */
function keptGain(dir: string, mix: string, gainDb: number): MadeFile[] {
  const path = `${dirname(mix)}/gain.json`;
  rmSync(filmPath(dir, path), { force: true });
  if (!gainDb) return [];
  const text = `${JSON.stringify({ gainDb })}\n`;
  writeFileSync(filmPath(dir, path), text);
  return [{ path, sha256: createHash("sha256").update(text).digest("hex") }];
}

export function assembleRunner(): Runner {
  return {
    kind: ASSEMBLE_KIND,
    resources: () => declared(PEAKS.assemble),
    run: async (input, ctx) => {
      const { dir, spec, format, renders, sound, path, from, unchanged } = input as AssembleJob;
      const folder = posix.dirname(path);
      const name = basename(path, ".mp4");
      mkdirSync(dirname(filmPath(dir, path)), { recursive: true });
      for (const file of readdirSync(filmPath(dir, folder))) {
        if (leftBehind(file, name)) {
          rmSync(filmPath(dir, join(folder, file), { linkItself: true }), { force: true });
        }
      }
      const temps: string[] = [];
      const temporary = () => {
        const temp = filmPath(dir, `${folder}/.${name}.${randomUUID()}.tmp.mp4`);
        temps.push(temp);
        return temp;
      };
      try {
        const file = temporary();
        const track = sound ? { mix: filmPath(dir, sound.mix) } : { silent: true };
        const frames = renders
          ? (await assembleFormat(spec, format, renders, { file, ...track }, ctx.exec)).frames
          : await replaceTrack({ video: filmPath(dir, path), file, ...track }, spec.fps, ctx.exec);
        const held = sound
          ? await corrected(
              file,
              temporary,
              { ...sound, wav: filmPath(dir, sound.mix) },
              spec.fps,
              ctx.exec,
            )
          : { file, gainDb: 0 };
        await unchanged();
        const gain = sound ? keptGain(dir, sound.mix, held.gainDb) : [];
        const sha256 = await fileDigest(held.file, { signal: ctx.signal });
        renameSync(held.file, filmPath(dir, path));
        const output: AssembleOutput = {
          path,
          frames,
          ...(held.gainDb ? { gainDb: held.gainDb } : {}),
          ...("unmet" in held && held.unmet ? { unmet: held.unmet } : {}),
        };
        return {
          credits: 0,
          output,
          made: [{ path, sha256, from }, ...(sound?.files ?? []), ...gain],
        };
      } finally {
        for (const temp of temps) rmSync(temp, { force: true });
      }
    },
  };
}
