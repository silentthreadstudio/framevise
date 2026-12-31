#!/usr/bin/env -S bun --no-env-file --config=/dev/null --tsconfig-override=/dev/null
/**
 * The `framevise` binary. Each command lives in `commands/<name>/index.ts`, whose default export is
 * a `Command`, and is listed in `COMMANDS` below, loaded only when it runs: a folder on disk is
 * never a command by itself. Every command takes `--json` and `--film <dir>`; what it prints and
 * its exit code come from `output/`. With `help` or `--help` it lists them, and `--help` after a
 * command says what that one takes and what each option does. With no command, or with a first
 * message for the Director in quotes, it is `start` for a person at a terminal, else the list too.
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
import { dropFolderSettings, VERSION } from "@framevise/engine/client";
import { escaped, hasControl, quoted } from "./control/index.ts";
import { CopyError, type Plain } from "./engine-link/copy.ts";
import { failure, type Outcome, UsageError, write } from "./output/index.ts";

/** A command's parsed arguments: its positionals and its flags, `json` and `film` among them. */
export interface Input {
  positionals: string[];
  values: Record<string, string | boolean | (string | boolean)[] | undefined>;
}

/** Words for a person at a terminal: after the answer, or `instead` of it. */
export interface Said {
  lines: string[];
  instead?: boolean;
}

/**
 * What a command answers, what a person gets instead when it holds text to copy, and what is said
 * only when stdout is a terminal. A pipe or an agent reads the answer alone.
 */
export type Answer = Outcome & {
  plain?: Plain;
  said?: Said;
  /** Plain lines in place of the JSON, unless `--json` asks for it; none at all prints nothing. */
  text?: string[];
  /** All was said by the program it ran. */
  quiet?: boolean;
};

