/**
 * Brings a new version as far as beside the app, and lets nothing pass that is not the whole app of
 * that release: its sum, its signature, who it says it is, its number, and that its parts run on this
 * Mac. All of it lies in one hidden folder next to the app, on the same disk, so that putting it in the
 * app's place is one step. Until then nothing of the app that runs is touched.
 */
import { createHash } from "node:crypto";
import { accessSync, constants, lstatSync, mkdtempSync, rmSync } from "node:fs";
import { open, rm, statfs } from "node:fs/promises";
import { dirname, join } from "node:path";
import { run } from "../setup/folder.ts";
import { isNewer, type Source, SUMS, short, zipOf } from "./release.ts";

/** What goes wrong, in the words the card shows. */
export class Trouble extends Error {}

/** What the hidden folder beside the app is called, before its own letters. */
export const STAGE = ".framevise-update-";
export const PROGRAM = "Contents/Resources/framevise/bin/framevise";

const CUT = "The download broke off. Try again.";
const OTHER =
  "What arrived is not the file of the release, so it was thrown away. Try again later.";
const BROKEN = "The new version is not whole, so it was thrown away. Try again later.";
const FULL = "Your disk is full. Make about 1 GB of room, then try again.";

/** A download that says nothing for so long has broken off. */
const SILENT_MS = 30_000;
/** More than any list of sums. */
const SUMS_MAX = 100_000;
/** Room for the download, the unpacked app and what the Mac itself needs meanwhile. */
const ROOM = 1_000_000_000;
/** macOS reads all of a new program before its first run, which can take a minute on a busy Mac. */
const TRIAL_MS = 180_000;
const CHECK_MS = 120_000;

