#!/usr/bin/env -S bun --no-env-file --config=/dev/null --tsconfig-override=/dev/null
/**
 * The `framevise` binary. Each command lives in `commands/<name>/index.ts`, whose default export is
 * a `Command`, and is listed in `COMMANDS` below, loaded only when it runs: a folder on disk is
 * never a command by itself. Every command takes `--json` and `--film <dir>`; what it prints and
 * its exit code come from `output/`.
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

/** The commands this build has, by name, in the order usage lists them. */
export const COMMANDS: Record<string, () => Promise<{ default: Command }>> = {
  assemble: () => import("./commands/assemble/index.ts"),
  asset: () => import("./commands/asset/index.ts"),
  check: () => import("./commands/check/index.ts"),
  cues: () => import("./commands/cues/index.ts"),
  gate: () => import("./commands/gate/index.ts"),
  hook: () => import("./commands/hook/index.ts"),
  import: () => import("./commands/import/index.ts"),
  install: () => import("./commands/install/index.ts"),
  mix: () => import("./commands/mix/index.ts"),
  new: () => import("./commands/new/index.ts"),
  next: () => import("./commands/next/index.ts"),
  note: () => import("./commands/note/index.ts"),
  open: () => import("./commands/open/index.ts"),
  render: () => import("./commands/render/index.ts"),
  status: () => import("./commands/status/index.ts"),
  submit: () => import("./commands/submit/index.ts"),
  uninstall: () => import("./commands/uninstall/index.ts"),
  update: () => import("./commands/update/index.ts"),
};

const COMMON: ParseArgsOptionsConfig = { json: { type: "boolean" }, film: { type: "string" } };

/** Runs one command line and prints its outcome; returns the exit code. */
export async function main(argv: readonly string[]): Promise<number> {
  let outcome: Outcome;
  try {
    setAsideFolderSettings();
    outcome = await dispatch([...argv]);
  } catch (e) {
    outcome = failure(e);
  }
  write(outcome.body, argv.includes("--json"));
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

async function dispatch(argv: string[]): Promise<Outcome> {
  const [name, ...rest] = argv;
  const load = name !== undefined && Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (name === undefined || load === undefined) {
    const given = name === undefined ? "no command" : `unknown command ${quoted(name)}`;
    throw new UsageError(`${given}: framevise <${Object.keys(COMMANDS).join("|")}> …`);
  }
  let command = (await load()).default;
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
    const why = escaped(e instanceof Error ? e.message : String(e));
    throw new UsageError(`${why}: framevise ${path.join(" ")} ${command.usage}`);
  }
  for (const value of [...input.positionals, ...Object.values(input.values)].flat()) {
    if (typeof value === "string" && hasControl(value)) {
      throw new UsageError(`${quoted(value)} holds a control character`);
    }
  }
  return command.run(input);
}

export { linkAlias } from "./alias/index.ts";

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
