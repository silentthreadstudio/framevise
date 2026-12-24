#!/usr/bin/env -S bun --no-env-file --config=/dev/null --tsconfig-override=/dev/null
/**
 * The `framevise` binary. Each command lives in `commands/<name>/index.ts`, whose default export is
 * a `Command`, and is listed in `COMMANDS` below, loaded only when it runs: a folder on disk is
 * never a command by itself. Every command takes `--json` and `--film <dir>`; what it prints and
 * its exit code come from `output/`. With no command, `help` or `--help` it lists them, and
 * `--help` after a command says what that one takes.
 *
 * `linkAlias` (in `alias/`, re-exported here) links the short name `fv` beside the binary, only
 * when no `fv` is on the PATH (D15); the installer calls it and allows `fv` only when it links.
 *
 * The folder it is called in, a film's own, gives it nothing: the flags above (`RUN_FLAGS`) stop Bun
 * taking that folder's `.env`, `bunfig.toml` and `tsconfig.json`, a compiled binary takes
 * `COMPILE_FLAGS`, and Node takes none of them. Keep the flags: a preload or a `paths` entry runs the
 * folder's code before, or instead of, any line here.
 */
import { type ParseArgsOptionsConfig, parseArgs } from "node:util";
import { dropFolderSettings } from "@framevise/engine/client";
import { escaped, hasControl, quoted } from "./control/index.ts";
import { CopyError, type Plain } from "./engine-link/copy.ts";
import { failure, type Outcome, UsageError, write } from "./output/index.ts";

/** A command's parsed arguments: its positionals and its flags, `json` and `film` among them. */
export interface Input {
  positionals: string[];
  values: Record<string, string | boolean | (string | boolean)[] | undefined>;
}

/** What a command answers, and what a person gets instead when it holds text to copy. */
export type Answer = Outcome & { plain?: Plain };

/** A command, or a group of subcommands (`gate open|wait|decide`). */
export type Command =
  | {
      /** Its arguments after the command name, for usage messages. */
      usage: string;
      options?: ParseArgsOptionsConfig;
      run(input: Input): Promise<Answer>;
    }
  | { subcommands: Record<string, Command> };

/** Loads one command; `about` is the one line help says of it. */
export type Listed = (() => Promise<{ default: Command }>) & { about: string };

function command(about: string, load: () => Promise<{ default: Command }>): Listed {
  return Object.assign(load, { about });
}

/** The commands this build has, by name, in the order usage and help list them. */
export const COMMANDS: Record<string, Listed> = {
  assemble: command(
    "make the video of the film, or of one beat, from rendered frames",
    () => import("./commands/assemble/index.ts"),
  ),
  asset: command(
    "copy a file into the film and record where it came from",
    () => import("./commands/asset/index.ts"),
  ),
  check: command("run the checks over the film folder", () => import("./commands/check/index.ts")),
  cues: command(
    "write the time of every cue the beats name",
    () => import("./commands/cues/index.ts"),
  ),
  gate: command(
    "open an approval, wait for it, or decide it",
    () => import("./commands/gate/index.ts"),
  ),
  hook: command(
    "what the opt-in Claude Code Stop hook runs",
    () => import("./commands/hook/index.ts"),
  ),
  import: command(
    "copy an existing film folder into a new one",
    () => import("./commands/import/index.ts"),
  ),
  install: command(
    "set up a folder for Claude Code or OpenCode",
    () => import("./commands/install/index.ts"),
  ),
  mix: command(
    "mix the sound of the film, or of one beat",
    () => import("./commands/mix/index.ts"),
  ),
  new: command("start a new film folder", () => import("./commands/new/index.ts")),
  next: command("print the step to do now", () => import("./commands/next/index.ts")),
  note: command(
    "list the notes on a film and hand back fixes",
    () => import("./commands/note/index.ts"),
  ),
  open: command("open the approval that is waiting", () => import("./commands/open/index.ts")),
  render: command(
    "render one beat, every beat or the styleframes",
    () => import("./commands/render/index.ts"),
  ),
  status: command(
    "show where a film stands and what waits on you",
    () => import("./commands/status/index.ts"),
  ),
  submit: command(
    "hand in a step's work to be checked",
    () => import("./commands/submit/index.ts"),
  ),
  uninstall: command("remove what install wrote", () => import("./commands/uninstall/index.ts")),
  update: command(
    "bring installed files up to this version",
    () => import("./commands/update/index.ts"),
  ),
};