/** Whether the app at `bundle` can be replaced from here: its folder and the app itself are his. */
export function replaceable(bundle: string, access = accessSync): boolean {
  try {
    for (const path of [dirname(bundle), bundle]) access(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export interface Bring {
  /** The version wanted, and the one that runs. */
  version: string;
  from: string;
  /** The app that runs, `…/Framevise.app`. */
  bundle: string;
  /** The Mac's own version. */
  system: string;
  source: Source;
  fetch(url: string, init: { signal: AbortSignal }): Promise<Response>;
  /** Set once the folder is there, also when it goes wrong after that. */
  staged(stage: string): void;
  /** How far the download is, from 0 to 1, and then that it is being checked. */
  tell(how: { stage: "fetching"; done: number } | { stage: "checking" }): void;
  signal: AbortSignal;
  silentMs?: number;
}

/** The new app, whole and tried, in its folder beside the one that runs. Throws a `Trouble`. */
export async function bring(options: Bring): Promise<{ stage: string; app: string }> {
  const { version, source, bundle, signal, tell } = options;
  tell({ stage: "fetching", done: 0 });
  try {
    const { bavail, bsize } = await statfs(dirname(bundle));
    if (bavail * bsize < ROOM) throw new Trouble(FULL);
    const sum = await sumOf(options);
    const stage = mkdtempSync(join(dirname(bundle), STAGE));
    options.staged(stage);
    const zip = join(stage, "app.zip");
    await download(options, `${source.files(version)}/${zipOf(version)}`, zip, sum);
    signal.throwIfAborted();
    tell({ stage: "checking" });
    const app = join(stage, "Framevise.app");
    if (!(await ends(["/usr/bin/ditto", "-xk", zip, stage], CHECK_MS)).ok)
      throw new Trouble(BROKEN);
    await rm(zip, { force: true });
    signal.throwIfAborted();
    await checkApp(app, options);
    signal.throwIfAborted();
    return { stage, app };
  } catch (error) {
    if (signal.aborted || error instanceof Trouble) throw error;
    throw new Trouble(whyOf(error));
  }
}

function whyOf(error: unknown): string {
  const { code } = error as NodeJS.ErrnoException;
  if (code === "ENOSPC" || code === "EDQUOT") return FULL;
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
    return "Your Mac did not let Framevise write beside itself. Run the install command instead.";
  }
  return CUT;
}

/** The sum the release lists for the app's file; exactly one line may name it. */
async function sumOf(options: Bring): Promise<string> {
  const { version, source, signal } = options;
  const limit = AbortSignal.any([signal, AbortSignal.timeout(options.silentMs ?? SILENT_MS)]);
  const reply = await options.fetch(`${source.files(version)}/${SUMS}`, { signal: limit });
  if (!reply.ok) throw new Trouble(CUT);
  const list = (await reply.text()).slice(0, SUMS_MAX);
  const lines = list.split("\n").filter((line) => line.slice(64) === `  ${zipOf(version)}`);
  const [sum] = lines.map((line) => line.slice(0, 64)).filter((one) => /^[0-9a-f]{64}$/.test(one));
  if (!sum || lines.length !== 1) throw new Trouble(OTHER);
  return sum;
}

async function download(options: Bring, url: string, to: string, sum: string): Promise<void> {
  const { tell, silentMs = SILENT_MS } = options;
  const silent = new AbortController();
  let timer = setTimeout(() => silent.abort(), silentMs);
  const signal = AbortSignal.any([options.signal, silent.signal]);
  const out = await open(to, "wx", 0o600);
  const hash = createHash("sha256");
  try {
    const reply = await options.fetch(url, { signal });
    if (!reply.ok || !reply.body) throw new Trouble(CUT);
    const size = Number(reply.headers.get("content-length"));
    let done = 0;
    let told = 0;
    for await (const chunk of reply.body as unknown as AsyncIterable<Uint8Array>) {
      clearTimeout(timer);
      timer = setTimeout(() => silent.abort(), silentMs);
      hash.update(chunk);
      await out.writeFile(chunk);
      done += chunk.length;
      const part = size > 0 ? Math.min(1, done / size) : 0;
      if (Math.floor(part * 100) === told) continue;
      told = Math.floor(part * 100);
      tell({ stage: "fetching", done: part });
    }
    // One that broke off has another sum too, and is no reason to doubt the release.
    if (size > 0 && done !== size) throw new Trouble(CUT);
  } finally {
    clearTimeout(timer);
    await out.close();
  }
  if (hash.digest("hex") !== sum) throw new Trouble(OTHER);
}

/** That `app` is the one of this release, and that what it is made of starts on this Mac. */
async function checkApp(app: string, { version, from, bundle, system }: Bring): Promise<void> {
  const real = lstatSync(app, { throwIfNoEntry: false })?.isDirectory();
  if (!real) throw new Trouble(BROKEN);
  const signed = ["/usr/bin/codesign", "--verify", "--deep", "--strict", app];
  if (!(await ends(signed, CHECK_MS)).ok) throw new Trouble(BROKEN);
  const [now, next] = [await plistOf(bundle), await plistOf(app)];
  const says = next.CFBundleShortVersionString;
  if (!now.CFBundleIdentifier || next.CFBundleIdentifier !== now.CFBundleIdentifier) {
    throw new Trouble(OTHER);
  }
  if (says !== version || !isNewer(version, from)) throw new Trouble(OTHER);
  const oldest = String(next.LSMinimumSystemVersion ?? "0");
  if (isOlder(system, oldest)) {
    throw new Trouble(
      `framevise ${short(version)} needs macOS ${oldest} or later. Update your Mac, then try again.`,
    );
  }
  // Both are run once before anything is replaced. The Mac has then also read them, so that the new
  // app opens at once.
  const program = await ends([join(app, PROGRAM), "--version"], TRIAL_MS);
  const main = join(app, "Contents/MacOS", String(next.CFBundleExecutable));
  const shell = await ends([main, "-e", "process.stdout.write('runs')"], TRIAL_MS, {
    ELECTRON_RUN_AS_NODE: "1",
  });
  if (!program.ok || !saysVersion(program.out, version) || shell.out !== "runs") {
    const [next, here] = [short(version), short(from)];
    throw new Trouble(
      `framevise ${next} does not start on this Mac. You keep ${here} until a newer one is out.`,
    );
  }
}

const saysVersion = (out: string, version: string) => {
  try {
    return (JSON.parse(out) as { version?: unknown }).version === version;
  } catch {
    return false;
  }
};

/** Of two versions of macOS, 15.1 and 15.0.1 for instance. */
function isOlder(one: string, other: string): boolean {
  const [a, b] = [one, other].map((v) => v.split(".").map(Number)) as [number[], number[]];
  const at = [0, 1, 2].find((i) => (a[i] ?? 0) !== (b[i] ?? 0));
  return at !== undefined && (a[at] ?? 0) < (b[at] ?? 0);
}

async function plistOf(app: string): Promise<Record<string, unknown>> {
  const argv = ["/usr/bin/plutil", "-convert", "json", "-o", "-"];
  const { ok, out } = await ends([...argv, join(app, "Contents/Info.plist")], CHECK_MS);
  return ok ? JSON.parse(out) : {};
}

/** Nothing of his environment changes what these do. */
async function ends(argv: string[], limitMs: number, env: NodeJS.ProcessEnv = {}) {
  const { out, code } = await run(argv, { PATH: "/usr/bin:/bin", ...env }, "/", limitMs);
  return { ok: code === 0, out };
}

/** Takes a folder of `bring` away again, and never anything else. */
export function unstage(stage: string): void {
  if (stage.includes(`/${STAGE}`)) rmSync(stage, { recursive: true, force: true });
}
