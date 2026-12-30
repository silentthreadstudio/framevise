/**
 * The programs of others that framevise fetches from their makers: one folder of the engine home
 * for each, so that nothing is written elsewhere on the computer and all of it can be deleted. The
 * app's button and `framevise tools install` both go through `getTool`.
 *
 * Everything is fetched, compared with the sum in the list, unpacked and tried in a work folder of
 * its own, and put into its place whole. So a download that breaks off or is another file leaves
 * what was there, and two installs at once never meet in a half one. The caches of `uv` lie in the
 * work folder too, and go with it.
 */
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import { delimiter, dirname, join } from "node:path";
import {
  bytesOf,
  commandLine,
  megabytes,
  noInstaller,
  type ToolEntry,
  type ToolFile,
  type ToolFolders,
  type ToolPart,
  type ToolSystem,
  toolFiles,
  toolSteps,
} from "@framevise/spec";
import {
  dropKept,
  keepLibraries,
  librariesFault,
  librariesIn,
  placeLibraries,
  putBack,
} from "./libraries.ts";

/** What a system finds programs in when its environment says nothing of it. */
const PLAIN_PATH = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(delimiter);
/** How long a maker's server may send nothing. */
const QUIET_MS = 60_000;
/** How long a fetched program may take to run once: a Mac looks through a new one first. */
const TRY_MS = 180_000;

/** Where the tool `id` lies once framevise has fetched it. */
export const toolFolder = (home: string, id: string): string => join(home, "tools", id);

/** The tools that other programs are started by name from. */
const ON_PATH = ["ffmpeg", "uv"];

/**
 * A copy of `env` whose PATH also finds the tools that framevise fetched into `home`. They come
 * last, so a tool the person already has is the one that runs. A folder need not be there yet.
 */
export function withTools(env: NodeJS.ProcessEnv, home: string): NodeJS.ProcessEnv {
  const had = (env.PATH || PLAIN_PATH).split(delimiter);
  const own = ON_PATH.map((id) => toolFolder(home, id));
  const path = [...had.filter((dir) => !own.includes(dir)), ...own];
  return { ...env, PATH: path.join(delimiter) };
}

const WORK = /^\.work-(\d+)-/;

/** A new folder for one install. Those of installs whose process is gone are removed. */
function workFolder(home: string): string {
  const tools = join(home, "tools");
  mkdirSync(tools, { recursive: true, mode: 0o700 });
  clearWork(home);
  const work = join(tools, `.work-${process.pid}-${randomUUID()}`);
  mkdirSync(work);
  return work;
}

/** Removes what installs left behind that were cut off, as by a Mac that was switched off. */
export function clearWork(home: string): void {
  const tools = join(home, "tools");
  if (!existsSync(tools)) return;
  for (const name of readdirSync(tools)) {
    const pid = Number(WORK.exec(name)?.[1]);
    if (!pid || runs(pid)) continue;
    rmSync(join(tools, name), { recursive: true, force: true });
  }
}

function runs(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // It runs, and is another user's.
    return (e as { code?: string }).code === "EPERM";
  }
}

export interface FetchOptions {
  signal?: AbortSignal | undefined;
  /** Hears what is being done, a line at a time. */
  say?: ((line: string) => void) | undefined;
  /** Hears how many of all bytes are here. */
  onBytes?: ((bytes: number, of: number) => void) | undefined;
  /** How long a server may send nothing; `QUIET_MS` when absent. */
  quietMs?: number | undefined;
}

