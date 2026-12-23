/**
 * `framevise import` for the hash map lab (plan § 3.4, proof 3): writes a new Film Spec v0 folder
 * from the lab's records and copies the files it needs into it. The lab is only read; nothing is
 * written outside the new folder, and a failed import removes what it wrote.
 *
 * - The beat table, voice slices and triggers come from the approved edit list (`film/edl.md`),
 *   the words from `narration/E-words.json`, each beat's cues and effects from its own files.
 * - A trigger is imported as its word's voice mark plus the picture's offset from it
 *   (`{ mark: "voice:w12.start", offset: 0.003 }`, T14 concern 2). It still resolves to the
 *   picture's time, so the sync check compares the picture with the word instead of passing by
 *   construction. The word is the one the lab's own check used (`film/build.py`, `triggers()`):
 *   the run of words spelling the trigger inside the beat, nearest the picture, its end when the
 *   name ends in " ends". `voice ends` is the end of the slice, not a word, so it stays `{t}`.
 * - The ten lab manifest lines become `Asset` rows; the take and every effect's sound get an
 *   `import` (or `synth`) row too, so each asset id the film names has its row.
 * - The film pins the default HyperFrames version, and has no burned-in captions: they would
 *   change the picture the SSIM floor compares.
 * - Files are copied with streams, so the engine keeps answering other requests while a large lab
 *   is copied.
 */
