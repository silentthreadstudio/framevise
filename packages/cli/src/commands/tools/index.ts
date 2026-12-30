/**
 * `framevise tools`: the programs films need that framevise does not ship, and which are here.
 * `framevise tools install <id>` is for a person at a terminal alone: it shows what would be fetched
 * and run, asks once and does it in that terminal, where Ctrl-C stops it. It takes an id, never a
 * command, and the engine has no route that would let an agent do the same. It does what the app's
 * button does (`getTool`): of the film libraries it adds those that are missing, and leaves the
 * others as they are.
 */
import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline/promises";
import {
  audioTools,
  engineHome,
  getTool,
  librariesFault,
  librariesFolder,
  librariesIn,
  putBack,
  toolPlan,
  withTools,
} from "@framevise/engine/client";
import {
  commandLine,
  fetchSays,
  installCommand,
  noInstaller,
  systemOf,
  TOOLS,
  type Tool,
  type ToolEntry,
  type ToolNeed,
} from "@framevise/spec";
import { quoted } from "../../control/index.ts";
import { linkEngine } from "../../engine-link/index.ts";
import type { Answer, Command } from "../../main.ts";
import { EXIT, UsageError } from "../../output/index.ts";

const USAGE = "[install <id>]";

export interface Terminal {
  /** Whether a person types and reads here. */
  person: () => boolean;
  ask: (question: string) => Promise<string>;
  /** Runs `argv` in this terminal and gives its exit code. */
  run: (argv: readonly string[], env: NodeJS.ProcessEnv) => Promise<number>;
  locate: (program: string) => string | undefined;
  platform: string;
  arch: string;
  print: (line: string) => void;
  /** The tools as the engine sees them now. */
  list: () => Promise<Tool[]>;
  /** framevise's home, which keeps all that is installed. */
  home: () => string;
  /** What there is to install. */
  tools: readonly ToolEntry[];
}

/** The child's events; with two @types/node versions installed, ChildProcess loses them. */
interface ChildEvents {
  once(event: "error", listener: (error: Error) => void): void;
  once(event: "exit", listener: (code: number | null) => void): void;
}

const real: Terminal = {
  person: () => Boolean(process.stdin.isTTY && process.stdout.isTTY),
  ask: async (question) => {
    const lines = createInterface({ input: process.stdin, output: process.stdout });
    try {
      return await lines.question(question);
    } finally {
      lines.close();
    }
  },
  run: ([program = "", ...args], env) => {
    // In the home folder: a film's own folder gives an installer nothing.
    const child = spawn(program, args, { cwd: homedir(), stdio: "inherit", env });
    const events = child as unknown as ChildEvents;
    return new Promise<number>((done) => {
      events.once("error", () => done(EXIT.internal));
      events.once("exit", (code) => done(code ?? EXIT.internal));
    });
  },
  locate: (program) =>
    (withTools(process.env, engineHome()).PATH ?? "")
      .split(delimiter)
      .filter((dir) => isAbsolute(dir))
      .map((dir) => join(dir, program))
      .find((path) => {
        try {
          accessSync(path, constants.X_OK);
          return true;
        } catch {
          return false;
        }
      }),
  platform: process.platform,
  arch: process.arch,
  print: (line) => void process.stdout.write(`${line}\n`),
  list: async () => (await (await linkEngine()).tools({ again: true })).tools,
  home: () => engineHome(),
  tools: TOOLS,
};

const NEEDS: Record<ToolNeed, string> = {
  needed: "needed for every film",
  voice: "if you want a voice",
  used: "only if you use it",
};

/** A tool in the lines a person reads; what is ready takes one. */
function lines(tool: Tool): string[] {
  const state = [tool.state, tool.version].filter(Boolean).join(" ");
  const first = `${tool.id}: ${state} (${NEEDS[tool.need]}). ${tool.does}`;
  if (tool.state === "ready") return [first];
  return [
    first,
    ...[tool.why, tool.blocked, tool.size].flatMap((line) => (line ? [`  ${line}`] : [])),
    ...(tool.where ? [`  ${tool.where}`] : []),
    ...(tool.command ? [`  copy: ${tool.command}`] : []),
    ...(tool.install && tool.command !== installCommand(tool.id)
      ? [`  or: ${installCommand(tool.id)}`]
      : []),
    `  from its makers: ${tool.site}`,
  ];
}

