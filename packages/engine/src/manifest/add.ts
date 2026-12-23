/**
 * Brings a file, or one of the engine's effects, into a film and writes its manifest row through
 * the one writer. The bytes are copied to a staging folder first, cloned where macOS can, and
 * hashed there, so the row records what the film holds. The id check, the move into place and the
 * append then run without a pause, so of two adds of one id only one writes. An engine killed
 * between the two leaves a file no row names, under a name that holds its hash: no row is without
 * its file, and adding again takes the same id.
 *
 * An add changes and deletes only what framevise made: its own staged copy, and one an earlier add
 * left, which the engine knows by the note it wrote in its home. The source, and any other file of
 * the film, is read at most.
 */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  type Stats,
  statSync,
  writeFileSync,
} from "node:fs";
import { copyFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import {
  ASSET_MAX_BYTES,
  ASSET_VIDEO_MAX_BYTES,
  type Asset,
  type AssetAddRequest,
  type AssetCapability,
  type SynthName,
} from "@framevise/spec";
import { fileFault, printable, readAtMost } from "../client/registry.ts";
import { codeOf, filmPath, realTarget } from "../film/confine.ts";
import { fileDigest } from "../film/fingerprint.ts";
import { type Exec, localExec, withSignal } from "../media/exec.ts";
import { type SynthRecipe, synthesize, wav } from "../media/synth.ts";
import { RefusalError } from "../process/index.ts";
import { appendAssets, MANIFEST, readManifest } from "./write.ts";

/** Where a file waits while it is copied: under `.fv`, which no fingerprint counts. */
const STAGING = ".fv/asset";
/** The shape of a staged copy's name. A name makes no file framevise's: only a note does. */
const OWN = /^add-[0-9a-f]{16}\.[a-z0-9]+$/;
/** How long a copy may take: this long, and as long again for a slow disk's read of the file. */
const COPY_MS = 60_000;
const SLOW_BYTES_PER_MS = 5 * 1024;
/** The most a note is read to: it holds a film's path and three numbers. */
const NOTE_MAX_BYTES = 64 * 1024;

export interface AddOptions {
  /** Runs the copy's program. */
  exec?: Exec;
  /** The most the copy may take, ms. */
  copyMs?: number;
  /** Called between the look at the source and its copy; a test swaps it there. */
  looked?: () => void;
  /** Called once the copy is made, before the source is looked at again. */
  copied?: () => void | Promise<void>;
}

type Kind = Asset["kind"];

const starts = (head: Buffer, text: string, at = 0) =>
  head.subarray(at, at + text.length).equals(Buffer.from(text, "latin1"));
/** An MP4 or QuickTime file: its first box. */
const boxed = (head: Buffer) =>
  ["ftyp", "moov", "mdat", "wide", "free", "skip"].some((box) => starts(head, box, 4));
const mpeg = (head: Buffer) =>
  starts(head, "ID3") || (head[0] === 0xff && ((head[1] ?? 0) & 0xe0) === 0xe0);
const riff = (form: string) => (head: Buffer) => starts(head, "RIFF") && starts(head, form, 8);
const magic = (text: string) => (head: Buffer) => starts(head, text);
const markup = (first: string) => (head: Buffer) =>
  head
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .trimStart()
    .startsWith(first);

/** The endings framevise takes, with the kind each names and how its first bytes must read. */
const TYPES: Record<string, { kind: Kind; reads: (head: Buffer) => boolean }> = {
  wav: { kind: "audio", reads: riff("WAVE") },
  mp3: { kind: "audio", reads: mpeg },
  aac: { kind: "audio", reads: mpeg },
  flac: { kind: "audio", reads: magic("fLaC") },
  ogg: { kind: "audio", reads: magic("OggS") },
  m4a: { kind: "audio", reads: boxed },
  png: { kind: "image", reads: magic("\x89PNG\r\n\x1a\n") },
  jpg: { kind: "image", reads: magic("\xff\xd8\xff") },
  jpeg: { kind: "image", reads: magic("\xff\xd8\xff") },
  gif: { kind: "image", reads: magic("GIF8") },
  webp: { kind: "image", reads: riff("WEBP") },
  svg: { kind: "image", reads: markup("<") },
  mp4: { kind: "video", reads: boxed },
  mov: { kind: "video", reads: boxed },
  webm: { kind: "video", reads: magic("\x1a\x45\xdf\xa3") },
  glb: { kind: "model3d", reads: magic("glTF") },
  gltf: { kind: "model3d", reads: markup("{") },
  ttf: { kind: "font", reads: (h) => starts(h, "\x00\x01\x00\x00") || starts(h, "true") },
  otf: { kind: "font", reads: magic("OTTO") },
  ttc: { kind: "font", reads: magic("ttcf") },
  woff: { kind: "font", reads: magic("wOFF") },
  woff2: { kind: "font", reads: magic("wOF2") },
};

/** The kinds of file each capability may be. */
const FITS: Record<AssetCapability, readonly Kind[]> = {
  image: ["image"],
  "image-edit": ["image"],
  video: ["video"],
  model3d: ["model3d"],
  music: ["audio"],
  voice: ["audio"],
  sfx: ["audio"],
  capture: ["image", "video"],
  render: ["image", "audio", "video", "model3d"],
  font: ["font"],
};

const refuse = (message: string) => new RefusalError({ error: "validation", message });

const size = (bytes: number) =>
  bytes >= 2 ** 30 ? `${bytes / 2 ** 30} GiB` : `${bytes / 2 ** 20} MiB`;

/** The staged files of adds still running, which no other add may clear. */
const staged = new Set<string>();

/** Whether two looks saw one file or folder, by whatever names. */
const one = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino;

/**
 * Takes a macOS lock or append-only flag off a file framevise made. A clone carries its source's.
 * Not from a file that has another name, which may be the owner's.
 */
function unlock(path: string): void {
  const at = lstatSync(path, { throwIfNoEntry: false });
  if (process.platform !== "darwin" || !at?.isFile() || at.nlink > 1) return;
  execFileSync("/usr/bin/chflags", ["nouchg,nouappnd", path], { stdio: "ignore" });
}

/** Removes a file framevise made, if it will go; one that will not is left, and stops nothing. */
function discard(path: string): void {
  try {
    unlock(path);
  } catch {}
  try {
    rmSync(path, { force: true });
  } catch {}
}

/** What the engine notes of a staged copy: its film, its size and, once made, which file it is. */
interface Note {
  film: string;
  size: number;
  dev?: number;
  ino?: number;
}

/**
 * Where the notes are, in the engine's home and not in the film: a film that is passed on brings no
 * note with it, so no folder can say which of its files to remove.
 */
const notesIn = (home: string) => join(home, "staged");

/**
 * The notes' folder, when it is one framevise may use: a folder, or nothing yet. Behind a link is
 * someone else's folder, so nothing there is read, listed, written or removed, and an add goes on
 * without notes.
 */
function ownNotes(home: string): string | undefined {
  const folder = notesIn(home);
  const at = lstatSync(folder, { throwIfNoEntry: false });
  return !at || at.isDirectory() ? folder : undefined;
}

/** Writes the note of the staged copy `name` whole, and to the disk, before it returns. */
function writeNote(home: string, name: string, note: Note): void {
  const folder = ownNotes(home);
  if (!folder) return;
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const path = join(folder, `${name}.json`);
  writeFileSync(`${path}.tmp`, JSON.stringify(note), { flush: true });
  renameSync(`${path}.tmp`, path);
  const fd = openSync(folder, constants.O_RDONLY);
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * The note at `path`, or undefined when it cannot be read as one. Only an ordinary, small file is
 * read: a link is not followed, and a pipe is not waited on.
 */
function readNote(path: string): Note | undefined {
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const bytes = fstatSync(fd).isFile() ? readAtMost(fd, NOTE_MAX_BYTES) : undefined;
    if (!bytes) return undefined;
    const note = JSON.parse(bytes.toString("utf8")) as Note | null;
    return typeof note?.film === "string" && typeof note.size === "number" ? note : undefined;
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * Whether the file seen is the copy the note is of: the very file, or, for an engine killed before
 * it could say which, one no longer than the copy would be.
 */
const noted = (at: Stats, note: Note) =>
  at.isFile() &&
  (note.ino === undefined
    ? at.size <= note.size
    : at.ino === note.ino && at.dev === note.dev && at.size === note.size);

/** Drops the note of `name` once no file is left under it. */
function settle(home: string, left: string, name: string): void {
  const notes = ownNotes(home);
  if (notes && !lstatSync(left, { throwIfNoEntry: false })) discard(join(notes, `${name}.json`));
}

/**
 * Whether `entry` is a note a killed engine began: notes are written without a pause, under this
 * name until they are whole. Any other file in the folder is not framevise's to remove.
 */
function halfWritten(notes: string, entry: string): boolean {
  if (!entry.endsWith(".json.tmp") || !OWN.test(entry.slice(0, -".json.tmp".length))) return false;
  return lstatSync(join(notes, entry), { throwIfNoEntry: false })?.isFile() === true;
}

/**
 * Removes the copies a killed engine left in the film's staging folder: those the engine noted and
 * no other, whatever their names, and never the file `source`. A note whose file is gone, or is not
 * the one noted, is dropped. A lost or damaged note leaves its file where it is.
 */
function clearLeft(dir: string, home: string, source?: Stats): void {
  const notes = ownNotes(home);
  if (!notes || !existsSync(notes)) return;
  const film = realTarget(dir);
  const folder = filmPath(dir, STAGING);
  for (const entry of readdirSync(notes)) {
    if (halfWritten(notes, entry)) discard(join(notes, entry));
    const name = entry.slice(0, -".json".length);
    const left = join(folder, name);
    if (!entry.endsWith(".json") || !OWN.test(name) || staged.has(left)) continue;
    const note = readNote(join(notes, entry));
    if (note?.film !== film) continue;
    const at = lstatSync(left, { throwIfNoEntry: false });
    if (at && noted(at, note)) {
      if (source && one(at, source)) continue;
      discard(left);
      settle(home, left, name);
    } else {
      discard(join(notes, entry));
    }
  }
}

/** Makes the film's folder `path`, saying what to do when a file is in the way. */
function makeFolder(dir: string, path: string): void {
  try {
    mkdirSync(filmPath(dir, path), { recursive: true });
  } catch (e) {
    if (codeOf(e) !== "EEXIST" && codeOf(e) !== "ENOTDIR") throw e;
    throw refuse(`a file is where the folder ${path} goes: move or remove it, then add again`);
  }
}

/** An unused name in the film's staging folder, noted before anything is put there. */
function stage(dir: string, home: string, ext: string, size: number, source?: Stats): string {
  makeFolder(dir, STAGING);
  clearLeft(dir, home, source);
  const name = `add-${randomBytes(8).toString("hex")}.${ext}`;
  const temp = join(filmPath(dir, STAGING), name);
  writeNote(home, name, { film: realTarget(dir), size });
  staged.add(temp);
  return temp;
}

/** Removes what is left of a staged copy, and its note with it. */
function unstage(home: string, temp: string): void {
  discard(temp);
  settle(home, temp, basename(temp));
  staged.delete(temp);
}

/** Refuses a source in the staging folder, or below it: what is there is framevise's to remove. */
function outsideStaging(dir: string, file: string): void {
  const path = filmPath(dir, STAGING);
  // Not `throwIfNoEntry`: under Bun it still throws where a file stands for `.fv`.
  if (!existsSync(path)) return;
  const staging = statSync(path);
  // By identity, so that no other spelling of the folder passes.
  for (let at = realTarget(dirname(file)); ; at = dirname(at)) {
    if (one(statSync(at), staging)) {
      throw refuse(
        `${file} is in the film's ${STAGING}, framevise's own staging folder: move it out, then ` +
          "add it",
      );
    }
    if (at === dirname(at)) return;
  }
}

function freeId(dir: string, id: string): void {
  filmPath(dir, MANIFEST);
  if (readManifest(dir).some((row) => row.id === id)) {
    throw refuse(`asset id ${id} is already in ${MANIFEST}; give this one another --id`);
  }
}

/** Moves the staged file into the film and appends its row, both or neither. */
function commit(
  dir: string,
  temp: string,
  folder: string,
  row: Omit<Asset, "files">,
  sha256: string,
): Asset {
  const path = `${folder}/${row.id}-${sha256.slice(0, 8)}${extname(temp)}`;
  freeId(dir, row.id);
  makeFolder(dir, folder);
  const dest = filmPath(dir, path);
  // A file at the name already is kept if it is this one, as a killed add leaves it, and is never
  // written over.
  const there = lstatSync(dest, { throwIfNoEntry: false });
  // One of another size is not this file, and is not read: it may be of any length.
  const same = () => there?.size === lstatSync(temp).size && digestNow(dest) === sha256;
  if (there && (fileFault(there) !== undefined || !same())) {
    throw refuse(
      `${path} is already there and is not this file: move it away, or give another --id`,
    );
  }
  if (!there) renameSync(temp, dest);
  try {
    const [written] = appendAssets(dir, [{ ...row, files: [{ path, sha256 }] }]);
    return written as Asset;
  } catch (e) {
    if (!there) discard(dest);
    throw e;
  }
}

/** A file's hash, read without a pause, for a moment that may not have one. */
function digestNow(path: string): string {
  const hash = createHash("sha256");
  const chunk = Buffer.allocUnsafe(1 << 20);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    for (let n = readSync(fd, chunk); n > 0; n = readSync(fd, chunk)) {
      hash.update(chunk.subarray(0, n));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
}

/** The source as it is now, when it is a file that may be copied. */
function sourceAt(file: string): Stats {
  let stat: Stats;
  try {
    stat = lstatSync(file);
  } catch (e) {
    const code = String((e as { code?: unknown }).code);
    throw refuse(
      code === "ENOENT" || code === "ENOTDIR"
        ? `no file at ${file}`
        : `${file} cannot be read (${code})`,
    );
  }
  if (stat.isSymbolicLink()) throw refuse(`${file} is a link: add the file it points to`);
  // A file with other names is taken: the copy has one, and the source is only read.
  if (!stat.isFile()) throw refuse(`${file} ${fileFault(stat)}`);
  return stat;
}

/**
 * Copies `file` to `temp`. On macOS `cp -c` clones, so the copy takes no disk; Node's own copy
 * does not there. A clone keeps the source's lock and mode, which are taken off the copy. A `cp`
 * that does not end in time, as one reading a pipe would not, is killed.
 */
async function copy(file: string, temp: string, exec: Exec, ms: number): Promise<void> {
  if (process.platform === "darwin") {
    const signal = AbortSignal.timeout(ms);
    const cloned = await withSignal(signal, () => exec(["/bin/cp", "-c", file, temp]));
    if (cloned.code === 0) return;
    discard(temp);
    // What is there now may be why: a pipe is refused by name, and never opened again.
    sourceAt(file);
    if (signal.aborted) throw refuse(`${file} took more than ${ms / 1000} s to copy: add it again`);
  }
  await copyFile(file, temp, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
}

function headOf(path: string): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const head = Buffer.alloc(512);
    return head.subarray(0, readSync(fd, head, 0, head.length, 0));
  } finally {
    closeSync(fd);
  }
}

/** A credit as the manifest keeps it: only what was stated. */
const stated = <K extends string>(key: K, value: string | undefined) =>
  (value === undefined ? {} : { [key]: value }) as { [P in K]?: string };

/** The day, in UTC, as the manifest records when a source was read. */
const day = (at: string) => at.slice(0, 10);

async function addFile(
  dir: string,
  request: AssetAddRequest,
  home: string,
  { exec = localExec, copyMs, looked, copied: made }: AddOptions,
): Promise<Asset> {
  const { file, id, capability } = request;
  if (!file || !id || !capability) throw refuse("a file needs --id and --capability");
  if (!isAbsolute(file)) throw refuse(`${file} is not an absolute path`);
  freeId(dir, id);
  const source = sourceAt(file);
  const name = basename(file);
  const ext = extname(name).slice(1).toLowerCase();
  const type = Object.hasOwn(TYPES, ext) ? TYPES[ext] : undefined;
  if (!type) {
    throw refuse(`${name}: framevise takes files ending in ${Object.keys(TYPES).join(", ")}`);
  }
  if (!FITS[capability].includes(type.kind)) {
    throw refuse(
      `${name} is ${type.kind} by its ending, and --capability ${capability} takes ` +
        FITS[capability].join(" or "),
    );
  }
  const most = type.kind === "video" ? ASSET_VIDEO_MAX_BYTES : ASSET_MAX_BYTES;
  const tooLarge = () =>
    refuse(
      `${name} is larger than ${size(most)}, the most ` +
        `${/^[ai]/.test(type.kind) ? "an" : "a"} ${type.kind} may be ` +
        `(video ${size(ASSET_VIDEO_MAX_BYTES)}, anything else ${size(ASSET_MAX_BYTES)})`,
    );
  if (source.size > most) throw tooLarge();

  outsideStaging(dir, file);
  const temp = stage(dir, home, ext, source.size, source);
  try {
    looked?.();
    try {
      await copy(file, temp, exec, copyMs ?? COPY_MS + Math.ceil(source.size / SLOW_BYTES_PER_MS));
    } catch (e) {
      if (e instanceof RefusalError) throw e;
      throw refuse(`${name} could not be copied (${String((e as { code?: unknown }).code)})`);
    }
    const copied = lstatSync(temp);
    const { dev, ino } = copied;
    writeNote(home, basename(temp), { film: realTarget(dir), size: copied.size, dev, ino });
    await made?.();
    const after = sourceAt(file);
    const same = after.ino === source.ino && after.dev === source.dev;
    if (!same || after.mtimeMs !== source.mtimeMs || copied.size !== source.size) {
      throw refuse(`${name} changed while it was copied: add it again`);
    }
    if (!copied.isFile()) throw refuse(`${name} is not a file`);
    if (copied.size > most) throw tooLarge();
    unlock(temp);
    chmodSync(temp, 0o644);
    if (!type.reads(headOf(temp))) {
      throw refuse(`${name} does not read as a .${ext} file: give it the ending of what it is`);
    }
    const sha256 = await fileDigest(temp);
    const at = new Date().toISOString();
    return commit(
      dir,
      temp,
      type.kind === "audio" ? "sound" : type.kind === "font" ? "fonts" : "assets",
      {
        id,
        kind: capability === "capture" ? "capture" : type.kind,
        tool: "framevise asset add",
        capability,
        provider: request.provider ?? "user",
        cost: { credits: 0 },
        licence: {
          id: request.licence ?? "unknown",
          ...stated("url", request.licence_url),
          commercial: "unknown",
        },
        source: {
          ...stated("url", request.source),
          ...stated("author", request.author),
          read: day(at),
          note: `added from ${printable(name)}`,
        },
        made: { at },
      },
      sha256,
    );
  } finally {
    unstage(home, temp);
  }
}

/** The recipe of an effect for one film: its seed moves the noise, and a tick's or knock's pitch. */
function recipeOf(name: SynthName, seed: number): SynthRecipe {
  if (name === "tick") return { recipe: "tick", f0: 2300 + (600 * seed) / 2 ** 32 };
  // Low to high wood, over more than half an octave, so that two films' knocks are told apart.
  if (name === "knock") return { recipe: "knock", f0: 240 + (180 * seed) / 2 ** 32 };
  return { recipe: "swish" };
}

function addSynth(
  dir: string,
  film: string,
  name: SynthName,
  request: AssetAddRequest,
  home: string,
): Asset {
  const extra = (
    ["file", "capability", "provider", "licence", "licence_url", "source", "author"] as const
  ).find((key) => request[key] !== undefined);
  if (extra) throw refuse(`--synth takes --id only, not ${extra.replace("_", "-")}`);
  const id = request.id ?? `synth-${name}`;
  freeId(dir, id);
  const seed = createHash("sha256").update(`${film}\0${name}`).digest().readUInt32BE(0);
  const recipe = recipeOf(name, seed);
  const bytes = wav(synthesize(recipe, seed));
  const temp = stage(dir, home, "wav", bytes.length);
  try {
    writeFileSync(temp, bytes, { flag: "wx" });
    const at = new Date().toISOString();
    return commit(
      dir,
      temp,
      "sound",
      {
        id,
        kind: "audio",
        tool: "framevise synth",
        capability: "sfx",
        provider: "framevise",
        seed,
        params: recipe,
        cost: { credits: 0 },
        licence: { id: "unknown", commercial: "unknown" },
        source: { read: day(at), note: "framevise's own effect, made for this film" },
        made: { at },
      },
      createHash("sha256").update(bytes).digest("hex"),
    );
  } finally {
    unstage(home, temp);
  }
}

/**
 * Adds what `request` names to the film at `dir`, whose id is `film`, and returns its row. `home`
 * is the engine's, where staged copies are noted.
 */
export async function addAsset(
  dir: string,
  film: string,
  request: AssetAddRequest,
  home: string,
  options: AddOptions = {},
): Promise<Asset> {
  return request.synth
    ? addSynth(dir, film, request.synth, request, home)
    : addFile(dir, request, home, options);
}