const COMMON: ParseArgsOptionsConfig = {
  json: { type: "boolean" },
  film: { type: "string" },
  help: { type: "boolean", short: "h" },
};

/** Runs one command line and prints its outcome; returns the exit code. */
export async function main(argv: readonly string[]): Promise<number> {
  let outcome: Answer;
  try {
    setAsideFolderSettings();
    outcome = await dispatch([...argv]);
  } catch (e) {
    outcome = { ...failure(e), ...(e instanceof CopyError ? { plain: e.plain } : {}) };
  }
  const json = argv.includes("--json");
  const person = json ? undefined : outcome.plain;
  write(person ? person.body : outcome.body, json);
  if (person) process.stderr.write(person.lines.map((line) => `${escaped(line)}\n`).join(""));
  return outcome.exit ?? 0;
}

/** For a run without the flags (`bun main.ts`); what is printed names folders, so it is escaped. */
function setAsideFolderSettings(): void {
  try {
    const dropped = dropFolderSettings(process.env);
    if (dropped) process.stderr.write(`framevise: ${escaped(dropped)}\n`);
  } catch (e) {
    throw new Error(escaped(e instanceof Error ? e.message : String(e)));
  }
}

/** Every command and its line. */
function commandList(): Outcome {
  const lines = Object.entries(COMMANDS).map(([name, { about }]) => [name, about]);
  return {
    body: {
      usage: "framevise <command>; framevise <command> --help says what it takes",
      commands: Object.fromEntries(lines),
    },
  };
}

/** One command's line and how to call it; a group lists each of its subcommands. */
function commandHelp(path: string[], command: Command): Outcome {
  const usage = (words: string[], of: Command): string[] =>
    "subcommands" in of
      ? Object.entries(of.subcommands).flatMap(([sub, one]) => usage([...words, sub], one))
      : [`framevise ${words.join(" ")} ${of.usage}`];
  return { body: { about: COMMANDS[path[0] as string]?.about, usage: usage(path, command) } };
}

const HELP = new Set(["--help", "-h"]);

async function dispatch(argv: string[]): Promise<Answer> {
  const words = argv.filter((arg) => arg !== "--json");
  const [first, ...after] = words;
  if (first === undefined || first === "help" || HELP.has(first)) {
    const topic = after.filter((arg) => arg !== "help" && !HELP.has(arg));
    return topic.length === 0 ? commandList() : dispatch([...topic, "--help"]);
  }
  // `--json` may come before a command only to ask for its help.
  const [name = "", ...rest] = after.some((arg) => HELP.has(arg)) ? words : argv;
  const load = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (load === undefined) {
    const names = Object.keys(COMMANDS).join("|");
    throw new UsageError(`unknown command ${quoted(name)}: framevise <${names}> …`);
  }
  let command = (await load()).default;
  let args = rest;
  const path = [name];
  while ("subcommands" in command) {
    const [sub, ...more] = args;
    const group: Record<string, Command> = command.subcommands;
    if (sub?.startsWith("-") && args.some((arg) => HELP.has(arg))) {
      return commandHelp(path, command);
    }
    if (sub === undefined || !Object.hasOwn(group, sub)) {
      throw new UsageError(`framevise ${path.join(" ")} <${Object.keys(group).join("|")}> …`);
    }
    command = group[sub] as Command;
    args = more;
    path.push(sub);
  }
  let input: Input;
  try {
    input = parseArgs({
      args,
      options: { ...COMMON, ...command.options },
      allowPositionals: true,
      strict: true,
    });
  } catch (e) {
    const why = escaped(e instanceof Error ? e.message : String(e));
    throw new UsageError(`${why}: framevise ${path.join(" ")} ${command.usage}`);
  }
  if (input.values.help === true) return commandHelp(path, command);
  for (const value of [...input.positionals, ...Object.values(input.values)].flat()) {
    if (typeof value === "string" && hasControl(value)) {
      throw new UsageError(`${quoted(value)} holds a control character`);
    }
  }
  return command.run(input);
}

export { linkAlias } from "./alias/index.ts";

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
