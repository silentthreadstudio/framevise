/**
 * The files made from a finished film, each with its index first, so that it starts before it is all
 * there: `publish-copy`, as good to the eye and much smaller, and `phone-copy`, small enough to
 * send. Either may carry framevise's watermark and end with its outro (`film-adds.ts`). Before both,
 * `copy-sizes` encodes a few short pieces of the film in the same two ways and says what each copy
 * will weigh.
 */
import { randomUUID } from "node:crypto";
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
import { dirname, join } from "node:path";
import type { ExportAdds } from "@framevise/spec";
import { filmPath } from "../film/confine.ts";
import { type Exec, run } from "../media/exec.ts";
import { probe } from "../media/measure.ts";
import { type Added, addTo, withScratch } from "./film-adds.ts";
import { declared, PEAKS } from "./peaks.ts";
import type { Runner } from "./runner.ts";

export const PUBLISH_KIND = "publish-copy";
export const PHONE_KIND = "phone-copy";
export const SIZES_KIND = "copy-sizes";

export interface CopyInput {
  /** The film folder. */
  dir: string;
  /** The film, and where its copy goes, by their paths in the film. */
  from: string;
  path: string;
  /** The time the copy is given, by which it is known to be of this film. */
  at: number;
  /** What the copy carries; without it, it is the film alone. */
  adds?: ExportAdds;
}

export type SizesInput = Pick<CopyInput, "dir" | "from">;

/** What each copy will weigh, in bytes. An estimate. */
export interface CopySizes {
  publish: number;
  send: number;
}

/** What a copy is encoded from. */
interface Source {
  w: number;
  h: number;
  seconds: number;
  /** The codec of its sound; none when it is silent. */
  sound: string | undefined;
}

/** How a copy is encoded: a filter of its picture, and arguments of ffmpeg. */
interface Encoding {
  filter: string;
  picture: string[];
  sound: string[];
}

/**
 * To publish: the size and rate of the film, for a site that encodes it once more. On a film of 60 s
 * at 1080x1920 and 60 pictures a second it scored 96.8 of 100 (VMAF) against the original, and 93.6
 * in its worst hundredth, at a third of the weight.
 */
const publishing = ({ sound }: Source): Encoding => ({
  filter: "scale=out_range=tv",
  picture: [
    ...["-c:v", "libx264", "-profile:v", "high"],
    ...["-pix_fmt", "yuv420p", "-color_range", "tv", "-preset", "slow", "-crf", "22"],
  ],
  sound: sound === "aac" ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "256k"],
});

/** What the copy for the phone may weigh, in bytes, and what its sound takes in bits a second. */
const PHONE_BYTES = 9e6;
const PHONE_SOUND = 128_000;

/** For the phone: at most 1280 pixels and 30 pictures a second, in a form that every phone plays. */
const sending = ({ w, h, seconds }: Source): Encoding => {
  const most = Math.min(3e6, Math.max(4e5, (PHONE_BYTES * 8) / seconds - PHONE_SOUND));
  const side = Math.min(1280, Math.max(w, h));
  return {
    filter: `scale=${side}:${side}:force_original_aspect_ratio=decrease:force_divisible_by=2`,
    picture: [
      ...["-fpsmax", "30", "-c:v", "libx264", "-profile:v", "main", "-pix_fmt", "yuv420p"],
      ...["-preset", "medium", "-crf", "23"],
      ...["-maxrate", String(Math.round(most)), "-bufsize", String(Math.round(most * 2))],
    ],
    sound: ["-c:a", "aac", "-b:a", String(PHONE_SOUND), "-ar", "48000", "-ac", "2"],
  };
};

/** The most of the film's own weight at which a copy to publish is worth being another file. */
const WORTH = 0.85;

const COPIES = {
  [PUBLISH_KIND]: { encoding: publishing, peak: PEAKS["publish-copy"], worth: WORTH },
  [PHONE_KIND]: { encoding: sending, peak: PEAKS.assemble, worth: undefined },
} as const;

async function sourceOf(file: string, from: string, exec: Exec): Promise<Source> {
  const { video, audio, duration } = await probe(file, exec);
  if (!video?.w || !video.h || !(duration > 0)) throw new Error(`${from} holds no film`);
  const sound = audio && (await shown(exec, file, "a:0", "stream=codec_name"))[0];
  return { w: video.w, h: video.h, seconds: duration, sound };
}

/** What ffprobe shows of one stream, a line for each entry. */
async function shown(exec: Exec, file: string, stream: string, entries: string, at?: string) {
  const { lines } = await run(exec, [
    ...["ffprobe", "-v", "error", "-select_streams", stream, "-show_entries", entries],
    ...[...(at ? ["-read_intervals", at] : []), "-of", "csv=p=0", file],
  ]);
  return lines.map((line) => line.replace(/,$/, ""));
}

