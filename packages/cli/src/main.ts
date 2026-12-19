#!/usr/bin/env bun
/**
 * The `framevise` binary. Each command lives in `commands/<name>/index.ts`, whose default export is
 * a `Command`; the folder name is the command's name, so adding a command never edits this file.
 * Every command takes `--json` and `--film <dir>`; what it prints and its exit code come from
 * `output/`.
 *
 * `linkAlias` links the short name `fv` beside the binary, only when no `fv` is on the PATH (D15);
 * the installer calls it and records the name it returns.
 */
import {
  accessSync,
  constants,
  lstatSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { delimiter, join, resolve } from "node:path";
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

/**
 * Links `fv` to `framevise` in `binDir` unless another `fv` is on the PATH, and returns the name
 * to use. The PATH is always scanned, skipping only a link this function made before: any other
 * `fv`, on the PATH or in `binDir`, is left alone and the answer is `framevise`, even when our
 * link exists. A missing `binDir`, or an `fv` created there meanwhile, also answers `framevise`.
 */
export function linkAlias(
  binDir: string,
  path: string = process.env.PATH ?? "",
): "fv" | "framevise" {
  const alias = join(binDir, "fv");
  const ours = isOurLink(alias, join(binDir, "framevise"));
  const taken = path.split(delimiter).some((dir) => {
    if (dir === "" || (ours && sameDir(dir, binDir))) return false;
    return isExecutable(join(resolve(dir), "fv"));
  });
  if (taken) return "framevise";
  if (ours) return "fv";
  if (exists(alias)) return "framevise";
  try {
    symlinkSync("framevise", alias);
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    if (code === "EEXIST" || code === "ENOENT") return "framevise";
    throw e;
  }
  return "fv";
}

function sameDir(a: string, b: string): boolean {
  const real = (dir: string) => {
    try {
      return realpathSync(dir);
    } catch {
      return resolve(dir);
    }
  };
  return real(a) === real(b);
}

function isOurLink(alias: string, target: string): boolean {
  try {
    if (!lstatSync(alias).isSymbolicLink()) return false;
    return readlinkSync(alias) === "framevise" || realpathSync(alias) === realpathSync(target);
  } catch {
    return false;
  }
}

function isExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function exists(file: string): boolean {
  try {
    lstatSync(file);
    return true;
  } catch {
    return false;
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