/** Fetches every one of `files`, compares it with its sum and unpacks it below `to`. */
export async function fetchFiles(
  files: readonly ToolFile[],
  to: string,
  options: FetchOptions = {},
): Promise<void> {
  const { signal, say, onBytes } = options;
  const of = bytesOf(files);
  let before = 0;
  let tenths = 0;
  const heard = (bytes: number) => {
    onBytes?.(before + bytes, of);
    const now = Math.floor(((before + bytes) / of) * 10);
    if (now > tenths) say?.(`${megabytes(before + bytes)} of ${megabytes(of)}`);
    tenths = Math.max(now, tenths);
  };
  for (const file of files) {
    say?.(`Fetching ${file.name} from ${new URL(file.url).host}`);
    const archive = join(to, `.${randomUUID()}`);
    const folder = join(to, file.to ?? "");
    mkdirSync(folder, { recursive: true });
    await download(file, archive, heard, options);
    before += file.bytes;
    // The Mac's own reads zip files as well; another tar on the PATH may not.
    const tar = process.platform === "darwin" ? "/usr/bin/tar" : "tar";
    const strip = file.strip ? ["--strip-components", String(file.strip)] : [];
    const how = await quietly(tar, ["-xf", archive, "-C", folder, ...strip], { signal });
    signal?.throwIfAborted();
    if (how !== undefined) {
      throw new Error(`${file.name} could not be unpacked, so nothing was installed: ${how}`);
    }
    rmSync(archive);
  }
}

async function download(
  { name, url, sum, bytes }: ToolFile,
  to: string,
  onBytes: (bytes: number) => void,
  { signal, quietMs = QUIET_MS }: FetchOptions,
): Promise<void> {
  const from = new URL(url).host;
  const quiet = new AbortController();
  const timer = setTimeout(() => quiet.abort(), quietMs);
  const [kind = "", wanted] = sum.split(/-(.*)/s);
  const hash = createHash(kind);
  const out = openSync(to, "wx", 0o600);
  let got = 0;
  try {
    const signals = signal ? [signal, quiet.signal] : [quiet.signal];
    // As it is on the server: the sum is of those bytes.
    const headers = { "accept-encoding": "identity" };
    const answer = await fetch(url, { signal: AbortSignal.any(signals), headers });
    if (!answer.ok || !answer.body) {
      throw new Refused(
        `${from} did not give ${name} (it answered ${answer.status}), so nothing was installed.`,
      );
    }
    for await (const chunk of answer.body) {
      timer.refresh();
      got += chunk.length;
      if (got > bytes) break;
      hash.update(chunk);
      writeAll(out, chunk);
      onBytes(got);
    }
  } catch (e) {
    signal?.throwIfAborted();
    const { code } = e as { code?: string };
    if (code === "ENOSPC") {
      throw new Error(`There is no space left on the disk for ${name}, so nothing was installed.`);
    }
    if (e instanceof Refused) throw e;
    const what = got > 0 ? "broke off" : "did not begin";
    throw new Error(
      `The download of ${name} ${what}, so nothing was installed: ${from} was not reached over the ` +
        "network, or stopped answering.",
    );
  } finally {
    clearTimeout(timer);
    closeSync(out);
  }
  const digest = hash.digest();
  if (got === bytes && [digest.toString("hex"), digest.toString("base64")].includes(wanted ?? "")) {
    return;
  }
  throw new Error(
    `What ${from} sent is not the ${name} that framevise knows (its sum is another one), so nothing ` +
      "was installed.",
  );
}

/** The server's own no. */
class Refused extends Error {}

function writeAll(file: number, chunk: Uint8Array): void {
  for (let at = 0; at < chunk.length; ) at += writeSync(file, chunk, at);
}

/** Runs a program that shows nothing; how it ended when not well. */
function quietly(
  program: string,
  args: readonly string[],
  { signal, timeout }: { signal?: AbortSignal | undefined; timeout?: number },
): Promise<string | undefined> {
  const { HOME, TMPDIR } = process.env;
  const env = { PATH: PLAIN_PATH, ...(HOME ? { HOME } : {}), ...(TMPDIR ? { TMPDIR } : {}) };
  const options = { env, killSignal: "SIGKILL" as const, ...(timeout ? { timeout } : {}) };
  return new Promise((resolve) => {
    execFile(program, args, { ...options, ...(signal ? { signal } : {}) }, (error, _, stderr) =>
      resolve(error ? String(stderr).trim().split("\n")[0] || error.message : undefined),
    );
  });
}

