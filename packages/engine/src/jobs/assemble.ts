/**
 * The `assemble` job: one video of a film or of a beat, in one format, encoded from rendered
 * frames, or, when those are gone, the picture of the video already there copied, with the mix
 * muxed in or a silent track. It is written beside its place under a name of its own, hashed, then
 * renamed, so a job that is killed or fails leaves no file that counts; what it made is in the
 * job's `made`, the video with the sound parts that are in it.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join, posix } from "node:path";
import type { BeatFilm, FormatId, MadeFile } from "@framevise/spec";
import { filmPath } from "../film/confine.ts";
import { fileDigest } from "../film/fingerprint.ts";
import { assembleFormat, type BeatRender, replaceTrack } from "../media/assemble.ts";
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
  /** The mix the video takes, with the parts it is the sum of, by their paths in the film. */
  sound?: { mix: string; files: readonly MadeFile[] };
  /** Where the video goes, by its path in the film. */
  path: string;
  from: NonNullable<MadeFile["from"]>;
  /** Throws when what the video was encoded from is no longer what `from` says. */
  unchanged: () => Promise<void>;
}

export interface AssembleOutput {
  path: string;
  frames: number;
}

/** What the engine stopped while encoding left beside `name`. */
const leftBehind = (file: string, name: string) =>
  file.startsWith(`.${name}.`) && file.endsWith(".tmp.mp4");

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
      const temp = `${folder}/.${name}.${randomUUID()}.tmp.mp4`;
      try {
        const file = filmPath(dir, temp);
        const track = sound ? { mix: filmPath(dir, sound.mix) } : { silent: true };
        const frames = renders
          ? (await assembleFormat(spec, format, renders, { file, ...track }, ctx.exec)).frames
          : await replaceTrack({ video: filmPath(dir, path), file, ...track }, spec.fps, ctx.exec);
        await unchanged();
        const sha256 = await fileDigest(filmPath(dir, temp), { signal: ctx.signal });
        renameSync(filmPath(dir, temp), filmPath(dir, path));
        const output: AssembleOutput = { path, frames };
        return { credits: 0, output, made: [{ path, sha256, from }, ...(sound?.files ?? [])] };
      } finally {
        rmSync(filmPath(dir, temp), { force: true });
      }
    },
  };
}
