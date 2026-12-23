/**
 * Brings a file, or one of the engine's effects, into a film and writes its manifest row through
 * the one writer. The bytes are copied to a staging folder first, cloned where macOS can, and
 * hashed there, so the row records what the film holds. The id check, the move into place and the
 * append then run without a pause, so of two adds of one id only one writes. An engine killed
 * between the two leaves a file no row names, under a name that holds its hash: no row is without
 * its file, and adding again takes the same id.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  type Stats,
  writeFileSync,
} from "node:fs";
import { copyFile } from "node:fs/promises";
import { basename, extname, isAbsolute, join } from "node:path";
import {
  ASSET_MAX_BYTES,
  ASSET_VIDEO_MAX_BYTES,
  type Asset,
  type AssetAddRequest,
  type AssetCapability,
  type SynthName,
} from "@framevise/spec";
import { fileFault, printable } from "../client/registry.ts";
import { filmPath } from "../film/confine.ts";
import { fileDigest } from "../film/fingerprint.ts";
import { localExec } from "../media/exec.ts";
import { type SynthRecipe, synthesize, wav } from "../media/synth.ts";
import { RefusalError } from "../process/index.ts";
import { appendAssets, MANIFEST, readManifest } from "./write.ts";

/** Where a file waits while it is copied: under `.fv`, which no fingerprint counts. */
const STAGING = ".fv/asset";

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

/** An unused name in the film's staging folder, after removing what a killed engine left there. */
function stage(dir: string, ext: string): string {
  mkdirSync(filmPath(dir, STAGING), { recursive: true });
  const folder = filmPath(dir, STAGING);
  for (const name of readdirSync(folder)) {
    const left = join(folder, name);
    if (!staged.has(left)) rmSync(left, { recursive: true, force: true });
  }
  const temp = join(folder, `${randomBytes(8).toString("hex")}.${ext}`);
  staged.add(temp);
  return temp;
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
  mkdirSync(filmPath(dir, folder), { recursive: true });
  const dest = filmPath(dir, path);
  const there = existsSync(dest);
  renameSync(temp, dest);
  try {
    const [written] = appendAssets(dir, [{ ...row, files: [{ path, sha256 }] }]);
    return written as Asset;
  } catch (e) {
    if (!there) rmSync(dest, { force: true });
    throw e;
  }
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
  const fault = fileFault(stat);
  if (fault) throw refuse(`${file} ${fault}`);
  return stat;
}

/**
 * Copies `file` to `temp`. On macOS `cp -c` clones, so the copy takes no disk; Node's own copy
 * does not there. A clone keeps the source's lock and mode, which are taken off the copy.
 */
async function copy(file: string, temp: string): Promise<void> {
  if (process.platform === "darwin") {
    const cloned = await localExec(["/bin/cp", "-c", file, temp]);
    if (cloned.code === 0) {
      await localExec(["/usr/bin/chflags", "nouchg", temp]);
      chmodSync(temp, 0o644);
      return;
    }
    rmSync(temp, { force: true });
  }
  await copyFile(file, temp, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
  chmodSync(temp, 0o644);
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

async function addFile(dir: string, request: AssetAddRequest): Promise<Asset> {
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
      `${name} is larger than ${size(most)}, the most a ${type.kind} may be ` +
        `(video ${size(ASSET_VIDEO_MAX_BYTES)}, anything else ${size(ASSET_MAX_BYTES)})`,
    );
  if (source.size > most) throw tooLarge();

  const temp = stage(dir, ext);
  try {
    try {
      await copy(file, temp);
    } catch (e) {
      throw refuse(`${name} could not be copied (${String((e as { code?: unknown }).code)})`);
    }
    const after = sourceAt(file);
    const copied = lstatSync(temp);
    const same = after.ino === source.ino && after.dev === source.dev;
    if (!same || after.mtimeMs !== source.mtimeMs || copied.size !== source.size) {
      throw refuse(`${name} changed while it was copied: add it again`);
    }
    if (!copied.isFile()) throw refuse(`${name} is not a file`);
    if (copied.size > most) throw tooLarge();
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
    rmSync(temp, { force: true });
    staged.delete(temp);
  }
}

/** The recipe of an effect for one film: its seed moves the noise, and a tick's pitch. */
function recipeOf(name: SynthName, seed: number): SynthRecipe {
  if (name === "tick") return { recipe: "tick", f0: 2300 + (600 * seed) / 2 ** 32 };
  if (name === "knock") return { recipe: "knock", f0: 330 };
  return { recipe: "swish" };
}

function addSynth(dir: string, film: string, name: SynthName, request: AssetAddRequest): Asset {
  const extra = (
    ["file", "capability", "provider", "licence", "licence_url", "source", "author"] as const
  ).find((key) => request[key] !== undefined);
  if (extra) throw refuse(`--synth takes --id only, not ${extra.replace("_", "-")}`);
  const id = request.id ?? `synth-${name}`;
  freeId(dir, id);
  const seed = createHash("sha256").update(`${film}\0${name}`).digest().readUInt32BE(0);
  const recipe = recipeOf(name, seed);
  const bytes = wav(synthesize(recipe, seed));
  const temp = stage(dir, "wav");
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
    rmSync(temp, { force: true });
    staged.delete(temp);
  }
}

/** Adds what `request` names to the film at `dir`, whose id is `film`, and returns its row. */
export async function addAsset(
  dir: string,
  film: string,
  request: AssetAddRequest,
): Promise<Asset> {
  return request.synth ? addSynth(dir, film, request.synth, request) : addFile(dir, request);
}
