/**
 * How media work starts its programs (ffmpeg, ffprobe, the audio worker): through an `Exec`, the
 * shape of a scheduler job's `ctx.exec`, so heavy work can run under the scheduler while light
 * probes run directly with `localExec`. Both ways, an ffmpeg or ffprobe that stops answering is
 * stopped and tried once more (`attended`), and so is a renderer that stops drawing.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { execFile, execFileSync, spawn } from "node:child_process";
import { accessSync, constants, lstatSync, realpathSync, rmSync, statSync } from "node:fs";
import { basename, delimiter, dirname, extname, resolve } from "node:path";
import { type Exit, runtimeSpawn, type SpawnOptions } from "../jobs/proc/index.ts";
import {
  childEnv,
  drain,
  killGroup,
  lineReader,
  type Proc,
  reapGroup,
  tail,
} from "../jobs/proc/port.ts";

/** Runs one process to its end. */
export type Exec = (argv: readonly string[], options?: SpawnOptions) => Promise<Exit>;

/** What a `withSignal` scope holds: its signal, and the one for work shared beyond its caller. */
interface Scope {
  signal: AbortSignal | undefined;
  shared: AbortSignal | undefined;
}

const scope = new AsyncLocalStorage<Scope>();

/**
 * Runs `fn` so that every program `localExec` starts inside it, however deep, ends with `signal`:
 * aborting kills a running one, and one asked for after the abort is not started. Either way its
 * `Exit` names the abort's reason in `error`. A scoped program that exits takes what it left
 * running in its process group with it, and one still running dies when its runner does, however
 * it ends. A runner that traps a signal and carries on no longer has that signal reach them.
 * `shared` is the signal of work started `withoutSignal` inside `fn`; without one that work is
 * not tied to any signal.
 */
export function withSignal<T>(signal: AbortSignal, fn: () => T, shared?: AbortSignal): T {
  return scope.run({ signal, shared }, fn);
}

/**
 * Runs `fn` outside the `withSignal` signal: for work shared beyond the caller, such as a cached
 * result later callers await, which one caller's abort must not end. It still ends with the
 * scope's `shared` signal, when it has one (a test file's, which outlives each test).
 */
export function withoutSignal<T>(fn: () => T): T {
  const shared = scope.getStore()?.shared;
  return shared ? scope.run({ signal: shared, shared }, fn) : scope.exit(fn);
}

/** The signal of the `withSignal` call this runs inside, if any. */
export function execSignal(): AbortSignal | undefined {
  return scope.getStore()?.signal;
}

/** Runs a process directly, outside the scheduler: for probes and measurements. */
export const localExec: Exec = async (argv, options = {}) => {
  const signal = scope.getStore()?.signal;
  const log = (message: string) => console.error(`framevise engine: ${message}`);
  if (!signal) {
    return attended(argv, options, (o) => runtimeSpawn(argv, o), { log });
  }
  const given = (): Exit => ({ code: null, signal: null, stderr: "", error: stopped(signal) });
  if (signal.aborted) return given();
  let proc: ReturnType<typeof watched> | undefined;
  // Whether the abort found the program running: its exit code does not say it was not cut short.
  let cut = false;
  const kill = () => {
    cut = proc?.kill("SIGKILL") === true;
  };
  signal.addEventListener("abort", kill, { once: true });
  try {
    const exit = await attended(
      argv,
      options,
      (o) => {
        proc = watched(argv, o);
        return proc;
      },
      { log, cancelled: () => (signal.aborted ? given() : undefined) },
    );
    return cut ? { ...exit, error: stopped(signal) } : exit;
  } finally {
    signal.removeEventListener("abort", kill);
  }
};

/**
 * How long an ffmpeg or ffprobe may show no progress before it is taken to hang: long enough for a
 * slow disk or a file the system is still fetching, and no limit on how long an honest run takes.
 */
export const QUIET_MS = 120_000;

/**
 * Looks in `QUIET_MS`. Quiet looks are counted, not the time passed, so that a Mac that slept, or
 * an engine too busy to look, does not read as a hang.
 */
const LOOKS = 12;