async function install(id: string, terminal: Terminal): Promise<Answer> {
  const entry = terminal.tools.find((t) => t.id === id);
  if (!entry) {
    const ids = terminal.tools.map((t) => t.id).join(", ");
    throw new UsageError(`there is no tool ${quoted(id)}: it is one of ${ids}`);
  }
  const not = (message: string, exit: number): Answer => ({
    body: { error: "refused", message },
    text: [message],
    exit,
  });
  if (!terminal.person()) {
    return not(
      "framevise installs only for a person at a terminal, who runs this command there. " +
        "Nothing was run.",
      EXIT.refused,
    );
  }
  const system = systemOf(entry, terminal.platform, terminal.arch);
  if (!system?.button) {
    return not(
      `framevise does not install ${entry.name} here: framevise tools shows its command and its makers.`,
      EXIT.refused,
    );
  }
  const home = terminal.home();
  const folders = { audio: audioTools(home), libraries: librariesFolder(home) };
  /** The film libraries as they stand now; what an install that was cut off left is put right. */
  const kept = "packages" in entry.detect ? folders.libraries : undefined;
  if (kept) putBack(kept);
  const parts = kept ? librariesIn(kept) : undefined;
  // As the engine sees it, so that the app and this command never tell two things.
  const now = async () => (await terminal.list()).find((t) => t.id === id);
  const before = await now();
  if (before?.state === "ready" || (parts && librariesFault(parts) === undefined)) {
    return { body: { tool: before ?? null }, text: [`${entry.name} is ready. Nothing was run.`] };
  }
  if (before?.state === "installing") {
    return not(`${entry.name} is being installed in the app. Nothing was run.`, EXIT.refused);
  }
  const { locate } = terminal;
  const broken = before?.state === "failed";
  const place = { entry, system, home, folders, locate, broken };
  const plan = toolPlan(place, parts);
  if (plan.lacks !== undefined) return not(noInstaller(plan.lacks), EXIT.misses);
  if (plan.files.length + plan.steps.length === 0) {
    const why = before?.why ?? `${entry.name} is on this computer already.`;
    return not(`${why} Nothing was run.`, EXIT.misses);
  }
  terminal.print(`${entry.name} is not part of framevise.`);
  if (system.fetch && plan.files.length > 0) {
    terminal.print(fetchSays(entry, system.fetch, plan.files, plan.to));
  }
  if (plan.steps.length > 0) {
    terminal.print("This runs on this computer:");
    terminal.print(`  ${commandLine(plan.steps)}`);
  }
  if (system.size) terminal.print(system.size);
  if (!/^y(es)?$/i.test((await terminal.ask("Install it? [y/N] ")).trim())) {
    return not("Nothing was run.", EXIT.ok);
  }
  // Ctrl-C reaches a program that runs by itself; this process stays to put back what it changed.
  const stop = new AbortController();
  const stopped = () => stop.abort(new Error("You stopped it before it finished."));
  process.on("SIGINT", stopped);
  try {
    await getTool(place, plan, {
      signal: stop.signal,
      say: terminal.print,
      env: process.env,
      run: async (argv, env) => {
        const code = await terminal.run(argv, env);
        return code === 0 ? undefined : `code ${code}`;
      },
    });
  } catch (e) {
    return not(e instanceof Error ? e.message : String(e), EXIT.internal);
  } finally {
    process.off("SIGINT", stopped);
  }
  // The engine looks again, so that the app tells the same.
  const after = await now();
  if (after?.state === "missing" || after?.state === "failed") {
    const why = after.why ? ` ${after.why}` : "";
    return not(`It ran, and framevise still cannot find ${entry.name}.${why}`, EXIT.internal);
  }
  return { body: { tool: after ?? null }, text: [`${entry.name} is ready.`] };
}

export function tools(terminal: Terminal = real): Extract<Command, { usage: string }> {
  return {
    usage: USAGE,
    run: async ({ positionals }) => {
      const [word, id, ...more] = positionals;
      if (word === undefined) {
        const all = await terminal.list();
        return {
          body: { tools: all.map(({ output: _, ...tool }) => tool) },
          text: all.flatMap(lines),
        };
      }
      if (word !== "install" || id === undefined || more.length > 0) {
        throw new UsageError(`framevise tools ${USAGE}`);
      }
      return install(id, terminal);
    },
  };
}

export default tools();
