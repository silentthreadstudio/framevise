/**
 * `framevise tools`: the programs films need that framevise does not ship, and which are here.
 * `framevise tools install <id>` is for a person at a terminal alone: it shows the command of the
 * list, asks once and runs it in that terminal, where Ctrl-C stops it. It takes an id, never a
 * command, and the engine has no route that would let an agent do the same. Of the film libraries
 * it adds those that are missing, as the engine does, and leaves the others as they are.
 */
import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline/promises";
import {
  dropKept,
  engineHome,
  keepLibraries,
  librariesFault,
  librariesFolder,
  librariesIn,
  putBack,
} from "@framevise/engine/client";
import {
  commandLine,
  inFolders,
  TOOLS as LIST,
  noInstaller,
  systemOf,
  type Tool,
  type ToolNeed,
  toolSteps,
} from "@framevise/spec";
import { quoted } from "../../control/index.ts";
import { linkEngine } from "../../engine-link/index.ts";
import type { Answer, Command } from "../../main.ts";
import { EXIT, UsageError } from "../../output/index.ts";
import { TOOLS as AUDIO } from "../python/index.ts";

const USAGE = "[install <id>]";

export interface Terminal {
  /** Whether a person types and reads here. */
  person: () => boolean;
  ask: (question: string) => Promise<string>;
  /** Runs `argv` in this terminal and gives its exit code. */
  run: (argv: readonly string[]) => Promise<number>;
  locate: (program: string) => string | undefined;
  platform: string;
  arch: string;
  print: (line: string) => void;
  /** The tools as the engine sees them now. */
  list: () => Promise<Tool[]>;
  /** framevise's home, which keeps the film libraries. */
  home: () => string;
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
  run: ([program = "", ...args]) => {
    // In the home folder: a film's own folder gives an installer nothing.
    const child = spawn(program, args, { cwd: homedir(), stdio: "inherit" });
    const events = child as unknown as ChildEvents;
    // Ctrl-C reaches the installer by itself; this process stays to put back what it changed.
    const stay = () => {};
    process.on("SIGINT", stay);
    return new Promise<number>((done) => {
      events.once("error", () => done(EXIT.internal));
      events.once("exit", (code) => done(code ?? EXIT.internal));
    }).finally(() => process.off("SIGINT", stay));
  },
  locate: (program) =>
    (process.env.PATH ?? "")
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
    ...(tool.command ? [`  copy: ${tool.command}`] : []),
    ...(tool.where ? [`  ${tool.where}`] : []),
    `  from its makers: ${tool.site}`,
    ...(tool.install ? [`  or: framevise tools install ${tool.id}`] : []),
  ];
}

async function install(id: string, terminal: Terminal): Promise<Answer> {
  const entry = LIST.find((t) => t.id === id);
  if (!entry) {
    const ids = LIST.map((t) => t.id).join(", ");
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
  const folders = { audio: AUDIO, libraries: librariesFolder(terminal.home()) };
  /** The folder it adds to, as it stands now; what an install that was cut off left is put right. */
  const kept = "packages" in entry.detect ? inFolders(entry.detect.packages, folders) : undefined;
  if (kept) putBack(kept);
  const parts = kept ? librariesIn(kept) : undefined;
  if (parts && librariesFault(parts) === undefined) {
    return {
      body: { tool: (await terminal.list()).find((t) => t.id === id) ?? null },
      text: [`${entry.name} is ready. Nothing was run.`],
    };
  }
  const steps = toolSteps(system, folders, parts);
  const [program = ""] = steps[0] ?? [];
  if (!terminal.locate(program)) return not(noInstaller(program), EXIT.misses);
  terminal.print(`${entry.name} is not part of framevise. This runs on this computer:`);
  terminal.print(`  ${commandLine(steps)}`);
  if (system.size) terminal.print(system.size);
  if (!/^y(es)?$/i.test((await terminal.ask("Run it? [y/N] ")).trim())) {
    return not("Nothing was run.", EXIT.ok);
  }
  try {
    if (kept) keepLibraries(kept);
  } catch (e) {
    return not(`${e instanceof Error ? e.message : String(e)} Nothing was run.`, EXIT.refused);
  }
  let whole = false;
  try {
    for (const step of steps) {
      const code = await terminal.run(step);
      if (code !== 0)
        return not(`“${commandLine([step])}” ended with code ${code}.`, EXIT.internal);
    }
    whole = !kept || librariesFault(librariesIn(kept)) === undefined;
  } finally {
    if (kept && whole) dropKept(kept);
    else if (kept) putBack(kept);
  }
  if (!whole) {
    return not(
      `The command ran, and framevise still cannot find ${entry.name}. What was there is as before.`,
      EXIT.internal,
    );
  }
  // The engine looks again, so that the app tells the same.
  const now = (await terminal.list()).find((t) => t.id === id);
  const said = now?.state === "ready" ? `${entry.name} is ready.` : "The command ran.";
  return { body: { tool: now ?? null }, text: [said] };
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
