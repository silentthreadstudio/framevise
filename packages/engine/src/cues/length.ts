/**
 * How long a sound file runs, for the pieces cut from it: asked of ffprobe once for each content,
 * by the file's digest, so an owner's recording is measured like a made one. Measuring never holds
 * the engine: it is done before a film is read, one file at a time, and the read takes only what is
 * kept. The file may come from a stranger: it is read as audio from that one file, never as a list
 * of others.
 */
import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import { fileDigest } from "../film/fingerprint.ts";
import { childEnv } from "../jobs/proc/port.ts";

/** The containers a sound file may be, as the audio worker takes them; a playlist is none. */
const FORMATS =
  "wav,w64,aiff,caf,au,flac,mp3,ogg,aac,ac3,eac3,amr,asf,mov,matroska,mpeg,mpegts,avi";
/** The most a take is read to be measured. */
export const SOUND_MAX_BYTES = 2 ** 30;
/** The longest one film's takes are measured in one go. */
export const MEASURE_MS = 10_000;

/** A file's seconds, or why they are not known. */
export type Length = { seconds: number } | { why: string };

const NOT_YET = { why: "it has not been measured yet" };
const RAN_OUT = {
  why:
    `the ${MEASURE_MS / 1000} s for measuring this film's takes ran out before it; ` +
    "the next cues build or submit tries again",
};
const TOO_LARGE = { why: "it is larger than 1 GiB" };
const NO_SOUND = { why: "ffprobe reads no sound of a known length in it" };
const UNREAD = { why: "it cannot be read" };

/** A file as it is now, to the digest of its bytes; then the digest to what ffprobe said. */
const digests = new Map<string, string>();
const known = new Map<string, Length>();
/** The files, as they are now, that the last measuring had no time for. */
const late = new Set<string>();

/** The file as it is now, or why nothing is asked about it. */
function now(file: string): { id: string } | { why: string } {
  try {
    const s = statSync(file);
    if (!s.isFile()) return UNREAD;
    if (s.size > SOUND_MAX_BYTES) return TOO_LARGE;
    return { id: [file, s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join("\0") };
  } catch {
    return UNREAD;
  }
}

/** What is kept of how long the sound in `file` runs. It reads none of it, and never waits. */
export function keptLength(file: string): Length {
  const at = now(file);
  if ("why" in at) return at;
  const digest = digests.get(at.id);
  const found = digest === undefined ? undefined : known.get(digest);
  return found ?? (late.has(at.id) ? RAN_OUT : NOT_YET);
}

const isKept = (file: string): boolean => {
  const at = now(file);
  return "why" in at || known.has(digests.get(at.id) ?? "");
};

/** What ffprobe says `file` runs within `ms`; `stopped` when it was still at it then. */
function probed(file: string, ms: number): Promise<Length | "stopped"> {
  const args = [
    ...["-v", "error", "-protocol_whitelist", "file", "-format_whitelist", FORMATS],
    ...["-show_entries", "stream=codec_type,duration:format=duration", "-of", "json", file],
  ];
  const options = { env: childEnv(), timeout: ms, killSignal: "SIGKILL" as const };
  return new Promise((resolve) => {
    execFile("ffprobe", args, options, (error, out) => {
      if (error?.killed) return resolve("stopped");
      if (error) return resolve(NO_SOUND);
      try {
        const { streams, format } = JSON.parse(out) as {
          streams?: { codec_type?: string; duration?: string }[];
          format?: { duration?: string };
        };
        const sound = streams?.find((s) => s.codec_type === "audio");
        const seconds = Number(sound?.duration ?? (sound && format?.duration));
        resolve(Number.isFinite(seconds) && seconds > 0 ? { seconds } : NO_SOUND);
      } catch {
        resolve(NO_SOUND);
      }
    });
  });
}

/** One measuring at a time, over all films. */
let turn: Promise<void> = Promise.resolve();

/**
 * Measures those of `files` of which nothing is kept, in `budget` ms of its own, counted from when
 * its turn comes. With nothing to measure it returns at once. A failure is kept like a length;
 * a file the time ran out on is not, so the next call takes it up. `may` says whether a file may
 * be opened, and throws when it may not.
 */
export function measureSounds(
  files: readonly string[],
  may: (file: string) => void,
  budget = MEASURE_MS,
): Promise<void> {
  if (files.every(isKept)) return Promise.resolve();
  const run = async () => {
    const end = Date.now() + budget;
    for (const file of files) {
      const at = now(file);
      if ("why" in at || isKept(file)) continue;
      late.delete(at.id);
      const left = end - Date.now();
      if (left <= 0) {
        late.add(at.id);
        continue;
      }
      try {
        may(file);
        let digest = digests.get(at.id);
        if (digest === undefined) {
          const signal = AbortSignal.timeout(left);
          digest = await fileDigest(file, { signal, maxBytes: SOUND_MAX_BYTES });
          digests.set(at.id, digest);
        }
        if (known.has(digest)) continue;
        // Only a file ffprobe had nearly all the time for, and gave nothing, is one that never will.
        const rest = Math.max(1, end - Date.now());
        const whole = rest > budget * 0.8;
        const found = await probed(file, rest);
        if (found !== "stopped") known.set(digest, found);
        else if (whole) known.set(digest, NO_SOUND);
        else late.add(at.id);
      } catch {
        // Not to be opened, or out of time while it was read: the next call asks again.
        if (Date.now() >= end) late.add(at.id);
      }
    }
  };
  turn = turn.then(run, run);
  return turn;
}
