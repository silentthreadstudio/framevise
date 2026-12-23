/**
 * Shared pieces for the API suites: a fresh engine home per test (never the real one) with the toy
 * film registered, and a way to stop the engine an autostart left running there.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enginePaths, writeRegistry } from "../../src/client/index.ts";
import { toy } from "../process/toy.ts";

export const SLUG = "toy";
const MAIN = join(import.meta.dirname, "..", "..", "src", "main.ts");

export interface Home {
  root: string;
  home: string;
  /** The toy film's folder, registered. */
  film: string;
}

/** Makes a film folder whose `film.json` has `id`. */
export function makeFilm(dir: string, id: string): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "film.json"), JSON.stringify({ id }));
  return dir;
}

/** The outputs the toy graph expects, which its submits are checked against. */
function toyOutputs(film: string): void {
  mkdirSync(join(film, "research"), { recursive: true });
  writeFileSync(join(film, "research", "subject.md"), "the subject");
  writeFileSync(join(film, "concepts.md"), "the concepts");
}

/** Runs `fn` with a fresh engine home and the toy film, then stops any engine and removes both. */
export async function withHome(fn: (h: Home) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "fv-api-"));
  const home = join(root, "home");
  const film = makeFilm(join(root, "films", SLUG), SLUG);
  toyOutputs(film);
  writeRegistry([{ dir: film, definition: toy() }], home);
  try {
    await fn({ root, home, film });
  } finally {
    await stopEngine(home);
    rmSync(root, { recursive: true, force: true });
  }
}

/** The lock file of the engine running on `home`, or undefined when none wrote one. */
export function readLock(home: string): { pid: number; page: number } | undefined {
  const { lock } = enginePaths(home);
  return existsSync(lock) ? JSON.parse(readFileSync(lock, "utf8")) : undefined;
}

/** Stops the engine on `home` with SIGTERM and waits for it to remove its lock (SIGKILL at 5 s). */
export async function stopEngine(home: string): Promise<void> {
  const lock = readLock(home);
  if (!lock) return;
  signal(lock.pid, "SIGTERM");
  const deadline = Date.now() + 5_000;
  while (existsSync(enginePaths(home).lock) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  if (existsSync(enginePaths(home).lock)) signal(lock.pid, "SIGKILL");
}

function signal(pid: number, name: NodeJS.Signals): void {
  try {
    process.kill(pid, name);
  } catch {}
}

/** The child's events; with two @types/node versions installed, ChildProcess loses them. */
export interface ChildEvents {
  once(event: "exit", listener: (code: number | null) => void): void;
}

export interface Serve {
  pid: number;
  /** Ready (printed its info line), or the code it exited with. */
  outcome: "ready" | number;
  stderr: string;
  /** The exit code, once the process has exited; -1 when a signal ended it. */
  exited: Promise<number>;
}

/** Starts `main.ts serve` on `home` and settles once it is ready or has exited (6 s cap). */
export function serve(home: string): Promise<Serve> {
  const child = spawn(process.execPath, [MAIN, "serve"], {
    env: { ...process.env, FRAMEVISE_HOME: home },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exited = new Promise<number>((resolve) => {
    (child as unknown as ChildEvents).once("exit", (code) => resolve(code ?? -1));
  });
  let stderr = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (text: string) => {
    stderr += text;
  });
  const ready = new Promise<"ready">((resolve) => {
    let out = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (text: string) => {
      out += text;
      if (out.includes("\n")) resolve("ready");
    });
  });
  const cap = new Promise<number>((resolve) => setTimeout(() => resolve(-99), 6_000).unref());
  return Promise.race([ready, exited, cap]).then((outcome) => ({
    pid: child.pid ?? -1,
    outcome,
    get stderr() {
      return stderr;
    },
    exited,
  }));
}

export async function stop(s: Serve): Promise<void> {
  try {
    process.kill(s.pid, "SIGTERM");
  } catch {}
  await s.exited;
}