/** What a program that draws one picture after another is also watched by. */
export interface Drawing {
  /** How many pictures there are now; a change is progress. */
  pictures(): number;
  /**
   * How long it may make no new picture, however busy it is: a page whose script never returns
   * takes processor time for ever.
   */
  limitMs: number;
  /** The picture it has not made, in words: "at frame 42 (1.4 s) of scene hook". */
  where(): string;
  /** The format, where the log line must say it: no sentence around that line does. */
  format?: string | undefined;
}

/** `SpawnOptions`, and for a program that draws, what it draws: set, it is watched too. */
export interface WatchOptions extends SpawnOptions {
  drawing?: Drawing;
}

/**
 * Progress is output on stdout, the output file changing size, or this much more processor time,
 * of the program and all it started (ffmpeg may be a wrapper script): a run may say nothing and
 * write nothing for long (a `select` of late frames) and still work. ffmpeg's `-progress` is not
 * asked for: it would change what each caller's command prints.
 *
 * Three hangs are not ended. One that spins looks like work, unless it draws pictures (`Drawing`).
 * One while `ps` cannot say (a look that learns nothing is not counted): the only other bound would
 * be on how long a silent run may take, and the decode of a long film is honestly silent. One the
 * system cannot kill (stuck on a dead drive): its exit is waited for.
 */
const CPU_MS = 200;

/**
 * Runs `argv` to its end through `start`. A media program (or any run with `quietMs` or `drawing`)
 * that shows no progress for that long, or a drawing one no new picture for its own longer limit,
 * is stopped with everything it started, and started once more; a second time, its `Exit` is `hung`
 * and says so for a person. What a stopped try of an ffmpeg made or changed where it writes is
 * removed; what a drawing one left is its caller's to remove, in `onRetry`. A program that ends
 * by itself is not started again, and after the caller's own stop (`cancelled`, whose answer then
 * stands) none is.
 */
export async function attended(
  argv: readonly string[],
  options: WatchOptions,
  start: (options: SpawnOptions) => { pid?: number; exited: Promise<Exit> },
  { log, cancelled }: { log: (message: string) => void; cancelled?: () => Exit | undefined },
): Promise<Exit> {
  const at = argv[0] === "nice" ? 3 : 0;
  const name = basename(argv[at] ?? "");
  const { drawing } = options;
  const watched = /^ff(mpeg|probe)([-\d._].*)?$/.test(name) || options.quietMs || drawing;
  if (!watched) return start(options).exited;
  const output = outputOf(argv.slice(at), options.cwd);
  const doing = whatItDoes(argv, output);
  // Where it writes, as it was before any try: a link put there since is not followed to remove.
  const folder = output === undefined ? undefined : real(dirname(output));
  for (let again = true; ; again = false) {
    const before = output === undefined ? undefined : found(output);
    let said = false;
    let hung = false;
    const proc = start({
      ...options,
      onOutput: () => {
        said = true;
      },
    });
    let size = before?.size;
    const moved = () => {
      const now = output === undefined ? undefined : found(output)?.size;
      const changed = said || now !== size;
      [said, size] = [false, now];
      return changed;
    };
    let count = drawing?.pictures();
    const pictured = drawing && {
      limitMs: drawing.limitMs,
      next: () => {
        const before = count;
        count = drawing.pictures();
        return count !== before;
      },
    };
    const { pid } = proc;
    const unwatch = pid
      ? whenStill(pid, options.quietMs ?? QUIET_MS, moved, pictured, () => {
          hung = killTree(pid);
        })
      : undefined;
    const exit = await proc.exited.finally(unwatch);
    if (!hung) return exit;
    const given = cancelled?.();
    if (given) return given;
    if (output !== undefined) discard(output, before?.is, folder);
    // Asked before `onRetry`, which may remove what tells it.
    const where = drawing?.where();
    const what = where
      ? `the drawing stopped moving ${where}`
      : `${name} stopped answering ${doing}`;
    const format = drawing?.format ? `, in ${drawing.format}` : "";
    log(`${what}${format}: it was stopped${again ? " and is tried once more" : " again"}`);
    if (!again) {
      const error = where
        ? `the drawing stopped moving twice, ${where}, and was stopped: the scene's page may be ` +
          "stuck at that moment, so look at it there, then try again; if it happens again, " +
          "restart framevise"
        : `${name} stopped answering twice ${doing}, and was stopped: ` +
          "try again; if it happens again, restart framevise";
      return { ...exit, error, hung: true };
    }
    options.onRetry?.();
    const gaveUp = cancelled?.();
    if (gaveUp) return gaveUp;
  }
}

