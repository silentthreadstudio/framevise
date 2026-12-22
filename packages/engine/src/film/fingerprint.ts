/**
 * The film folder as it stands, by content: what a check report compares to tell whether it was
 * made on this film. It reads every file but the ones left out below, so a touch, a re-save or a
 * copy of the folder changes nothing, and any byte, name, new or removed file does.
 */
import { createHash } from "node:crypto";
import {
  type BigIntStats,
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readdirSync,
  readlinkSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { inside } from "./confine.ts";

/** What does not count, by its path in the folder. */
const LEFT_OUT = [
  /^critique\/checks\.json$/, // the report itself
  /^manifest\.jsonl$/, // the engine's record of the files, which count where they are
  /^decisions\/[^/]+\.json$/, // the engine's record of the gates
  /^notes\/[^/]+\.json$/, // the engine's record of the notes
  /(^|\/)renders$/, // made from the film; each report cell holds the hash of the ones it judged
  /^\.fv$/, // the frames of renders
  // HyperFrames' own state, but the files the pinned CLI lets a composition draw or play.
  /(^|\/)\.hyperframes\/(?!studio-(motion|manual-edits)\.json$|requests(\/|$)|prepared-assets(?!\/downloads)(\/|$))/i,
];
/** Files that are no input of a render, so never what makes one out of date. */
const MADE = new Set(["cues.json", "sound/stems/voice.wav"]);
/** Folders the same holds for, and dot files and folders but HyperFrames' served state. */
const NOT_AN_INPUT =
  /^(critique|decisions|notes|styleframes|node_modules)(\/|$)|(^|\/)\.(?!hyperframes(\/|$))/;
/**
 * Folders whose own times change when something is made in them, beside any that holds a renders
 * folder: the root (the cue table) and the stem's.
 */
const MADE_IN = /^$|^sound(\/stems)?$/;

export interface FilmState {
  /** One hash over the path and bytes of every file counted, and the target of every link. */
  fingerprint: string;
  /**
   * Every file seen, to tell what changed between two readings: the digest of one that counts, the
   * size, times and inode of a render, which does not.
   */
  seen: Map<string, string>;
  /**
   * The file or folder of the film a render is made from that changed last, by the later of its
   * modified and changed times: a file put there with an old date still counts as new, and one
   * removed changes its folder, unless things are made in that folder (`MADE_IN`).
   */
  newest: { path: string; at: number } | undefined;
}

/** A file's SHA-256, read in pieces: a recording may be larger than a buffer can hold. */
function read(path: string): string {
  const hash = createHash("sha256");
  const chunk = Buffer.allocUnsafe(1 << 20);
  const fd = openSync(path, "r");
  try {
    for (let n = readSync(fd, chunk); n > 0; n = readSync(fd, chunk)) {
      hash.update(chunk.subarray(0, n));
    }
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}

const identity = (s: BigIntStats) => `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;

/** A file's digest, kept in `digests` for as long as it keeps its size, times and inode. */
export function fileDigest(path: string, digests: Map<string, string> = new Map()): string {
  const key = `${path}\0${identity(statSync(path, { bigint: true }))}`;
  const known = digests.get(key) ?? read(path);
  digests.set(key, known);
  return known;
}

export function filmState(dir: string, digests: Map<string, string> = new Map()): FilmState {
  const root = realpathSync(dir);
  const hash = createHash("sha256");
  const seen = new Map<string, string>();
  let newest: FilmState["newest"];
  const aged = (path: string, s: BigIntStats) => {
    if (NOT_AN_INPUT.test(path) || MADE.has(path)) return;
    const at = Math.max(Number(s.mtimeNs), Number(s.ctimeNs)) / 1e6;
    if (!newest || at > newest.at) newest = { path, at };
  };
  const add = (path: string, what: string) => {
    seen.set(path, what);
    hash.update(`${JSON.stringify([path, what])}\n`);
  };
  /** `made` is inside a renders folder; `held` the linked folders walked to get here. */
  const walk = (folder: string, made: boolean, held: ReadonlySet<string>) => {
    for (const name of readdirSync(join(root, folder)).sort()) {
      const path = folder ? `${folder}/${name}` : name;
      const renders = made || name === "renders";
      if (!renders && LEFT_OUT.some((out) => out.test(path))) continue;
      const full = join(root, path);
      const entry = lstatSync(full, { bigint: true });
      const link = entry.isSymbolicLink() ? readlinkSync(full) : undefined;
      const target =
        link === undefined ? entry : statSync(full, { bigint: true, throwIfNoEntry: false });
      if (link !== undefined && !renders) {
        add(`${path} ->`, link);
        aged(path, entry);
      }
      if (target?.isFile()) {
        if (renders) seen.set(path, identity(target));
        else {
          add(path, fileDigest(full, digests));
          aged(path, target);
        }
      } else if (target?.isDirectory()) {
        const real = realpathSync(full);
        // A link to a folder is followed once, and never to one that holds the film.
        if (link !== undefined && (held.has(real) || real === root || inside(real, root))) continue;
        if (!renders && !MADE_IN.test(path) && !existsSync(join(full, "renders"))) {
          aged(path, target);
        }
        walk(path, renders, link === undefined ? held : new Set([...held, real]));
      }
    }
  };
  walk("", false, new Set());
  return { fingerprint: hash.digest("hex"), seen, newest };
}
