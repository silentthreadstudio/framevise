/**
 * How long a sound file runs, for the pieces cut from it: asked of ffprobe once for each content,
 * by the file's digest, so an owner's recording is measured like a made one. The file may come
 * from a stranger: it is read as audio from that one file, never as a list of others.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { childEnv } from "../jobs/proc/port.ts";

/** The containers a sound file may be, as the audio worker takes them; a playlist is none. */
const FORMATS =
  "wav,w64,aiff,caf,au,flac,mp3,ogg,aac,ac3,eac3,amr,asf,mov,matroska,mpeg,mpegts,avi";
/** The most a take is read to be measured, and the longest ffprobe may take over one. */
export const SOUND_MAX_BYTES = 2 ** 30;
const PROBE_MS = 10_000;

/** A file as it is now, to the digest of its bytes; then the digest to the length. */
const digests = new Map<string, string>();
const lengths = new Map<string, number>();

/** What ffprobe says `file` runs, seconds; throws when it holds no sound of a known length. */
function probed(file: string): number {
  const out = execFileSync(
    "ffprobe",
    [
      ...["-v", "error", "-protocol_whitelist", "file", "-format_whitelist", FORMATS],
      ...["-show_entries", "stream=codec_type,duration:format=duration", "-of", "json", file],
    ],
    { encoding: "utf8", env: childEnv(), stdio: ["ignore", "pipe", "ignore"], timeout: PROBE_MS },
  );
  const { streams, format } = JSON.parse(out) as {
    streams?: { codec_type?: string; duration?: string }[];
    format?: { duration?: string };
  };
  const sound = streams?.find((s) => s.codec_type === "audio");
  const seconds = Number(sound?.duration ?? (sound && format?.duration));
  if (!(Number.isFinite(seconds) && seconds > 0)) throw new Error("no sound of a known length");
  return seconds;
}

/**
 * The seconds the sound in `file` runs. `read` gives its bytes the safe way, and is asked only when
 * the file is not as it was last read. Throws, saying why, when it cannot be told.
 */
export function soundSeconds(file: string, read: () => Buffer): number {
  const s = statSync(file);
  if (s.size > SOUND_MAX_BYTES) throw new Error("it is larger than 1 GiB");
  const now = [file, s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join("\0");
  let digest = digests.get(now);
  if (digest === undefined) {
    digest = createHash("sha256").update(read()).digest("hex");
    digests.set(now, digest);
  }
  let seconds = lengths.get(digest);
  if (seconds === undefined) {
    try {
      seconds = probed(file);
    } catch {
      throw new Error("ffprobe reads no sound of a known length in it");
    }
    lengths.set(digest, seconds);
  }
  return seconds;
}