import { createHash } from "node:crypto";
import {
  closeSync,
  createReadStream,
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  type Stats,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import {
  type Asset,
  type Beat,
  type BeatFilm,
  type CueTime,
  DEFAULT_HYPERFRAMES_VERSION,
  type Decision,
  type Format,
  type FormatId,
  type ImportWarning,
  type Note,
  type ProcessDefinition,
  type SfxEvent,
  Slug,
} from "@framevise/spec";
import { parseWords, placeVoice, type Word } from "../cues/index.ts";
import {
  appendAssets,
  assetIdOf,
  kindOf,
  labAsset,
  labFiles,
  MANIFEST,
  providerOfTool,
} from "../manifest/index.ts";
import { type SynthRecipe, synthesize, wav } from "../media/index.ts";
import { RefusalError } from "../process/index.ts";
import { codeOf, filmPath, inside, openSource, realTarget, type Source } from "./confine.ts";
import {
  beatCues,
  beatEffects,
  type EditList,
  type LabSound,
  readEditList,
  readLab,
  round,
  shotOf,
} from "./lab.ts";
import { readFilm } from "./read.ts";
import { textSelectors } from "./selectors.ts";
import { importedDefinition } from "./stages.ts";

/** A stage the lab already did: submitted in lab mode, with the owner's decision when recorded. */
export interface ImportedWork {
  stage: string;
  decision?: Decision;
  /** A note for the owner about this stage's work, journaled with it. */
  note?: Note;
}

export interface HashmapImport {
  slug: string;
  /** The new film folder's real path. */
  dir: string;
  definition: ProcessDefinition;
  /** In stage order. */
  work: ImportedWork[];
  assets: number;
  warnings: ImportWarning[];
  /**
   * The topmost folder the import's mkdir made: the target, or the first of its ancestors that was
   * not there. Undefined when the target was there (empty) before the import; `discardImport`
   * then keeps it.
   */
  made: string | undefined;
}

/** The lab files the import reads first; a folder missing one is not the hash map lab. */
const REQUIRED = [
  "film/edl.md",
  "narration/E-words.json",
  "narration/E-local.mp3",
  "manifest.jsonl",
];

/** The formats the lab made. */
type LabFormat = Extract<FormatId, "16x9" | "9x16" | "1x1">;

/** Each format's HyperFrames root in a lab beat folder. */
const ROOTS: Record<LabFormat, string> = {
  "16x9": "index.html",
  "9x16": "vertical.html",
  "1x1": "square.html",
};

/** What the beat copy leaves behind: renders and previews (media the engine remakes) and scratch. */
const SKIP = new Set(["renders", "preview", "node_modules", "__pycache__", ".DS_Store"]);
/** The beat's own lab records, which its spec `beat.json` replaces. */
const SKIP_TOP = new Set(["beat.json", "sfx.json"]);

/**
 * The seed the synth effects render with: the one the lab's checks used for the same recipes
 * (`packages/engine/test/checks/lab.ts`), so a rebuilt mix hears the same ticks and knocks.
 */
const SYNTH_SEED = 20261218;

/** The voice aligner's frame step: Qwen3-ForcedAligner works in 80 ms steps (plan § 3.3). */
const ALIGNER_STEP_MS = 80;

/** The loudness of a short (9:16 cut-down): the house default; the lab made none. */
const SHORT_LUFS = -14;

/**
 * The owner's recorded approvals of the hash map, from the lab's decision log, in decision order,
 * as decided gates (`source: imported`). Each is dated by the file it judged, never earlier than
 * the decision before it.
 */
const APPROVALS: { stage: string; artifact: string; said: string }[] = [
  {
    stage: "concept",
    artifact: "treatment.md",
    said:
      "lab decision 62: the coat-check world grown (storing, finding, a real collision, resizing " +
      "as the main beat), in 16:9, 9:16 and 1:1",
  },
  {
    stage: "styleframes",
    artifact: "styleframes/sheet.png",
    said:
      "lab decision 66: the styleframe gate approved (two rows of 8, the guest order, a light " +
      "score, the payoff line)",
  },
  {
    stage: "beat",
    artifact: "beat-resize/renders/resize-16x9.mp4",
    said:
      "lab decision 67: the resize beat passes the one-beat gate (the hand-drawn motion is liked, " +
      "the vertical works)",
  },
];

/**
 * The voice is not an approval: lab decision 90 found the free local take dead, and that take is
 * the one imported. The script stage goes in as lab work, its voice gate unopened until the film
 * is promoted, with decision 90's verdict as an open note for the owner.
 */
const VOICE_NOTE: Note = {
  id: "lab-decision-90",
  kind: "text",
  where: {},
  text:
    "Imported from lab decision 90 on the hash map film: the film is good (the paper look works, " +
    "though not as a coding look), but the free local voice sounds dead; the ElevenLabs clone is " +
    "better. The take imported here, narration/E-local.mp3, is that free local voice, so the voice " +
    "gate was not imported as approved: it opens for the owner when the film is promoted. Voice " +
    "stays optional (D51).",
  state: "open",
};

/** The stages the lab's work covers, in order; the import stops at the first whose files are not in. */
const LAB_WORK = ["research", "concept", "look", "styleframes", "script", "beat"];

/** The lab's stage documents and where the film keeps them. */
const DOCS: [string, string][] = [
  ["treatment.md", "research/concepts.md"],
  ["stylesheet.md", "research/stylesheet.md"],
  ["notes.md", "research/notes.md"],
  ["narration/script.md", "research/script.md"],
];

const refuse = (message: string) => new RefusalError({ error: "validation", message });

/** A format at its size with the stylesheet's readable floor and camera, safe zones at 7 %. */
function format(w: number, h: number, floor: number, minScale: number, below?: number): Format {
  return {
    w,
    h,
    safe: {
      title: { x: 0.07 * w, y: 0.07 * h, w: 0.86 * w, h: 0.86 * h },
      action: { x: 0, y: 0, w, h },
      captions: { x: 0.07 * w, y: 0.8 * h, w: 0.86 * w, h: 0.13 * h },
      ...(below === undefined ? {} : { decorationBelowY: below }),
    },
    floors: { textPx: floor, labelCapPx: floor },
    camera: { minScale },
  };
}

/**
 * The three formats: 40 px cap height on the short side of 16:9, x1.35 for 9:16 (54) and 50 for
 * 1:1 (`stylesheet.md`, "The readable floor"); the camera solver's minimum scales and the 9:16
 * decoration band below 1330 px (plan § 3.2).
 */
const FORMATS: Record<LabFormat, Format> = {
  "16x9": format(1920, 1080, 40, 0.55),
  "9x16": format(1080, 1920, 54, 0.62, 1330),
  "1x1": format(1080, 1080, 50, 0.5),
};

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const posix = (path: string) => path.split(sep).join("/");

/** The lab and target as real paths, and the film's slug (the lab folder's name). */
interface Folders {
  lab: string;
  target: string;
  slug: string;
}

/**
 * Checks the two folders as given (absolute, no NUL), then confines them on real paths: the lab
 * and the target (or its nearest existing ancestor) may not hold one another, so no symlinked
 * target or parent can lead a write into the lab.
 */
function checkFolders(from: string, to: string): Folders {
  for (const p of [from, to]) {
    if (p.includes("\0")) refuseWith(`${JSON.stringify(p)} holds a NUL byte`);
    if (!isAbsolute(p)) refuseWith(`${JSON.stringify(p)} is not an absolute path`);
  }
  let lab: string;
  try {
    lab = realpathSync.native(from);
  } catch {
    throw new RefusalError({ error: "not_found", message: `no lab folder at ${from}` });
  }
  const dir = realTarget(to);
  for (const file of REQUIRED) {
    if (!existsSync(join(lab, file))) {
      throw new RefusalError({
        error: "not_found",
        message: `${lab} is not the hash map lab: it has no ${file}`,
      });
    }
  }
  if (lab === dir || inside(lab, dir) || inside(dir, lab)) {
    refuseWith("the new film folder must be outside the lab, and the lab outside it");
  }
  const slug = basename(lab).toLowerCase();
  if (!Slug.safeParse(slug).success) refuseWith(`the lab folder's name ${slug} is not a slug`);
  return { lab, target: dir, slug };
}

function refuseWith(message: string): never {
  throw refuse(message);
}

/**
 * The slug a lab folder imports as and the real target folder, after the import's checks on the
 * two folders (all but the target's being empty, which `importHashmap` checks as it starts).
 */
export function hashmapFolders(from: string, to: string): { slug: string; target: string } {
  const { slug, target } = checkFolders(from, to);
  return { slug, target };
}

/** Imports the lab at `from` into a new film folder at `to`; see the module comment. */
export async function importHashmap({
  from,
  to,
}: {
  from: string;
  to: string;
}): Promise<HashmapImport> {
  const { lab, target, slug } = checkFolders(from, to);
  if (existsSync(target) && (!statSync(target).isDirectory() || listed(target).length > 0)) {
    refuseWith(`${target} already exists and is not an empty folder`);
  }
  let made: string | undefined;
  try {
    made = mkdirSync(target, { recursive: true });
  } catch (e) {
    let folder = dirname(target);
    while (!existsSync(folder) && dirname(folder) !== folder) folder = dirname(folder);
    refuseWith(`${folder} cannot be written (${String(codeOf(e))}), so ${target} was not made`);
  }
  try {
    return { ...(await new Importer(lab, target, slug).run()), made };
  } catch (e) {
    try {
      discardImport({ dir: target, made });
    } catch (cleanup) {
      // The import's own error stays the answer; what it left behind becomes its cause.
      leftBehind(e, target, cleanup);
    }
    throw e;
  }
}

/**
 * Makes what a failed undo left behind the cause of the import's error `e`, the cause the engine
 * logs (api/import.ts). A cause `e` had already is named in it, so neither goes unlogged. A value
 * that refuses it (frozen, or with a `cause` accessor that throws) is left as it is, as the
 * journal's `keepCause` leaves it.
 */
export function leftBehind(e: unknown, target: string, cleanup: unknown): void {
  try {
    if (!(e instanceof Error)) return;
    const had =
      e.cause === undefined
        ? ""
        : `; the import's error was caused by: ${e.cause instanceof Error ? e.cause.message : String(e.cause)}`;
    e.cause = new Error(`the failed import left ${target} behind: ${String(cleanup)}${had}`, {
      cause: cleanup,
    });
  } catch {
    // Throwing here would replace the import's own error, the one the caller needs to see.
  }
}

/** The names in the target folder; a folder the engine cannot list is refused by name. */
function listed(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch (e) {
    return refuseWith(`${folder} cannot be listed (${String(codeOf(e))})`);
  }
}

/**
 * Removes what an import wrote: its folder and the folders above it that its mkdir made, or only
 * the folder's contents if it was there before. A made folder above is removed only while it is
 * empty, since another import may have written into it meanwhile. A folder that has become a link
 * is refused; a link inside it is removed, never followed.
 */
export function discardImport({ dir, made }: Pick<HashmapImport, "dir" | "made">): void {
  const own = () => filmPath(dirname(dir), basename(dir));
  if (made === undefined) {
    for (const name of readdirSync(own())) {
      rmSync(join(own(), name), { recursive: true, force: true });
    }
    return;
  }
  rmSync(own(), { recursive: true, force: true });
  for (let up = dirname(dir); up === made || inside(made, up); up = dirname(up)) {
    try {
      rmdirSync(up);
    } catch {
      return;
    }
  }
}

/**
 * Why a lab folder whose listing, or the lookup of a name in it, failed with `code` is refused:
 * it is a file, or the engine may not read it (EPERM is a macOS privacy-protected folder), or it
 * leads round a symlink loop (ELOOP, or EINVAL as macOS may give for a folder flipped to one).
 * Undefined for any other code.
 */
export function unlistable(code: unknown): string | undefined {
  if (code === "ENOTDIR") return "is not a folder";
  if (code === "EACCES" || code === "EPERM" || code === "ELOOP" || code === "EINVAL") {
    return `cannot be listed (${code})`;
  }
  return undefined;
}

/** A lab folder as a refusal names it: its path in the lab, or the lab itself by its path. */
export function labPath(lab: string, abs: string): string {
  const rel = posix(relative(lab, abs));
  return rel === "" ? `the lab ${lab}` : rel;
}

class Importer {
  readonly warnings: ImportWarning[] = [];
  readonly assets: Asset[] = [];
  /** Asset ids by sound: a file's absolute path, or a synth recipe as JSON. */
  readonly sounds = new Map<string, string>();
  readonly lab: string;
  readonly dir: string;
  readonly slug: string;

  constructor(lab: string, dir: string, slug: string) {
    this.lab = lab;
    this.dir = dir;
    this.slug = slug;
  }

  async run(): Promise<Omit<HashmapImport, "made">> {
    const edl = readEditList(readLab(this.lab, "film/edl.md"));
    for (const [from, to] of DOCS) await this.copyIfThere(from, to);
    await this.copyFolder("checks", "research/checks", (name) => !name.endsWith(".pyc"));
    await this.copyFolder(
      "styleframes",
      "research/styleframes",
      (name) => name.endsWith(".png"),
      false,
    );
    for (const beat of edl.beats) await this.copyBeat(beat.id);
    const words = await this.voice();
    await this.labManifest();

    const film = this.film(edl);
    const placed = placeVoice(film, words).marks;
    for (const beat of edl.beats) {
      this.writeJson(`beats/${beat.id}/beat.json`, await this.beat(edl, beat.id, words, placed));
    }
    this.writeJson("film.json", film);
    filmPath(this.dir, MANIFEST);
    appendAssets(this.dir, this.assets);

    const folder = readFilm(this.dir);
    return {
      slug: this.slug,
      dir: folder.dir,
      definition: importedDefinition(),
      work: this.work(),
      assets: this.assets.length,
      warnings: this.warnings,
    };
  }

  /** Opens a file in the lab (or the lab repo, `root`) to copy; refuses one `openSource` refuses. */
  open(abs: string, root = this.lab): Source {
    const src = openSource(root, abs);
    if ("why" in src) throw refuse(`${posix(relative(root, abs))} ${src.why}`);
    return src;
  }

  /**
   * Streams an opened lab file to a film path from its descriptor, which the stream closes;
   * returns its sha256.
   */
  async copyFrom(src: Source, path: string): Promise<string> {
    const input = createReadStream("", { fd: src.fd });
    let output: ReturnType<typeof createWriteStream>;
    try {
      mkdirSync(dirname(filmPath(this.dir, path)), { recursive: true });
      // Opened here, not later by the stream, so nothing comes between the question and the open.
      output = createWriteStream(path, { fd: openSync(filmPath(this.dir, path), "w") });
    } catch (e) {
      input.destroy();
      throw e;
    }
    const hash = createHash("sha256");
    await pipeline(
      input,
      async function* (chunks: AsyncIterable<Buffer>) {
        for await (const chunk of chunks) {
          hash.update(chunk);
          yield chunk;
        }
      },
      output,
    );
    return hash.digest("hex");
  }

  /** Copies a file out of the lab (or the lab repo, `root`) to a film path; returns its sha256. */
  copy(abs: string, path: string, root = this.lab): Promise<string> {
    return this.copyFrom(this.open(abs, root), path);
  }

  /** Copies a stage document when the lab has it as a plain file; otherwise warns and skips it. */
  async copyIfThere(from: string, to: string): Promise<void> {
    const src = openSource(this.lab, join(this.lab, from));
    if ("why" in src)
      this.warn("missing-document", `the lab's ${from} ${src.why}; ${to} was not written`);
    else await this.copyFrom(src, to);
  }

  /** Copies a lab folder's files (recursively unless `deep` is false) that `keep` accepts. */
  async copyFolder(
    from: string,
    to: string,
    keep: (name: string) => boolean,
    deep = true,
  ): Promise<void> {
    const src = join(this.lab, from);
    if (!existsSync(src)) {
      this.warn("missing-document", `the lab has no ${from}/; ${to}/ was not written`);
      return;
    }
    await this.copyTree(src, to, (name, isDir) => (isDir ? deep && !SKIP.has(name) : keep(name)));
  }

  /**
   * Copies a tree file by file; a symlink is never followed or copied, and neither is a file with
   * other hard links (one may be a file outside the lab): each is only reported.
   */
  async copyTree(
    src: string,
    to: string,
    keep: (name: string, isDir: boolean, depth: number) => boolean,
    depth = 0,
  ): Promise<void> {
    for (const name of this.list(src) ?? []) {
      const abs = join(src, name);
      const path = `${to}/${name}`;
      const rel = posix(relative(this.lab, abs));
      let stat: Stats;
      try {
        stat = lstatSync(abs);
      } catch (e) {
        const code = codeOf(e);
        if (code === "ENOENT") {
          this.warn("removed-while-read", `${rel} was removed while the lab was read; not copied`);
          continue;
        }
        // The folder it was listed in failed the lookup, so that folder is refused by name.
        const why = unlistable(code);
        if (why) throw refuse(`${labPath(this.lab, src)} ${why}`);
        throw e;
      }
      if (stat.isSymbolicLink()) {
        this.warn("symlink-skipped", `${rel} is a symlink; it was not copied`);
      } else if (stat.isDirectory()) {
        if (keep(name, true, depth)) await this.copyTree(abs, path, keep, depth + 1);
      } else if (keep(name, false, depth)) {
        if (stat.nlink > 1) {
          this.warn("hardlink-skipped", `${rel} has other hard links; it was not copied`);
          continue;
        }
        await this.copy(abs, path);
        if (/\.(?:m?js|html)$/.test(name)) {
          this.warnings.push(...textSelectors(path, readFileSync(join(this.dir, path), "utf8")));
        }
      }
    }
  }

  /**
   * A lab folder's names, sorted; undefined, with a warning, when it was removed while the lab was
   * read. A folder `unlistable` names a reason for is refused by name.
   */
  list(folder: string): string[] | undefined {
    const rel = posix(relative(this.lab, folder));
    try {
      return readdirSync(folder).sort();
    } catch (e) {
      const code = codeOf(e);
      if (code === "ENOENT") {
        this.warn("removed-while-read", `${rel}/ was removed while the lab was read; not copied`);
        return undefined;
      }
      const why = unlistable(code);
      if (why) throw refuse(`${labPath(this.lab, folder)} ${why}`);
      throw e;
    }
  }

  /** A beat's HyperFrames project, without its renders, previews or lab records. */
  async copyBeat(id: string): Promise<void> {
    const src = join(this.lab, "beats", id);
    if (!existsSync(src)) {
      throw refuse(`the edit list names beat ${id}, but the lab has no beats/${id}/`);
    }
    await this.copyTree(
      src,
      `beats/${id}`,
      (name, isDir, depth) => !SKIP.has(name) && (isDir || depth > 0 || !SKIP_TOP.has(name)),
    );
  }

  /** The take and its words, copied into `timeline/`; returns the words. */
  async voice(): Promise<Word[]> {
    const raw = JSON.parse(readLab(this.lab, "narration/E-words.json"));
    const words = parseWords(raw);
    await this.copy(join(this.lab, "narration", "E-words.json"), "timeline/words.json");
    const take = "timeline/take.mp3";
    const src = this.open(join(this.lab, "narration", "E-local.mp3"));
    const made = src.stat.mtime.toISOString();
    const sha256 = await this.copyFrom(src, take);
    const model = this.labLog("narration/E-variants/E-qwen3.metrics.json")?.model;
    this.assets.push({
      id: assetIdOf(take),
      kind: "audio",
      files: [{ path: take, sha256 }],
      tool: "tts",
      ...(typeof model === "string" ? { model } : {}),
      capability: "voice",
      provider: providerOfTool("tts"),
      cost: { credits: 0 },
      licence: { id: "unknown", commercial: "unknown" },
      source: {
        note:
          "the lab's final take, narration/E-local.mp3 (build-spec.md), copied by framevise " +
          "import; the lab recorded no licence for it.",
      },
      made: { at: made },
    });
    return words;
  }

  /** A JSON file in the lab, or undefined when it is absent or unreadable. */
  labLog(path: string): Record<string, unknown> | undefined {
    try {
      return JSON.parse(readLab(this.lab, path));
    } catch {
      return undefined;
    }
  }

  /** The aligner that timed the take's words, from the lab's voice log. */
  aligner(): string {
    try {
      const lines = readLab(this.lab, "narration/E-variants/log.jsonl")
        .split("\n")
        .filter((l) => l.trim() !== "")
        .map((l) => JSON.parse(l) as { step?: unknown; aligner?: unknown });
      const found = lines.findLast((l) => l.step === "align-E-local")?.aligner;
      if (typeof found === "string") return found;
    } catch {}
    this.warn(
      "unknown-aligner",
      "the lab's voice log names no aligner for the take; recorded as unknown",
    );
    return "unknown";
  }

  /** The ten lab manifest lines, their files copied in (music under `sound/`). */
  async labManifest(): Promise<void> {
    const lines = readLab(this.lab, "manifest.jsonl").split("\n");
    for (const [i, text] of lines.entries()) {
      if (text.trim() === "") continue;
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        throw refuse(`the lab's manifest.jsonl line ${i + 1} is not JSON`);
      }
      const files: Asset["files"] = [];
      for (const abs of labFiles(raw)) {
        const src = isAbsolute(abs)
          ? openSource(this.lab, abs)
          : { why: "is not an absolute path" };
        if ("why" in src) {
          throw refuse(`the lab's manifest.jsonl line ${i + 1} names ${abs}, which ${src.why}`);
        }
        const rel = posix(relative(this.lab, src.real));
        const path = rel.startsWith("music/") ? `sound/${rel}` : rel;
        files.push({ path, sha256: await this.copyFrom(src, path) });
      }
      if (files.length === 0) throw refuse(`the lab's manifest.jsonl line ${i + 1} names no file`);
      const asset = labAsset({ raw, line: i + 1, id: assetIdOf(files[0]?.path ?? ""), files });
      if (asset.cost.credits === 0 && asset.provider === "comfy-cloud") {
        this.warn(
          "credits-unrecorded",
          `lab manifest line ${i + 1} (${asset.id}) ran on comfy-cloud, and manifest.jsonl ` +
            "records no credits for it; imported as 0. The lab's notes.md:100 has a credits " +
            "counter reading.",
        );
      }
      this.assets.push(asset);
    }
  }

  /** The asset id of an effect's sound, adding its row (and copying or rendering its file) once. */
  async soundAsset(sound: LabSound): Promise<string | undefined> {
    const key = "file" in sound ? sound.file : JSON.stringify(sound.synth);
    const known = this.sounds.get(key);
    if (known) return known;
    const asset = "file" in sound ? await this.fileAsset(sound.file) : this.synthAsset(sound.synth);
    if (!asset) return undefined;
    this.assets.push(asset);
    this.sounds.set(key, asset.id);
    return asset.id;
  }

  /** A recorded effect: the beat's copy when it is a beat file, else copied under `sound/sfx/`. */
  async fileAsset(abs: string): Promise<Asset | undefined> {
    const root = dirname(dirname(this.lab));
    const from = posix(relative(root, abs));
    const src = openSource(root, abs);
    if ("why" in src) {
      this.warn("missing-sound", `an effect's sound ${from} ${src.why}; the effect was left out`);
      return undefined;
    }
    const rel = posix(relative(this.lab, src.real));
    let path: string;
    let hash: string;
    if (inside(this.lab, src.real) && rel.startsWith("beats/") && existsSync(join(this.dir, rel))) {
      closeSync(src.fd);
      path = rel;
      hash = sha256(readFileSync(join(this.dir, path)));
    } else {
      path = this.freePath("sound/sfx", basename(abs));
      hash = await this.copyFrom(src, path);
    }
    return {
      id: this.freeId(assetIdOf(path)),
      kind: kindOf(path),
      files: [{ path, sha256: hash }],
      tool: "framevise import",
      capability: "sfx",
      provider: "user",
      cost: { credits: 0 },
      licence: { id: "unknown", commercial: "unknown" },
      source: {
        note: `copied from the lab's ${from} by framevise import; no licence or cost on record.`,
      },
      made: { at: src.stat.mtime.toISOString() },
    };
  }

  /** A synthesised effect, rendered now so its row has a file and a hash. */
  synthAsset(recipe: SynthRecipe): Asset {
    const tag =
      recipe.recipe === "knock"
        ? `-${recipe.f0}`
        : recipe.recipe === "swish"
          ? `-${recipe.dur ?? 0.3}`
          : "";
    const path = this.freePath(
      "sound/sfx",
      `synth-${recipe.recipe}${tag}.wav`.replace(/\.(?=\d)/g, "_"),
    );
    const bytes = wav(synthesize(recipe, SYNTH_SEED));
    mkdirSync(dirname(filmPath(this.dir, path)), { recursive: true });
    writeFileSync(filmPath(this.dir, path), bytes);
    return {
      id: this.freeId(assetIdOf(path)),
      kind: "audio",
      files: [{ path, sha256: sha256(bytes) }],
      tool: "framevise synth",
      capability: "sfx",
      provider: "framevise",
      seed: SYNTH_SEED,
      params: recipe,
      cost: { credits: 0 },
      licence: { id: "generated", commercial: "yes" },
      source: {
        note: "the hash map builders' synth recipe (film/build.py), rendered by the engine.",
      },
      made: { at: new Date().toISOString() },
    };
  }

  freePath(folder: string, name: string): string {
    let path = `${folder}/${name}`;
    for (let n = 2; existsSync(join(this.dir, path)); n++) path = `${folder}/${n}-${name}`;
    return path;
  }

  freeId(id: string): string {
    const taken = new Set(this.assets.map((a) => a.id));
    let free = id;
    for (let n = 2; taken.has(free); n++) free = `${id}-${n}`;
    return free;
  }

  /** film.json: the beat table and voice from the edit list, the world from the beats' shots. */
  film(edl: EditList): BeatFilm {
    const shots: Record<string, unknown> = {};
    const seeds = new Set<number>();
    for (const b of edl.beats) {
      const shot = shotOf(this.lab, b.id);
      if (!shot) continue;
      shots[b.id] = shot;
      if (Number.isInteger(shot.seed)) seeds.add(shot.seed as number);
    }
    const [seed = 0] = seeds;
    if (seeds.size !== 1) {
      this.warn(
        "world-seed",
        `the beats' shot.json name ${seeds.size} seeds (${[...seeds].join(", ")}); world.seed is ${seed}`,
      );
    }
    const track = this.assets.find((a) => a.files[0]?.path === "sound/music/track.wav");
    if (!track)
      this.warn(
        "missing-music",
        "the lab manifest lists no music/track.wav; sound.music was left out",
      );
    const { mix, hold } = edl;
    return {
      $schema: "film.v0.json",
      specVersion: 0,
      id: this.slug,
      title: edl.title,
      fps: edl.fps as BeatFilm["fps"],
      runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
      formats: FORMATS,
      world: { seed, tokens: {}, text: {}, ext: { shots } },
      timeline: {
        driver: {
          kind: "voice",
          take: assetIdOf("timeline/take.mp3"),
          words: "timeline/words.json",
          aligner: { model: this.aligner(), stepMs: ALIGNER_STEP_MS },
        },
      },
      beats: edl.beats.map((b) => ({
        id: b.id,
        dur: round(b.dur),
        dir: `beats/${b.id}/`,
        ...(b.voice ? { voice: b.voice } : {}),
      })),
      sound: {
        ...(track ? { music: { asset: track.id } } : {}),
        mix: {
          targetLufs: { film: mix.targetLufs, share: mix.targetLufs, short: SHORT_LUFS },
          maxDbtp: mix.maxDbtp,
          voiceBus: mix.voiceBus,
          duck: mix.duck,
          bed: false,
        },
        holds: [hold],
      },
    };
  }

  /** A beat's spec `beat.json`: triggers as voice marks, cues as `{t}`, effects on assets. */
  async beat(
    edl: EditList,
    id: string,
    words: readonly Word[],
    placed: ReadonlyMap<string, number>,
  ): Promise<Beat> {
    const beat = edl.beats.find((b) => b.id === id);
    const start = beat?.start ?? 0;
    const end = start + (beat?.dur ?? 0);
    const inBeat = words.filter((w) => {
      const t = placed.get(`voice:${w.id}.start`);
      return t !== undefined && t >= start && t < end;
    });
    const triggers: Record<string, CueTime> = {};
    for (const trig of edl.triggers.filter((x) => x.beat === id)) {
      const word =
        trig.name === "voice ends" ? undefined : wordMark(inBeat, placed, trig.name, trig.picture);
      if (word) {
        triggers[trig.name] = { mark: word.mark, offset: round(trig.picture - word.t) };
        continue;
      }
      if (trig.name !== "voice ends") {
        this.warn(
          "trigger-word",
          `${id} "${trig.name}": no word in the beat spells it; imported as a picture time`,
          `beats/${id}/beat.json`,
        );
      }
      triggers[trig.name] = { t: round(trig.picture - start) };
    }
    const cues = beatCues(this.lab, id, beat?.dur ?? 0, (message, file) =>
      this.warn("cue-format", message, file),
    );
    const sfx: SfxEvent[] = [];
    const effects = beatEffects(this.lab, id, cues, (message) =>
      this.warn("cue-format", message, `beats/${id}/beat.json`),
    );
    for (const { event, sound } of effects) {
      const asset = await this.soundAsset(sound);
      if (asset) sfx.push({ ...event, asset });
    }
    const roots: Partial<Record<FormatId, string>> = {};
    for (const [fmt, file] of Object.entries(ROOTS) as [FormatId, string][]) {
      const path = `beats/${id}/${file}`;
      if (!existsSync(join(this.dir, path)))
        this.warn("missing-root", `${id} has no ${file} for ${fmt}`, path);
      roots[fmt] = path;
    }
    return { id, triggers, cues, sfx, roots };
  }

  writeJson(path: string, value: unknown): void {
    mkdirSync(dirname(filmPath(this.dir, path)), { recursive: true });
    writeFileSync(filmPath(this.dir, path), `${JSON.stringify(value, null, 2)}\n`);
  }

  /** The lab's stages in order, each with its recorded approval, up to the first not imported. */
  work(): ImportedWork[] {
    const stages = importedDefinition().stages;
    const out: ImportedWork[] = [];
    let last = "";
    for (const id of LAB_WORK) {
      const stage = stages.find((s) => s.id === id);
      const missing = stage?.expects.find((p) => !existsSync(join(this.dir, p)));
      if (!stage || missing !== undefined) {
        this.warn(
          "lab-work",
          `stage ${id}'s ${missing ?? "outputs"} is not in the film; it and later stages were not recorded`,
        );
        break;
      }
      const work: ImportedWork = { stage: id, ...(id === "script" ? { note: VOICE_NOTE } : {}) };
      const approval = APPROVALS.find((a) => a.stage === id);
      const judged = approval && this.labMtime(approval.artifact);
      if (approval && judged && "mtime" in judged) {
        const { mtime } = judged;
        const at = mtime < last ? last : mtime;
        const dated =
          at === mtime
            ? `Dated by the mtime of ${approval.artifact}, the artifact this gate judged.`
            : `Dated ${at}, the decision before it, not by the mtime of ${approval.artifact} ` +
              `(${mtime}, earlier), so the imported decisions keep the lab's order.`;
        work.decision = {
          verdict: "approve",
          note: `imported from ${approval.said}. ${dated}`,
          at,
          source: "imported",
        };
        last = at;
      } else if (approval && judged && "why" in judged) {
        this.warn(
          "approval-undated",
          `${approval.artifact} ${judged.why}, so the ${id} approval was not imported`,
        );
      }
      out.push(work);
    }
    return out;
  }

  /** The mtime of a lab file, from the descriptor `openSource` checked, or why it may not be read. */
  labMtime(rel: string): { mtime: string } | { why: string } {
    const src = openSource(this.lab, join(this.lab, rel));
    if ("why" in src) return src;
    closeSync(src.fd);
    return { mtime: src.stat.mtime.toISOString() };
  }

  warn(code: string, message: string, file?: string): void {
    this.warnings.push({ code, message, ...(file ? { file } : {}) });
  }
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9'-]/g, "");

/** The lab's rule: the run of words spelling `name` in the beat, nearest the picture cue. */
function wordMark(
  inBeat: readonly Word[],
  placed: ReadonlyMap<string, number>,
  name: string,
  picture: number,
): { mark: string; t: number } | undefined {
  const ends = name.endsWith(" ends");
  const toks = (ends ? name.slice(0, -5) : name).split(" ").map(norm);
  let best: { mark: string; t: number } | undefined;
  for (let k = 0; k + toks.length <= inBeat.length; k++) {
    if (!toks.every((tok, j) => norm(inBeat[k + j]?.text ?? "") === tok)) continue;
    const w = ends ? inBeat[k + toks.length - 1] : inBeat[k];
    const mark = `voice:${w?.id}.${ends ? "end" : "start"}`;
    const t = placed.get(mark);
    if (t !== undefined && (!best || Math.abs(t - picture) < Math.abs(best.t - picture)))
      best = { mark, t };
  }
  return best;
}