/** The file an ffmpeg command writes: its last argument, unless that is no file or an input. */
function outputOf(argv: readonly string[], cwd = "."): string | undefined {
  const last = argv.at(-1) ?? "";
  if (!basename(argv[0] ?? "").startsWith("ffmpeg") || argv.length < 2) return undefined;
  if (last.startsWith("-") || argv.at(-2) === "-i") return undefined;
  return resolve(cwd, last);
}

/** What a person knows the work by: the media file it makes, or else the one it reads. */
function whatItDoes(argv: readonly string[], output: string | undefined): string {
  if (
    output &&
    /^\.(mp4|mov|wav|mp3|m4a|png|jpg)$/.test(extname(output)) &&
    !output.includes("%")
  ) {
    // A file being made is under a hidden name of its own until it is whole.
    return `while making ${basename(output).replace(/^\.(.*)\.[0-9a-f-]{36}\.tmp(?=\.)/, "$1")}`;
  }
  const i = argv.indexOf("-i");
  const input = i >= 0 ? argv[i + 1] : argv.at(-1);
  return input && !input.startsWith("-") ? `while reading ${basename(input)}` : "while running";
}

/** A file as it stands: itself, not what a link leads to. */
function found(path: string) {
  try {
    const s = lstatSync(path);
    const is = `${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`;
    return { is, size: s.size, file: s.isFile() };
  } catch {
    return undefined;
  }
}

/** Where a folder really is, through any link on the way; nothing when it is not there. */
function real(folder: string): string | undefined {
  try {
    return realpathSync(folder);
  } catch {
    return undefined;
  }
}

/**
 * Removes what a stopped try left at `path`, so that half a file never counts as made: only a
 * plain file it made or changed, never a link, and never when its folder now leads elsewhere than
 * it did before the first try.
 */
function discard(path: string, before: string | undefined, folder: string | undefined): void {
  const now = found(path);
  if (!now?.file || now.is === before || real(dirname(path)) !== folder) return;
  rmSync(path, { force: true });
}

/**
 * Calls `still` once `pid` has shown no progress for `quietMs`, or `pictured` no new picture for
 * its limit; answers how to stop looking.
 */
function whenStill(
  pid: number,
  quietMs: number,
  moved: () => boolean,
  pictured: { limitMs: number; next(): boolean } | undefined,
  still: () => void,
) {
  // Looks come often enough for the shorter of the two limits.
  const picturesMs = pictured?.limitMs ?? Number.POSITIVE_INFINITY;
  const every = Math.min(quietMs, picturesMs) / LOOKS;
  let quiet = 0;
  // Looks with no new picture, counted as the quiet ones are.
  let without = 0;
  // The processor times at the last look, and what was taken since the last progress.
  let seen: Map<number, number> | undefined;
  let gained = 0;
  let over = false;
  const look = async () => {
    const drawn = pictured?.next() ?? false;
    let learned = true;
    let stopped = false;
    if (moved() || drawn) {
      [quiet, seen, gained] = [0, undefined, 0];
    } else {
      const now = await timesBelow(pid, every / 2);
      if (over) return;
      if (now) {
        // One by one, since a child that ended takes its time out of the sum.
        for (const [p, ms] of seen ? now : []) gained += Math.max(0, ms - (seen?.get(p) ?? 0));
        seen = now;
        if (gained >= CPU_MS) [quiet, gained] = [0, 0];
        else stopped = ++quiet >= Math.round(quietMs / every);
      } else {
        learned = false;
      }
    }
    if (drawn) without = 0;
    else if (learned && ++without >= picturesMs / every) stopped = true;
    if (stopped) return still();
    timer = setTimeout(look, every);
  };
  let timer = setTimeout(look, every);
  return () => {
    over = true;
    clearTimeout(timer);
  };
}

/** One reading of every process, shared by all who look at about the same moment. */
let table: { at: number; all: Promise<Processes> } | undefined;
type Processes = Map<number, { parent: number; ms: number }>;

/**
 * The processor time, ms, of `pid` and of each process below it, from a reading no older than
 * `freshMs`; nothing when `ps` cannot say. `ps` runs beside the engine, never blocking it.
 */
