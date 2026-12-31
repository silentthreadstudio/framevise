/**
 * engine/tools: what of the list in the spec (`TOOLS`) is on this computer, and the one install that
 * runs at a time. Looking is quick and kept until it is asked again or an install ends; a program
 * that hangs is killed. An install fetches the list's own files and runs its own commands, with no
 * shell (`getTool`), and only the room calls it: the request names an id and nothing else.
 */
import { accessSync, constants, existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import {
  bytesOf,
  commandLine,
  commandToCopy,
  fetchSays,
  inFolders,
  installCommand,
  noInstaller,
  systemOf,
  TOOL_OUTPUT_MAX,
  TOOLS,
  type Tool,
  type ToolEntry,
  type ToolFolders,
  type ToolId,
  type ToolPart,
  type ToolSystem,
  type ToolsResponse,
} from "@framevise/spec";
import {
  audioFault,
  clearWork,
  getTool,
  type ToolPlace,
  type ToolPlan,
  toolFolder,
  toolPlan,
  withTools,
} from "../client/fetched.ts";
import { librariesFault, librariesIn, putBack } from "../client/libraries.ts";
import { librariesFolder } from "../client/paths.ts";
import { buildFor, chromeFor } from "../jobs/page-engine/chrome.ts";
import type { Exit, Spawn } from "../jobs/proc/index.ts";
import { RefusalError } from "../process/refusal.ts";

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
  /** What there is to install; `TOOLS` when absent. */
  list?: readonly ToolEntry[];
  /** The person's home folder, where the browser of HyperFrames may lie. */
  person?: string;
  platform?: string;
  arch?: string;
  detectMs?: number;
  /** An install began, or `ended`: well, not well, or stopped. */
  changed?: (tool: Tool, ended: boolean) => void;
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
  progress?: Tool["progress"];
  /** Ends it: what is being fetched, and the program that runs. */
  stop: AbortController;
  /** Ends its program at once, without asking first. */
  kill?: () => void;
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

/** What a press runs, as a person may type it: a fetch is framevise's own work. */
const runsOf = ({ id }: ToolEntry, { files, steps }: ToolPlan): string =>
  files.length > 0 ? installCommand(id) : commandLine(steps);

export function createTools(options: ToolsOptions): Tools {
  const { spawn, home, audio, locate = onPath } = options;
  const { platform = process.platform, arch = process.arch, detectMs = DETECT_MS } = options;
  const { list: entries = TOOLS, person = homedir() } = options;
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
  clearWork(home);
  // Here, since all that the engine starts by name is looked up in its own PATH.
  process.env.PATH = withTools(process.env, home).PATH;

  const look = async (entry: ToolEntry): Promise<Found> => {
    const { detect } = entry;
    if ("files" in detect) {
      if (!detect.files.every((f) => there(filled(f)))) return { state: "missing" };
      return packaged({ state: "ready" }, detect.python, true);
    }
    if ("draws" in detect) {
      const version = buildFor(detect.draws);
      const missing = typeof chromeFor(detect.draws, person, home) !== "string";
      return missing ? { state: "missing" } : { state: "ready", ...(version ? { version } : {}) };
    }
    if ("packages" in detect) {
      const parts = librariesIn(filled(detect.packages));
      const why = librariesFault(parts);
      if (why === undefined) return { state: "ready", parts };
      return { state: "missing", parts, ...(why ? { why } : {}) };
    }
    const program = detect.programs.map(locate).find((path) => path !== undefined);
    if (!program) return { state: "missing" };
    const lacks = detect.also?.find((name) => !locate(name));
    if (lacks) return { state: "missing", why: `${entry.name} is there, and ${lacks} is not.` };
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
    return packaged({ state: "ready", ...(version ? { version } : {}) }, detect.python);
  };

  /** `found`, unless the Python packages it works with are not those of this framevise. */
  const packaged = (found: Found, folder: string | undefined, voice?: boolean): Found => {
    const why = folder === undefined ? undefined : audioFault(filled(folder), voice);
    if (why === undefined) return found;
    return { state: "missing", why: why || "Its Python and the packages are not there yet." };
  };

  /** What a press would do now; undefined where there is no button or nothing for it to do. */
  const planned = (entry: ToolEntry, system: ToolSystem | undefined, now: Found) => {
    if (!system?.button) return undefined;
    const broken = now.state === "failed";
    const place: ToolPlace = { entry, system, home, folders, locate, broken };
    const plan = toolPlan(place, now.parts);
    return plan.files.length + plan.steps.length > 0 ? { place, plan } : undefined;
  };

  const state = (entry: ToolEntry): Promise<Found> => {
    let known = found.get(entry.id);
    if (!known) {
      known = look(entry);
      found.set(entry.id, known);
    }
    return known;
  };

  /** Where framevise put it, if it did: uv lies beside the Python that it brought. */
  const keptOf = ({ id, detect }: ToolEntry): string[] =>
    ("packages" in detect
      ? [filled(detect.packages)]
      : [id, ...(id === "uv" ? ["python"] : [])].map((name) => toolFolder(home, name))
    ).filter(there);

  const told = async (entry: ToolEntry): Promise<Tool> => {
    const now = await state(entry);
    const job = running?.id === entry.id ? running : undefined;
    const ended = now.state === "ready" ? undefined : last.get(entry.id);
    const output = job?.output ?? last.get(entry.id)?.output;
    const system = systemOf(entry, platform, arch);
    const command = system && commandToCopy(system, folders, now.parts);
    const plan = job || now.state === "ready" ? undefined : planned(entry, system, now)?.plan;
    const blocked = plan?.lacks === undefined ? undefined : noInstaller(plan.lacks);
    const { fetch } = system ?? {};
    const why = job ? undefined : (ended?.why ?? now.why);
    const kept = !job && now.state === "ready" ? keptOf(entry) : [];
    return {
      ...{ id: entry.id, name: entry.name, does: entry.does, need: entry.need },
      ...{ licence: entry.licence, site: entry.site },
      ...(entry.by ? { by: entry.by } : {}),
      ...(entry.parts ? { parts: now.parts ?? [...entry.parts] } : {}),
      ...(system?.size ? { size: system.size } : {}),
      ...(command ? { command } : {}),
      ...(entry.onlyWhenMissing ? { onlyWhenMissing: true as const } : {}),
      ...(system?.where ? { where: system.where } : {}),
      state: job ? "installing" : ended?.failed ? "failed" : now.state,
      ...(!job && now.version ? { version: now.version } : {}),
      ...(kept.length > 0 ? { kept } : {}),
      ...(plan && !blocked ? { install: { runs: runsOf(entry, plan) } } : {}),
      ...(plan && fetch && plan.files.length > 0
        ? {
            fetch: {
              says: fetchSays(entry, fetch, plan.files, plan.to),
              ...{ by: fetch.by, site: fetch.site, to: plan.to, bytes: bytesOf(plan.files) },
              files: plan.files.map(({ name, url, bytes }) => ({ name, url, bytes })),
            },
          }
        : {}),
      ...(job?.progress ? { progress: job.progress } : {}),
      ...(blocked ? { blocked } : {}),
      ...(why ? { why } : {}),
      ...(output?.length ? { output: [...output] } : {}),
    };
  };

  const entryOf = (id: string) => {
    const entry = entries.find((t) => t.id === id);
    if (!entry) throw new RefusalError({ error: "not_found", message: `no tool ${id}` });
    return entry;
  };

  const refuse = (message: string) => new RefusalError({ error: "validation", message });

  /** Runs a step of `job`; how it ended when not well. */
  const step = async (
    job: Running,
    write: (line: string) => void,
    argv: readonly string[],
    env: NodeJS.ProcessEnv,
  ): Promise<string | undefined> => {
    delete job.progress;
    write(`$ ${commandLine([argv])}`);
    const proc = spawn(argv, { cwd: home, env, onLine: write, onErrorLine: write });
    let timer: ReturnType<typeof setTimeout> | undefined;
    job.kill = () => void proc.kill("SIGKILL");
    const stop = () => {
      proc.kill("SIGTERM");
      timer = setTimeout(() => proc.kill("SIGKILL"), STOP_MS);
    };
    job.stop.signal.addEventListener("abort", stop, { once: true });
    const exit = await proc.exited;
    job.stop.signal.removeEventListener("abort", stop);
    clearTimeout(timer);
    delete job.kill;
    if (exit.code === 0 && !exit.error) return undefined;
    return exit.error ?? (exit.signal ? `signal ${exit.signal}` : `code ${exit.code}`);
  };

  const run = async (job: Running, place: ToolPlace, plan: ToolPlan) => {
    const { entry } = place;
    const write = (line: string) => {
      const text = shown(line);
      if (!text) return;
      job.output.push(text);
      if (job.output.length > TOOL_OUTPUT_MAX) job.output.shift();
    };
    let why: string | undefined;
    try {
      await getTool(place, plan, {
        signal: job.stop.signal,
        say: write,
        onBytes: (bytes, of) => {
          job.progress = { bytes, of };
        },
        // Homebrew is not to ask what nobody can answer.
        env: { ...process.env, PATH: searched().join(delimiter), HOMEBREW_NO_ASK: "1" },
        run: (argv, env) => step(job, write, argv, env),
      });
    } catch (e) {
      why = e instanceof Error ? e.message : String(e);
    }
    try {
      found.delete(entry.id);
      const now = await state(entry);
      if (job.stop.signal.aborted) {
        last.set(entry.id, { why: "You stopped it before it finished.", output: job.output });
      } else {
        if (!why && now.state !== "ready") {
          why = `The install ran, and framevise still cannot find ${entry.name}. ${now.why ?? ""}`;
        }
        const failed = why ? { why: why.trim(), failed: true } : {};
        last.set(entry.id, { ...failed, output: job.output });
      }
    } finally {
      running = undefined;
    }
    options.changed?.(await told(entry), true);
  };

  return {
    list: async (again) => {
      if (again) found.clear();
      return { tools: await Promise.all(entries.map(told)) };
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
      found.delete(entry.id);
      const now = await state(entry);
      if (now.state === "ready") throw refuse(`${entry.name} is there already.`);
      const todo = planned(entry, system, now);
      if (!todo) {
        throw refuse(
          `${now.why ?? ""} framevise has nothing to install for it: mend yours.`.trim(),
        );
      }
      const { place, plan } = todo;
      if (plan.lacks !== undefined) throw refuse(noInstaller(plan.lacks));
      // Nothing is awaited from here to `running`, so two presses never start two.
      if (running || closed) {
        const busy = entries.find((t) => t.id === running?.id)?.name;
        throw new RefusalError({
          error: "out_of_order",
          message: busy
            ? `${busy} is being installed: one at a time.`
            : "framevise is stopping, and installs nothing now.",
        });
      }
      const job: Running = {
        ...{ id: entry.id, output: [], stop: new AbortController(), done: Promise.resolve() },
      };
      running = job;
      last.delete(entry.id);
      found.delete(entry.id);
      job.done = run(job, place, plan);
      const begun = await told(entry);
      if (running === job) options.changed?.(begun, false);
      return begun;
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
      job.stop.abort(new Error("stopped"));
      await job.done;
      return told(entry);
    },
    close: async () => {
      closed = true;
      const job = running;
      if (job) {
        const { kill } = job;
        job.stop.abort(new Error("stopped"));
        kill?.();
        await job.done;
      }
      const own = `${join(home, "tools")}/`;
      const left = (process.env.PATH ?? "").split(delimiter).filter((dir) => !dir.startsWith(own));
      process.env.PATH = left.join(delimiter);
    },
  };
}
