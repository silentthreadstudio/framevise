#!/usr/bin/env bun
/**
 * The `framevise` binary. Each command lives in `commands/<name>/index.ts`, whose default export is
 * a `Command`; the folder name is the command's name, so adding a command never edits this file.
 * Every command takes `--json` and `--film <dir>`; what it prints and its exit code come from
 * `output/`.
 *
 * `linkAlias` (in `alias/`, re-exported here) links the short name `fv` beside the binary, only
 * when no `fv` is on the PATH (D15); the installer calls it and records the name it returns.
 */
import { readdirSync } from "node:fs";
import { type ParseArgsOptionsConfig, parseArgs } from "node:util";
import { failure, type Outcome, UsageError, write } from "./output/index.ts";

/** A command's parsed arguments: its positionals and its flags, `json` and `film` among them. */
export interface Input {
  positionals: string[];
  values: Record<string, string | boolean | (string | boolean)[] | undefined>;
}

/** A command, or a group of subcommands (`gate open|wait|decide`). */
export type Command =
  | {
      /** Its arguments after the command name, for usage messages. */
      usage: string;
      options?: ParseArgsOptionsConfig;
      run(input: Input): Promise<Outcome>;
    }
  | { subcommands: Record<string, Command> };

const COMMON: ParseArgsOptionsConfig = { json: { type: "boolean" }, film: { type: "string" } };

/** Runs one command line and prints its outcome; returns the exit code. */
export async function main(argv: readonly string[]): Promise<number> {
  let outcome: Outcome;
  try {
    outcome = await dispatch([...argv]);
  } catch (e) {
    outcome = failure(e);
  }
  write(outcome.body, argv.includes("--json"));
  return outcome.exit ?? 0;
}

async function dispatch(argv: string[]): Promise<Outcome> {
  const names = commandNames();
  const [name, ...rest] = argv;
  if (name === undefined || !names.includes(name)) {
    const given = name === undefined ? "no command" : `unknown command ${JSON.stringify(name)}`;
    throw new UsageError(`${given}: framevise <${names.join("|")}> …`);
  }
  const loaded: { default: Command } = await import(`./commands/${name}/index.ts`);
  let command = loaded.default;
  let args = rest;
  const path = [name];
  while ("subcommands" in command) {
    const [sub, ...more] = args;
    const group: Record<string, Command> = command.subcommands;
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
    const why = e instanceof Error ? e.message : String(e);
    throw new UsageError(`${why}: framevise ${path.join(" ")} ${command.usage}`);
  }
  for (const value of [...input.positionals, ...Object.values(input.values)].flat()) {
    if (typeof value === "string" && hasControl(value)) {
      throw new UsageError(`${JSON.stringify(value)} holds a control character`);
    }
  }
  return command.run(input);
}

/** A C0 control, DEL or a C1 control: never part of a step, gate, path or note the CLI sends. */
function hasControl(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

/** The commands this build has: one folder each under `commands/`. */
function commandNames(): string[] {
  return readdirSync(new URL("./commands/", import.meta.url), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

export { linkAlias } from "./alias/index.ts";

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
