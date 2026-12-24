/**
 * The app's own data folder. Electron's default is named for the app in Application Support, and a
 * Mac disk ignores case, so "Framevise" is the engine's "framevise", with its journal, token and
 * secrets. The app keeps its data in "Framevise App" instead.
 *
 * Only `Local Storage` (unsent notes and how the screening room is folded) is taken along, copied
 * by name. The old folder is read and never written. The app moves to the new folder only once that
 * store is whole there; until then, and whenever something is in the way, it stays where it was.
 */
import {
  accessSync,
  constants,
  cpSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import type { App } from "electron";

const STORE = "Local Storage";
/** What a copy is called until it is whole: the store's name and the copying app's PID. */
const PARTIAL = /^Local Storage\.partial-(\d+)$/;

type DataApp = Pick<App, "getName" | "getPath" | "setPath" | "commandLine">;

/** Must run before Electron first uses the folder: before the single-instance lock. */
export function takeOwnData(app: DataApp): void {
  // A folder someone asked for, by the switch or in code, is theirs.
  if (app.commandLine.hasSwitch("user-data-dir")) return;
  const appData = app.getPath("appData");
  const old = join(appData, app.getName());
  if (app.getPath("userData") !== old) return;
  const own = join(appData, `${app.getName()} App`);
  try {
    if (!folderOrNothing(own) || !folderOrNothing(join(own, STORE))) {
      throw new Error(`${own} or its ${STORE} is not a folder`);
    }
    removeCutOff(own);
    if (!lstat(join(own, STORE)) && lstat(join(old, STORE))?.isDirectory()) {
      // An app of the old kind is writing there. Staying beside it, this one hands over to it.
      if (running(old)) return;
      copyWhole(join(old, STORE), join(own, STORE));
    }
    mkdirSync(own, { recursive: true, mode: 0o700 });
    // Chromium cannot take its lock in a folder it cannot write, and the app would quit at once.
    accessSync(own, constants.W_OK);
    app.setPath("userData", own);
  } catch (error) {
    console.error(
      `framevise: the app keeps its data in ${old} as before: ${error instanceof Error ? error.message : error}`,
    );
  }
}

/** What is at `path`, a link being itself; undefined when nothing is. */
function lstat(path: string) {
  return lstatSync(path, { throwIfNoEntry: false });
}

function folderOrNothing(path: string): boolean {
  return lstat(path)?.isDirectory() ?? true;
}

/** Removes the copies an app that is gone left unfinished in `own`. */
function removeCutOff(own: string): void {
  if (!lstat(own)) return;
  for (const name of readdirSync(own)) {
    const pid = PARTIAL.exec(name)?.[1];
    // One whose app still runs is being written.
    if (pid && !alive(Number(pid))) rmSync(join(own, name), { recursive: true, force: true });
  }
}

/** Copies beside `to` and renames, so a copy that is cut off is never taken for the store. */
function copyWhole(from: string, to: string): void {
  const partial = `${to}.partial-${process.pid}`;
  mkdirSync(join(to, ".."), { recursive: true, mode: 0o700 });
  try {
    cpSync(from, partial, { recursive: true, filter: (file) => !lstat(file)?.isSymbolicLink() });
    renameSync(partial, to);
  } catch (error) {
    rmSync(partial, { recursive: true, force: true });
    throw error;
  }
}

/** Whether an app holds `folder`: Chromium's lock there is a link to `<host>-<pid>`. */
function running(folder: string): boolean {
  let pid: number;
  try {
    const held = readlinkSync(join(folder, "SingletonLock"));
    pid = Number(held.slice(held.lastIndexOf("-") + 1));
  } catch {
    return false;
  }
  return pid !== process.pid && alive(pid);
}

function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