async function timesBelow(pid: number, freshMs: number): Promise<Map<number, number> | undefined> {
  const now = performance.now();
  if (!table || now - table.at > freshMs) table = { at: now, all: readProcesses() };
  const all = await table.all;
  if (!all.has(pid)) return undefined;
  const children = new Map<number, number[]>();
  for (const [p, { parent }] of all) children.set(parent, [...(children.get(parent) ?? []), p]);
  const tree = [pid];
  for (const p of tree) tree.push(...(children.get(p) ?? []));
  return new Map(tree.map((p) => [p, all.get(p)?.ms ?? 0]));
}

function readProcesses(): Promise<Processes> {
  const options = { env: childEnv(), timeout: 10_000, maxBuffer: 1 << 24 };
  return new Promise((done) => {
    execFile("ps", ["-A", "-o", "pid=,ppid=,time="], options, (error, stdout) => {
      const all: Processes = new Map();
      for (const line of error ? [] : String(stdout).split("\n")) {
        const [pid, parent, time] = line.trim().split(/\s+/);
        if (!time) continue;
        // [[days-]hours:]minutes:seconds
        const [clock = "", days = "0"] = time.split("-").reverse();
        const seconds = clock
          .split(":")
          .reduce((sum, part) => sum * 60 + Number(part.replace(",", ".")), 0);
        all.set(Number(pid), {
          parent: Number(parent),
          ms: (seconds + 86_400 * Number(days)) * 1000,
        });
      }
      done(all);
    });
  });
}

/**
 * The shell a scoped program starts as: it starts the watch, then becomes the program, which keeps
 * its pid, exit and streams. So the program cannot run before it is watched. The watch waits on
 * fd 3, a pipe only the runner holds the other end of and never writes to: it closes when the
 * runner ends, however it ends, and the watch then kills the program's group. It is forked twice,
 * so it is no child of the program's to wait for.
 */
export const WATCHED = '( { read _ <&3 || kill -KILL "-$$"; } >/dev/null 2>&1 & ); exec "$@" 3<&-';

/** The events read here; with two @types/node versions installed, ChildProcess loses them. */
interface ChildEvents {
  once(event: "error", listener: (error: Error) => void): void;
  once(event: "exit", listener: (code: number | null, signal: string | null) => void): void;
  once(event: "close", listener: () => void): void;
}

/**
 * `runtimeSpawn` for a scoped program: it leads its own group as there, watched (see `WATCHED`) so
 * that it does not outlive its runner, and `kill` ends its whole tree. It answers `false`, sending
 * nothing, once the exit was seen. Each one running holds one file descriptor more, so a runner
 * close to its limit of them can start fewer.
 * A scoped script with no `#!` line runs; one with a missing interpreter exits 1 (dash: 127).
 */
function watched(
  argv: readonly string[],
  options: SpawnOptions = {},
): Pick<Proc, "exited" | "kill"> & { pid?: number } {
  const [command = "", ...args] = argv;
  // What cannot run is spawned as it is, so that its error names it and not the shell.
  const [file, fileArgs] = runnable(command, options)
    ? ["/bin/sh", ["-c", WATCHED, "sh", command, ...args]]
    : [command, args];
  let child: ReturnType<typeof spawn>;
  try {
    child = spawn(file, fileArgs, {
      ...(options.cwd ? { cwd: options.cwd } : {}),
      env: childEnv(options.env),
      stdio: ["ignore", "pipe", "pipe", "pipe"],
      detached: true,
    });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    return {
      exited: Promise.resolve({ code: null, signal: null, stderr: "", error }),
      kill: () => false,
    };
  }
  const lines = lineReader(options.onLine, options.onOutput);
  let err = "";
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", (text: string) => lines.push(text));
  child.stderr?.on("data", (text: string) => {
    err = tail(err + text);
  });
  const exited = new Promise<Exit>((done) => {
    const events = child as unknown as ChildEvents;
    events.once("error", (error) => {
      if (!child.pid) done({ code: null, signal: null, stderr: err, error: error.message });
    });
    let closed = () => {};
    const pipes = new Promise<void>((all) => {
      closed = all;
    });
    events.once("close", () => closed());
    events.once("exit", (code, signal) => {
      // What it left in its group goes, the watch too; then the watch's pipe can be let go.
      reapGroup(child.pid ?? 0);
      child.stdio[3]?.destroy();
      void drain(pipes).then(() => {
        lines.end();
        done({ code, signal, stderr: err });
      });
    });
  });
  return {
    ...(child.pid ? { pid: child.pid } : {}),
    exited,
    kill: () => {
      const { pid } = child;
      // One that could not start has no pid, and everything on the machine is below pid 0.
      if (!pid || child.exitCode !== null || child.signalCode !== null) return false;
      return killTree(pid);
    },
  };
}

