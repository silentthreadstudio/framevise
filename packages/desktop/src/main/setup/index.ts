/**
 * The first steps, main's part: the command, where framevise is set up and where the chats are. The page
 * asks for one of a few acts and names no path and no program; those are held here. The PATH that
 * counts is the one his own terminal has, so his login shell is asked for it.
 */
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { unfit } from "@framevise/engine/client";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import type { SetupAsk, SetupState, SetupWay } from "../../preload/bridge.ts";
import { loginShellPath } from "../room/login-path.ts";
import { linkCommand, lookAtCommand } from "./command.ts";
import { hostsIn, keep, prepare, readKept, setUpFor, suggested } from "./folder.ts";
import { said, typed } from "./paths.ts";
import { askWays, type Ways } from "./ways.ts";

/** What a new window of his terminal starts from, before his own settings. */
const BARE_PATH = "/usr/bin:/bin:/usr/sbin:/sbin";

export interface SetupOptions {
  /** The program inside the app; undefined from a checkout, which has no command to link. */
  program: string | undefined;
  /** What runs a command of framevise: that program, or the checkout's own. */
  runs: readonly string[] | undefined;
  /** Where his choice is kept. */
  kept: string;
  /** Has him pick a folder, beginning at the one there is. */
  choose(from: string): Promise<string | undefined>;
  show(folder: string): void;
  home?: string;
  env?: NodeJS.ProcessEnv;
  loginPath?: (env: NodeJS.ProcessEnv) => Promise<string | undefined>;
}

export type Setup = (ask: SetupAsk) => Promise<SetupState>;

export function createSetup(options: SetupOptions): Setup {
  const { program, runs, kept, choose, show, home = homedir(), env = process.env } = options;
  const { loginPath = loginShellPath } = options;
  /** Picked and not set up yet: it is kept only once it is set up. */
  const picked: { folder?: string; project?: string } = {};
  let failed: SetupState["failed"];

  /** His terminal's, and beside it where the chats install themselves. */
  const paths = async () => {
    const terminal = (await loginPath({ ...env, PATH: BARE_PATH })) ?? BARE_PATH;
    const more = [".local/bin", ".claude/local", ".opencode/bin"].map((dir) => join(home, dir));
    const wide = [terminal, ...more, "/opt/homebrew/bin", "/usr/local/bin"].join(delimiter);
    return { terminal, wide };
  };

  /** What there is: his own choice first, then what was set up from a terminal. */
  const places = (ways: Ways | undefined) => {
    const known = readKept(kept);
    const folder = picked.folder ?? known.folder ?? ways?.folder ?? suggested(home);
    const before = [known.project, ...(ways?.projects ?? [])].filter((dir) => dir !== folder);
    const project = picked.project ?? before.find((dir) => dir && setUpFor(dir).length > 0);
    const sets: Record<SetupWay, ReturnType<typeof setUpFor>> = {
      folder: setUpFor(folder),
      user: ways?.user.for ?? [],
      project: project ? setUpFor(project) : [],
    };
    const all = Object.keys(sets) as SetupWay[];
    const way = [known.way, ...all].find((one) => one && sets[one].length > 0) ?? "folder";
    return { folder, project, sets, way };
  };

  /** Never the app's own folder on it: `install` writes a short name beside the command. */
  const waysNow = async (wide: string) =>
    runs ? await askWays(runs, { ...env, PATH: wide }, home) : undefined;

  const state = async (known?: { terminal: string; wide: string }): Promise<SetupState> => {
    const { terminal, wide } = known ?? (await paths());
    const ways = await waysNow(wide);
    const { folder, project, sets, way } = places(ways);
    const at = (dir: string) => said(dir, home);
    // The word alone opens its own folder only where the command knows it as that.
    const dir = way === "project" ? project : way === "folder" && ways?.folder !== folder && folder;
    const shell = env.SHELL;
    return {
      ...(program ? { command: lookAtCommand({ program, home, path: terminal, shell }) } : {}),
      hosts: hostsIn(wide),
      way,
      folder: { at: at(folder), for: sets.folder },
      ...(project ? { project: { at: at(project), for: sets.project } } : {}),
      ...(ways
        ? {
            user: {
              at: { claude: at(ways.user.dirs.claude), opencode: at(ways.user.dirs.opencode) },
              ...{ for: sets.user, says: ways.user.says },
            },
          }
        : {}),
      ...(ways?.opens ? { with: ways.opens } : {}),
      opens: dir ? `cd ${typed(dir, home)} && framevise` : "framevise",
      ...(failed ? { failed } : {}),
    };
  };

  const fail = (act: SetupAsk["act"], why: string | undefined) => {
    failed = why ? { act, why } : undefined;
  };

  return async (ask) => {
    if (ask.act === "look") return state();
    failed = undefined;
    if (ask.act === "link") {
      if (program) fail("link", linkCommand(program, home));
      return state();
    }
    const known = await paths();
    const now = places(await waysNow(known.wide));
    if (ask.act === "show") show(now[ask.way] ?? now.folder);
    if (ask.act === "choose") {
      const { way } = ask;
      const dir = await choose(now[way] ?? home);
      if (dir) {
        fail("choose", unfit(dir, home, way));
        if (!failed) {
          picked[way] = dir;
          // One that is set up already is taken as it is.
          if (setUpFor(dir).length > 0) keep(kept, { [way]: dir, way });
        }
      }
    }
    if (ask.act === "prepare") {
      const { host, way, too } = ask;
      const folder = way === "user" ? undefined : now[way];
      fail(
        "prepare",
        !runs
          ? "This copy of the app has no framevise in it."
          : way === "project" && !folder
            ? "Choose a project first."
            : await prepare({
                ...{ program: runs, way, folder, host, opens: !too, home },
                env: { ...env, PATH: known.wide },
              }),
      );
      if (!failed) keep(kept, { way, ...(folder ? { [way]: folder } : {}) });
    }
    return state(known);
  };
}

/** What the page said, taken apart: nothing else of it is used. */
export function readAsk(said: unknown): SetupAsk {
  const { act, host, way, too } = (said ?? {}) as Record<string, unknown>;
  const hosted = host === "claude" || host === "opencode";
  if ((act === "choose" || act === "show") && (way === "folder" || way === "project"))
    return { act, way };
  if (act === "prepare" && hosted && (way === "folder" || way === "project" || way === "user")) {
    return { act, way, host, ...(too === true ? { too } : {}) };
  }
  return { act: act === "link" ? act : "look" };
}

/** Answers the setup channel: only the window's own main frame asks anything, one at a time. */
export function setupHandler(contents: Pick<WebContents, "mainFrame">, setup: Setup) {
  let last: Promise<unknown> = Promise.resolve();
  return (event: Pick<IpcMainInvokeEvent, "senderFrame">, ask: unknown): Promise<SetupState> => {
    if (event.senderFrame !== contents.mainFrame) {
      return Promise.reject(new Error("Only the window may ask."));
    }
    const mine = last.then(() => setup(readAsk(ask)));
    last = mine.catch(() => {});
    return mine;
  };
}
