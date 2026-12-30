/**
 * The pictures of a clip one by one, and only those that are asked for: decoded from the key picture
 * before each, the most wanted first. A clip that this cannot be done with is gone through by a
 * player that nobody sees.
 */

import { type Samples, samples } from "../../../shared/player/samples.ts";
import { seekTime } from "../../../shared/player/transport.ts";
import type { ReadRange } from "../../../shared/review/whole.ts";

/** What a texture is filled from. */
export type Picture = VideoFrame | HTMLVideoElement;

export interface Source {
  /** These, in this order, and nothing asked for before. */
  want(frames: readonly number[]): void;
  close(): void;
}

export interface Of {
  read: ReadRange;
  size: number;
  src: string;
  frames: number;
  rate: number;
  /** Gives one picture. It is taken back when this returns. */
  give(frame: number, picture: Picture): void;
}

/** So many bytes of the clip are kept, for he goes back and forth over the same second. */
const KEPT = 24_000_000;

export function openSource(of: Of): Source {
  let wanted: readonly number[] = [];
  let closed = false;
  let real: Source | undefined;
  const begin = async () => {
    const table = typeof VideoDecoder === "undefined" ? undefined : await samples(of.read, of.size);
    if (closed) return;
    real = (table?.count === of.frames && (await able(of, table))) || sought(of);
    if (closed) return real.close();
    real.want(wanted);
  };
  begin().catch(() => {
    if (closed) return;
    real = sought(of);
    real.want(wanted);
  });
  return {
    want(frames) {
      wanted = frames;
      real?.want(frames);
    },
    close() {
      closed = true;
      real?.close();
    },
  };
}

async function able(of: Of, table: Samples): Promise<Source | undefined> {
  const config: VideoDecoderConfig = {
    codec: table.codec,
    codedWidth: table.w,
    codedHeight: table.h,
    description: table.description,
  };
  const { supported } = await VideoDecoder.isConfigSupported(config);
  return supported ? decoded(of, table, config) : undefined;
}

function decoded(of: Of, table: Samples, config: VideoDecoderConfig): Source {
  let wanted: readonly number[] = [];
  let need = new Set<number>();
  let busy = false;
  let closed = false;
  let fallen: Source | undefined;
  const bytes = new Map<number, Uint8Array>();
  const decoder = new VideoDecoder({
    output(picture) {
      const frame = picture.timestamp;
      if (!closed && need.has(frame)) of.give(frame, picture);
      picture.close();
    },
    error() {
      if (closed || fallen) return;
      fallen = sought(of);
      fallen.want(wanted);
    },
  });
  decoder.configure(config);
  const at = (frame: number) => table.sample[frame] ?? 0;
  const keyOf = (frame: number) => table.key[at(frame)] ?? 0;

  /** The stretch of the file from a key to before the next, as it lies there. */
  const stretch = async (key: number) => {
    const had = bytes.get(key);
    if (had) {
      bytes.delete(key);
      bytes.set(key, had);
      return had;
    }
    let last = key;
    while (last + 1 < table.count && table.key[last + 1] === key) last++;
    const from = table.offset[key] ?? 0;
    const got = await of.read(from, (table.offset[last] ?? 0) + (table.size[last] ?? 0));
    bytes.set(key, got);
    let all = [...bytes.values()].reduce((sum, one) => sum + one.length, 0);
    for (const [old, one] of bytes) {
      if (all <= KEPT || old === key) break;
      bytes.delete(old);
      all -= one.length;
    }
    return got;
  };

  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      while (!closed && !fallen && wanted[0] !== undefined) {
        const key = keyOf(wanted[0]);
        const got = await stretch(key);
        // What he wants may be another by now.
        if (closed || wanted[0] === undefined || keyOf(wanted[0]) !== key) continue;
        const here = wanted.filter((frame) => keyOf(frame) === key);
        need = new Set(here);
        wanted = wanted.filter((frame) => !need.has(frame));
        const last = Math.max(...here.map(at));
        for (let i = key; i <= last; i++) {
          const from = (table.offset[i] ?? 0) - (table.offset[key] ?? 0);
          decoder.decode(
            new EncodedVideoChunk({
              type: i === key ? "key" : "delta",
              timestamp: table.frame[i] ?? 0,
              data: got.subarray(from, from + (table.size[i] ?? 0)),
            }),
          );
        }
        await decoder.flush();
      }
    } catch {
      // The decoder says itself when it cannot go on; a file that went away gives no more.
    } finally {
      busy = false;
    }
  };
  return {
    want(frames) {
      wanted = frames;
      if (fallen) fallen.want(frames);
      else void run();
    },
    close() {
      closed = true;
      fallen?.close();
      if (decoder.state !== "closed") decoder.close();
    },
  };
}

function sought({ src, rate, give }: Of): Source {
  const video = document.createElement("video");
  [video.crossOrigin, video.preload, video.muted] = ["anonymous", "auto", true];
  video.src = src;
  let wanted: readonly number[] = [];
  let busy = false;
  let closed = false;
  const next = () => {
    const [frame, ...rest] = wanted;
    if (busy || closed || frame === undefined || video.readyState < 1) return;
    busy = true;
    wanted = rest;
    video.requestVideoFrameCallback(() => {
      if (closed) return;
      give(frame, video);
      busy = false;
      next();
    });
    video.currentTime = seekTime(frame, rate);
  };
  video.addEventListener("loadedmetadata", next);
  return {
    want(frames) {
      wanted = frames;
      next();
    },
    close() {
      closed = true;
      video.removeAttribute("src");
      video.load();
    },
  };
}