/** Puts the folder `from` in the place of `into`, whatever another install does there meanwhile. */
export function settle(from: string, into: string): void {
  mkdirSync(dirname(into), { recursive: true, mode: 0o700 });
  const old = `${from}.old`;
  for (let left = 20; ; left--) {
    try {
      renameSync(from, into);
      break;
    } catch (e) {
      const { code } = e as { code?: string };
      if (left === 0 || (code !== "ENOTEMPTY" && code !== "EEXIST")) throw e;
    }
    try {
      renameSync(into, old);
    } catch (e) {
      // Another one has just taken it away.
      if ((e as { code?: string }).code !== "ENOENT") throw e;
    }
    rmSync(old, { recursive: true, force: true });
  }
}

/** Where a program is, by its name. */
export type Locate = (program: string) => string | undefined;

export interface ToolPlace {
  entry: ToolEntry;
  system: ToolSystem;
  home: string;
  folders: ToolFolders;
  locate: Locate;
  /** It is there and does not run. */
  broken?: boolean;
}

/** What a press on a tool would do now. */
export interface ToolPlan {
  /** What is fetched: nothing where the program is there already. */
  files: ToolFile[];
  /** The folder the files go into. */
  to: string;
  steps: string[][];
  /** The program that the steps need, and that neither is there nor comes with the files. */
  lacks?: string;
}

export function toolPlan(place: ToolPlace, parts?: readonly ToolPart[]): ToolPlan {
  const { entry, system, home, folders, locate } = place;
  const own = toolFolder(home, entry.id);
  const files = system.fetch && !hasPrograms(place, own) ? toolFiles(system.fetch, parts) : [];
  const steps = toolSteps(system.steps, folders, parts);
  const brought = files.length > 0 ? (system.fetch?.tries ?? []).map(([program]) => program) : [];
  const lacks = steps
    .map(([program = ""]) => program)
    .find((program) => !brought.includes(program) && !locate(program));
  const to = "packages" in entry.detect ? folders.libraries : own;
  return { files, to, steps, ...(lacks === undefined ? {} : { lacks }) };
}

/** Whether the programs of a tool are there, so that nothing has to be fetched. */
function hasPrograms({ entry: { detect }, locate, broken }: ToolPlace, own: string): boolean {
  if (!("programs" in detect)) return false;
  const found = [detect.programs.map(locate).find(Boolean), ...(detect.also ?? []).map(locate)];
  // One of framevise's own that does not run is fetched again. The person's own is his to mend: it
  // is found first, so another one would change nothing.
  return found.every(Boolean) && !(broken && found.some((path) => path?.startsWith(own)));
}

export interface ToolRun extends FetchOptions {
  /** What the steps' programs are given beside what is set for them here. */
  env: NodeJS.ProcessEnv;
  /** Runs one step and says how it ended when not well. */
  run: (argv: readonly string[], env: NodeJS.ProcessEnv) => Promise<string | undefined>;
}

/** Does what `plan` says; throws one plain sentence when it cannot. */
export async function getTool(place: ToolPlace, plan: ToolPlan, options: ToolRun): Promise<void> {
  const { entry, system, home, folders, locate } = place;
  const { signal, say, env, run } = options;
  /** The folder it adds to: what is there stays, and is put back when this ends badly. */
  const kept = "packages" in entry.detect ? folders.libraries : undefined;
  if (plan.lacks !== undefined) throw new Error(noInstaller(plan.lacks));
  if (kept) keepLibraries(kept);
  let work: string | undefined;
  try {
    work = workFolder(home);
    if (plan.files.length > 0) {
      const fresh = join(work, "files");
      await fetchFiles(plan.files, fresh, options);
      for (const [program = "", ...args] of system.fetch?.tries ?? []) {
        const how = await quietly(join(fresh, program), args, { signal, timeout: TRY_MS });
        signal?.throwIfAborted();
        if (how !== undefined) {
          throw new Error(
            `${entry.name} was fetched and does not run on this computer, so nothing was installed: ${how}`,
          );
        }
      }
      if (kept) placeLibraries(fresh, plan.files, kept);
      else settle(fresh, plan.to);
      say?.(`Unpacked into ${plan.to}`);
    }
    for (const step of plan.steps) {
      signal?.throwIfAborted();
      const [name = "", ...words] = step;
      const program = locate(name);
      if (!program) throw new Error(noInstaller(name));
      const how = await run([program, ...words], stepEnv(env, home, folders.audio, work));
      signal?.throwIfAborted();
      if (how !== undefined) throw new Error(`“${commandLine([step])}” ended with ${how}.`);
    }
  } finally {
    if (work) rmSync(work, { recursive: true, force: true });
    if (kept) {
      if (librariesFault(librariesIn(kept)) === undefined) dropKept(kept);
      else putBack(kept);
    }
  }
}

