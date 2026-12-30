/**
 * engine/tools: what of the list in the spec (`TOOLS`) is on this computer, and the one install that
 * runs at a time. Looking is quick and kept until it is asked again or an install ends; a program
 * that hangs is killed. An install runs the list's own command, with no shell, and only the room
 * calls it: the request names an id and nothing else.
 */
import { accessSync, constants, existsSync, readdirSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import {
  commandLine,
  inFolders,
  noInstaller,
  systemOf,
  TOOL_OUTPUT_MAX,
  TOOLS,
  type Tool,
  type ToolEntry,
  type ToolFolders,
  type ToolId,
  type ToolPart,
  type ToolsResponse,
  toolSteps,
} from "@framevise/spec";
import { librariesFolder } from "../client/paths.ts";
import type { Exit, Proc, Spawn } from "../jobs/proc/index.ts";
import { RefusalError } from "../process/refusal.ts";
import { dropKept, keepLibraries, librariesFault, librariesIn, putBack } from "./libraries.ts";

/** How long a program may take to say its version. */
export const DETECT_MS = 8_000;
/** How long a stopped install may take to end before it is killed. */
const STOP_MS = 3_000;
const LINE_MAX = 500;
/** Where Homebrew puts programs; an engine started by an app may not have these on its PATH. */
const ALSO_LOOKED_IN = ["/opt/homebrew/bin", "/usr/local/bin"];

export interface ToolsOptions {
  spawn: Spawn;
  /** The engine home: an install runs there, and the voice's models go into its `models`. */
  home: string;
  /** The folder of the audio tools (`AUDIO_WORKER`). */
  audio: string;
  /** Where a program is; the PATH when absent. */
  locate?: (program: string) => string | undefined;
  platform?: string;
  arch?: string;
  detectMs?: number;
}

export interface Tools {
  list(again?: boolean): Promise<ToolsResponse>;
  /** Starts it and answers at once, as `installing`. */
  install(id: string): Promise<Tool>;
  stop(id: string): Promise<Tool>;
  /** Ends what is being installed; nothing is started after. */
  close(): Promise<void>;
}

interface Found {
  state: "ready" | "missing" | "failed";
  version?: string;
  why?: string;
  /** Of an entry that holds several: how each of them stands. */
  parts?: ToolPart[];
}

interface Running {
  id: ToolId;
  output: string[];
  proc?: Proc;
  stopped?: boolean;
  done: Promise<void>;
}

const executable = (path: string) => {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** The PATH, and where Homebrew installs. */
const searched = () =>
  [...(process.env.PATH ?? "").split(delimiter), ...ALSO_LOOKED_IN].filter(
    // A relative entry would be looked up in whatever folder the engine stands in.
    (dir) => isAbsolute(dir),
  );

function onPath(program: string): string | undefined {
  if (program.includes("/")) return executable(program) ? program : undefined;
  return searched()
    .map((dir) => join(dir, program))
    .find(executable);
}

/** Whether `path` is there; a `*` stands for one folder of any name. */
function there(path: string): boolean {
  const [before = "", ...after] = path.split("/*/");
  if (after.length === 0) return existsSync(path);
  try {
    return readdirSync(before).some((name) => there(join(before, name, after.join("/*/"))));
  } catch {
    return false;
  }
}

/** A line as it is shown: the last of what was written over itself, with no terminal codes. */
function shown(line: string): string {
  const last = line.split("\r").filter(Boolean).at(-1) ?? "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the codes of a terminal are taken out
  const plain = last.replace(/\u001b\[[0-9;?]*[A-Za-z]|[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
  return plain.trimEnd().slice(0, LINE_MAX);
}

export function createTools(options: ToolsOptions): Tools {
  const { spawn, home, audio, locate = onPath } = options;
  const { platform = process.platform, arch = process.arch, detectMs = DETECT_MS } = options;
  const found = new Map<ToolId, Promise<Found>>();
  /** How the last install of a tool ended, when not well; and what it wrote. */
  const last = new Map<ToolId, { why?: string; failed?: boolean; output: string[] }>();
  let running: Running | undefined;
  let closed = false;

  const folders: ToolFolders = { audio, libraries: librariesFolder(home) };
  const filled = (path: string) =>
    inFolders(path, folders).replace("{models}", join(home, "models"));

  // An engine that ended in the middle of an install left what was there before beside it.
  putBack(folders.libraries);
  dropKept(folders.libraries);

  const look = async (entry: ToolEntry): Promise<Found> => {
    const { detect } = entry;
    if ("files" in detect) {
      return { state: detect.files.every((f) => there(filled(f))) ? "ready" : "missing" };
    }
    if ("packages" in detect) {
      const parts = librariesIn(filled(detect.packages));
      const why = librariesFault(parts);
      if (why === undefined) return { state: "ready", parts };
      return { state: "missing", parts, ...(why ? { why } : {}) };
    }
    const program = detect.programs.map(locate).find((path) => path !== undefined);
    if (!program) return { state: "missing" };
    const lines: string[] = [];
    const proc = spawn([program, ...detect.args], {
      cwd: home,
      // npm and others are scripts that look for what runs them.
      env: { ...process.env, PATH: searched().join(delimiter) },
      onLine: (line) => lines.push(line),
    });
    const exit = await new Promise<Exit | undefined>((resolve) => {
      const timer = setTimeout(resolve, detectMs, undefined);
      void proc.exited.then((ended) => {
        clearTimeout(timer);
        resolve(ended);
      });
    });
    if (!exit) {
      proc.kill("SIGKILL");
      const seconds = Math.round(detectMs / 1000);
      return { state: "failed", why: `${entry.name} did not answer within ${seconds} seconds.` };
    }
    if (exit.code !== 0 || exit.error) {
      return { state: "failed", why: `${entry.name} is there, and does not run.` };
    }
    const version = detect.version && new RegExp(detect.version).exec(lines.join("\n"))?.[1];
    return { state: "ready", ...(version ? { version } : {}) };
  };

  const state = (entry: ToolEntry): Promise<Found> => {
    let known = found.get(entry.id);
    if (!known) {
      known = look(entry);
      found.set(entry.id, known);
    }
    return known;
  };

  const told = async (entry: ToolEntry): Promise<Tool> => {
    const now = await state(entry);
    const job = running?.id === entry.id ? running : undefined;
    const ended = now.state === "ready" ? undefined : last.get(entry.id);
    const output = job?.output ?? last.get(entry.id)?.output;
    const system = systemOf(entry, platform, arch);
    const steps = system && toolSteps(system, folders, now.parts);
    const [program = ""] = steps?.[0] ?? [];
    const can = system?.button && !job && now.state !== "ready";
    const command = system?.copy ?? (steps && commandLine(steps));
    const blocked = can && !locate(program) ? noInstaller(program) : undefined;
    const why = job ? undefined : (ended?.why ?? now.why);
    return {
      ...{ id: entry.id, name: entry.name, does: entry.does, need: entry.need },
      ...{ licence: entry.licence, site: entry.site },
      ...(entry.parts ? { parts: now.parts ?? [...entry.parts] } : {}),
      ...(system?.size ? { size: system.size } : {}),
      ...(command ? { command } : {}),
      ...(entry.onlyWhenMissing ? { onlyWhenMissing: true as const } : {}),
      ...(system?.where ? { where: system.where } : {}),
      state: job ? "installing" : ended?.failed ? "failed" : now.state,
      ...(!job && now.version ? { version: now.version } : {}),
      ...(can && steps && !blocked ? { install: { runs: commandLine(steps) } } : {}),
      ...(blocked ? { blocked } : {}),
      ...(why ? { why } : {}),
      ...(output?.length ? { output: [...output] } : {}),
    };
  };

  const entryOf = (id: string) => {
    const entry = TOOLS.find((t) => t.id === id);
    if (!entry) throw new RefusalError({ error: "not_found", message: `no tool ${id}` });
    return entry;
  };

  const refuse = (message: string) => new RefusalError({ error: "validation", message });

  const run = async (entry: ToolEntry, steps: string[][], job: Running) => {
    const write = (line: string) => {
      const text = shown(line);
      if (!text) return;
      job.output.push(text);
      if (job.output.length > TOOL_OUTPUT_MAX) job.output.shift();
    };
    /** The folder it adds to: what is there stays, and is put back when this ends badly. */
    const kept = "packages" in entry.detect ? filled(entry.detect.packages) : undefined;
    let why: string | undefined;
    try {
      if (kept) keepLibraries(kept);
      for (const step of steps) {
        if (job.stopped) break;
        const [name = "", ...words] = step;
        const program = locate(name);
        if (!program) {
          why = noInstaller(name);
          break;
        }
        write(`$ ${commandLine([step])}`);
        job.proc = spawn([program, ...words], {
          cwd: home,
          // Homebrew is not to ask what nobody can answer; the voice's models go to this home.
          env: {
            ...process.env,
            PATH: searched().join(delimiter),
            HOMEBREW_NO_ASK: "1",
            FRAMEVISE_HOME: home,
          },
          onLine: write,
          onErrorLine: write,
        });
        const exit = await job.proc.exited;
        if (exit.code !== 0 || exit.error) {
          const how = exit.error ?? (exit.signal ? `signal ${exit.signal}` : `code ${exit.code}`);
          why = `“${commandLine([step])}” ended with ${how}.`;
          break;
        }
      }
      found.delete(entry.id);
      const now = await state(entry);
      if (kept && now.state === "ready") dropKept(kept);
      else if (kept) {
        putBack(kept);
        found.delete(entry.id);
      }
      if (job.stopped) {
        last.set(entry.id, { why: "You stopped it before it finished.", output: job.output });
        return;
      }
      if (!why && now.state !== "ready") {
        why = `The command ran, and framevise still cannot find ${entry.name}.`;
      }
      last.set(entry.id, { ...(why ? { why, failed: true } : {}), output: job.output });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      last.set(entry.id, { why: message, failed: true, output: job.output });
      if (kept) {
        putBack(kept);
        dropKept(kept);
      }
      found.delete(entry.id);
    } finally {
      running = undefined;
    }
  };

  return {
    list: async (again) => {
      if (again) found.clear();
      return { tools: await Promise.all(TOOLS.map(told)) };
    },
    install: async (id) => {
      const entry = entryOf(id);
      const system = systemOf(entry, platform, arch);
      if (!system?.button) {
        throw refuse(
          `framevise has no button for ${entry.name} here: copy its command, or get it from its makers.`,
        );
      }
      // Looked at now: what he has added in a terminal since is not installed again.
      const parts =
        "packages" in entry.detect ? librariesIn(filled(entry.detect.packages)) : undefined;
      const steps = toolSteps(system, folders, parts);
      const [program = ""] = steps[0] ?? [];
      if (!locate(program)) throw refuse(noInstaller(program));
      // Nothing is awaited from here to `running`, so two presses never start two.
      if (running || closed) {
        const busy = TOOLS.find((t) => t.id === running?.id)?.name;
        throw new RefusalError({
          error: "out_of_order",
          message: busy
            ? `${busy} is being installed: one at a time.`
            : "framevise is stopping, and installs nothing now.",
        });
      }
      const job: Running = { id: entry.id, output: [], done: Promise.resolve() };
      running = job;
      last.delete(entry.id);
      found.delete(entry.id);
      job.done = run(entry, steps, job);
      return told(entry);
    },
    stop: async (id) => {
      const entry = entryOf(id);
      const job = running;
      if (job?.id !== entry.id) {
        throw new RefusalError({
          error: "out_of_order",
          message: `${entry.name} is not being installed.`,
        });
      }
      job.stopped = true;
      job.proc?.kill("SIGTERM");
      const timer = setTimeout(() => job.proc?.kill("SIGKILL"), STOP_MS);
      await job.done;
      clearTimeout(timer);
      return told(entry);
    },
    close: async () => {
      closed = true;
      const job = running;
      if (!job) return;
      job.stopped = true;
      job.proc?.kill("SIGKILL");
      await job.done;
    },
  };
}
