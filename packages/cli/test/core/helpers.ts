/**
 * Runs the `framevise` binary as a child process against a fresh engine home (never the real one)
 * holding the two-stage toy film, and stops the engine it autostarted there.
 */
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { enginePaths, writeRegistry } from "@framevise/engine/client";

const MAIN = join(import.meta.dirname, "..", "..", "src", "main.ts");

export const SLUG = "toy";

export interface Rig {
  root: string;
  home: string;
  /** The toy film's folder, registered. */
  film: string;
}

export interface Run {
  code: number;
  stdout: string;
  stderr: string;
  /** stdout parsed as JSON. */
  json: unknown;
}

/** The toy graph (research, then concept, each closed by a gate), as a film's definition. */
export function toy(): unknown {
  return JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "toy.json"), "utf8"));
}

/** The outputs the toy graph expects, which its submits are checked against. */
function toyOutputs(film: string): void {
  mkdirSync(join(film, "research"), { recursive: true });
  writeFileSync(join(film, "research", "subject.md"), "the subject");
  writeFileSync(join(film, "concepts.md"), "the concepts");
}

/** Runs `fn` with a fresh engine home and the toy film, then stops any engine and removes both. */
export async function withRig(fn: (rig: Rig) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "fv-cli-"));
  const home = join(root, "home");
  const film = join(root, "films", SLUG);
  mkdirSync(film, { recursive: true });
  writeFileSync(join(film, "film.json"), JSON.stringify({ id: SLUG }));
  toyOutputs(film);
  writeRegistry([{ dir: film, definition: toy() }], home);
  try {
    await fn({ root, home, film });
  } finally {
    await stopEngine(home);
    rmSync(root, { recursive: true, force: true });
  }
}

/**
 * Runs `framevise <args>` on this runtime in `cwd` with `FRAMEVISE_HOME=home`, with `input` on its
 * stdin, which is then closed (closed at once when there is no input). `hears` is called with what
 * it writes to stderr, as it does.
 */
export function framevise(
  args: string[],
  cwd: string,
  home: string,
  input = "",
  hears?: (text: string) => void,
): Promise<Run> {
  const env: NodeJS.ProcessEnv = { ...process.env, FRAMEVISE_HOME: home };
  delete env.FRAMEVISE_ENGINE;
  return new Promise((resolve) => {
    const child = execFile(
      process.execPath,
      [MAIN, ...args],
      { cwd, env },
      (error, stdout, stderr) => {
        const code = error ? Number((error as { code?: unknown }).code ?? 1) : 0;
        let json: unknown;
        try {
          json = JSON.parse(stdout);
        } catch {
          json = undefined;
        }
        resolve({ code, stdout, stderr, json });
      },
    );
    if (hears) child.stderr?.on("data", hears);
    child.stdin?.end(input);
  });
}

/** What a command says of an engine that takes over two seconds to start, on a busy machine too. */
export const STARTING = "framevise is starting. The first time can take a minute.\n";

/**
 * Stops the engine on `home` with SIGTERM and waits for it to remove its lock (SIGKILL at 30 s). The
 * number in the lock is signalled only while it is an engine of `home`: it may be stale.
 */
export async function stopEngine(home: string): Promise<void> {
  const { lock } = enginePaths(home);
  if (!existsSync(lock)) return;
  const { pid } = JSON.parse(readFileSync(lock, "utf8")) as { pid: number };
  if (!isEngineOf(pid, home)) return;
  signal(pid, "SIGTERM");
  const deadline = Date.now() + 30_000;
  while (existsSync(lock) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  if (existsSync(lock) && isEngineOf(pid, home)) signal(pid, "SIGKILL");
}

/**
 * Whether `pid` runs framevise's `serve` with `FRAMEVISE_HOME` set to `home`, as every autostarted
 * engine does.
 */
function isEngineOf(pid: number, home: string): boolean {
  // `e` adds the process's environment to the command line.
  const ps = (flags: string) =>
    execFileSync("/bin/ps", [flags, "-o", "command=", "-p", String(pid)], {
      env: {},
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trimEnd();
  try {
    return (
      /(engine\/src\/main\.ts|framevise-engine) serve$/.test(ps("ww")) &&
      `${ps("eww")} `.includes(` FRAMEVISE_HOME=${resolve(home)} `)
    );
  } catch {
    // `ps` fails when there is no such process.
    return false;
  }
}

function signal(pid: number, name: NodeJS.Signals): void {
  try {
    process.kill(pid, name);
  } catch {}
}
