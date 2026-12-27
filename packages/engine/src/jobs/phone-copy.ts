/**
 * The `phone-copy` job: a finished film once more, small enough to send and in a form that every
 * phone plays. H.264 main with 4:2:0 colours, at most 1280 pixels and 30 pictures a second, with
 * its index first, so that it starts before it is all there.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync, rmSync, utimesSync } from "node:fs";
import { dirname, join } from "node:path";
import { filmPath } from "../film/confine.ts";
import { type Exec, run } from "../media/exec.ts";
import { probe } from "../media/measure.ts";
import { declared, PEAKS } from "./peaks.ts";
import type { Runner } from "./runner.ts";

export const PHONE_KIND = "phone-copy";

export interface PhoneInput {
  /** The film folder. */
  dir: string;
  /** The film, and where its copy goes, by their paths in the film. */
  from: string;
  path: string;
  /** The time the copy is given, by which it is known to be of this film. */
  at: number;
}

/** What a copy may weigh, in bits, and what its sound takes of that each second. */
const WEIGHT = 9e6 * 8;
const SOUND = 128_000;

export function phoneRunner(): Runner {
  return {
    kind: PHONE_KIND,
    resources: () => declared(PEAKS.assemble),
    async run(raw, ctx) {
      const { dir, from, path, at } = raw as PhoneInput;
      const source = filmPath(dir, from);
      const { video, audio, duration } = await probe(source, ctx.exec);
      if (!video?.w || !video.h || !(duration > 0)) throw new Error(`${from} holds no film`);
      const most = Math.min(3e6, Math.max(4e5, WEIGHT / duration - SOUND));
      const side = Math.min(1280, Math.max(video.w, video.h));
      const folder = dirname(path);
      mkdirSync(filmPath(dir, folder), { recursive: true });
      const temp = filmPath(dir, join(folder, `.phone.${randomUUID()}.tmp.mp4`));
      const exec: Exec = (argv, spawned) =>
        ctx.exec(argv, {
          ...spawned,
          onLine: (line) => {
            spawned?.onLine?.(line);
            const done = /^out_time_us=(\d+)$/.exec(line)?.[1];
            if (done) ctx.progress(Number(done) / 1e6 / duration);
          },
        });
      try {
        await run(exec, [
          ...["ffmpeg", "-v", "error", "-nostats", "-progress", "pipe:1", "-y", "-i", source],
          ...["-map", "0:v:0", ...(audio ? ["-map", "0:a:0"] : [])],
          "-vf",
          `scale=${side}:${side}:force_original_aspect_ratio=decrease:force_divisible_by=2`,
          ...["-fpsmax", "30", "-c:v", "libx264", "-profile:v", "main", "-pix_fmt", "yuv420p"],
          ...["-preset", "medium", "-crf", "23"],
          ...["-maxrate", String(Math.round(most)), "-bufsize", String(Math.round(most * 2))],
          ...["-c:a", "aac", "-b:a", String(SOUND), "-ar", "48000", "-ac", "2"],
          ...["-movflags", "+faststart", temp],
        ]);
        ctx.signal.throwIfAborted();
        utimesSync(temp, at, at);
        renameSync(temp, filmPath(dir, path));
      } finally {
        rmSync(temp, { force: true });
      }
      return { credits: 0, output: { path } };
    },
  };
}
