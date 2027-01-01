/**
 * The command: a link `~/.local/bin/framevise` to the program inside the app, so that the chat finds
 * it. No password is needed there, and Claude Code's own installer uses the same folder. Nothing of
 * his is ever replaced, only a link that leads nowhere or to another copy of the app. framevise
 * edits no settings of his shell: where the folder is not on his PATH, he is given the line.
 */
import {
  lstatSync,
  mkdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import type { SetupState } from "../../preload/bridge.ts";
import { programIn, said } from "./paths.ts";

export const commandFolder = (home: string) => join(home, ".local/bin");
const linkIn = (home: string) => join(commandFolder(home), "framevise");

const real = (path: string): string | undefined => {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
};

/** What lies where the link belongs: ours, something that may be replaced, or a thing of his. */
function lying(link: string, program: string): "ours" | "free" | "taken" {
  const at = lstatSync(link, { throwIfNoEntry: false });
  if (!at) return "free";
  if (!at.isSymbolicLink()) return "taken";
  const to = real(link);
  if (to === undefined) return "free";
  if (to === real(program)) return "ours";
  // The program of another copy of the app, by where the app holds it.
  const named = resolve(dirname(link), readlinkSync(link));
  return named.endsWith("/Contents/Resources/framevise/bin/framevise") ? "free" : "taken";
}

/** What he pastes once, for the shell his terminal opens. */
export function lineFor(shell: string | undefined): string {
  const name = basename(shell ?? "");
  if (name === "fish") return "fish_add_path ~/.local/bin";
  const file = name === "bash" ? "~/.bash_profile" : name === "zsh" ? "~/.zshrc" : "~/.profile";
  // With `source` it holds in the window he pastes it into too.
  return `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ${file} && source ${file}`;
}

/** `path` is the one his terminal has. */
export function lookAtCommand(options: {
  program: string;
  home: string;
  path: string;
  shell: string | undefined;
}): NonNullable<SetupState["command"]> {
  const { program, home, path, shell } = options;
  const link = linkIn(home);
  const at = said(link, home);
  const there = lying(link, program);
  const found = programIn("framevise", path);
  // Another one that his terminal finds first, from a checkout for instance, does the work.
  if (found && (found !== link || there === "ours")) {
    return { state: "ready", at: said(found, home) };
  }
  if (there === "taken") return { state: "taken", at };
  if (there === "free") return { state: "missing", at };
  const reached = path.split(delimiter).some((dir) => real(dir) === real(commandFolder(home)));
  return reached ? { state: "ready", at } : { state: "line", at, line: lineFor(shell) };
}

/** Makes the link, whole or not at all. Undefined when it is there, else why it is not. */
export function linkCommand(program: string, home: string): string | undefined {
  const link = linkIn(home);
  const there = lying(link, program);
  if (there === "ours") return undefined;
  if (there === "taken") {
    return `Something else lies at ${said(link, home)}. Move it away, then try again.`;
  }
  const fresh = `${link}.new-${process.pid}`;
  try {
    mkdirSync(commandFolder(home), { recursive: true });
    rmSync(fresh, { force: true });
    symlinkSync(program, fresh);
    renameSync(fresh, link);
    return undefined;
  } catch (error) {
    rmSync(fresh, { force: true });
    const { code } = error as NodeJS.ErrnoException;
    const folder = said(commandFolder(home), home);
    return code === "EACCES" || code === "EPERM"
      ? `Your Mac does not let framevise write to ${folder}. Look at who owns that folder, then try again.`
      : `The link could not be made in ${folder} (${code ?? error}). Try again.`;
  }
}

/**
 * After an update: a link of ours that leads nowhere or to another copy of the app leads to this one
 * from now on. Where he has none, or something of his own, that stays so.
 */
export function followCommand(program: string, home: string): void {
  const there = lstatSync(linkIn(home), { throwIfNoEntry: false });
  if (there) linkCommand(program, home);
}