export function copyRunner(kind: keyof typeof COPIES): Runner {
  const { encoding, peak, worth } = COPIES[kind];
  return {
    kind,
    resources: (raw) => declared((raw as CopyInput).adds ? PEAKS["marked-copy"] : peak),
    async run(raw, ctx) {
      const input = raw as CopyInput;
      const { dir, from, path, at, adds } = input;
      const file = filmPath(dir, from);
      const source = await sourceOf(file, from, ctx.exec);
      const folder = dirname(path);
      mkdirSync(filmPath(dir, folder), { recursive: true });
      const temp = filmPath(dir, join(folder, `.copy.${randomUUID()}.tmp.mp4`));
      const encode = async ({ inputs, graph, ...added }: Added) => {
        // Sound that went through a filter is encoded anew.
        const heard = added.sound ? "filtered" : source.sound;
        const how = encoding({ ...source, seconds: added.seconds, sound: heard });
        const exec: Exec = (argv, spawned) =>
          ctx.exec(argv, {
            ...spawned,
            onLine: (line) => {
              spawned?.onLine?.(line);
              const done = /^out_time_us=(\d+)$/.exec(line)?.[1];
              const share = Math.min(1, Number(done) / 1e6 / added.seconds);
              if (done) ctx.progress(added.begins + (1 - added.begins) * share);
            },
          });
        const filters = [...graph, `[whole]${how.filter}[picture]`].join(";");
        await run(exec, [
          ...["ffmpeg", "-v", "error", "-nostats", "-progress", "pipe:1", "-y", ...inputs],
          ...["-filter_complex", filters, "-map", "[picture]"],
          ...(heard ? ["-map", added.sound ?? "0:a:0"] : []),
          ...[...how.picture, ...(heard ? how.sound : [])],
          ...["-movflags", "+faststart", temp],
        ]);
      };
      try {
        if (adds) {
          await withScratch(async (scratch) => encode(await addTo(input, adds, scratch, ctx)));
        } else {
          const { seconds } = source;
          await encode({ inputs: ["-i", file], graph: ["[0:v:0]null[whole]"], seconds, begins: 0 });
        }
        ctx.signal.throwIfAborted();
        if (!adds && worth !== undefined && statSync(temp).size > statSync(file).size * worth) {
          // Another encoding of the same film would only cost quality.
          rmSync(temp);
          copyFileSync(file, temp, constants.COPYFILE_FICLONE);
          chmodSync(temp, 0o644);
        }
        utimesSync(temp, at, at);
        renameSync(temp, filmPath(dir, path));
      } finally {
        rmSync(temp, { force: true });
      }
      return { credits: 0, output: { path } };
    },
  };
}

/** How many pieces of a film say what the whole will weigh, and the seconds of each. */
const PIECES = 5;
const PIECE = 2;

export function sizesRunner(): Runner {
  return {
    kind: SIZES_KIND,
    resources: () => declared(PEAKS["copy-sizes"]),
    async run(raw, ctx) {
      const { dir, from } = raw as SizesInput;
      const file = filmPath(dir, from);
      const source = await sourceOf(file, from, ctx.exec);
      const { seconds } = source;
      const [publish, send] = [publishing(source), sending(source)];
      const temp = filmPath(dir, join("finished", `.sizes.${randomUUID()}.tmp`));
      mkdirSync(temp, { recursive: true });
      /** Bytes of the same seconds: as they are in the film, and in each of its copies. */
      const sum = { film: 0, publish: 0, send: 0 };
      try {
        const length = Math.min(PIECE, seconds / PIECES);
        const outs = { publish: join(temp, "publish.h264"), send: join(temp, "send.h264") };
        for (let i = 0; i < PIECES; i++) {
          const at = (((i + 0.5) * seconds) / PIECES - length / 2).toFixed(3);
          await run(ctx.exec, [
            ...["ffmpeg", "-v", "error", "-y", "-ss", at, "-t", String(length), "-i", file],
            ...["-map", "0:v:0", "-vf", publish.filter, ...publish.picture, outs.publish],
            ...["-map", "0:v:0", "-vf", send.filter, ...send.picture, outs.send],
          ]);
          const [begins, ends] = [Number(at), Number(at) + length];
          const what = "packet=pts_time,size";
          for (const packet of await shown(ctx.exec, file, "v:0", what, `${at}%${ends}`)) {
            const [second = 0, size = 0] = packet.split(",").map(Number);
            // It reads from the whole picture before that second, which is not in the piece.
            if (second >= begins && second < ends) sum.film += size;
          }
          sum.publish += statSync(outs.publish).size;
          sum.send += statSync(outs.send).size;
          ctx.progress((i + 1) / PIECES);
        }
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
      const whole = statSync(file).size;
      const rate = Number((await shown(ctx.exec, file, "v:0", "stream=bit_rate"))[0]) || 0;
      const picture = rate > 0 ? Math.min(whole, (rate * seconds) / 8) : whole;
      // By their share of the film, which knows how much heavier its other seconds are. The file to
      // publish has the sound as it is.
      const share = (bytes: number) => (bytes / Math.max(1, sum.film)) * picture;
      const output: CopySizes = {
        publish: Math.round(Math.min(whole, share(sum.publish) + whole - picture)),
        send: Math.round(Math.min(whole, PHONE_BYTES, share(sum.send))),
      };
      if (output.publish > whole * WORTH) output.publish = whole;
      return { credits: 0, output };
    },
  };
}
