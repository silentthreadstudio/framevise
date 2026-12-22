/**
 * The Electron the built-app tests run: a copy that macOS starts as an agent (`LSUIElement`). The
 * pinned app is registered as a foreground one, so its icon would be in the Dock until its own code
 * could hide it. A missing binary is a failure, never a skip: `bun run gate` fetches it
 * (`node packages/desktop/node_modules/electron/install.js` does, by hand).
 */
import { spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";

const PINNED = join(import.meta.dirname, "../../node_modules/electron/dist/Electron.app");
const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";

const run = (cmd: string, args: string[]) => {
  const done = spawnSync(cmd, args, { encoding: "utf8" });
  if (done.status !== 0) throw new Error(`${cmd} failed: ${done.error?.message ?? done.stderr}`);
};

/** Makes the copy inside `folder` and returns its executable. */
export function electronWithoutDockIcon(folder: string): string {
  const app = join(folder, "Electron.app");
  const executable = join(app, "Contents/MacOS/Electron");
  if (existsSync(executable)) return executable;
  if (!existsSync(join(PINNED, "Contents/MacOS/Electron"))) {
    throw new Error(
      `no Electron binary at ${PINNED}: run node packages/desktop/node_modules/electron/install.js`,
    );
  }
  run("ditto", [PINNED, app]);
  run("plutil", ["-insert", "LSUIElement", "-bool", "true", join(app, "Contents/Info.plist")]);
  run("codesign", ["--force", "--deep", "--sign", "-", app]);
  return executable;
}

/** Takes the copy in `folder` out of LaunchServices and removes it. */
export function removeElectronCopy(folder: string) {
  const app = join(folder, "Electron.app");
  if (existsSync(app)) spawnSync(LSREGISTER, ["-u", app]);
  rmSync(app, { recursive: true, force: true });
}