/** The environment of a step: all that `uv` and the voice's models load stays in the engine home. */
function stepEnv(
  env: NodeJS.ProcessEnv,
  home: string,
  audio: string,
  work: string,
): NodeJS.ProcessEnv {
  // Told to use its own Python alone, `uv` would make an environment of another one anew, and the
  // packages of the voice would be gone. Where there is none yet, no Python of the system is
  // asked: on a Mac without Apple's tools that opens a window.
  const fresh = !existsSync(join(audio, ".venv"));
  return {
    ...withTools(env, home),
    FRAMEVISE_HOME: home,
    HF_HOME: join(work, "models"),
    UV_CACHE_DIR: join(work, "uv"),
    UV_PYTHON_INSTALL_DIR: toolFolder(home, "python"),
    ...(fresh ? { UV_PYTHON_PREFERENCE: "only-managed" } : {}),
  };
}

const plain = (name: string) => name.toLowerCase().replace(/[-_.]+/g, "-");

/**
 * Why the packages of the audio tools in `audio` are not the ones that framevise brings: "" where
 * none are there, a sentence where they are of an earlier version, undefined where all is well.
 * They are compared with `uv.lock`, so it does not matter who installed them. With `voice` those of
 * the voice count too, as far as they are there.
 */
export function audioFault(audio: string, voice = false): string | undefined {
  const lib = join(audio, ".venv", "lib");
  let had: Map<string, string>;
  let lock: string;
  try {
    if (!existsSync(join(audio, ".venv", "bin", "python"))) return "";
    const infos = readdirSync(lib).flatMap((python) =>
      readdirSync(join(lib, python, "site-packages")).filter((name) => name.endsWith(".dist-info")),
    );
    had = new Map(
      infos.map((name) => {
        const [, dist = "", version = ""] = /^(.+)-([^-]+)\.dist-info$/.exec(name) ?? [];
        return [plain(dist), version];
      }),
    );
    lock = readFileSync(join(audio, "uv.lock"), "utf8");
  } catch {
    return "";
  }
  const packages = lock.split(/^\[\[package\]\]$/m).slice(1);
  const wanted = new Map(
    packages.map((text) => [
      plain(/^name = "(.+)"$/m.exec(text)?.[1] ?? ""),
      /^version = "(.+)"$/m.exec(text)?.[1] ?? "",
    ]),
  );
  const tools = packages.find((text) => /^name = "fv-audio"$/m.test(text)) ?? "";
  const list = /^dependencies = \[(.*?)^\]/ms.exec(tools)?.[1] ?? "";
  const needed = [...list.matchAll(/name = "(.+?)"/g)].map(([, name = ""]) => plain(name));
  const faults = [...(voice ? new Set([...needed, ...had.keys()]) : needed)].flatMap((name) => {
    const want = wanted.get(name);
    const found = had.get(name);
    if (want === undefined || want === found) return [];
    return [found ? `${name} is ${found} there, and ${want} is wanted` : `${name} is not there`];
  });
  if (faults.length === 0) return undefined;
  if (needed.every((name) => !had.has(name))) return "";
  const more = faults.length > 1 ? `, and ${faults.length - 1} more` : "";
  return `The Python packages are not those of this framevise: ${faults[0]}${more}.`;
}