/** A command, or a group of subcommands (`gate open|wait|decide`). */
export type Command =
  | {
      /** Its arguments after the command name, for usage messages. */
      usage: string;
      options?: ParseArgsOptionsConfig;
      /** Its last word is what the user wrote, line breaks and all. */
      quotes?: boolean;
      /** All that follows it is another program's: no flag in it is read here, `--json` neither. */
      passes?: boolean;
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
  answer: command(
    "answer what the user wrote in the app, or ask them something there",
    () => import("./commands/answer/index.ts"),
  ),
  assemble: command(
    "make the video of the film, or of one beat, from rendered frames",
    () => import("./commands/assemble/index.ts"),
  ),
  asset: command(
    "copy a file into the film and record where it came from",
    () => import("./commands/asset/index.ts"),
  ),
  change: command(
    "write down that the user wants a step changed",
    () => import("./commands/change/index.ts"),
  ),
  check: command("run the checks over the film folder", () => import("./commands/check/index.ts")),
  clip: command(
    "make a clip of a page with its sound, for a test or the whole film",
    () => import("./commands/clip/index.ts"),
  ),
  cues: command(
    "write the time of every cue the beats name",
    () => import("./commands/cues/index.ts"),
  ),
  export: command(
    "take a film that has its last yes, in the size you need",
    () => import("./commands/export/index.ts"),
  ),
  gate: command(
    "open an approval, wait for it, or decide it",
    () => import("./commands/gate/index.ts"),
  ),
  hook: command(
    "what the hooks of Claude Code and OpenCode run",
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
  job: command(
    "speak the film's lines, and list or stop its jobs",
    () => import("./commands/job/index.ts"),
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
  picture: command(
    "make a picture of a page at a second, or a strip of several",
    () => import("./commands/picture/index.ts"),
  ),
  python: command(
    "run a script of the video or of a skill, with numpy",
    () => import("./commands/python/index.ts"),
  ),
  render: command(
    "render one beat, every beat or the styleframes",
    () => import("./commands/render/index.ts"),
  ),
  say: command("speak a text with the free English voice", () => import("./commands/say/index.ts")),
  show: command("show the user the step that is open", () => import("./commands/show/index.ts")),
  start: command(
    "open Claude Code or OpenCode with the Director, as framevise alone does",
    () => import("./commands/start/index.ts"),
  ),
  status: command(
    "show where a film stands and what waits on you",
    () => import("./commands/status/index.ts"),
  ),
  submit: command(
    "hand in a step's work to be checked",
    () => import("./commands/submit/index.ts"),
  ),
  suggest: command(
    "suggest a tool that is missing here to the user, who may install it",
    () => import("./commands/suggest/index.ts"),
  ),
  tools: command(
    "list the programs films need, or install one at a terminal",
    () => import("./commands/tools/index.ts"),
  ),
  uninstall: command(
    "remove what install wrote, or all of framevise",
    () => import("./commands/uninstall/index.ts"),
  ),
  update: command(
    "bring installed files up to this version",
    () => import("./commands/update/index.ts"),
  ),
  wait: command(
    "wait until the user answers what was shown, or writes about it",
    () => import("./commands/wait/index.ts"),
  ),
  yes: command(
    "write down the user's yes from the chat, word for word",
    () => import("./commands/yes/index.ts"),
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
  if (outcome.quiet) return outcome.exit ?? 0;
  const json = argv.includes("--json");
  if (!json && outcome.text) {
    process.stdout.write(asLines(outcome.text.flatMap((text) => text.split("\n"))));
    return outcome.exit ?? 0;
  }
  const said = !json && process.stdout.isTTY ? outcome.said : undefined;
  const person = json || said?.instead ? undefined : outcome.plain;
  if (!said?.instead) write(person ? person.body : outcome.body, json);
  if (person) process.stderr.write(asLines(person.lines));
  if (said) process.stdout.write(asLines(said.lines));
  return outcome.exit ?? 0;
}

const asLines = (lines: string[]) => lines.map((line) => `${escaped(line)}\n`).join("");

/** `--version`: the version of the command, the engine and the app. */
function version(): Answer {
  return {
    body: { version: VERSION },
    said: { instead: true, lines: [`framevise ${VERSION}`] },
  };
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
      usage:
        "framevise opens the Director; framevise <command>; framevise <command> --help says what it takes",
      commands: Object.fromEntries(lines),
    },
  };
}

/** What each option in a usage line does; `<command> <option>` comes before `<option>`. */
const OPTIONS: Record<string, string> = {
  "--json": "print one JSON object and nothing else",
  "--film": "the film folder; without it, the nearest one at or above this folder with a film.json",
  "install --film": "the project folder to set up; without it, this folder",
  "uninstall --film": "the project folder to remove the files from; without it, this folder",
  "update --film": "the project folder to update; without it, this folder",
  "import --film": "the new film folder; without it, ./<the imported folder's name>",
  "--role": "the name of the agent that asks",
  "--option": "a choice to offer at the step's gate: a short id, =, one line; repeat for each",
  "--max": "the most seconds to wait for a decision; 45 by default and at most",
  "--note": "your words to go with the decision",
  "--pick": "the id of the offered option you choose",
  "--format": "only this format: 16x9, 9x16, 1x1 or 4x5; without it, every one of the film's",
  "render --format":
    "only this format: 16x9, 9x16, 1x1 or 4x5; without it, every one of the film's, and a sketch's first",
  "new --format": "the film's one format: 16x9, 9x16, 1x1 or 4x5; 9x16 without it",
  "--title": "the film's name as people read it, one line; without it, made from <slug>",
  "--after": "the film this one is a new version of; it is made beside that one",
  "--pages":
    "what draws the film's pages: own, framevise itself, or hyperframes, in the earlier steps; own without it",
  "--brought": "the user brought this step along, as intent.md, explore.md or plan.md",
  "--size": "how big the film of a brought intent is: small or showpiece",
  "yes --pick": "the id of the answer the user picked",
  "wait --notes": "wait for what the user writes to the team, where it does not come by itself",
  "--ideas": "a file with two or three ideas to see, such as show/ideas.json",
  "--why": "what the tool is for in this film, in one sentence the user reads",
  "--now": "what the note asks for is being changed now, and comes with the next round",
  "--idea": "a file with your own words about the film, copied into idea.md",
  "--dir":
    "where to make the film folder <slug>; without it, the folder framevise is set up in, or ~/Framevise",
  "--beat": "only this beat; without it, the whole film",
  "--synth": "add one of framevise's own effects instead of a file",
  "--id": "a new name for the asset: lowercase words joined by -",
  "job --id": "a name for the take, or of the one to show; kokoro-<n> without it",
  "--with": "who speaks: kokoro, the free local voice, or elevenlabs; the film's choice without it",
  "start --with": "the program to open, claude or opencode; it stays the one that opens",
  "--voice": "a Kokoro English voice, such as af_heart or bm_george; af_heart without it",
  "--speed": "how fast it speaks, from 0.8 to 2; 1 without it",
  "--capability":
    "what it is: image, image-edit, video, model3d, music, voice, sfx, capture, render or font",
  "--provider": "who or what made it available: lowercase words joined by -",
  "--licence": "its licence, as stated where you got it",
  "--licence-url": "the page where you read the licence",
  "--source": "where the file was found",
  "--author": "who made it",
  "--fix": "the file you changed, from the film folder",
  "--say": "one line on what you changed, which the owner reads",
  "--from": "the first second it shows, on the page's own clock; 0 without it",
  "--to": "the second it ends at",
  "--sound":
    "a finished sound file, the sound of the page's whole clock: with --from 12 it is heard from its second 12",
  "--draft": "half the size and quick, to look at once",
  "--anew":
    "film all of it again; without it, only the seconds that look different are filmed again",
  "say --voice":
    "which English voice, such as af_heart, am_michael or bm_george; af_heart without it",
  "--as":
    "how a word sounds, in common English words, when the voice cannot say it; once for each such word: --as 'nginx=engine X'",
  "export --as":
    "which file: publish, much smaller and as good to the eye, the default; send, small, for a chat; original, as it was made",
  "export --to": "the folder to copy it into; without it, only where the file lies is said",
  "--watermark":
    "framevise's watermark on the copy: moving, name, mark or none; the choice stays for the next film",
  "--corner":
    "where it stands; auto takes the corner that is free of words the longest, then the calmest",
  "--outro": "end the copy with framevise's outro, 2.5 seconds; stays for the next film too",
  "--no-outro": "end the copy with the film's last picture",
  "--host": "the agent app: claude or opencode",
  "--scope":
    "folder (one of framevise's own, ~/Framevise), project (this folder, the default) or user (all your projects)",
  "--opens": "make this the agent app that framevise alone opens; without it, that choice stays",
  "--ways": "write nothing; list the three ways, where each is and what it is set up for",
  "--check": "write nothing; list what differs from a fresh install",
  "--no-permissions": "leave the allow rules for framevise out",
  "--permissions": "put the allow rules back",
  "--stop-hook": "add the Claude Code Stop hook",
  "--no-stop-hook": "leave the Stop hook out, as by default",
  "--model": "the model the host's agents use",
  "--no-model": "drop the saved model",
  "--everything":
    "take all of framevise off this Mac, films aside: for a person at a terminal, others see what would go",
  "--yes": "skip the question; at a terminal only",
  "--new": "changes nothing: a folder gets the six steps without it",
};

/** One command's line and how to call it; a group lists each of its subcommands. */
function commandHelp(path: string[], command: Command): Outcome {
  const usage = (words: string[], of: Command): string[] =>
    "subcommands" in of
      ? Object.entries(of.subcommands).flatMap(([sub, one]) => usage([...words, sub], one))
      : [`framevise ${words.join(" ")} ${of.usage}`];
  const [name = ""] = path;
  const lines = usage(path, command);
  const flags = new Set(lines.join(" ").match(/--[a-z][a-z-]*/g));
  const options = Object.fromEntries(
    [...flags].map((flag) => [flag, OPTIONS[`${name} ${flag}`] ?? OPTIONS[flag]]),
  );
  return { body: { about: COMMANDS[name]?.about, usage: lines, options } };
}

const HELP = new Set(["--help", "-h"]);

/** Whether a line that begins with `first` opens the Director: no command, or words for him. */
const opens = (first: string | undefined) =>
  first === undefined || /^--with(?:=|$)/.test(first) || /\S\s+\S/.test(first);

async function dispatch(argv: string[]): Promise<Answer> {
  const words = argv.filter((arg) => arg !== "--json");
  const [first, ...after] = words;
  if (first === "--version" && after.length === 0) return version();
  if (!argv.includes("--json") && process.stdin.isTTY && process.stdout.isTTY && opens(first)) {
    return dispatch(["start", ...argv]);
  }
  if (first === undefined || first === "help" || HELP.has(first)) {
    const topic = after.filter((arg) => arg !== "help" && !HELP.has(arg));
    return topic.length === 0 ? commandList() : dispatch([...topic, "--help"]);
  }
  // `--json` may come before a command only to ask for its help.
  const [name = "", ...rest] = after.some((arg) => HELP.has(arg)) ? words : argv;
  const load = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (load === undefined) {
    const names = Object.keys(COMMANDS).join("|");
    const hint = process.stdout.isTTY ? ". Words for the Director go in quotes" : "";
    throw new UsageError(`unknown command ${quoted(name)}: framevise <${names}> …${hint}`);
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
  if (command.passes) {
    const own = argv.slice(argv.indexOf(name) + 1);
    if (HELP.has(own[0] ?? "")) return commandHelp(path, command);
    return command.run({ positionals: own, values: {} });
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
  const checked = command.quotes ? input.positionals.slice(0, -1) : input.positionals;
  for (const value of [...checked, ...Object.values(input.values)].flat()) {
    if (typeof value === "string" && hasControl(value)) {
      throw new UsageError(`${quoted(value)} holds a control character`);
    }
  }
  return command.run(input);
}

export { linkAlias } from "./alias/index.ts";

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
