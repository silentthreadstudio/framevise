/**
 * The first steps, main's part: the command, the films' folder and where the chats are. The page
 * asks for one of a few acts and names no path and no program; those are held here. The PATH that
 * counts is the one his own terminal has, so his login shell is asked for it.
 */
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import type { SetupAsk, SetupHost, SetupState } from "../../preload/bridge.ts";
import { loginShellPath } from "../room/login-path.ts";
import { linkCommand, lookAtCommand } from "./command.ts";
import {
  hostsIn,
  keepFolder,
  prepareFolder,
  readFolder,
  setUpFor,
  suggested,
  unfit,
} from "./folder.ts";
import { said, typed } from "./paths.ts";

/** What a new window of his terminal starts from, before his own settings. */
const BARE_PATH = "/usr/bin:/bin:/usr/sbin:/sbin";

export interface SetupOptions {
  /** The program inside the app; undefined from a checkout, which has no command to link. */
  program: string | undefined;
  /** What runs a command of framevise: that program, or the checkout's own. */
  runs: readonly string[] | undefined;
  /** Where the chosen folder is kept. */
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
  /** Picked and not set up yet: it is kept only once it is his films' folder. */
  let picked: string | undefined;
  let failed: SetupState["failed"];

  const folderNow = () => picked ?? readFolder(kept) ?? suggested(home);
  /** His terminal's, and beside it where the chats install themselves. */
  const paths = async () => {
    const terminal = (await loginPath({ ...env, PATH: BARE_PATH })) ?? BARE_PATH;
    const more = [".local/bin", ".claude/local", ".opencode/bin"].map((dir) => join(home, dir));
    const wide = [terminal, ...more, "/opt/homebrew/bin", "/usr/local/bin"].join(delimiter);
    return { terminal, wide };
  };

  const state = async (known?: { terminal: string; wide: string }): Promise<SetupState> => {
    const { terminal, wide } = known ?? (await paths());
    const folder = folderNow();
    const opens = (host: SetupHost) => `cd ${typed(folder, home)} && ${host}`;
    const shell = env.SHELL;
    return {
      ...(program ? { command: lookAtCommand({ program, home, path: terminal, shell }) } : {}),
      hosts: hostsIn(wide),
      folder: { at: said(folder, home), for: setUpFor(folder) },
      opens: { claude: opens("claude"), opencode: opens("opencode") },
      ...(failed ? { failed } : {}),
    };
  };

  const fail = (act: SetupAsk["act"], why: string | undefined) => {
    failed = why ? { act, why } : undefined;
  };

  return async (ask) => {
    if (ask.act === "look") return state();
    failed = undefined;
    if (ask.act === "link" && program) fail("link", linkCommand(program, home));
    if (ask.act === "show") show(folderNow());
    if (ask.act === "choose") {
      const folder = await choose(folderNow());
      if (folder) {
        fail("choose", unfit(folder, home));
        if (!failed) {
          picked = folder;
          // One that is set up already is taken as it is.
          if (setUpFor(folder).length > 0) keepFolder(kept, folder);
        }
      }
    }
    if (ask.act === "prepare") {
      const folder = folderNow();
      const { host } = ask;
      const known = await paths();
      fail(
        "prepare",
        runs
          ? await prepareFolder({
              ...{ program: runs, folder, host, home },
              // Never the app's own folder: `install` writes a short name beside the command.
              env: { ...env, PATH: known.wide },
            })
          : "This copy of the app has no framevise in it.",
      );
      if (!failed) keepFolder(kept, folder);
    }
    return state();
  };
}

const ACTS: readonly SetupAsk["act"][] = ["look", "link", "choose", "show"];

/** What the page said, taken apart: nothing else of it is used. */
export function readAsk(said: unknown): SetupAsk {
  const { act, host } = (said ?? {}) as Record<string, unknown>;
  if (act === "prepare" && (host === "claude" || host === "opencode")) return { act, host };
  const plain = ACTS.find((one) => one === act);
  return { act: (plain ?? "look") as "look" };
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