/** Whether `command` can be run, looked up as a spawn does: from `cwd`, through `env`'s PATH. */
function runnable(command: string, { cwd = ".", env }: SpawnOptions): boolean {
  const path = childEnv(env).PATH ?? "/usr/bin:/bin";
  const places = command.includes("/") ? [""] : path.split(delimiter);
  return places.some((dir) => {
    try {
      const file = resolve(cwd, dir, command);
      accessSync(file, constants.X_OK);
      return statSync(file).isFile() && statSync(cwd).isDirectory();
    } catch {
      return false;
    }
  });
}

/**
 * Kills a program and everything it started (`uv run` starts a python): by pid, each parent before
 * its children, so none sees a child die and carries on as if it had ended (a group signal alone
 * reaches the members in no such order), then its group. The pids are found through their parents,
 * so the table is read before any kill, and once: with the parents dead another read could not tie
 * a new process to the program. One forked after the read still dies with the group, unless it is
 * in another: it left at once, or its parent had already left and it inherited that group. Such a
 * one survives. Answers `false` for a program that had already exited.
 */
function killTree(pid: number): boolean {
  const { exited, below } = tree(pid);
  for (const p of [pid, ...below]) {
    try {
      process.kill(p, "SIGKILL");
    } catch {}
  }
  killGroup(pid, "SIGKILL");
  return !exited;
}

/**
 * The pids below `pid` in the process tree, each after its parent, and whether `pid` has exited but
 * not been reaped here yet (a zombie, or gone from the table). When `ps` cannot say: none, running.
 */
function tree(pid: number): { exited: boolean; below: number[] } {
  let table: string;
  try {
    table = execFileSync("ps", ["-A", "-o", "pid=,ppid=,stat="], {
      encoding: "utf8",
      env: childEnv(),
      timeout: 10_000,
    });
  } catch {
    return { exited: false, below: [] };
  }
  let exited = true;
  const children = new Map<number, number[]>();
  for (const line of table.split("\n")) {
    const [id, ppid, stat = ""] = line.trim().split(/\s+/);
    const child = Number(id);
    const parent = Number(ppid);
    if (!child || Number.isNaN(parent)) continue;
    if (child === pid) exited = stat.startsWith("Z");
    children.set(parent, [...(children.get(parent) ?? []), child]);
  }
  const below: number[] = [];
  for (let at: number | undefined = pid, i = 0; at !== undefined; at = below[i++]) {
    below.push(...(children.get(at) ?? []));
  }
  return { exited, below };
}

function stopped(signal: AbortSignal): string {
  const { reason } = signal;
  return `stopped, ${reason instanceof Error ? reason.message : String(reason)}`;
}

/**
 * Runs `argv` and returns its stdout lines and stderr tail; throws when it does not exit 0, or was
 * stopped.
 */
export async function run(
  exec: Exec,
  argv: readonly string[],
): Promise<{ lines: string[]; stderr: string }> {
  const lines: string[] = [];
  const exit = await exec(argv, {
    onLine: (line) => lines.push(line),
    onRetry: () => {
      lines.length = 0;
    },
  });
  if (exit.hung) throw new Error(exit.error);
  if (exit.code !== 0 || exit.error) {
    const how = exit.error ?? (exit.signal ? `signal ${exit.signal}` : `exit ${exit.code}`);
    throw new Error(`${argv[0]} failed (${how}): ${exit.stderr.trim() || "no output"}`);
  }
  return { lines, stderr: exit.stderr };
}

/**
 * A path written into an ffmpeg filter option. Filter graphs give `:`, `,`, `;`, `'`, `\` and
 * brackets meanings of their own, so only plain paths (temporary folders) are accepted.
 */
export function filterPath(path: string): string {
  if (!/^[\w/.-]+$/.test(path)) throw new Error(`not a plain path for an ffmpeg filter: ${path}`);
  return path;
}
